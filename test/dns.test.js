'use strict';
// Encrypted DNS and blocklists (app/dns.js, app/block.js, app/doq.py) against real servers on this machine. DNS over QUIC needs aioquic for Python, and is
// skipped without it. Usage: node --test test/dns.test.js
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), tls = require('tls'), http2 = require('http2'), https = require('https'), dgram = require('dgram'), dnsLib = require('dns'), { execFileSync, spawn, spawnSync } = require('child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dns-')), at = f => path.join(dir, f), sh = c => execFileSync('bash', ['-c', c], { cwd: dir, stdio: 'ignore' });
sh(`K="ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes"
openssl req -x509 -newkey $K -days 30 -set_serial 7 -subj /CN=Test -addext keyUsage=critical,keyCertSign -keyout ca.key -out ca.crt
openssl req -newkey $K -subj /CN=dns.test -keyout k.pem -out c.csr
openssl x509 -req -in c.csr -CA ca.crt -CAkey ca.key -set_serial 8 -days 30 -extfile <(printf 'subjectAltName=DNS:dns.test,IP:127.0.0.1\\nkeyUsage=digitalSignature\\nextendedKeyUsage=serverAuth\\nbasicConstraints=CA:FALSE\\nauthorityKeyIdentifier=keyid\\n') -out c.pem`);
const ca = fs.readFileSync(at('ca.crt')), pair = { key: fs.readFileSync(at('k.pem')), cert: fs.readFileSync(at('c.pem')) };
Object.assign(process.env, { NODE_EXTRA_CA_CERTS: at('ca.crt'), VPNGW_PYTHON: 'python3', VPNGW_PYTHON_ARGS: '-B' }); // for doq.py
const D = require('../app/dns'), B = require('../app/block'), L = require('../app/lib'), python = spawnSync('python3', ['-c', 'import aioquic']).status === 0;
const wait = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (const end = Date.now() + 10000 * (Number(process.env.PATIENCE) || 1); Date.now() < end; await wait(25)) if (await f()) return; assert.fail('took too long: ' + f); };

// The made-up DNS server: [type, data] for each name, and every question it got.
const ip = s => Buffer.from(s.split('.').map(Number)), ZONE = { 'dns.test': [[1, ip('127.0.0.1')]], 'example.com': [[1, ip('192.0.2.1')]], 'two.test': [[1, ip('192.0.2.5')], [1, ip('198.51.100.9')]], 'six.test': [[28, Buffer.from('20010db8000000000000000000000001', 'hex')]], 'hint.test': [[65, Buffer.concat([Buffer.from([0, 1, 0, 0, 4, 0, 4]), ip('198.51.100.9')])]], 'big.test': Array.from({ length: 60 }, (_, i) => [1, ip(`192.0.2.${i}`)]) };
const asked = []; let silent = false;
function answer(q, how) { const w = D.question(q); asked.push([how, w.name]); const rr = (ZONE[w.name] || []).filter(([t]) => t === w.type), a = Buffer.concat([D.reply(q, w.end, ZONE[w.name] ? 0 : 3), ...rr.map(([t, d]) => Buffer.concat([Buffer.from([0xc0, 12, 0, t, 0, 1, 0, 0, 0, 60, 0, d.length]), d]))]); a.writeUInt16BE(rr.length, 6); return a; }
const stream = how => c => { let b = Buffer.alloc(0); all.add(c); c.on('close', () => all.delete(c)); c.on('error', () => {}); c.on('data', d => { b = Buffer.concat([b, d]); while (b.length >= 2 && b.length >= 2 + b.readUInt16BE(0)) { const n = b.readUInt16BE(0), a = answer(b.subarray(2, 2 + n), how), h = Buffer.alloc(2); b = b.subarray(2 + n); h.writeUInt16BE(a.length); if (!silent) c.write(Buffer.concat([h, a])); } }); };
const all = new Set(), P = {}, servers = []; let doqd, body = '';
const listen = async (name, s) => { await new Promise(ok => s.listen(0, '127.0.0.1', ok)); P[name] = s.address().port; servers.push(s); };
test.before(async () => {
  const u = dgram.createSocket('udp4'); u.on('message', (q, f) => { const a = answer(q, 'plain'); u.send(a.length > 512 ? D.reply(q, D.question(q).end, 0, true) : a, f.port, f.address); });
  await listen('plain', net.createServer(stream('plain-tcp'))); await new Promise(ok => u.bind(P.plain, '127.0.0.1', ok)); servers.push(u);
  await listen('tls', tls.createServer(pair, stream('tls')));
  await listen('https', http2.createSecureServer(pair).on('session', s => { all.add(s); s.on('error', () => {}); }).on('stream', (s, h) => { const o = []; s.on('error', () => {}); s.on('data', d => o.push(d)); s.on('end', () => { if (h[':path'] !== '/dns-query') { s.respond({ ':status': 404 }); return s.end(); } const a = answer(Buffer.concat(o), 'https'); s.respond({ ':status': 200, 'content-type': 'application/dns-message' }); s.end(a); }); }));
  await listen('web', https.createServer(pair, (q, s) => { if (q.url === '/moved') { s.writeHead(302, { Location: '/list' }); return s.end(); } if (q.url !== '/list') s.statusCode = 404; s.end(body); }));
  if (python) { P.quic = P.web + 1 > 65000 ? 20853 : P.web + 1; doqd = spawn('python3', ['-B', path.join(__dirname, 'real', 'doqd.py'), at('c.pem'), at('k.pem'), '127.0.0.1', String(P.quic), `127.0.0.1:${P.plain}`], { stdio: ['ignore', 'pipe', 'inherit'] }); await new Promise(ok => doqd.stdout.once('data', ok)); }
});
test.after(() => { D.quicStop(); if (doqd) doqd.kill(); for (const c of all) c.destroy(); for (const s of servers) s.close(); fs.rmSync(dir, { recursive: true, force: true }); });
const url = (kind, host = 'dns.test', at = '') => `${kind}://${host}:${P[kind]}${at}`, plain = () => `127.0.0.1:${P.plain}`;
let port = 21000 + process.pid % 2000;
async function way(t, o, blocker) { const w = D.createWay({ port: ++port, host: '127.0.0.1', plain: plain(), ca, ...o }, () => {}, blocker); t.after(() => w.close()); await w.ready; return w; }
function client(p, opts = {}) { const r = new dnsLib.Resolver({ timeout: 4000, tries: 1, ...opts }); r.setServers([`127.0.0.1:${p}`]); return (n, type = 'A') => new Promise(ok => r.resolve(n, type, (e, a) => ok(e ? e.code : a))); }

test('Addresses of encrypted servers: what is accepted, and how it is written', () => {
  for (const [a, b] of [['tls://Dns.Example.com', 'tls://dns.example.com'], ['https://1.1.1.1', 'https://1.1.1.1/dns-query'], ['https://a.example:8443/x/y{?dns}', 'https://a.example:8443/x/y'], ['quic://a.example:853', 'quic://a.example'], ['tls://a.example:443', 'tls://a.example:443']]) assert.equal(L.secureDns(a).text, b);
  for (const a of ['1.1.1.1', 'http://a.example', 'tls://router', 'tls://a.example/x', 'tls://a.example:0', 'tls://u@a.example', 'https://a.example/a,b', 'quic://999.1.1.1', 'tls://a.example\n']) assert.ok(a.endsWith('\n') || L.secureDns(a) === null, a);
  assert.deepEqual(['', 'vpn', '9.9.9.9', 'tls://a.example, quic://b.example', 'tls://a.example, 9.9.9.9', '1.1.1.1, 9.9.9.9', 'x'].map(x => (L.dnsPick(x) || {}).kind), ['auto', 'vpn', 'plain', 'secure', undefined, undefined, undefined]);
});

for (const kind of ['tls', 'https', 'quic']) test(`Encrypted DNS over ${kind}`, { skip: kind === 'quic' && !python && 'aioquic is not installed' }, async t => {
  const w = await way(t, { servers: [url(kind)] }), ask = client(w.port = port), patient = client(port, { tries: 4 }); asked.length = 0;
  assert.deepEqual(await ask('example.com'), ['192.0.2.1']); assert.equal(await ask('nowhere.test'), 'ENOTFOUND'); assert.equal((await ask('big.test')).length, 60, 'over TCP, as it does not fit');
  const many = await Promise.all(Array.from({ length: 200 }, () => patient('example.com'))); assert.deepEqual(many.filter(x => x[0] !== '192.0.2.1'), []);
  if (kind !== 'quic') assert.deepEqual([...new Set(asked.map(a => a.join()))].filter(a => a.startsWith('plain')), ['plain,dns.test'], 'only the server\'s own name is looked up unencrypted');
  assert.equal(w.state.ok, true); assert.equal(w.state.server, url(kind));
  for (const [host, why] of [['other.test', /^Its certificate is for another name$/], ['gone.test', /^gone.test could not be looked up$/]]) { ZONE['other.test'] = ZONE['dns.test']; await assert.rejects(D.tryServer(url(kind, host), { plain: plain(), ca }), e => why.test(e.message) || assert.fail(e.message)); }
  const r = await D.tryServer(url(kind), { plain: plain(), ca, from: '127.0.0.7' }); assert.ok(r.ms >= 0);
});
test('Encrypted DNS: an untrusted certificate, a wrong address and a server of another kind are refused', async () => {
  const no = (s, why, o = { ca }) => assert.rejects(D.tryServer(s, { plain: plain(), ...o }), e => why.test(e.message) || assert.fail(`${s}: ${e.message}`));
  await no(url('tls'), /^Its certificate is not trusted$/, {}); await no(url('https', 'dns.test', '/other'), /HTTP error 404/); await no(`https://dns.test:${P.tls}`, /doesn't offer HTTP\/2/); await no('tls://dns.test:9', /refused the connection/);
});
test('Encrypted DNS: the next server takes over, and plain DNS never does', async t => {
  const w = await way(t, { servers: ['tls://dns.test:9', url('https')] }), ask = client(port); assert.deepEqual(await ask('example.com'), ['192.0.2.1']); assert.equal(w.state.server, url('https')); assert.match(w.state.error, /^tls:\/\/dns\.test:9: It refused/);
  const bad = await way(t, { servers: ['tls://dns.test:9'] }); asked.length = 0; assert.equal(await client(port)('example.com'), 'ESERVFAIL'); assert.equal(bad.state.ok, false); assert.ok(!asked.some(a => a[1] === 'example.com'));
});
test('Encrypted DNS: a closed connection is opened again, and a lookup from before a tunnel change gets no answer', async t => {
  const w = await way(t, { servers: [url('tls')] }), ask = client(port); await ask('example.com'); for (const c of all) c.destroy(); assert.deepEqual(await ask('example.com'), ['192.0.2.1']);
  silent = true; const late = client(port, { timeout: 1200 })('example.com'); await wait(150); silent = false; w.move('127.0.0.8', plain()); assert.equal(await late, 'ETIMEOUT'); assert.deepEqual(await ask('example.com'), ['192.0.2.1']);
});
test('DNS through the service without encryption, and no offers that would lead around it', async t => {
  await way(t, { servers: ['vpn'] }); const ask = client(port); asked.length = 0; assert.deepEqual(await ask('example.com'), ['192.0.2.1']); assert.equal((await ask('big.test')).length, 60); assert.ok(asked.some(a => a[0] === 'plain-tcp'));
  assert.equal(await ask('_dns.resolver.arpa'), 'ENODATA'); assert.ok(!asked.some(a => /arpa/.test(a[1])));
});

test('Blocklists: every usual format', () => {
  const e = B.entry; for (const l of ['', '# 1.2.3.4', '; x.example', '! Title: x', '[Adblock Plus]', '127.0.0.1 localhost', '0.0.0.0/0', '1.2.3.4/2', '||x.example^$third-party', 'x.example##.ad', '999.1.1.1', '::1 ip6-localhost', 'word']) assert.equal(e(l), null, l);
  assert.deepEqual(e('198.51.100.0/24 ; SBL1'), { ip: '198.51.100.0', bits: 24 }); assert.deepEqual(e('198.51.100.7'), { ip: '198.51.100.7', bits: 32 }); assert.deepEqual(e('2001:db8::/32'), { ip: '2001:db8::', bits: 32 }); assert.deepEqual(e('1.2.3.4,2026-12-01,malware'), { ip: '1.2.3.4', bits: 32 });
  assert.deepEqual(e('Some org:1.0.0.1-1.0.0.6'), { from: 16777217, to: 16777222 }); assert.deepEqual(e('0.0.0.0 Ads.Example # x'), { name: 'ads.example' }); assert.deepEqual(e('||ads.example^'), { name: 'ads.example' }); assert.deepEqual(e('@@||ok.ads.example^'), { allow: 'ok.ads.example' }); assert.deepEqual(e('*.ads.example'), { name: 'ads.example' });
  const s = B.createSet(); for (const l of ['198.51.100.0/24', 'a:1.0.0.1-1.0.0.6', '2001:db8::/32', 'ads.example', '@@||ok.ads.example^']) s.add(e(l), 'L');
  const hit = (...x) => x.map(i => !!s.ip(i)); assert.deepEqual(hit('198.51.100.9', '198.51.101.0', '1.0.0.0', '1.0.0.1', '1.0.0.6', '1.0.0.7', '2001:db8::1', '2001:db9::1'), [true, false, false, true, true, false, true, false]);
  assert.deepEqual(['ads.example', 'x.ads.example', 'ok.ads.example', 'a.ok.ads.example', 'badads.example', 'example'].map(n => !!s.name(n)), [true, true, false, false, false, false]);
});
test('Blocklists: answers that lead to a listed address and listed names are blocked, with a list from the internet', async t => {
  const lists = at('lists'); fs.mkdirSync(lists); body = '# bad\n198.51.100.0/24\n2001:db8::/32\n'; const file = at('dns.json'), state = at('state.json'), p = ++port, q = ++port, put = o => fs.writeFileSync(file, JSON.stringify(o)), view = () => { try { return JSON.parse(fs.readFileSync(state, 'utf8')); } catch { return { ways: {}, block: { lists: {}, recent: [] } }; } };
  const ways = [{ port: p, servers: [url('tls')], from: '', plain: plain(), block: true }, { port: q, servers: ['vpn'], from: '', plain: plain(), block: false }], block = { lists: [{ id: 'a', url: `https://dns.test:${P.web}/moved` }, { id: 'b', url: `https://dns.test:${P.web}/gone` }], own: 'ads.test\n', allow: 'fine.test' };
  ZONE['fine.test'] = [[1, ip('198.51.100.1')]]; ZONE['ads.test'] = [[1, ip('192.0.2.9')]]; put({ ways, main: p, block }); const stop = D.runner(file, state, { dir: lists, ca }); t.after(stop); await until(() => (view().block.lists.a || {}).n === 2);
  const ask = client(p), free = client(q); assert.deepEqual(await ask('example.com'), ['192.0.2.1']); assert.equal(await ask('two.test'), 'ENOTFOUND', 'one of its two addresses is listed'); assert.equal(await ask('six.test', 'AAAA'), 'ENOTFOUND'); assert.equal(await ask('www.ads.test'), 'ENOTFOUND'); assert.deepEqual(await ask('fine.test'), ['198.51.100.1']);
  assert.equal(B.addresses(answer(D.encode('hint.test', 65), 'x')).join(), '198.51.100.9'); assert.equal((await free('two.test')).length, 2, 'a client without blocklists');
  await until(() => view().block.count >= 3); assert.ok(view().block.recent.some(r => r.name === 'two.test' && r.ip === '198.51.100.9' && r.who === '127.0.0.1')); await until(() => /HTTP error 404/.test(view().block.lists.b.error));
  put({ ways, main: p, block: { ...block, lists: [] } }); await until(async () => Array.isArray(await ask('two.test'))); assert.deepEqual(fs.readdirSync(lists), [], 'a deleted list leaves nothing behind');
  put({ ways: [] }); await until(() => !Object.keys(view().ways).length); await wait(50); assert.equal(await client(p, { timeout: 300 })('example.com'), 'ECONNREFUSED');
});
