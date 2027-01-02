'use strict';
const test = require('node:test'), A = require('node:assert'), net = require('net'), fs = require('fs'), path = require('path'), http = require('http'), https = require('https'), crypto = require('crypto');
const L = require('../app/lib'), { createCore, createSocks, hashLogin, runner } = require('../app/socks'), { createHttp } = require('../app/http'), { pacFile, siteOf } = require('../app/pac'), ovpn = require('../app/ovpn'), oidc = require('../app/oidc'), nft = require('./nft'), U = require('./util'), { vault } = require('../app/vault');
const PATIENCE = Number(process.env.PATIENCE) || 1, wait = ms => new Promise(r => setTimeout(r, ms < 300 ? ms : ms * PATIENCE)), listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(s.address().port)));
const OV = `client\ndev tun\nproto udp\nremote us.example.com 1194\nauth-user-pass\ncipher AES-256-GCM\nup /tmp/evil.sh\nplugin /tmp/x.so\nscript-security 3\n<ca>\nCERT\n</ca>\n<connection>\nremote evil 1\n</connection>\n`;

test('VPN files: commands, plugins and file paths are dropped', () => {
  const c = L.parseVpn(U.wg('nl.example.com')); A.deepEqual(c.addresses, ['10.2.0.2/32']); A.equal(c.warnings.length, 1); A.doesNotMatch(L.wgSetconf(c, '203.0.113.9'), /evil|example/);
  A.throws(() => L.parseVpn(U.wg('$(id)')));
  const o = L.parseVpn(OV), s = L.ovpnConf(o, [{ ip: '203.0.113.9', port: 1194, proto: 'udp' }], '/run/a'); A.ok(o.needsAuth); A.doesNotMatch(s, /evil|plugin|script-security 3|example/);
  A.throws(() => L.parseVpn(OV.replace('<ca>\nCERT\n</ca>', 'ca /etc/shadow')), /separate file/);
  for (const bad of ['0.0.0.0/0', '8.8.8.0/24', '10.0.0.0/7', 'x']) A.throws(() => L.cleanLanNets([bad]));
});

const M = n => `02:00:00:00:00:${n}`;
const base = { ip: '192.168.70.60', nets: ['192.168.70.0/24'], socksPort: 1080, vpnDns: '10.2.0.1', endpoints: [{ ip: '203.0.113.9', port: 51820, proto: 'udp' }],
  clients: { ips: ['192.168.70.51'], macs: [M(52)], pairs: [['192.168.70.53', M(53)]], bound: [['192.168.70.53', M(53)]], ownIps: ['192.168.70.51', '192.168.70.53', '192.168.70.54'], ownMacs: [M(52), M(53)] } };
const from = (n, x = {}) => ({ iif: 'eth0', s: `192.168.70.${n}`, mac: M(n), d: '1.1.1.1', proto: 'tcp', dport: 443, ...x });
test('Kill switch: no packet from anyone leaves the LAN port for the internet', () => {
  for (const test of [false, true]) for (const forwards of [[], [{ proto: 'tcp', port: 5000, ip: '192.168.70.51', toPort: 5000 }]]) for (const webOut of [null, { ip: '192.168.70.9', port: 443 }, { ip: '', port: 443 }]) for (const alertTo of [[], ['192.168.70.9', '192.168.70.8']]) {
    const fw = nft.load(L.firewall({ ...base, test, forwards, webOut, alertTo, probe: true, spare: true })); let n = 0;
    for (const d of ['1.1.1.1', '8.8.8.8', '203.0.113.9', '10.2.0.1', '198.51.100.7']) for (const proto of ['tcp', 'udp', 'icmp']) for (const dport of [53, 443, 1194, 51820, 6881]) for (const dir of ['original', 'reply']) for (const state of ['new', 'established', 'related']) for (const dnat of [false, true]) {
      const o = { d, proto, dport, dir, state, dnat };
      for (const c of [51, 52, 53, 54, 99]) { for (const oif of ['eth0', 'vpn1', 'vpn2', 'vpnx']) A.equal(nft.send(fw, from(c, { ...o, oif })), 'blocked'); n++; }
      for (const uid of [0, 'vpngw-socks', 'vpngw-web', 'vpngw-ovpn', 'vpngw-test', 'vpngw-alert', 'vpngw-dns']) if (dir === 'original') for (const oif of ['vpn1', 'vpn2']) A.equal(nft.send(fw, { oif, uid, ...o }), 'blocked', 'the test tunnel and the hot spare are only for the controller');
      for (const uid of [0, 'vpngw-net', 'vpngw-web', 'vpngw-socks', 'vpngw-ovpn', 'vpngw-test', 'vpngw-alert', 'vpngw-dns']) { const r = nft.send(fw, { oif: 'eth0', s: '192.168.70.60', uid, ...o }); n++; if (r !== 'blocked') A.ok(d === '203.0.113.9' && proto === 'udp' && dport === 51820, `${uid} ${JSON.stringify(o)} ${r}`); }
    }
    A.ok(n > 4000); A.equal(nft.send(fw, from(51, { oif: 'eth0', v6: true })), 'blocked');
  }
});
test('Kill switch: asking the home router for its public address opens nothing else', () => {
  const at = '192.168.70.1', off = nft.load(L.firewall(base)), on = nft.load(L.firewall({ ...base, askRouter: at })), q = { oif: 'eth0', uid: 'vpngw-net', s: '192.168.70.60', d: at, proto: 'udp', dport: 5351 };
  A.equal(nft.send(off, q), 'blocked'); A.equal(nft.send(on, q), 'eth0');
  for (const d of [at, '192.168.70.9', '192.168.71.1', '1.1.1.1', '198.51.100.7']) for (const proto of ['udp', 'tcp', 'icmp']) for (const dport of [53, 80, 443, 1900, 5350, 5351]) for (const uid of [0, 'vpngw-net', 'vpngw-web', 'vpngw-socks', 'vpngw-ovpn', 'vpngw-test', 'vpngw-alert', 'vpngw-dns']) for (const oif of ['eth0', 'vpn1', 'vpn2']) {
    const p = { ...q, d, proto, dport, uid, oif }; if (JSON.stringify(p) !== JSON.stringify(q)) A.equal(nft.send(on, p), 'blocked', JSON.stringify(p));
  }
  for (const n of [51, 52, 53, 99]) A.equal(nft.send(on, from(n, { oif: 'eth0', d: '1.1.1.1', proto: 'udp', dport: 5351 })), 'blocked');
});
test('DNS: a client cannot reach a DNS server on another local network, and the proxy cannot reach a VPN server', () => {
  const nets = ['192.168.70.0/24', '192.168.71.0/24'], up = nft.load(L.firewall({ ...base, nets })), down = nft.load(L.firewall({ ...base, nets, vpnDns: '' }));
  for (const fw of [up, down]) for (const proto of ['udp', 'tcp']) for (const dport of [53, 853]) for (const state of ['new', 'established']) A.equal(nft.send(fw, from(51, { d: '192.168.71.5', proto, dport, state, oif: 'eth0' })), 'blocked');
  A.equal(nft.send(up, from(51, { d: '192.168.71.5', oif: 'eth0' })), 'eth0', 'other local traffic still works');
  A.match(L.firewall({ ...base, nets }), /ip daddr \{ 192\.168\.70\.0\/24, 192\.168\.71\.0\/24 \} udp dport 53 dnat ip to 10\.2\.0\.1/);
  const ov = nft.load(L.firewall({ ...base, endpoints: [{ ip: '203.0.113.9', port: 443, proto: 'tcp', by: 'vpngw-ovpn' }] })), go = uid => nft.send(ov, { oif: 'eth0', uid, d: '203.0.113.9', proto: 'tcp', dport: 443 });
  A.equal(go('vpngw-ovpn'), 'eth0'); for (const u of ['vpngw-socks', 'vpngw-net', 'vpngw-web', 0]) A.equal(go(u), 'blocked');
  A.ok(!L.judge([{ t: 1, web: '5.5.5.5', udp: 'answered', dnsFrom: '9.9.9.1' }], { exits: new Set(['5.5.5.5']), homeIp: '9.9.9.1' }).ok, 'home address seen by a DNS server');
});
test('Second block: with the first one removed, the guard still stops and counts everything', () => {
  const fw = nft.load(L.firewall(base).replace('hook forward priority filter; policy drop', 'hook forward priority filter; policy accept')), fx = {};
  A.equal(nft.send(fw, from(51, { oif: 'eth0' }), fx), 'caught'); A.equal(fx.counted, 1);
});
test('Clients: matched by IP, MAC or both; everyone else is blocked and recorded', () => {
  const fw = nft.load(L.firewall(base)), out = (n, x) => nft.send(fw, from(n, { oif: 'vpn0', ...x }));
  A.equal(out(51), 'vpn0'); A.equal(out(51, { mac: M(99) }), 'vpn0'); A.equal(out(52), 'vpn0'); A.equal(out(52, { s: '192.168.70.200' }), 'vpn0'); A.equal(out(53), 'vpn0');
  A.equal(out(53, { mac: M(99) }), 'blocked', 'right IP, wrong MAC'); A.equal(out(53, { s: '192.168.70.200' }), 'blocked', 'right MAC, wrong IP');
  const fx = {}; A.equal(nft.send(fw, from(54, { oif: 'vpn0', state: 'established' }), fx), 'blocked', 'switched off, even mid-connection'); A.ok(fx.seen.has('192.168.70.54'));
  const reply = { iif: 'vpn0', oif: 'eth0', s: '1.1.1.1', d: '192.168.70.51', proto: 'tcp', dir: 'reply', state: 'established' };
  A.equal(nft.send(fw, reply), 'blocked'); A.equal(nft.send(fw, reply, { active: new Set(['192.168.70.51']) }), 'eth0');
});
test('Web page and SSH: open to local devices, never to clients or the VPN side', () => {
  const fw = nft.load(L.firewall({ ...base, test: true })), hit = (p, dport) => nft.run(fw, 'input', { ...p, d: '192.168.70.60', dport });
  for (const port of [22, 80, 443]) {
    A.equal(hit(from(5), port), 'accept');
    for (const c of [51, 52, 53, 54]) for (const state of ['new', 'established']) A.equal(hit(from(c, { state }), port), 'drop');
    A.equal(hit({ iif: 'vpn0', s: '192.168.70.5', proto: 'tcp' }, port), 'drop'); A.equal(hit({ iif: 'vtest0', s: L.TEST.ip, proto: 'tcp' }, port), 'drop');
  }
  A.equal(hit(from(99), 1080), 'accept'); A.equal(hit(from(53, { mac: M(99) }), 1080), 'drop', 'borrowed IP'); A.equal(hit({ iif: 'vpn0', s: '8.8.8.8', proto: 'tcp' }, 1080), 'drop');
});
test('Web service: can only reach the OIDC provider', () => {
  const go = (webOut, p) => nft.send(nft.load(L.firewall({ ...base, webOut })), { uid: 'vpngw-web', s: '192.168.70.60', proto: 'tcp', dport: 443, ...p });
  for (const oif of ['eth0', 'vpn0']) A.equal(go(null, { oif, d: '192.168.70.9' }), 'blocked');
  const lan = { ip: '192.168.70.9', port: 443 }; A.equal(go(lan, { oif: 'eth0', d: '192.168.70.9' }), 'eth0'); A.equal(go(lan, { oif: 'eth0', d: '192.168.70.10' }), 'blocked'); A.equal(go(lan, { oif: 'eth0', d: '192.168.70.9', dport: 22 }), 'blocked'); A.equal(go(lan, { oif: 'vpn0', d: '1.1.1.1' }), 'blocked');
  A.equal(go({ ip: '', port: 443 }, { oif: 'vpn0', d: '1.1.1.1' }), 'vpn0'); A.equal(go({ ip: '', port: 443 }, { oif: 'eth0', d: '1.1.1.1' }), 'blocked');
});
test('Leak judge: spots home, unknown and mid-outage addresses', () => {
  const o = { exits: new Set(['5.5.5.5']), homeIp: '9.9.9.1' }, s = (web, t = 1) => [{ t, web, socks: 'blocked', udp: 'blocked' }];
  A.ok(L.judge(s('5.5.5.5'), o).ok); A.ok(L.judge(s('blocked'), o).ok); A.ok(!L.judge(s('9.9.9.1'), o).ok); A.ok(!L.judge(s('7.7.7.7'), o).ok);
  A.ok(!L.judge(s('5.5.5.5', 15), { ...o, blockedFrom: 10, blockedTo: 20 }).ok); A.ok(!L.judge([], o).ok, 'no data is not a pass');
  const out = { ...o, blockedFrom: 10, blockedTo: 20 }, late = (web, end, udp = 'blocked') => L.judge([{ t: 18, web, socks: web, udp, done: { web: end, socks: end } }], out).ok;
  A.ok(late('5.5.5.5', 22), 'began in the outage, got through over the next VPN'); A.ok(!late('5.5.5.5', 19), 'got through during the outage');
  A.ok(!late('9.9.9.1', 22), 'home address after the outage'); A.ok(!late('7.7.7.7', 22)); A.ok(!late('answered', 22)); A.ok(!late('blocked', 22, 'answered'), 'UDP sent in the outage');
});
test('Leak judge: attempts still in progress stay with their own test', async () => {
  const { recorder } = require('../app/tester'), begun = {}, slow = tag => async () => { begun[tag] = (begun[tag] || 0) + 1; await wait(60); return tag; }, two = async tag => { for (let i = 0; i < 500 && !(begun[tag] >= 2); i++) await wait(5); };
  const a = recorder(slow('a'), 10, 5); await two('a'); const ra = await a.stop(), n = ra.length, b = recorder(slow('b'), 10, 5); await two('b'); const rb = await b.stop();
  A.ok(n >= 2, 'waited for attempts in progress'); A.equal(ra.length, n); A.ok(ra.every(x => x === 'a')); A.ok(rb.length && rb.every(x => x === 'b'));
});

function socksReq(port, dport, user, pass, { payload = 'hi', keep } = {}) {
  return new Promise((ok, no) => {
    const s = net.connect(port, '127.0.0.1'), got = []; s.on('data', d => { got.push(d); if (keep && Buffer.concat(got).length >= 14) ok(s); }); s.on('error', () => {}); s.on('close', () => ok(Buffer.concat(got)));
    const h = Buffer.from('a.test'), p = Buffer.alloc(2); p.writeUInt16BE(dport);
    s.write(Buffer.concat([Buffer.from(user ? [5, 1, 2] : [5, 1, 0]), ...(user ? [Buffer.from([1, user.length]), Buffer.from(user), Buffer.from([pass.length]), Buffer.from(pass)] : []), Buffer.from([5, 1, 0, 3, h.length]), h, p, Buffer.from(keep ? '' : payload)]));
  });
}
const login = (user, pass, x = {}) => ({ user, salt: 's' + user, hash: hashLogin(pass, 's' + user), ...x });
test('SOCKS5: per-client logins, IP binding, private targets refused, removal cuts only that client', async t => {
  const echo = net.createServer(s => { s.on('error', () => {}); s.once('data', d => s.end('echo:' + d)); }), ep = await listen(echo), here = { allowed: () => true, lookup: async () => '127.0.0.1' };
  const s = createSocks({ users: [login('ann', 'secret-a'), login('bob', 'secret-b'), login('cat', 'secret-c', { ip: '192.168.70.7' })] }, here), p = await listen(s); t.after(() => { echo.close(); s.close(); });
  A.match((await socksReq(p, ep, 'ann', 'secret-a')).toString(), /echo:hi$/); A.deepEqual([...await socksReq(p, ep, 'ann', 'secret-b')], [5, 2, 1, 1]); A.deepEqual([...await socksReq(p, ep, 'cat', 'secret-c')], [5, 2, 1, 1], 'wrong IP for this login');
  A.deepEqual([...await socksReq(p, ep)], [5, 255], 'no login, no entry'); A.equal(s.stats().find(c => c.user === 'ann').down, 7);
  const a = await socksReq(p, ep, 'ann', 'secret-a', { keep: true }), b = await socksReq(p, ep, 'bob', 'secret-b', { keep: true }); s.setUsers([login('bob', 'secret-b')]); await wait(60); A.ok(a.destroyed); A.ok(!b.destroyed); b.destroy();
  const safe = createSocks({ open: true }, { lookup: async () => '127.0.0.1' }), q = await listen(safe); A.equal((await socksReq(q, ep))[3], 2); safe.close();
});
// One raw request to the HTTP proxy. Returns all that comes back.
const httpReq = (port, text, { user, pass, more = '', then, keep } = {}) => new Promise((ok, no) => {
  const s = net.connect(port, '127.0.0.1'); let b = ''; s.on('error', no); s.on('data', d => { b += d; if (keep && /\r\n\r\n/.test(b)) { keep = false; if (then) s.write(then); ok(s); } }); s.on('close', () => ok(b));
  s.write(`${text}\r\n${user ? `Proxy-Authorization: Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}\r\n` : ''}${more}\r\n`);
});
test('HTTP proxy: logins, CONNECT, plain requests without traces of the proxy, and a switch per client', async t => {
  const got = [], site = http.createServer((q, r) => { let b = ''; q.on('data', d => { b += d; }); q.on('end', () => { got.push({ from: q.socket.remoteAddress.replace('::ffff:', ''), m: q.method, u: q.url, h: q.headers, b }); if (q.url === '/cut') { r.writeHead(200, { 'Content-Length': 99 }); r.write('half'); return setTimeout(() => r.destroy(), 20); } r.setHeader('Set-Cookie', ['a=1', 'b=2']); if (q.url !== '/in') { r.setHeader('Connection', 'X-Hop'); r.setHeader('X-Hop', '1'); } r.end(`you sent ${b}`); }); });
  const sp = await listen(site), seen = [], here = { allowed: a => a === '127.0.0.1', lookup: async h => { if (h === 'none.test') throw new Error(); return h === 'home.test' ? '192.168.70.1' : '127.0.0.1'; }, seen: (...a) => seen.push(a) };
  const ann = login('ann', 'secret-a'), bob = login('bob', 'secret-b', { http: false }), core = createCore({ users: [ann, bob, login('cat', 'secret-c', { ip: '192.168.70.7' })] }, here), s = createHttp(core), p = await listen(s), A1 = { user: 'ann', pass: 'secret-a' }, end = 'Connection: close\r\n';
  t.after(() => { site.close(); s.close(); site.closeAllConnections(); s.closeAllConnections(); });
  for (const line of [`CONNECT a.test:${sp} HTTP/1.1`, `GET http://a.test:${sp}/ HTTP/1.1\r\nHost: a.test`]) for (const u of [{}, { user: 'ann', pass: 'wrong' }, { user: 'bob', pass: 'secret-b' }, { user: 'cat', pass: 'secret-c' }]) A.match(await httpReq(p, line, { ...u, more: end }), /^HTTP\/1.1 407 .*Proxy-Authenticate: Basic/s);
  A.equal(got.length, 0);
  const tun = await httpReq(p, `CONNECT a.test:${sp} HTTP/1.1`, { ...A1, more: `\r\nGET /in HTTP/1.1\r\nHost: a.test\r\n${end}` }); A.match(tun, /^HTTP\/1.1 200 .*HTTP\/1.1 200 OK.*you sent/s); A.equal(got.pop().u, '/in');
  const plain = await httpReq(p, `GET http://a.test:${sp}/x%20y/../z?q=1#f HTTP/1.1\r\nHost: wrong.test`, { ...A1, more: `Proxy-Connection: keep-alive\r\nX-Mine: 1\r\nX-Secret: 1\r\nConnection: close, x-secret\r\n` }), q = got.pop();
  A.match(plain, /200 OK.*Set-Cookie: a=1\r\nSet-Cookie: b=2.*you sent/s); A.doesNotMatch(plain, /X-Hop/); A.equal(q.u, '/x%20y/../z?q=1'); A.deepEqual(q.h, { host: `a.test:${sp}`, 'x-mine': '1', connection: 'close' }, 'the website learns nothing of the proxy or its password');
  A.match(await httpReq(p, `POST http://a.test:${sp}/ HTTP/1.1\r\nHost: a.test`, { ...A1, more: `${end}Content-Length: 5\r\n\r\nhello` }), /you sent hello/); A.match(await httpReq(p, `POST http://a.test:${sp}/ HTTP/1.1\r\nHost: a.test`, { ...A1, more: `${end}Transfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n0\r\n` }), /you sent abc/); got.length = 0;
  A.doesNotMatch(await httpReq(p, `GET http://a.test:${sp}/cut HTTP/1.1\r\nHost: a.test`, A1), /502/, 'an answer that breaks off ends the connection, so it is not taken for complete'); got.length = 0;
  for (const [host, code] of [['home.test', 403], ['192.168.70.1', 403], ['none.test', 502]]) { A.match(await httpReq(p, `CONNECT ${host}:443 HTTP/1.1`, A1), new RegExp(`^HTTP/1.1 ${code}`)); A.match(await httpReq(p, `GET http://${host}/ HTTP/1.1\r\nHost: x`, { ...A1, more: end }), new RegExp(`^HTTP/1.1 ${code}`)); }
  for (const x of ['CONNECT a.test HTTP/1.1', 'CONNECT a.test:0 HTTP/1.1', 'GET https://a.test/ HTTP/1.1\r\nHost: x', 'GET /status HTTP/1.1\r\nHost: x']) A.match(await httpReq(p, x, { ...A1, more: end }), /^HTTP\/1.1 400/);
  A.match(await httpReq(p, 'GET /proxy.pac HTTP/1.1\r\nHost: x', { more: end }), /^HTTP\/1.1 404/); s.setPac({ mode: 'only', sites: ['example.com'] }); A.match(await httpReq(p, 'GET /proxy.pac HTTP/1.1\r\nHost: x', { more: end }), /200 OK.*x-ns-proxy-autoconfig.*function FindProxyForURL.*PROXY 127\.0\.0\.1:\d+".*$/s, 'without a login');
  A.equal(got.length, 0); const c = core.stats().find(x => x.user === 'ann'); A.ok(c.up > 300 && c.down > 300, `${c.up} ${c.down}`); A.equal(c.active, 0); A.ok(seen.some(x => x[1] === 'ann' && x[2] === 'a.test')); A.ok(!seen.some(x => x[2] === '192.168.70.1'));
  core.setUsers([{ ...ann, via: { from: '', dns: '' } }]); for (const x of ['CONNECT a.test:443 HTTP/1.1', 'GET http://a.test/ HTTP/1.1\r\nHost: x']) A.match(await httpReq(p, x, { ...A1, more: end }), /^HTTP\/1.1 503/, 'none of its VPNs is available');
  core.setUsers([{ ...ann, via: { from: '127.0.0.9', dns: '127.0.0.1' } }]); A.match(await httpReq(p, `GET http://a.test:${sp}/ HTTP/1.1\r\nHost: x`, { ...A1, more: end }), /200 OK/); A.equal(got.pop().from, '127.0.0.9', 'leaves from the address of its own tunnel'); core.setUsers([ann]);
  const held = await httpReq(p, `CONNECT a.test:${sp} HTTP/1.1`, { ...A1, keep: true }); core.setUsers([ann]); await wait(30); A.ok(!held.destroyed); core.setUsers([{ ...ann, http: false }]); await wait(60); A.ok(held.destroyed, 'switching the HTTP proxy off for a client cuts it');
});
test('HTTP proxy: the setup file sends only what it should around the VPN', () => {
  const run = (o, host) => new Function(`${pacFile(o, '192.168.70.60:3128')}; return FindProxyForURL('http://${host}/', '${host}')`)(), P = 'PROXY 192.168.70.60:3128', sites = ['example.com', '203.0.113.7'];
  for (const [host, only, except] of [['example.com', P, 'DIRECT'], ['WWW.Example.com.', P, 'DIRECT'], ['203.0.113.7', P, 'DIRECT'], ['notexample.com', 'DIRECT', P], ['example.com.evil.net', 'DIRECT', P], ['10.evil.net', 'DIRECT', P], ['192.168.evil.net', 'DIRECT', P], ['2606:4700::1111', 'DIRECT', P], ['printer', 'DIRECT', 'DIRECT'], ['nas.local', 'DIRECT', 'DIRECT'], ['192.168.70.1', 'DIRECT', 'DIRECT'], ['172.32.0.1', 'DIRECT', P]]) { A.equal(run({ mode: 'only', sites }, host), only, `only ${host}`); A.equal(run({ mode: 'except', sites }, host), except, `except ${host}`); }
  for (const [x, y] of [['https://www.Example.com:8443/a?b', 'www.example.com'], ['*.example.com', 'example.com'], ['.example.com', 'example.com'], ['1.2.3.4', '1.2.3.4'], ['printer', ''], ['a b.com', ''], ['"];evil()', ''], ['', '']]) A.equal(siteOf(x), y, x);
});
test('HTTP proxy: each client has a switch for each way to connect', async t => {
  const { d, c } = await boot(t); await c.call('login', { password: 'demo-password' }); await add(c, 'nl'); await c.on(); const read = () => JSON.parse(fs.readFileSync(path.join(d, 'socks.json'), 'utf8'));
  const rules = () => { const x = fs.readFileSync(path.join(d, 'calls'), 'utf8'); return nft.load(x.slice(x.lastIndexOf('table inet vpngw {}'))); }, pc = { ip: '192.168.70.53', mac: M(53), user: 'pc', name: 'pc' };
  const made = await c.call('addClient', pc), edit = b => c.call('editClient', { id: made.id, ...pc, ...b }), state = mac => [nft.send(rules(), from(53, { oif: 'vpn0', state: 'established' })), ...[1080, 3128].map(dport => nft.run(rules(), 'input', from(53, { dport, ...(mac ? { mac } : {}) })))], mine = () => read().users.find(u => u.user === 'pc');
  let s = await c.call('status'); A.deepEqual(s.clients[0].ways, ['gateway', 'socks', 'http'], 'every way, unless someone says otherwise'); A.deepEqual(s.settings.http, { enabled: true, port: 3128 }); A.deepEqual(state(), ['vpn0', 'accept', 'accept']); A.deepEqual([read().port, read().http], [1080, { port: 3128, pac: null }]); A.ok(!('socks' in mine()) && !('http' in mine()));
  A.equal((await c.call('forward', { proto: 'tcp', port: 6881, client: made.id })).code, 200); A.match(JSON.stringify(rules()), /dport 6881/);
  A.equal((await edit({ ways: ['http'] })).code, 200); A.deepEqual(state(), ['blocked', 'accept', 'accept']); A.equal(mine().socks, false); A.ok(!('http' in mine())); A.doesNotMatch(JSON.stringify(rules()), /dport 6881/); A.deepEqual(state(M(99)).slice(1), ['drop', 'drop'], 'nobody else can borrow its address for the proxies');
  A.equal((await edit({ name: 'pc2' })).code, 200); A.deepEqual((await c.call('status')).clients[0].ways, ['http'], 'left out means unchanged'); const file = JSON.parse((await c.call('export', { password: 'demo-password' })).text);
  A.equal((await edit({ ways: ['gateway'] })).code, 200); A.equal(mine(), undefined, 'no login for either proxy'); A.equal(state()[0], 'vpn0'); for (const ways of [[], ['x'], 'http']) A.equal((await edit({ ways })).field, 'ways');
  A.equal((await c.call('import', { data: file })).code, 200); s = await c.on(); A.deepEqual(s.clients[0].ways, ['http'], 'part of an export');
  const set = b => c.call('settings', { ...s.settings, ...b }); for (const [field, b] of [['httpPort', { http: { enabled: true, port: 1080 } }], ['httpPort', { http: { enabled: true, port: 80 } }], ['pacSites', { pac: { enabled: true, mode: 'only', sites: [] } }], ['pacSites', { pac: { enabled: true, mode: 'only', sites: ['not a site'] } }], ['pacMode', { pac: { enabled: true, mode: 'x', sites: [] } }]]) A.equal((await set(b)).field, field);
  A.equal((await set({ socks: { enabled: false, port: 1080 }, pac: { enabled: true, mode: 'only', sites: ['https://Example.com/a', 'example.com'] } })).code, 200); A.deepEqual([read().port, read().http.pac], [0, { mode: 'only', sites: ['example.com'] }]); A.deepEqual(state(), ['blocked', 'drop', 'accept']);
  A.equal((await c.call('test', { which: ['none'] })).code, 200); A.equal((await set({ http: { enabled: false, port: 3128 }, socks: { enabled: false, port: 1080 } })).code, 200); A.ok(!fs.existsSync(path.join(d, 'socks.json'))); noLeaks(d);
});
test('SOCKS5 service: follows its settings file', async () => {
  const d = U.temp(), f = path.join(d, 's.json'), port = 21000 + Math.floor(Math.random() * 9000), stop = runner(f, path.join(d, 'st.json')), up = (at = port) => new Promise(r => { const s = net.connect(at, '127.0.0.1', () => { s.destroy(); r(true); }); s.on('error', () => r(false)); });
  A.equal(await up(), false); fs.writeFileSync(f, JSON.stringify({ port, host: '127.0.0.1', dns: '1.1.1.1', users: [] })); await wait(1300); A.equal(await up(), true);
  const held = net.createServer().listen(port + 1, '127.0.0.1'); fs.writeFileSync(f, JSON.stringify({ port, http: { port: port + 1 }, host: '127.0.0.1', dns: '1.1.1.1', users: [] })); await wait(1300); A.equal(await up(), true, 'one port that is taken does not stop the other proxy'); held.close(); await wait(2300); A.match(await httpReq(port + 1, 'GET / HTTP/1.1\r\nHost: x', { more: 'Connection: close\r\n' }), /^HTTP\/1.1 400/); fs.rmSync(f); await wait(1300); A.equal(await up(), false); await stop();
});
test('OpenVPN runner: starts, reports DNS, reports bad passwords, stops', async () => {
  const d = U.temp(), conf = path.join(d, 'o.conf'), st = path.join(d, 'o.json'), fake = path.join(d, 'fake.js'), read = () => JSON.parse(fs.readFileSync(st, 'utf8'));
  fs.writeFileSync(fake, `const t=require('fs').readFileSync(process.argv[3],'utf8');if(/bad/.test(t)){console.log('AUTH: Received control message: AUTH_FAILED');process.exit(1)}console.log("PUSH: Received control message: 'PUSH_REPLY,dhcp-option DNS 10.8.0.1,route-gateway 10.8.0.9,ping 5'");console.log('Initialization Sequence Completed');setInterval(()=>{},1000)`);
  const stop = ovpn.runner(conf, st, process.execPath, [fake]); fs.writeFileSync(conf, '# id aa1\n'); await wait(1200); A.deepEqual(read(), { id: 'aa1', state: 'up', dns: '10.8.0.1', gateway: '10.8.0.9' });
  fs.writeFileSync(conf, '# id aa2\nbad'); await wait(1400); A.equal(read().state, 'exited'); A.match(read().error, /password/); fs.rmSync(conf); await wait(900); A.equal(read().state, 'off'); await stop();
});

const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }), J = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const sign = (c, h = { alg: 'RS256', kid: 'k' }) => { const m = `${J(h)}.${J(c)}`; return `${m}.${crypto.sign('sha256', Buffer.from(m), rsa.privateKey).toString('base64url')}`; };
const jwks = { keys: [{ ...rsa.publicKey.export({ format: 'jwk' }), kid: 'k', use: 'sig', alg: 'RS256' }] };
test('OIDC tokens: forged, expired, replayed or misdirected ones are refused', () => {
  const now = 1e9, o = { issuer: 'https://i', clientId: 'app', nonce: 'n', now }, c = { iss: 'https://i', aud: 'app', sub: 'u', nonce: 'n', exp: now + 60 };
  A.equal(oidc.verify(sign(c), jwks, o).sub, 'u');
  for (const bad of [{ aud: 'x' }, { iss: 'https://e' }, { exp: now - 999 }, { nonce: 'z' }, { sub: '' }, { aud: ['app', 'x'] }]) A.throws(() => oidc.verify(sign({ ...c, ...bad }), jwks, o), JSON.stringify(bad));
  A.throws(() => oidc.verify(`${J({ alg: 'none' })}.${J(c)}.`, jwks, o)); A.throws(() => oidc.verify(sign(c, { alg: 'HS256', kid: 'k' }), jwks, o)); const g = sign(c).split('.'); A.throws(() => oidc.verify(`${g[0]}.${J({ ...c, sub: 'admin' })}.${g[2]}`, jwks, o));
  const cfg = { users: ['jo', 'jo@x.org'], groups: ['admins'] }; A.ok(oidc.allowed(cfg, { preferred_username: 'Jo' })); A.ok(oidc.allowed(cfg, { groups: ['admins'] })); A.ok(!oidc.allowed(cfg, { email: 'jo@x.org' }), 'unverified email'); A.ok(!oidc.allowed(cfg, { preferred_username: 'eve', groups: ['users'] }));
});

function client(port) {
  const jar = {}; const req = (method, url, body, type = 'application/json') => new Promise((ok, no) => { const q = https.request({ host: '127.0.0.1', port, path: url, method, rejectUnauthorized: false, headers: { 'content-type': type, cookie: Object.entries(jar).map(x => x.join('=')).join('; ') } }, r => { let s = ''; r.on('data', x => { s += x; }); r.on('end', () => { for (const c of r.headers['set-cookie'] || []) { const [k, v] = c.split(';')[0].split('='); jar[k] = v; } let j = {}; try { j = JSON.parse(s); } catch { /* html */ } ok({ code: r.statusCode, headers: r.headers, text: s, ...j }); }); }); q.on('error', no); q.end(body); });
  const call = (n, b = {}, type) => req('POST', '/api/' + n, JSON.stringify(b), type);
  const until = async (f, what) => { for (const end = Date.now() + 30000 * PATIENCE; Date.now() < end;) { const s = await call('status').catch(() => ({})); if (s.code === 200 && f(s)) return s; await wait(50); } A.fail('never happened: ' + what + ' ' + JSON.stringify(await call('status')).slice(0, 1500)); };
  return { jar, req, call, until, on: () => until(s => s.state === 'connected' && !s.busy, 'connected'), tests: async which => { const r = await call('test', { which }); A.equal(r.code, 200, r.text); const s = await until(x => !x.tests.running && !x.busy, 'tests finish'); return s.tests.list; } };
}
async function boot(t, before = () => {}, env = {}) {
  const d = U.temp(); before(d); const port = await U.ports(), ps = U.start(d, port, env); const c = client(port); let broken = false; // on purpose, by a test that wants to see leaks
  t.after(async () => { // what run.sh shows of a test that failed. A leak counts, whatever a second try says
    const has = f => fs.existsSync(path.join(d, f)) ? fs.readFileSync(path.join(d, f), 'utf8') : ''; if (!broken && has('LEAKS')) console.log(`LEAK: ${has('LEAKS').slice(0, 3000)}`);
    if (t.passed === false) { const s = await c.call('status').catch(e => ({ error: e.message })); console.log(`---- the gateway when it failed\n${JSON.stringify({ ...s, text: undefined, headers: undefined }, null, 1).slice(0, 12000)}\n---- its log\n${fs.existsSync(path.join(d, 'log')) ? fs.readdirSync(path.join(d, 'log')).map(f => has(`log/${f}`).split('\n').slice(-120).join('\n')).join('\n') : 'none'}\n---- the last commands it ran\n${has('calls').slice(-15000)}`); }
    ps.forEach(p => p.kill());
  });
  for (let i = 0; i < 100 * PATIENCE; i++) { if (await c.call('methods').then(() => 1, () => 0) && await U.controllerUp(d)) break; await wait(100); }
  const flag = (n, on = true) => { if (/^(weak|not-isolated)/.test(n)) broken = true; return on ? fs.writeFileSync(path.join(d, n), '') : fs.rmSync(path.join(d, n)); }; return { d, port, c, flag, ps };
}
const add = async (c, ...hosts) => { for (const h of hosts) A.equal((await c.call('addProfile', { name: h, text: U.wg(h + '.example.com') })).code, 200); };
test('Gateway: sign-in, clients, lock-out warning, failover, disconnect', async t => {
  const { d, c, flag } = await boot(t);
  A.equal((await c.call('status')).code, 401); A.equal((await c.call('login', { password: 'no' })).code, 401); A.equal((await c.call('login', { password: 'demo-password' })).code, 200); A.equal((await c.call('status', {}, 'text/plain')).code, 404); A.equal((await c.call('constructor')).code, 404); A.equal((await c.call('webAccess', { on: true })).code, 404);
  await add(c, 'nl', 'ch', 'us'); let s = await c.on(); A.equal(s.publicIp, '198.51.100.24'); A.ok(!JSON.stringify(s).includes(U.K), 'keys never reach the browser');
  // unknown device -> client with its IP, MAC and a generated login
  s = await c.until(x => x.unknown.some(u => u.ip === '192.168.70.77'), 'unknown device'); A.equal(s.unknown.find(u => u.ip === '192.168.70.77').mac, M(77)); const r = await c.call('approve', { ip: '192.168.70.77', name: 'TV' }); A.equal(r.code, 200); A.ok(r.login.pass.length >= 20);
  s = await c.until(x => x.clients.length === 1, 'client'); const tv = s.clients[0]; A.deepEqual([tv.ip, tv.mac, tv.user], ['192.168.70.77', M(77), r.login.user]); A.ok(!JSON.stringify(s).includes(r.login.pass));
  A.equal((await c.call('approve', { ip: '192.168.70.123' })).code, 400);
  const rules = () => { const x = fs.readFileSync(path.join(d, 'calls'), 'utf8'); return nft.load(x.slice(x.lastIndexOf('table inet vpngw {}'))); }, users = () => JSON.parse(fs.readFileSync(path.join(d, 'socks.json'), 'utf8')).users.map(u => u.user), tvOut = () => nft.send(rules(), from(77, { oif: 'vpn0' }));
  A.equal(tvOut(), 'vpn0'); A.ok(users().includes(tv.user)); A.equal((await c.call('enableClient', { id: tv.id, on: false })).code, 200); A.equal(tvOut(), 'blocked'); A.ok(!users().includes(tv.user), 'one switch covers both'); A.equal(nft.run(rules(), 'input', from(77, { dport: 443 })), 'drop', 'still no web page when off');
  A.equal((await c.call('addClient', { name: 'x', mac: '02:00:00:00:00:01' })).code, 400, 'router MAC'); A.equal((await c.call('addClient', { name: 'x', ip: '192.168.70.77' })).code, 400, 'duplicate'); A.equal((await c.call('addClient', { name: 'x', ip: '8.8.8.8' })).code, 400);
  const made = await c.call('addClient', { name: 'Proxy only' }); A.equal(made.code, 200); A.equal((await c.call('status')).clients.find(x => x.id === made.id).user, made.login.user, 'the page shows how to connect this one'); A.equal((await c.call('settings', { lanNets: ['127.0.0.0/8'], socks: { port: 1080 } })).code, 400);
  // failover: down the list, then around
  flag('dead-203.0.113.9'); s = await c.until(x => x.publicIp === '198.51.100.88', 'failover to second'); flag('dead-203.0.113.10'); await c.until(x => x.publicIp === '198.51.100.140', 'failover to third'); flag('dead-203.0.113.11'); s = await c.until(x => x.state === 'down', 'all down'); flag('dead-203.0.113.10', false); await c.until(x => x.publicIp === '198.51.100.88', 'recovery by itself');
  A.equal((await c.call('disconnect')).code, 200); await c.until(x => x.state === 'stopped' && !x.busy, 'stopped'); A.equal(nft.send(rules(), { oif: 'eth0', uid: 'vpngw-net', d: '203.0.113.9', proto: 'udp', dport: 51820 }), 'blocked');
  const log = fs.readFileSync(path.join(d, 'calls'), 'utf8'); A.ok(log.indexOf('nft -f -') < log.indexOf('ip link add vpn0')); A.doesNotMatch(log, /evil/); A.ok(!fs.existsSync(path.join(d, 'wg.conf')));
});
test('Leak tests: pass when the firewall is sound, and catch it when it is deliberately broken', async t => {
  const { c, flag } = await boot(t); await c.call('login', { password: 'demo-password' }); A.equal((await c.call('settings', SET)).code, 200); // without automatic leak checks, or one takes a turn in between
  let r = await c.tests(['none']); A.ok(r[0].ok, JSON.stringify(r)); await add(c, 'nl', 'ch', 'us'); await c.on();
  r = await c.tests(['current', 'drop', 'switching', 'none']); A.deepEqual(r.map(x => x.ok), [true, true, true, true], JSON.stringify(r, null, 1)); await c.on();
  flag('dead-203.0.113.10'); r = await c.tests(['switching']); A.ok(!r[0].ok); A.ok(r[0].checks[0].ok, 'a broken VPN is reported, but is not called a leak'); flag('dead-203.0.113.10', false); await c.on();
  flag('weak-main'); r = await c.tests(['drop']); A.ok(r[0].checks[0].ok, 'the backup block held'); A.ok(!r[0].checks.find(x => /Backup/.test(x.name)).ok, 'and said so'); flag('weak-main', false); await c.on();
  flag('weak-both'); for (const k of ['drop', 'none']) { r = await c.tests([k]); A.ok(!r[0].checks[0].ok, JSON.stringify(r)); A.match(r[0].checks[0].detail, /192\.0\.2\.77/); await c.on(); } flag('weak-both', false);
  flag('not-isolated'); r = await c.tests(['current']); A.ok(!r[0].ok && r[0].checks[0].skipped);
  flag('not-isolated', false); flag('no-link'); r = await c.tests(['current']); A.ok(!r[0].ok && r[0].checks[0].skipped && /no link/.test(r[0].checks[0].detail)); flag('no-link', false);
});
test('OIDC: full sign-in against a test provider, and refusals', async t => {
  const { d, port, c } = await boot(t), codes = {}; let who = { preferred_username: 'jo' }, iss;
  const idp = https.createServer({ key: fs.readFileSync(path.join(d, 'key.pem')), cert: fs.readFileSync(path.join(d, 'cert.pem')) }, (q, s) => { let b = ''; q.on('data', x => { b += x; }); q.on('end', () => {
    const out = (o, n = 200) => { s.writeHead(n, { 'content-type': 'application/json' }); s.end(JSON.stringify(o)); }, f = new URLSearchParams(b);
    if (q.url.includes('openid-configuration')) return out({ issuer: iss, authorization_endpoint: iss + '/auth', token_endpoint: iss + '/token', jwks_uri: iss + '/jwks', userinfo_endpoint: iss + '/me' });
    if (q.url === '/jwks') return out(jwks); if (q.url === '/me') return out({ sub: 'u1', ...who });
    const k = codes[f.get('code')]; if (!k || f.get('client_secret') !== 'shh' || crypto.createHash('sha256').update(f.get('code_verifier')).digest('base64url') !== k.challenge) return out({ error: 'invalid_grant' }, 400);
    out({ access_token: 'at', id_token: sign({ iss, aud: 'app', sub: 'u1', nonce: k.nonce, exp: Date.now() / 1000 + 60 }) }); }); });
  const ip = await listen(idp); t.after(() => idp.close()); iss = `https://auth.test:${ip}`;
  await c.call('login', { password: 'demo-password' }); const ok = { enabled: true, issuer: iss, clientId: 'app', secret: 'shh', baseUrl: `https://localhost:${port}`, users: ['jo'], groups: [], ca: fs.readFileSync(path.join(d, 'cert.pem'), 'utf8') };
  A.equal((await c.call('oidcSave', { ...ok, users: [] })).code, 400, 'must name someone'); A.equal((await c.call('oidcSave', { ...ok, ip: '8.8.8.8' })).code, 400, 'local IP only');
  // The provider here is on 127.0.0.1, which the controller rightly refuses, so write that one setting directly.
  A.equal((await c.call('oidcSave', { ...ok, ip: '127.0.0.1' })).code, 400); fs.writeFileSync(path.join(d, 'oidc.json'), JSON.stringify({ ...ok, ip: '127.0.0.1' }));
  A.ok(!(await c.call('oidc')).text.includes('shh')); const signIn = async (b, change = x => x) => { const a = await b.req('GET', '/oidc/start'), u = new URL(a.headers.location); codes.c1 = { challenge: u.searchParams.get('code_challenge'), nonce: u.searchParams.get('nonce') }; return b.req('GET', change(`/oidc/callback?code=c1&state=${u.searchParams.get('state')}`)); };
  const b = client(port); A.equal((await b.call('methods')).oidc, true); const r = await signIn(b); A.equal(r.code, 302, r.text); A.equal((await b.call('status')).code, 200);
  const e = client(port); who = { preferred_username: 'eve<b>' }; const no = await signIn(e); A.equal(no.code, 403); A.ok(!no.text.includes('<b>')); A.equal((await e.call('status')).code, 401); who = { preferred_username: 'jo' };
  const x = client(port); A.equal((await signIn(x, u => u + 'z')).code, 403, 'wrong state'); const victim = client(port); const a = await x.req('GET', '/oidc/start'); A.equal((await victim.req('GET', `/oidc/callback?code=c1&state=${new URL(a.headers.location).searchParams.get('state')}`)).code, 403, 'state from another browser');
  await c.call('oidcSave', { enabled: false }); A.equal((await b.call('status')).code, 401, 'turning it off ends those sessions'); A.equal((await c.call('status')).code, 200);
  // Only OIDC. Passwords come back with the command, and by themselves whenever the settings are not the ones that worked.
  const file = path.join(d, 'password-off'), put = (o = {}) => fs.writeFileSync(path.join(d, 'oidc.json'), JSON.stringify({ ...ok, ip: '127.0.0.1', ...o })), login = async () => (await client(port).call('login', { password: 'demo-password' })).code;
  A.equal((await b.call('passwordSignIn', { on: false })).code, 401); put(); A.match((await c.call('passwordSignIn', { on: false })).error, /First sign in/); A.equal(await login(), 200);
  await signIn(b); A.equal((await b.call('passwordSignIn', {})).code, 400); const off = () => b.call('passwordSignIn', { on: false }), pw = async () => (await e.call('methods')).password; let o = await off(); A.equal(o.code, 200, o.text);
  A.equal(await login(), 403); A.equal(await pw(), false); A.equal((await c.call('status')).code, 401, 'ends password sessions'); A.equal((await b.call('status')).code, 200); A.equal((await signIn(client(port))).code, 302);
  for (const [what, change] of Object.entries({ changed: () => put({ clientId: 'other' }), 'turned off': () => put({ enabled: false }), 'not there': () => fs.rmSync(path.join(d, 'oidc.json')), 'without its key': () => put({ secret: 'enc:1:AAAA' }) })) { change(); A.equal(await login(), 200, 'OIDC ' + what); put(); }
  A.equal(await login(), 403); A.equal((await b.call('passwordSignIn', { on: true })).code, 200); A.equal(await login(), 200); await off();
  if (process.platform !== 'win32') { // the real command, with this test's folder
    const s = fs.readFileSync(path.join(__dirname, '../setup.sh'), 'utf8').split("cat > /usr/local/sbin/cmdvpn <<'C'\n")[1].split('\nC\n')[0].replaceAll('/etc/vpngw-web', d).replace('"$(id -u)" = 0', '0 = 0');
    const cmd = (...a) => require('child_process').spawnSync('bash', ['-c', s, 'cmdvpn', ...a], { encoding: 'utf8' }), run = (...a) => { const r = cmd(...a); A.equal(r.status, 0, r.stderr); return r.stdout; };
    A.match(run('help'), /usage: cmdvpn/); A.equal(cmd('passwort').status, 2); for (const x of ['nett', '-f', 'net web', '']) A.match(cmd('logs', x).stderr, /no service called/); A.match(cmd('restart', 'net', 'x').stderr, /no service called "x"/);
    A.equal(await login(), 403); A.match(run('password-on'), /is on again/); A.equal(await login(), 200); A.match(run('password-on'), /already on/); await off();
  }
  await b.call('oidcSave', { enabled: false }); A.ok(!fs.existsSync(file), 'turning OIDC off forgets it'); A.equal(await login(), 200); put(); A.equal(await login(), 200, 'and turning it on again does not bring it back');
  await signIn(b); idp.close(); idp.closeAllConnections(); A.equal((await off()).code, 400, 'not while the provider is down'); A.equal(await login(), 200);
});
const noLeaks = d => { A.ok(fs.statSync(path.join(d, 'audits')).size > 20, 'leaks were looked for'); A.ok(!fs.existsSync(path.join(d, 'LEAKS')), fs.existsSync(path.join(d, 'LEAKS')) && `LEAK: ${fs.readFileSync(path.join(d, 'LEAKS'), 'utf8').slice(0, 600)}`); };
const SET = { lanNets: ['192.168.71.0/24'], dns: '', bootstrapDns: [], homeIp: '', socks: { enabled: true, port: 1080 }, leakEvery: 0, leakWatch: 0, failback: { mode: 'off' }, order: 'mine', spare: false, speed: { mode: 'off', every: 6, slower: 50, delay: 1 } };
const get = (port, url) => new Promise((ok, no) => require('http').get({ host: '127.0.0.1', port, path: url }, r => { let b = ''; r.on('data', x => { b += x; }); r.on('end', () => ok({ code: r.statusCode, body: b })); }).on('error', no));
test('Speed: tests every VPN beside the one in use, waits, retests, then switches, with nothing leaking', async t => {
  const { d, c, flag } = await boot(t); await c.call('login', { password: 'demo-password' }); A.equal((await c.call('settings', { ...SET, order: 'best' })).code, 200); A.equal((await c.call('addClient', { name: 'qb', ip: '192.168.70.51' })).code, 200); A.equal((await c.call('speedNow')).code, 400, 'needs a VPN');
  await add(c, 'nl', 'ch', 'us'); await c.on(); const round = async () => { const n = JSON.parse((await c.call('history')).text).speeds.length; A.equal((await c.call('speedNow')).code, 200); return c.until(s => !s.speed.running && s.profiles.every(p => p.speed) && s.histAt && JSON.parse(s.text).profiles.length && true, 'speed test').then(async s => { for (let i = 0; i < 100 && JSON.parse((await c.call('history')).text).speeds.length < n + 3; i++) await wait(30); return c.call('status'); }); };
  let s = await round(); A.deepEqual(s.profiles.map(p => p.speed.mbps), [94, 94, 94]); A.equal(s.publicIp, '198.51.100.24', 'clients stayed where they were'); A.equal(s.speed.pending, null);
  flag('slow-203.0.113.9'); s = await round(); A.equal(s.profiles[0].speed.mbps, 9); A.ok(s.speed.pending); A.equal(s.publicIp, '198.51.100.24', 'not before the delay');
  flag('slow-203.0.113.9', false); s = await c.until(x => !x.speed.pending && !x.speed.running, 'retest'); A.equal(s.publicIp, '198.51.100.24', 'recovered during the delay, so it stays');
  flag('slow-203.0.113.9'); flag('dead-203.0.113.10'); s = await round(); A.ok(s.profiles[1].speed.error); A.equal(s.speed.pending.name, 'us', 'never picks one that does not work'); s = await c.until(x => x.publicIp === '198.51.100.140', 'switch to the faster VPN'); await c.on();
  // drop the VPN and reconfigure while another is being tested
  for (let i = 0; i < 4; i++) { await c.call('speedNow'); await wait(i * 12); await c.call('use', { id: s.profiles[i % 2 ? 2 : 0].id }); await c.on(); }
  await c.call('speedNow'); await c.call('disconnect'); await c.until(x => x.state === 'stopped' && !x.busy && !x.speed.running, 'stopped');
  const log = fs.readFileSync(path.join(d, 'calls'), 'utf8'); A.ok(log.split('link add vpn1').length > 4); A.equal(log.split('link add vpn1').length, log.split('link del vpn1').length, 'every test tunnel is removed'); A.ok(log.indexOf('lookups cancelled') < log.indexOf('ip link del vpn0')); A.ok(!fs.existsSync(path.join(d, 'wg-test.conf')));
  A.equal((await c.call('settings', { ...SET, dns: '192.168.71.5' })).code, 400, 'local DNS server refused'); noLeaks(d);
});
test('Ping: what is pinged, what an answer means, and what VPNs are compared by', () => {
  const R = require('../app/reach'), d = U.temp(), f = path.join(d, 'p.json'), bad = (field, m) => Object.assign(new Error(m), { field });
  A.deepEqual(R.targets({ gateway: '10.8.0.1', dns: ['10.8.0.1', '', '9.9.9.9', '10.64.0.1'], endpoints: [{ ip: '203.0.113.9' }, { ip: '203.0.113.9' }] }), ['10.8.0.1', '10.64.0.1', '203.0.113.9'], 'a public DNS server is not the VPN server');
  const no = [null, null], all = { '10.8.0.1': no, '203.0.113.9': [20, 24, null, 22], '1.1.1.1': [9, 9], '9.9.9.9': [7, 7] };
  A.deepEqual(R.result(all, ['10.8.0.1', '203.0.113.9']), { ms: 22, jitter: 3, loss: 25, to: 'server', ip: '203.0.113.9' }); A.deepEqual(R.result({ ...all, '203.0.113.9': no }, ['10.8.0.1', '203.0.113.9']), { ms: 7, jitter: 0, loss: 0, to: 'internet', ip: '9.9.9.9' });
  A.deepEqual(R.result({ '10.8.0.1': no, '1.1.1.1': no }, ['10.8.0.1']), R.FAILED);
  let p = R.createPings(f, fs.writeFileSync); const put = (...l) => { p.forget('a'); l.forEach((ms, i) => p.add('a', { ...R.FAILED, ...(ms === null ? {} : ms === 'skip' ? { skipped: true } : { ms, loss: 0, to: 'server' }) }, Date.now() - 1000 + i)); return p.of('a') && p.of('a').ms; };
  A.equal(p.of('a'), null); A.equal(put(20, 20, 900), 20, 'one bad moment'); A.equal(put(20, 20, null), 20); A.equal(put(20, null, null), null, 'it stopped answering'); A.equal(put(null), null); A.equal(put(20, 'skip', 'skip', 'skip'), 20);
  p.add('old', { ms: 5, loss: 0, to: 'server' }, Date.now() - 8 * 864e5); A.equal(p.of('old'), null, 'too long ago'); p.flush(); p = R.createPings(f, fs.writeFileSync); A.equal(p.of('a').ms, 20, 'kept'); p.keepOnly(['old']); A.equal(p.last('a'), null);
  const q = (name, x = {}) => R.question({ name, ...x }, bad, ip => ip.startsWith('192.168.')); A.deepEqual(q(' example.com. '), { name: 'example.com', type: 'A', server: '' }); A.deepEqual(q('1.2.3.4', { type: 'MX' }), { name: '4.3.2.1.in-addr.arpa', type: 'PTR', server: '' });
  A.equal(q('_dmarc.example.com', { type: 'TXT' }).name, '_dmarc.example.com'); A.equal(q('münchen.example').name, 'xn--mnchen-3ya.example');
  for (const x of ['', 'a b', 'a..b', 'a/b', '::1', `${'a'.repeat(64)}.com`, 'a\n.com', { x: 1 }, 5]) A.throws(() => q(x), e => e.field === 'name', JSON.stringify(x));
  A.throws(() => q('a.com', { type: 'ANY' }), e => e.field === 'type'); for (const server of ['dns.google', '192.168.1.1', '::1', '1.1.1.1 ; x']) A.throws(() => q('a.com', { server }), e => e.field === 'server', server);
});
test('Ping and DNS lookups: through the chosen tunnel, in use, spare or beside, and nothing leaks', async t => {
  const { d, c, flag } = await boot(t); await c.call('login', { password: 'demo-password' }); await c.call('settings', { ...SET, ping: { every: 0, others: 0 } }); await add(c, 'nl', 'ch', 'us'); await c.call('addClient', { name: 'pc', ip: '192.168.70.51' });
  const calls = () => fs.readFileSync(path.join(d, 'calls'), 'utf8'), idle = what => c.until(s => !s.ping.running && !s.busy, what), probes = () => calls().split('\n').filter(l => l.startsWith('probe ')); let s = await c.on(); const [nl, ch, us] = s.profiles.map(p => p.id);
  const ping = async b => { const n = Object.fromEntries((await c.call('status')).profiles.map(p => [p.id, p.ping.last && p.ping.last.t])); const r = await c.call('pingNow', b); A.equal(r.code, 200, r.text); return c.until(x => !x.ping.running && !x.busy && x.profiles.every(p => b && b.id && p.id !== b.id || p.ping.last && p.ping.last.t !== n[p.id]), 'ping'); };
  flag('noping-203.0.113.10'); flag('slow-203.0.113.11'); s = await ping(); A.deepEqual(s.profiles.map(p => [p.ping.now.ms, p.ping.now.to, p.ping.now.loss, p.ping.last.ip]), [[21, 'server', 0, '10.2.0.1'], [31, 'internet', 0, '1.1.1.1'], [200.5, 'server', 20, '10.2.0.1']]);
  A.equal(s.publicIp, NL, 'clients stayed where they were'); A.deepEqual([...new Set(probes().map(l => l.split(' ')[1]))], ['vpn0', 'vpn1']); A.match(probes()[0], /^probe vpn0 10\.2\.0\.1,203\.0\.113\.9,1\.1\.1\.1,9\.9\.9\.9$/);
  // one address through one VPN
  { const kept = (await c.call('status')).profiles.map(p => p.ping.last.t), to = async b => { const x = await c.call('pingTo', b); return x.code === 200 ? JSON.parse(x.text) : x; };
    let x = await to({ name: '9.9.9.9' }); A.deepEqual([x.vpn, x.name, x.ip, x.ms, x.loss], ['nl', '9.9.9.9', '9.9.9.9', 31, 0]); A.equal(probes().at(-1), 'probe vpn0 9.9.9.9');
    x = await to({ id: ch, name: 'example.com' }); A.deepEqual([x.vpn, x.name, x.ip], ['ch', 'example.com', CH]); A.deepEqual(probes().slice(-2).map(l => l.split(' ')[1]), ['vpn1', 'vpn1'], 'the name too'); await idle('its tunnel to go');
    for (const name of ['192.168.70.1', '127.0.0.1', '224.0.0.1', 'a b', '1.2.3', '::1', '-c 5;x']) A.equal((await to({ name })).field, 'name', name); A.equal((await to({ name: 'no.example.com' })).field, 'name');
    A.deepEqual((await c.call('status')).profiles.map(p => p.ping.last.t), kept, 'only pings of VPN servers are kept'); x = await to({ name: '' }); A.deepEqual([x.vpn, x.name, x.ip], ['nl', '', '10.2.0.1']); }
  // lookups
  const look = b => c.call('lookup', { name: 'example.com', ...b }); let r = JSON.parse((await look()).text); A.deepEqual([r.vpn, r.server, r.status, r.answers[0].value], ['nl', '10.2.0.1', 'NOERROR', NL]);
  r = JSON.parse((await look({ id: ch, server: '9.9.9.9', type: 'TXT' })).text); A.deepEqual([r.vpn, r.server, r.type, r.answers[0].value], ['ch', '9.9.9.9', 'TXT', CH], 'from the other VPN'); A.match(probes().at(-1), /^probe vpn1 9\.9\.9\.9/); await idle('the lookup tunnel to go'); A.equal(JSON.parse((await look({ name: 'no.example.com' })).text).status, 'NXDOMAIN');
  A.equal((await look({ server: '192.168.71.5' })).field, 'server'); A.equal((await look({ name: '$(id)' })).field, 'name'); A.equal((await look({ id: 'nope' })).code, 400); A.ok(!calls().includes('link add vpn2')); A.ok(!(await c.call('status')).text.includes('no.example.com'), 'not logged');
  // one that is switched off or fails
  await c.call('enableProfile', { id: us, on: false }); flag('slow-203.0.113.11', false); s = await ping({ id: us }); A.equal(s.profiles[2].ping.last.ms, 21); flag('dead-203.0.113.11'); s = await ping({ id: us }); A.match(s.profiles[2].ping.last.error, /No traffic/); A.ok(s.profiles[2].ping.now); s = await ping({ id: us }); A.equal(s.profiles[2].ping.now, null); A.equal((await look({ id: us })).code, 400);
  // the hot spare is used as it is
  flag('dead-203.0.113.11', false); await c.call('settings', { ...SET, spare: true, ping: { every: 0, others: 0 } }); await c.until(x => x.spare && x.spare.state === 'ready' && !x.busy, 'spare'); await ping({ id: ch }); A.match(probes().at(-1), /^probe vpn2 /); A.equal(JSON.parse((await look({ id: ch })).text).answers[0].value, CH); A.match(probes().at(-1), /^probe vpn2 /);
  // by itself: those that are connected, and then the rest
  await c.call('enableProfile', { id: us, on: true }); const was = (await c.call('status')).profiles.map(p => p.ping.last.t); await c.call('settings', { ...SET, spare: true, ping: { every: 1, others: 0 } }); s = await c.until(x => x.profiles[0].ping.last.t > was[0] && x.profiles[1].ping.last.t > was[1], 'pinged by itself'); A.equal(s.profiles[2].ping.last.t, was[2]);
  await c.call('speedNow', { id: us }); s = await c.until(x => !x.speed.running && x.profiles[2].ping.last.t > was[2], 'pinged along with its speed test'); for (const [k, v] of [['every', -1], ['others', 999]]) A.ok((await c.call('settings', { ...SET, ping: { [k]: v } })).field);
  // interrupted, and with nothing connected
  for (let i = 0; i < 3; i++) { await c.call('pingNow'); await wait(i * 15); await c.call('use', { id: i % 2 ? nl : us }); await c.on(); await idle('the ping test to stop'); }
  await c.call('pingNow'); await c.call('disconnect'); await c.until(x => x.state === 'stopped' && !x.busy && !x.ping.running, 'stopped'); for (const a of ['pingNow', 'lookup']) A.equal((await c.call(a, { name: 'example.com' })).code, 400);
  A.equal(calls().split('link add vpn1').length, calls().split('link del vpn1').length, 'every test tunnel is removed'); await c.call('removeProfile', { id: ch }); noLeaks(d);
});
test('Speed test providers: checked, and only sent to public addresses', () => {
  const S = require('../app/speed'), no = (b, field) => A.throws(() => S.clean({ name: 'x', ...b }), e => e.field === field, JSON.stringify(b));
  for (const x of S.BUILTIN) { if (x.kind === 'ookla' || x.kind === 'fast') { no(x, 'kind'); continue; } const { id, whole, ...rest } = x; A.deepEqual(S.clean(rest), rest); }
  for (const url of ['ftp://files.example.net/a', 'file:///etc/passwd', 'files.example.net/a', 'http://192.168.1.5/a', 'http://127.1/a', 'http://[::1]/a', 'http://localhost/a', 'https://me:secret@files.example.net/a', '']) no({ kind: 'download', url }, 'url');
  for (const host of ['', '-R', 'a b.com', '10.0.0.1', 'nas', 'x.com;id']) no({ kind: 'iperf3', host }, 'host');
  no({ kind: 'iperf3', host: 'files.example.net', port: 0 }, 'port'); no({ kind: 'iperf3', host: 'files.example.net', port: 5201, portTo: 5200 }, 'portTo'); no({ kind: 'iperf3', host: 'files.example.net', secs: 31 }, 'secs'); no({ kind: 'download', url: 'https://files.example.net/a', size: 5000 }, 'size'); no({ kind: 'ping' }, 'kind');
  A.deepEqual(S.clean({ name: ' Mine ', kind: 'iperf3', host: 'files.example.net', url: 'x', extra: 1 }), { name: 'Mine', kind: 'iperf3', host: 'files.example.net', port: 5201, portTo: 5201, secs: 5 });
});
test('Speed tests with fast.com: servers are found the way its page does, and side by side downloads are measured together', () => {
  const { fast, together } = require('../app/speed'), gone = f => A.throws(f, /named no servers/);
  A.equal(fast.script('<body><script src="/vendor.js"></script><script defer src="/app-a1b2c3.js"></script>'), 'https://fast.com/app-a1b2c3.js'); gone(() => fast.script('<html>')); A.throws(() => fast.script('<script src="http://192.168.1.1/app.js">'), /private network/);
  A.equal(fast.api('x={https:!0,endpoint:e,token:"YXNkZg+=abc",urlCount:5}'), 'https://api.fast.com/netflix/speedtest/v2?https=true&token=YXNkZg%2B%3Dabc&urlCount=4'); gone(() => fast.api('var token=1'));
  const u = n => `https://c${n}.oca.example.net/speedtest?c=nl&t=a%3D`, files = (l, mb = 50) => fast.files(JSON.stringify({ targets: l.map(url => ({ url })) }), mb).map(String);
  A.deepEqual(files([u(1), u(2), u(3), u(4), u(5)]), [1, 2, 3, 4].map(n => `https://c${n}.oca.example.net/speedtest/range/0-12499999?c=nl&t=a%3D`)); A.match(files([u(1)])[0], /0-24999999\?/, 'no more than a server sends');
  for (const l of [[], ['https://10.0.0.1/speedtest'], ['http://c1.oca.example.net/speedtest'], ['https://c1.oca.example.net/other'], ['file:///etc/passwd']]) gone(() => files(l)); for (const s of ['', '{}', 'null', '{"targets":[{}]}']) gone(() => fast.files(s, 50));
  const s = (size, first, end) => ({ size, first, end }); A.equal(together([s(1e6, 1, 2)]), 8e6); A.equal(together([s(1e6, 1, 2), s(1e6, 1, 2)]), 16e6);
  A.equal(together([s(1e6, 1, 2), s(1e6, 1, 2), s(1e6, 1, 11)]), 16.8e6, 'one slow server does not drag the rest down');
});
test('Speed results of different providers: one scale, and no VPN looks faster than what was measured', () => {
  const S = require('../app/speed'), T = (id, source, mbps, o) => ({ id, source, t: 9, ...(mbps ? { mbps } : { error: 'x' }), ...o });
  const rank = (from, ...tests) => { const r = S.results(tests, id => id === 'gone' ? Infinity : 0), x = S.compare(Object.entries(from).map(([id, l]) => ({ id, pool: r.pool(id, l) })), r, 'c'); return [x.scale, Object.fromEntries([...x.of].map(([id, y]) => [id, [y.source, y.mbps, y.as, y.comparable]]))]; };
  const all = { a: ['c', 'h'], b: ['c', 'h'], d: ['c', 'h'] };
  A.deepEqual(rank(all, T('a', 'c', 100), T('b', 'c', 300), T('d', 'c', 200)), ['c', { a: ['c', 100, 100, true], b: ['c', 300, 300, true], d: ['c', 200, 200, true] }]);
  A.deepEqual(rank(all, T('a', 'c', 100), T('b', 'c', 300), T('d', 'h', 400))[1].d, ['h', 400, 0, false], 'nothing was tested with both');
  A.deepEqual(rank(all, T('a', 'c', 100), T('a', 'h', 400), T('b', 'c', 300), T('d', 'h', 400))[1].d, ['h', 400, 100, true], 'a faster provider counts for less');
  A.deepEqual(rank(all, T('a', 'c', 100), T('a', 'h', 50), T('b', 'c', 300), T('d', 'h', 120))[1].d, ['h', 120, 240, true], 'a slower one for more');
  A.deepEqual(rank(all, T('a', 'c', 100), T('a', 'h', 10), T('b', 'c', 300), T('d', 'h', 200))[1].d, ['h', 200, 300, true], 'but not for more than the fastest that was measured');
  A.deepEqual(rank(all, T('d', 'c', 0), T('a', 'c', 100), T('a', 'h', 50), T('b', 'c', 300), T('d', 'h', 120), T('d', 'c', 900))[1].d, ['h', 120, 240, true], 'a provider that failed the last time waits');
  A.deepEqual(rank(all, T('d', 'c', 0, { link: true }), T('b', 'c', 300), T('d', 'c', 900))[1].d, ['c', 900, 900, true], 'a VPN that did not connect is not the fault of the provider');
  A.deepEqual(rank({ a: ['h'], b: ['h'], d: ['c'] }, T('a', 'h', 100), T('b', 'h', 300), T('d', 'c', 200), T('gone', 'h', 1), T('gone', 'c', 1)), ['h', { a: ['h', 100, 100, true], b: ['h', 300, 300, true], d: ['c', 200, 0, false] }], 'the one most were tested with is the scale');
  A.deepEqual(rank({ a: ['h'] }, T('a', 'c', 100))[1].a, ['', 0, 0, false], 'not with a provider it is not linked to');
});
test('Speed test providers of each VPN: in order, until one works, and compared fairly', async t => {
  const { d, c, flag } = await boot(t); await c.call('login', { password: 'demo-password' }); await c.call('settings', { ...SET, order: 'best' }); await add(c, 'nl', 'ch', 'us'); let s = await c.on(); const [nl, ch, us] = s.profiles.map(p => p.id), C = 'cloudflare', H = 'hetzner-de', I = 'leaseweb-nl';
  const speeds = async () => JSON.parse((await c.call('history')).text).speeds, run = async (b, n) => { const had = (await speeds()).length; A.equal((await c.call('speedNow', b)).code, 200); for (let i = 0; i < 200 && (await speeds()).length < had + n; i++) await wait(20); await c.until(x => !x.speed.running, 'speed test'); await wait(60); const l = await speeds(); A.equal(l.length, had + n); return l.slice(0, n).map(x => [x.id, x.source, x.mbps || 0]); };
  const bulk = (ids, how, list) => c.call('editProfiles', { ids, providers: { how, ids: list } }), of = async () => (await c.call('status')).profiles.map(p => p.providers.join()), at = async id => (await c.call('status')).ranking.find(x => x.id === id);
  // linking, one and several
  const edit = (id, providers) => c.call('editProfile', { id, name: 'x' + id, providers }); A.equal((await edit(ch, [H, I])).code, 200); A.deepEqual(await of(), ['', `${H},${I}`, '']); A.equal((await c.call('editProfile', { id: ch, name: 'ch' })).code, 200); A.equal((await of())[1], `${H},${I}`, 'left out means unchanged');
  for (const l of [[H, H], ['nope'], 'x']) A.equal((await edit(ch, l)).field, 'providers'); A.equal((await bulk([nl, 'nope'], 'set', [I])).code, 400); A.deepEqual(await of(), ['', `${H},${I}`, ''], 'all or none');
  await bulk([nl, ch], 'add', [I]); A.deepEqual(await of(), [`${C},${I}`, `${H},${I}`, ''], 'the main one stays first'); await bulk([nl, ch, us], 'remove', [I]); A.deepEqual(await of(), [C, H, '']); await bulk([nl, ch], 'set', []); A.deepEqual(await of(), ['', '', '']);
  for (const b of [{ ids: [nl] }, { ids: [], providers: { how: 'add', ids: [H] } }, { ids: [nl], providers: { how: 'swap', ids: [H] } }]) A.equal((await c.call('editProfiles', b)).code, 400);
  // the next one is tried when one fails, and both results are kept
  await bulk([ch], 'set', [C, I]); flag('refuse-203.0.113.10-Cloudflare'); A.deepEqual(await run({ id: ch }, 2), [[ch, I, 188], [ch, C, 0]]); A.equal((await c.call('status')).profiles[1].speed.mbps, 188); A.deepEqual(await run({ id: ch, source: C }, 1), [[ch, C, 0]], 'only the one that was asked for');
  // a whole round: ch can only be tested with the faster provider, so the VPN in use is tested with that one too
  const l = await run({}, 5); A.deepEqual(l, [[nl, I, 188], [us, C, 94], [ch, I, 188], [ch, C, 0], [nl, C, 94]]); let r = await at(ch); A.deepEqual([r.mbps, r.as, r.comparable, r.source, r.scale], [188, 94, true, I, C]); s = await c.call('status'); A.equal(s.speed.pending, null, 'not faster, only tested with a faster provider'); A.equal(s.ranking[0].id, nl);
  A.equal((await run({}, 4)).length, 4, 'known now, so not tested again');
  // the one in use gets slow: both are tested with the same provider before switching
  await bulk([us], 'set', [I]); flag('slow-203.0.113.9'); flag('slow-203.0.113.11'); await run({}, 4); s = await c.call('status'); A.equal(s.speed.pending.name, 'ch'); await c.until(x => x.publicIp === '198.51.100.88', 'switch'); A.deepEqual((await speeds()).slice(0, 2).map(x => [x.id, x.source]).sort(), [[ch, I], [nl, I]].sort());
  // a provider that is changed or deleted
  const own = { name: 'Mine', kind: 'download', url: 'https://files.example.net/a' }, made = (await c.call('saveSource', own)).id; await bulk([nl], 'set', [made, H]); const moved = (await c.call('saveSource', { ...own, id: made, size: 99 })).id; A.notEqual(moved, made); A.equal((await of())[0], `${moved},${H}`);
  const file = JSON.parse((await c.call('export', { password: 'demo-password' })).text); await c.call('removeSource', { id: moved }); A.equal((await of())[0], H);
  const bad = JSON.parse(JSON.stringify(file)); bad.gateway.speedSources = []; A.equal((await c.call('import', { data: bad })).code, 400); A.equal((await c.call('import', { data: file })).code, 200); await c.on(); A.equal((await of())[0], `${moved},${H}`); noLeaks(d);
});
test('Speed tests with Ookla Speedtest: after its terms were accepted, and only in the tunnel under test', async t => {
  const { d, c, flag } = await boot(t); await c.call('login', { password: 'demo-password' }); await c.call('settings', { ...SET, order: 'best' }); await add(c, 'nl', 'ch'); let s = await c.on(); const [nl, ch] = s.profiles.map(p => p.id);
  const run = async (b, n) => { const had = JSON.parse((await c.call('history')).text).speeds.length; await c.call('speedNow', b); for (let i = 0; i < 200; i++) { const l = JSON.parse((await c.call('history')).text).speeds; if (l.length >= had + n) { await c.until(x => !x.speed.running, 'speed test'); return l.slice(0, n); } await wait(20); } throw new Error('no result'); }, calls = () => fs.readFileSync(path.join(d, 'calls'), 'utf8');
  A.match((await run({ id: ch, source: 'ookla' }, 1))[0].error, /Accept Ookla's terms/); A.ok(!calls().includes('Ookla')); const ooklaRow = async () => JSON.parse((await c.call('system')).text).checks.find(x => x.name === 'speedtest'); A.equal(await ooklaRow(), undefined, 'nobody has to want it');
  await c.call('settings', { ...SET, order: 'best', speed: { ...SET.speed, ookla: true } }); A.equal((await c.call('settings', { ...SET, order: 'best' })).code, 200); A.equal((await c.call('status')).settings.speed.ookla, true, 'other settings leave it alone');
  await c.call('editProfiles', { ids: [nl, ch], providers: { how: 'set', ids: ['ookla', 'cloudflare'] } }); A.equal((await ooklaRow()).status, 'bad'); let l = await run({ id: ch }, 2); A.deepEqual(l.map(x => [x.source, x.mbps || 0]), [['cloudflare', 94], ['ookla', 0]], 'not installed, so the next one is tried'); A.match(l[1].error, /not installed/);
  flag('ookla'); A.equal((await c.call('ooklaInfo')).version, 'Speedtest by Ookla 1.2.0.84'); A.equal((await ooklaRow()).status, 'ok'); fs.writeFileSync(path.join(d, 'calls'), '');
  l = await run({ id: ch }, 1); A.deepEqual([l[0].source, l[0].mbps], ['ookla', 94]); await run({ id: nl }, 1); await wait(60); A.deepEqual(calls().match(/Ookla Speedtest, which can use .*/g).map(x => x.split(' ').at(-1)), ['vpn1', 'vpn0']);
  A.match(calls(), /ip route replace default dev vpn1 table 5164\nip rule add pref 5093 uidrange 990-990 lookup 5164/); A.match(calls(), /wg set vpn1 fwmark 0x5165/); A.match(calls(), /meta skuid "vpngw-speed" udp dport 53 dnat ip to /); A.match(calls().split('table inet vpngw {').at(-1), /^ {2}meta skuid "vpngw-speed" drop$/m, 'closed again'); A.equal(calls().split('rule add pref 5093').length, 5);
  flag('ookla-fails'); await run({ id: ch }, 2); let x; for (let i = 0; i < 60 && !(x && x.log); i++) { x = JSON.parse((await c.call('history')).text).speeds.find(y => y.error === 'Ookla Speedtest failed: no'); await wait(50); } flag('ookla-fails', false);
  const kept = (await c.call('testLog', { kind: 'speeds', t: x.t })).text; A.match(kept, /Ookla Speedtest failed: no[^]*Ookla Speedtest through vpn1, DNS server [^]*seen from its place[^]*\$ ip -4 rule show/); A.equal(x.detail, undefined, 'not in the history itself'); A.doesNotMatch(kept, /PrivateKey/);
  flag('dns-1'); fs.writeFileSync(path.join(d, 'calls'), ''); l = await run({ id: ch }, 1); A.deepEqual([l[0].source, l[0].mbps], ['ookla', 94]); A.match(calls(), /meta skuid "vpngw-speed" udp dport 53 dnat ip to 9\.9\.9\.9/, 'its first DNS server does not answer, so another one is used');
  flag('dns-1', false); flag('no6-1'); fs.writeFileSync(path.join(d, 'calls'), ''); await run({ id: ch }, 1); A.match(calls(), /dport 53 dnat ip to 9\.9\.9\.9/, 'nor one that says there is no such name when asked for IPv6');
  flag('no6-9'); fs.writeFileSync(path.join(d, 'calls'), ''); await run({ id: ch }, 1); A.doesNotMatch(calls(), /dport 53 dnat ip to 9\.9\.9\.9/, 'all do, so it stays with the first'); flag('dns-1');
  flag('dns-9'); A.match((await run({ id: ch }, 2))[1].error, /No DNS server of this VPN/); noLeaks(d);
});
test('Speed tests with Ookla Speedtest: WireGuard may carry its traffic to the VPN server, and the tool itself may not go there', () => {
  const fw = nft.load(L.firewall({ ...base, probe: true, ookla: { dev: 'vpn1', dns: '10.2.0.1' } })), go = p => nft.send(fw, { oif: 'eth0', uid: 'vpngw-speed', s: '192.168.70.60', d: '203.0.113.9', proto: 'udp', dport: 51820, ...p }), wg = Number(L.CARRIER_MARK), own = Number(L.SPEED_MARK);
  A.equal(go({ mark: wg }), 'eth0', 'Linux counts the encrypted packet as the tool\'s'); A.equal(go({ mark: own }), 'blocked'); A.equal(go({}), 'blocked'); A.equal(go({ mark: wg, d: '9.9.9.9' }), 'blocked'); A.equal(go({ mark: own, oif: 'vpn1', d: '9.9.9.9' }), 'vpn1'); A.equal(go({ mark: own, oif: 'vpn0' }), 'blocked');
  const p = { uid: 'vpngw-speed', mark: wg, d: '203.0.113.9', proto: 'udp', dport: 53 }; nft.run(fw, 'speed_way', p); A.equal(p.mark, wg); A.equal(nft.run(fw, 'speed_dns', p), 'accept', 'a VPN server on port 53'); p.mark = 0; nft.run(fw, 'speed_way', p); A.equal(p.mark, own); A.equal(nft.run(fw, 'speed_dns', p), '10.2.0.1');
});
test('Speed tests with Ookla Speedtest: a failure says why', () => {
  const read = (...l) => JSON.parse(require('child_process').execFileSync('python3', ['-c', 'import json, sys; sys.path.insert(0, sys.argv[1]); sys.dont_write_bytecode = True; import ookla; print(json.dumps(ookla.read(sys.stdin.buffer.read())))', path.join(__dirname, '../app')], { input: l.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join('\n') }));
  const log = (message, level = 'error') => ({ type: 'log', message, level }), last = 'Configuration - Could not retrieve or read configuration (ConfigurationError)';
  A.equal(read(log('Configuration - Cannot retrieve configuration document (403)'), log(last), { error: last }).error, 'Ookla Speedtest failed: Ookla refuses the public address of this VPN (403)');
  A.equal(read("[2027-01-01 12:00:00.000] [error] Configuration - Couldn't resolve host name (HostNotFoundException)", { error: last }).error, `Ookla Speedtest failed: Configuration - Couldn't resolve host name (HostNotFoundException); ${last}`);
  A.equal(read(log('Starting', 'info')).error, 'Ookla Speedtest gave no result');
  A.deepEqual(read(log('Slow', 'warning'), { type: 'result', ping: { latency: 9 }, download: { bandwidth: 1000, bytes: 5 } }), { bps: 8000, bytes: 5, ms: 9 });
});
test('Speed tests of one VPN, with another provider, and results that only count for the main one', async t => {
  const { d, c, flag } = await boot(t); await c.call('login', { password: 'demo-password' }); await c.call('settings', { ...SET, order: 'best' }); await add(c, 'nl', 'ch', 'us'); let s = await c.on(); const [nl, ch, us] = s.profiles.map(p => p.id);
  const speeds = async () => JSON.parse((await c.call('history')).text).speeds, run = async (b, n) => { const had = (await speeds()).length; A.equal((await c.call('speedNow', b)).code, 200); await c.until(x => !x.speed.running, 'speed test'); const l = await speeds(); A.equal(l.length, had + n); return l.slice(0, n); };
  const made = await c.call('saveSource', { name: 'My server', kind: 'iperf3', host: 'files.example.net', port: 5201, portTo: 5205 }); A.equal(made.code, 200); A.equal((await c.call('saveSource', { name: 'my server', kind: 'download', url: 'https://files.example.net/a' })).field, 'name');
  let [r] = await run({ id: ch }, 1); A.deepEqual([r.id, r.mbps, r.source, r.via, r.auto], [ch, 94, 'cloudflare', 'Cloudflare', false]);
  [r] = await run({ id: ch, source: made.id }, 1); A.deepEqual([r.mbps, r.source, r.via], [188, made.id, 'My server']);
  s = await c.call('status'); A.equal(s.ranking.find(x => x.id === ch).mbps, 94, 'another provider does not move a VPN up'); A.equal(s.profiles[1].speed.mbps, 94); A.equal(s.ranking.find(x => x.id === us).mbps, 0); A.equal(s.publicIp, '198.51.100.24'); A.equal(s.speed.pending, null);
  await run({ source: made.id }, 3); A.equal((await c.call('status')).ranking.find(x => x.id === us).mbps, 0);
  await c.call('enableProfile', { id: us, on: false }); A.equal((await run({ id: us }, 1))[0].mbps, 94, 'one that is switched off, because it was asked for'); await c.call('enableProfile', { id: us, on: true });
  A.equal((await c.call('speedNow', { source: 'nope' })).code, 400); A.equal((await c.call('speedNow', { id: 'nope' })).code, 400);
  // the main one
  A.equal((await c.call('mainSource', { id: made.id })).code, 200); s = await c.call('status'); A.equal(s.settings.speed.source, made.id); A.equal(s.ranking.find(x => x.id === ch).mbps, 188);
  A.equal((await c.call('settings', { ...SET, order: 'best' })).code, 200); A.equal((await c.call('status')).settings.speed.source, made.id, 'other settings leave it alone'); A.equal((await c.call('settings', { ...SET, speed: { ...SET.speed, source: 'nope' } })).field, 'source');
  flag('no-iperf3'); A.equal(JSON.parse((await c.call('system')).text).checks.find(x => x.name === 'iperf3').status, 'bad');
  const renamed = await c.call('saveSource', { id: made.id, name: 'Renamed', kind: 'iperf3', host: 'files.example.net', port: 5201, portTo: 5205 }); A.equal(renamed.id, made.id, 'a new name keeps its results');
  const moved = await c.call('saveSource', { id: made.id, name: 'Renamed', kind: 'iperf3', host: 'files.example.net', port: 5201, portTo: 5205, secs: 9 }); A.notEqual(moved.id, made.id); s = await c.call('status'); A.equal(s.settings.speed.source, moved.id, 'still the main one'); A.equal(s.ranking.find(x => x.id === ch).mbps, 0, 'and measured afresh');
  // one that leads home, then export, import and deleting
  const home = await c.call('saveSource', { name: 'Home', kind: 'download', url: 'https://inside.example.com/a' }); A.match((await run({ id: nl, source: home.id }, 1))[0].error, /look up/);
  const file = JSON.parse((await c.call('export', { password: 'demo-password' })).text); A.equal(file.gateway.speedSources.length, 2);
  for (const id of [moved.id, home.id]) A.equal((await c.call('removeSource', { id })).code, 200); s = await c.call('status'); A.equal(s.settings.speed.source, 'cloudflare'); A.equal((await c.call('removeSource', { id: 'cloudflare' })).code, 400); A.equal((await c.call('saveSource', { id: 'cloudflare', name: 'x', kind: 'download', url: 'https://files.example.net/a' })).code, 400);
  const bad = JSON.parse(JSON.stringify(file)); bad.gateway.speedSources[0].host = '10.0.0.1'; A.equal((await c.call('import', { data: bad })).code, 400);
  A.equal((await c.call('import', { data: file })).code, 200); s = await c.on(); A.equal(s.settings.speed.source, moved.id); A.equal(s.speed.sources.length, 9);
  delete file.gateway.speedSources; delete file.gateway.speed.source; A.equal((await c.call('import', { data: file })).code, 200, 'a file from before there were providers'); s = await c.on(); A.equal(s.settings.speed.source, 'cloudflare'); noLeaks(d);
});
test('Scheduled leak checks, history, health address and data totals', async t => {
  const { d, port, c, flag } = await boot(t); let h = await get(port + 1, '/health'); A.equal(h.code, 503); A.equal(JSON.parse(h.body).status, 'stopped');
  await c.call('login', { password: 'demo-password' }); await c.call('settings', SET); const id = (await c.call('addClient', { name: 'qb', ip: '192.168.70.51' })) && (await c.call('status')).clients[0].id;
  await add(c, 'nl', 'ch'); await c.on(); h = await get(port + 1, '/health'); A.equal(h.code, 200); A.doesNotMatch(h.body, /198\.51|192\.168|"nl"/, 'nothing private'); A.equal((await c.req('GET', '/health')).code, 200);
  await c.call('settings', { ...SET, leakEvery: 1 }); const auto = async () => JSON.parse((await c.call('history')).text).leaks; let l = []; for (let i = 0; i < 120 && !l.length; i++) { await wait(100); l = await auto(); }
  A.ok(l.length && l[0].auto && l[0].ok && !l[0].leak, JSON.stringify(l[0])); A.equal((await c.call('status')).publicIp, '198.51.100.24', 'did not interrupt the VPN'); await c.until(x => !x.busy, 'idle'); noLeaks(d);
  let s = await c.call('status'); const a = s.clients[0]; A.ok(a.up > 0 && a.down === a.up * 8, JSON.stringify(a)); A.equal(s.profiles[0].rx, 734003200); A.equal(s.profiles[1].rx, 0);
  await c.call('use', { id: s.profiles[1].id }); s = await c.until(x => x.publicIp === '198.51.100.88' && x.profiles[1].rx, 'second, and counted'); A.deepEqual(s.profiles.map(p => p.rx), [734003200, 734003200], 'counted for the VPN that carried it');
  flag('weak-both'); await c.tests(['none']); h = await get(port + 1, '/health'); A.equal(h.code, 503); A.equal(JSON.parse(h.body).leakTest, 'leak'); A.ok(fs.existsSync(path.join(d, 'LEAKS')), 'the watcher sees a broken firewall too');
  await wait(1500); const kept = JSON.parse(fs.readFileSync(path.join(d, 'totals.json'), 'utf8')); A.ok(kept.clients[id].down >= a.down); A.ok(kept.vpn[s.profiles[0].id].rx >= 734003200);
});
test('Totals and history survive a restart, without counting proxy traffic twice', async t => {
  const d = U.temp(), stats = n => fs.writeFileSync(path.join(d, 'stats.json'), JSON.stringify([{ ip: '192.168.70.9', user: 'pc', active: 0, total: 1, up: n, down: n * 2, last: Date.now() }]));
  fs.writeFileSync(path.join(d, 'config.json'), JSON.stringify({ clients: [{ id: 'x', name: 'PC', ip: '', mac: '', user: 'pc', enabled: true, salt: 's', hash: '0'.repeat(64) }] })); fs.writeFileSync(path.join(d, 'history.json'), JSON.stringify({ leaks: [{ t: 5, ok: true, list: [] }], speeds: [] }));
  const saved = () => { try { return JSON.parse(fs.readFileSync(path.join(d, 'totals.json'), 'utf8')).clients.x; } catch { return null; } }, port = 30000 + Math.floor(Math.random() * 20000);
  const life = async (n, want) => { stats(n); const ps = U.start(d, port); t.after(() => ps.forEach(p => p.kill())); let v; for (let i = 0; i < 60; i++) { await wait(100); v = saved(); if (v && v.up === want) break; } await wait(300); A.deepEqual(saved(), { up: want, down: want * 2 }); await Promise.all(ps.map(p => new Promise(r => { p.on('exit', r); p.kill(); }))); };
  await life(1000, 1000); await life(1000, 1000); await life(1500, 1500); await life(200, 1700); // lower: the proxy itself restarted
  A.equal(JSON.parse(fs.readFileSync(path.join(d, 'history.json'), 'utf8')).leaks[0].t, 5);
});
test('Editing: a VPN can be renamed, replaced and reordered, and errors name their field', async t => {
  const { d, c, flag } = await boot(t); await c.call('login', { password: 'demo-password' }); await add(c, 'nl', 'ch'); let s = await c.on(); const [nl, ch] = s.profiles.map(p => p.id);
  const dials = () => fs.readFileSync(path.join(d, 'calls'), 'utf8').split('link add vpn0').length - 1, before = dials();
  let r = await c.call('editProfile', { id: nl, name: 'Amsterdam' }); A.equal(r.code, 200); A.equal(r.reconnecting, false); A.equal((await c.call('orderProfiles', { ids: [ch, nl] })).code, 200);
  s = await c.on(); A.deepEqual(s.profiles.map(p => p.name), ['ch', 'Amsterdam']); A.equal(s.current, nl); A.equal(dials(), before, 'neither interrupts the VPN');
  for (const ids of [[ch], [ch, ch], [ch, 'x'], 'x', undefined]) A.equal((await c.call('orderProfiles', { ids })).code, 400);
  r = await c.call('editProfile', { id: nl, name: 'Geneva', text: U.wg('ch.example.com') }); A.equal(r.reconnecting, true); await c.until(x => x.publicIp === '198.51.100.88' && !x.busy, 'new file in use');
  r = await c.call('editProfile', { id: ch, name: 'US', text: OV, user: 'me' }); A.deepEqual([r.code, r.field], [400, 'pass']); r = await c.call('editProfile', { id: ch, name: 'US', text: OV, user: 'me', pass: 'secret-word' }); A.equal(r.reconnecting, false, 'not the one in use');
  s = await c.call('status'); A.deepEqual([s.profiles[0].type, s.profiles[0].user, s.profiles[0].needsAuth], ['openvpn', 'me', true]); A.ok(!s.text.includes('secret-word')); A.equal((await c.call('editProfile', { id: ch, name: 'US 2' })).code, 200, 'the password is kept');
  const saved = fs.readFileSync(path.join(d, 'config.json'), 'utf8'), p = JSON.parse(saved).profiles[0], safe = vault(path.join(d, 'secrets.key')); A.equal(safe.show(p.pass), 'secret-word'); for (const x of ['secret-word', 'CERT', 'PrivateKey', U.K]) A.ok(!saved.includes(x), 'only encrypted in the file');
  const field = async (n, b) => (await c.call(n, b)).field; A.equal(await field('editProfile', { id: nl, name: '' }), 'name'); A.equal(await field('addProfile', { text: 'x' }), 'text'); A.equal(await field('addClient', { name: 'a', ip: '8.8.8.8' }), 'ip'); A.equal(await field('addClient', { name: 'a', mac: 'x' }), 'mac'); A.equal(await field('addClient', { name: 'a', pass: 'x' }), 'pass');
  A.equal(await field('settings', { ...SET, lanNets: ['8.8.8.0/24'] }), 'lanNets'); A.equal(await field('settings', { ...SET, speed: { ...SET.speed, slower: 5 } }), 'slower'); A.equal(await field('password', { current: 'no' }), 'current'); A.equal(await field('oidcSave', { enabled: true, issuer: 'http://x' }), 'issuer');
  // a corrected VPN is tried at once, not after the waiting time
  flag('dead-203.0.113.10'); await c.until(x => x.state === 'down', 'down'); A.equal((await c.call('editProfile', { id: nl, name: 'NL', text: U.wg('nl.example.com') })).reconnecting, true); await c.until(x => x.publicIp === '198.51.100.24', 'connected with the corrected file'); noLeaks(d);
});
test('Editing: a forwarded port is changed in place, and a new VPN says which one it is', async t => {
  const { d, c } = await boot(t); await c.call('login', { password: 'demo-password' }); const made = await c.call('addProfile', { name: 'nl', text: U.wg('nl.example.com') }); await c.on(); A.equal(made.id, (await c.call('status')).profiles[0].id);
  for (const [name, n] of [['a', 51], ['b', 52]]) await c.call('addClient', { name, ip: '192.168.70.' + n }); const [a, b] = (await c.call('status')).clients.map(x => x.id), fwd = x => c.call('forward', x), now = async () => (await c.call('status')).forwards.map(f => [f.proto, f.port, f.name, f.toPort]);
  for (const port of [5000, 6000]) A.equal((await fwd({ proto: 'tcp', port, client: a })).code, 200);
  A.equal((await fwd({ id: 'tcp-5000', proto: 'tcp', port: 5000, client: b, toPort: 80 })).code, 200, 'the same port'); A.deepEqual(await now(), [['tcp', 5000, 'b', 80], ['tcp', 6000, 'a', 6000]]);
  A.equal((await fwd({ id: 'tcp-5000', proto: 'udp', port: 5001, client: b })).code, 200); let r = await fwd({ id: 'udp-5001', proto: 'tcp', port: 6000, client: b }); A.deepEqual([r.code, r.field], [400, 'port'], 'taken by another');
  for (const x of [{ id: 'tcp-5000', proto: 'tcp', port: 7000, client: a }, { remove: 'tcp-5000' }, { remove: 0 }]) A.match((await fwd(x)).error, /no longer there/); A.equal((await now()).length, 2);
  A.equal((await fwd({ remove: 'udp-5001' })).code, 200); A.deepEqual(await now(), [['tcp', 6000, 'a', 6000]]); noLeaks(d);
});
test('Saved secrets: survive a restart, and a lost key loses the VPNs but not the gateway', async t => {
  const f = path.join(U.temp(), 'k'); fs.writeFileSync(f, '12'.repeat(32)); const v = vault(f), x = v.hide('ü secret'); A.equal(v.show(x), 'ü secret'); A.notEqual(x, v.hide('ü secret')); A.equal(v.hide(''), ''); A.equal(v.show('plain'), 'plain'); A.throws(() => v.show(x.slice(0, -4) + (x.endsWith('AAA=') ? 'BBB=' : 'AAA=')));
  const { d, c, ps } = await boot(t); await c.call('login', { password: 'demo-password' }); await add(c, 'nl'); await c.on(); await c.call('addClient', { name: 'pc', ip: '192.168.70.51' }); const again = async () => { ps.forEach(p => p.kill()); await wait(600); const p = 30000 + Math.floor(Math.random() * 20000), more = U.start(d, p); ps.push(...more); t.after(() => more.forEach(q => q.kill())); const n = client(p); for (let i = 0; i < 100; i++) { if (await n.call('methods').then(() => 1, () => 0)) break; await wait(100); } await n.call('login', { password: 'demo-password' }); return n; };
  let n = await again(); let s = await n.on(); A.equal(s.publicIp, '198.51.100.24', 'connects with the saved file');
  fs.writeFileSync(path.join(d, 'secrets.key'), 'cd'.repeat(32)); n = await again(); s = await n.until(q => q.clients, 'started'); A.equal(s.profiles.length, 0); A.equal(s.clients.length, 1); A.ok(s.events.some(e => /key file/.test(e.m))); A.ok(fs.existsSync(path.join(d, 'config.json.unreadable'))); noLeaks(d);
});
test('Saved logins: set once for several VPNs, kept through updates, restarts and deleting, and never shown', async t => {
  const ov = h => OV.replace('us.example.com', h + '.example.com'), old = [['a', 'nl'], ['b', 'ch'], ['w', 'us']].map(([id, h]) => ({ id, name: h, text: id === 'w' ? U.wg('us.example.com') : ov(h), ...(id === 'w' ? {} : { user: 'me', pass: 'old-word' }) }));
  const { d, c, ps } = await boot(t, x => fs.writeFileSync(path.join(x, 'config.json'), JSON.stringify({ order: 'mine', profiles: old })) || fs.writeFileSync(path.join(x, 'openvpn'), '')); // as an older version left it
  const auth = () => fs.readFileSync(path.join(d, ['openvpn.auth', 'openvpn-b.auth'].find(x => fs.existsSync(path.join(d, x)))), 'utf8'), file = () => JSON.parse(fs.readFileSync(path.join(d, 'config.json'), 'utf8')), safe = vault(path.join(d, 'secrets.key')), pass = i => safe.show(file().profiles[i].pass);
  await c.call('login', { password: 'demo-password' }); let s = await c.on(); A.deepEqual(s.logins, []); A.equal(s.current, 'a'); A.equal(auth(), 'me\nold-word\n', 'works as before');
  // the login a VPN has becomes a saved one, and another VPN joins it
  let r = await c.call('addLogin', { copy: 'a' }); A.deepEqual([r.code, r.reconnecting], [200, false], r.text); const id = r.id; A.equal((await c.call('addLogin', { copy: 'a' })).code, 400, 'has one already'); A.equal((await c.call('addLogin', { copy: 'w' })).code, 400, 'WireGuard has none');
  r = await c.call('editLogin', { id, name: 'Provider', user: 'me', vpns: ['a', 'b'] }); A.deepEqual([r.code, r.reconnecting], [200, false], 'nothing new for the VPN in use'); s = await c.call('status'); A.deepEqual(s.logins, [{ id, name: 'Provider', user: 'me' }]); A.deepEqual(s.profiles.map(p => p.login), [id, id, '']);
  for (const [b, field] of [[{ name: '' }, 'name'], [{ user: '' }, 'user'], [{ vpns: ['w'] }, 'vpns'], [{ vpns: 'x' }, 'vpns'], [{ vpns: ['zz'] }], [{ id: 'zz' }]]) { r = await c.call('editLogin', { id, name: 'Provider', user: 'me', pass: 'never-kept', ...b }); A.deepEqual([r.code, r.field], [400, field], JSON.stringify(b)); }
  r = await c.call('addLogin', { name: 'provider', user: 'x', pass: 'y' }); A.deepEqual([r.code, r.field], [400, 'name']); r = await c.call('addLogin', { name: 'Two', user: 'x' }); A.deepEqual([r.code, r.field], [400, 'pass']); r = await c.call('editProfile', { id: 'a', name: 'nl', login: 'zz' }); A.deepEqual([r.code, r.field], [400, 'login']); A.equal(pass(0), 'old-word');
  // a new password reaches both, and the one in use reconnects with it
  r = await c.call('editLogin', { id, name: 'Provider', user: 'me', pass: 'new-word' }); A.equal(r.reconnecting, true); s = await c.on(); A.equal(s.current, 'a'); A.equal(auth(), 'me\nnew-word\n'); await c.call('use', { id: 'b' }); await c.until(x => x.current === 'b' && x.state === 'connected' && !x.busy, 'the other one'); A.equal(auth(), 'me\nnew-word\n');
  const raw = fs.readFileSync(path.join(d, 'config.json'), 'utf8'); A.ok(!/new-word|old-word/.test(raw), 'encrypted in the file'); A.equal(safe.show(file().logins[0].pass), 'new-word'); A.ok(!/new-word|enc:/.test((await c.call('status')).text));
  // a new VPN picks it, and a bad file is refused on import
  r = await c.call('addProfile', { name: 'third', text: ov('us'), login: id }); A.equal(r.code, 200, r.text); A.equal(pass(3), 'new-word'); await c.on();
  const out = JSON.parse((await c.call('export', { password: 'demo-password' })).text); A.equal(out.gateway.logins[0].pass, 'new-word'); const send = f => { const x = structuredClone(out); f(x.gateway); return c.call('import', { data: x }); };
  for (const f of [g => { delete g.logins; }, g => { g.logins[0].pass = ''; }, g => { g.logins.push(g.logins[0]); }, g => { g.logins[0].user = 'a\nb'; }]) A.equal((await send(f)).code, 400, String(f));
  r = await send(g => { g.logins[0].pass = 'imported'; }); A.equal(r.code, 200, r.text); await c.on(); A.deepEqual([0, 1, 3].map(pass), ['imported', 'imported', 'imported']);
  // an older version that was put back changed one VPN's copy: the saved login counts
  ps.forEach(p => p.kill()); await wait(600); const f = file(); f.profiles[1].pass = safe.hide('drifted'); fs.writeFileSync(path.join(d, 'config.json'), JSON.stringify(f)); const port = await U.ports(), more = U.start(d, port); t.after(() => more.forEach(p => p.kill())); const n = client(port);
  for (let i = 0; i < 100; i++) { if (await n.call('methods').then(() => 1, () => 0)) break; await wait(100); } await n.call('login', { password: 'demo-password' }); s = await n.on(); A.equal(s.logins.length, 1); A.equal(pass(1), 'imported');
  // taking a VPN out, giving it its own again, or deleting the login leaves every VPN with one that works
  A.equal((await n.call('editLogin', { id, name: 'Provider', user: 'me', vpns: ['a', s.profiles[3].id] })).reconnecting, false); A.equal(pass(1), 'imported'); r = await n.call('editProfile', { id: s.profiles[3].id, name: 'third', login: '', user: 'other' }); A.equal(r.code, 200); A.deepEqual((await n.call('status')).profiles.map(p => p.login), [id, '', '', '']);
  A.equal((await n.call('editProfile', { id: 'b', name: 'ch', text: U.wg('ch.example.com'), login: id })).code, 200); A.equal((await n.call('status')).profiles[1].login, '', 'WireGuard needs none'); A.equal(file().profiles[1].pass, '');
  A.equal((await n.call('removeLogin', { id })).code, 200); s = await n.call('status'); A.deepEqual(s.logins, []); A.deepEqual(s.profiles.map(p => p.login), ['', '', '', '']); A.equal(pass(0), 'imported'); A.equal((await n.call('removeLogin', { id })).code, 400); noLeaks(d);
});
test('System: says what is wrong, what it affects and how to fix it', async t => {
  const { judge } = require('../app/checks'), mock = (process.env.VPNGW_DIR = U.temp(), require('./mock')), f = await mock.facts(), one = (x, o, name) => judge({ ...f, ...x }, o).find(r => r.name === name);
  A.ok(judge(f).every(r => r.status === 'ok'), JSON.stringify(judge(f).filter(r => r.status !== 'ok')));
  const tools = { ...f.tools, openvpn: '' }; A.equal(one({ tools }, { types: ['wireguard'] }, 'openvpn').status, 'warn'); const o = one({ tools }, { types: ['openvpn'] }, 'openvpn'); A.equal(o.status, 'bad'); A.match(o.fix.commands[0], /install -y openvpn/);
  A.match(one({ tun: 'missing' }, { types: ['openvpn'] }, '/dev/net/tun').fix.commands[0], /^pct set CTID --dev0/); A.match(one({ tester: 'not isolated' }, {}, 'Separate test network').fix.commands[0], /nesting=1/);
  A.equal(one({ tester: 'silent' }, { tests: true }, 'Separate test network').status, 'unknown'); A.equal(one({ guard: false }, {}, 'Kill switch').status, 'bad'); A.equal(one({ services: {} }, {}, 'Web page').status, 'unknown'); A.equal(one({ services: { 'vpngw-web': false } }, {}, 'Web page').status, 'bad');
  const pkg = (kind, x, o, name) => one({ ...x, container: { kind: 'package', package: kind } }, o, name).fix.commands[0]; A.equal(pkg('rpm', { tools: { ...f.tools, ip: '' } }, {}, 'ip'), 'dnf install -y iproute'); A.equal(pkg('apk', { guard: false }, {}, 'Kill switch'), 'cmdvpn restart lockdown net'); A.equal(pkg('arch', { tun: 'missing' }, { types: ['openvpn'] }, '/dev/net/tun'), 'modprobe tun');
  const { c, flag } = await boot(t); A.equal((await c.call('system')).code, 401); await c.call('login', { password: 'demo-password' }); flag('no-tun'); const r = await c.call('system'); A.equal(r.code, 200); A.equal(r.checks.find(x => x.name === '/dev/net/tun').status, 'warn');
});
test('Live updates: only for signed-in pages, only on change, and they end with the session', async t => {
  const { port, c } = await boot(t); A.equal((await c.req('GET', '/api/events')).code, 401); await c.call('login', { password: 'demo-password' });
  const got = [], open = () => new Promise(ok => { const q = https.get({ host: '127.0.0.1', port, path: '/api/events', rejectUnauthorized: false, headers: { cookie: `vpngw=${c.jar.vpngw}` } }, r => { let b = ''; r.on('data', x => { b += x; const p = b.split('\n\n'); b = p.pop(); for (const e of p) { const m = /^event: (\w+)\ndata: (.*)$/.exec(e); if (m) got.push({ event: m[1], data: JSON.parse(m[2]) }); } }); r.on('end', () => { got.ended = true; }); ok(r); }); q.on('error', () => {}); });
  const r = await open(); A.equal(r.statusCode, 200); const till = async (f, what) => { for (let i = 0; i < 100 && !f(); i++) await wait(50); A.ok(f(), what); };
  await till(() => got.length, 'first state'); A.equal(got[0].data.state, 'stopped'); await add(c, 'nl'); await till(() => got.some(g => g.event === 'status' && g.data.state === 'connected'), 'connected'); A.ok(!JSON.stringify(got).includes(U.K), 'keys never reach the browser');
  await c.call('logout'); await till(() => got.ended, 'closed'); A.equal(got.at(-1).event, 'signedout');
});
test('Names: read from tcpdump, repeats counted once, junk ignored', async () => {
  const { parseLine, createRing, runner: listen } = require('../app/names'), line = (q, port = 53) => `02:00:00:00:00:51 > 02:00:00:00:00:60, ethertype IPv4 (0x0800), length 75: 192.168.70.51.52914 > 192.168.70.60.${port}: ${q}`;
  A.deepEqual(parseLine(line('5018+ A? WWW.Example.com. (33)')), { mac: M(51), ip: '192.168.70.51', name: 'www.example.com' }); A.equal(parseLine(line('1+ [1au] AAAA? a.b.org. (44)')).name, 'a.b.org');
  for (const x of ['ip: ', 'IP ']) A.deepEqual(parseLine(`${x}100.127.250.2.52914 > 100.127.250.1.53: 5018+ A? example.com. (29)`), { mac: '', ip: '100.127.250.2', name: 'example.com' });
  for (const bad of ['1+ PTR? 1.1.1.1.in-addr.arpa. (38)', '1+ A? localhost. (20)', '1+ A? <script>.com. (20)', '1+ A? . (20)', 'tcp junk']) A.equal(parseLine(line(bad)), null, bad);
  const d = U.temp(), f = path.join(d, 'n.json'), ring = createRing(f, { max: 3 }), read = x => JSON.parse(fs.readFileSync(x, 'utf8')).items.map(i => i[3]); ring.add('1', 'a', 'x.com'); ring.add('1', 'a', 'X.com.'); ring.add('1', 'b', 'x.com'); ring.flush(); A.deepEqual(read(f), ['x.com', 'x.com']);
  for (const n of ['b.com', 'c.com', 'd.com']) ring.add('1', 'a', n); ring.flush(); A.deepEqual(read(f), ['b.com', 'c.com', 'd.com']);
  const conf = path.join(d, 'c.json'), out = path.join(d, 'o.json'), fake = path.join(d, 'fake.js'); fs.writeFileSync(fake, `console.log(${JSON.stringify(line('7+ A? shop.example. (30)'))});setInterval(()=>{},1000)`); fs.writeFileSync(conf, '{"on":true}');
  const stop = listen(conf, out, process.execPath, [fake]); await wait(2300); A.deepEqual(read(out), ['shop.example']); fs.writeFileSync(conf, '{"on":false}'); await wait(1300); A.deepEqual(read(out), [], 'switched off: nothing is kept'); stop();
});
test('Statistics: by day, client and VPN, with a quiet hour, and gone when deleted or too old', async () => {
  const { createStats, nextAt } = require('../app/stats'), d = U.temp(); let t = new Date(2026, 5, 1, 12, 0).getTime(); const keep = { days: 10, names: 3 }, make = () => createStats(d, { write: (f, x) => fs.writeFileSync(f, x), keep: () => keep, now: () => t }); let s = make();
  A.equal(s.quietClock(), '04:00'); A.equal(nextAt('04:00', t), new Date(2026, 5, 2, 4, 0).getTime()); A.equal(nextAt('13:30', t), new Date(2026, 5, 1, 13, 30).getTime());
  for (let day = 0; day < 5; day++) { for (let h = 0; h < 24; h++) { t = new Date(2026, 5, 1 + day, h, 30).getTime(); if (h !== 2) s.client('c', 'down', 1000, 'v'); s.time('on', 1000, 'v', 'NL'); } s.host('c', `day${day}.com`); s.host('c', 'same.com'); }
  A.equal(await s.findQuiet(), 2); let o = await s.overview(5); A.equal(o.days.length, 5); A.equal(o.clients[0].down, 115000); A.equal(o.clients[0].hosts, 4, 'three days of names'); A.equal(o.vpns[0].ms, 120000); A.equal(o.vpns[0].name, 'NL');
  s.client('c', 'up', 5, 'v'); s.client('c', 'up', 5, 'w'); t += 1000; s.client('c', 'up', 5, 'w'); let c = await s.client1('c', 1); A.deepEqual(c.spells.slice(0, 2).map(x => [x.vpn, x.up]), [['w', 10], ['v', 5]], 'one line for each VPN it used');
  s.session({ vpn: 'v', name: 'NL', ip: '1.2.3.4', why: 'start' }); t += 5000; s.save(); s = make(); A.equal((await s.vpn1('v', 1)).sessions[0].to - (await s.vpn1('v', 1)).sessions[0].from, 5000, 'kept after a crash'); A.equal((await s.client1('c', 5)).days.reduce((n, x) => n + x.down, 0), 115000);
  const h = await s.hosts(30); A.deepEqual([h.total, h.lookups, h.list[0].name, h.list[0].n, h.list[0].by.c], [4, 6, 'same.com', 3, 3]);
  s.forget('c'); A.equal((await s.hosts(30)).total, 0); A.equal((await s.overview(5)).clients.length, 0); A.ok(!fs.readdirSync(d).some(f => /same\.com|"c"/.test(fs.readFileSync(path.join(d, f), 'utf8'))), 'nothing left on disk');
  t = new Date(2026, 6, 1, 12).getTime(); s.client('x', 'up', 1, 'v'); A.deepEqual(fs.readdirSync(d).filter(f => /2026-06/.test(f)), [], 'old days are deleted'); s.clear('all'); A.equal((await s.overview(1)).clients.length, 0);
});
const FAST = { ...SET, failback: { mode: 'stable', after: 1, every: 1, at: '', wait: 0, to: 'any', manual: false } };
test('Switching VPNs off: passed over everywhere, without losing their place', async t => {
  const { d, c, flag } = await boot(t); await c.call('login', { password: 'demo-password' }); await c.call('settings', SET); await add(c, 'nl', 'ch', 'us'); let s = await c.on(); const [nl, ch, us] = s.profiles.map(p => p.id), turn = (id, on) => c.call('enableProfile', { id, on });
  const tried = () => fs.readFileSync(path.join(d, 'calls'), 'utf8'); await turn(ch, false); s = await c.call('status'); A.equal(s.current, nl, 'the one in use carries on'); A.deepEqual(s.profiles.map(p => p.enabled), [true, false, true]);
  A.equal((await c.call('use', { id: ch })).code, 400); await c.call('speedNow'); await c.until(x => x.profiles[2].speed && !x.speed.running, 'speed'); A.equal((await c.call('status')).profiles[1].speed, null, 'not speed tested'); const r = await c.tests(['switching']); A.ok(r[0].ok && !r[0].checks.some(x => /"ch"/.test(x.name))); await c.on();
  flag('dead-203.0.113.9'); await c.until(x => x.current === us && x.state === 'connected', 'skipped to the third'); A.doesNotMatch(tried(), /203\.0\.113\.10/); flag('dead-203.0.113.9', false);
  await turn(us, false); await c.until(x => x.current === nl && x.state === 'connected', 'switching off the one in use moves on'); await turn(nl, false); s = await c.until(x => x.state === 'stopped' && !x.busy, 'none left'); A.equal((await c.call('connect')).code, 400);
  await turn(ch, true); s = await c.until(x => x.current === ch && x.state === 'connected', 'connects again by itself'); A.deepEqual(s.profiles.map(p => p.name), ['nl', 'ch', 'us']); A.equal(JSON.parse(fs.readFileSync(path.join(d, 'config.json'), 'utf8')).profiles[0].enabled, false); noLeaks(d);
});
const NL = '198.51.100.24', CH = '198.51.100.88', US = '198.51.100.140';
test('Best connection: ranks by speed and drops, moves on after a failover, and keeps one picked by hand', async t => {
  const { d, c, flag } = await boot(t); await c.call('login', { password: 'demo-password' }); A.equal((await c.call('status')).settings.order, 'best', 'the default');
  A.equal((await c.call('settings', { ...SET, order: 'x' })).field, 'order'); A.equal((await c.call('settings', { ...SET, order: 'best' })).code, 200); await add(c, 'nl', 'ch', 'us'); await c.on();
  const rank = async () => (await c.call('status')).ranking, byName = async () => { const s = await c.call('status'); return s.ranking.map(r => s.profiles.find(p => p.id === r.id).name).join(); };
  A.equal(await byName(), 'nl,ch,us', 'untested ones keep the order of the list'); const test = async () => { const n = JSON.parse((await c.call('history')).text).speeds.length; await c.call('speedNow'); for (let i = 0; i < 100 && JSON.parse((await c.call('history')).text).speeds.length < n + 3; i++) await wait(30); };
  flag('slow-203.0.113.10'); await test(); A.equal(await byName(), 'nl,us,ch', 'slow ones move down'); A.deepEqual((await rank()).map(x => x.mbps), [94, 94, 9]);
  flag('dead-203.0.113.9'); await c.until(x => x.publicIp === US && x.state === 'connected', 'the best other one, not the next in the list'); let l = await rank(); A.equal(l[2].drops, 1); A.ok(l[2].failing); flag('dead-203.0.113.9', false);
  await wait(500); A.equal((await c.call('status')).publicIp, US, 'a working one is kept'); await test(); A.equal(await byName(), 'us,nl,ch', 'the drop still counts against it');
  const s = await c.call('status'), ch = s.profiles[1].id; await c.call('use', { id: ch }); await c.until(x => x.publicIp === CH && x.state === 'connected' && !x.busy, 'picked by hand'); await test(); let now = await c.call('status'); A.equal(now.speed.pending, null, 'stays, although it is slow'); A.equal(now.failback.state, 'picked');
  await c.call('auto'); await test(); A.ok((await c.call('status')).speed.pending, 'free to move again'); await c.until(x => x.publicIp === US && x.state === 'connected', 'moves to the best'); now = await c.call('status'); A.equal(now.failback, null); noLeaks(d);
});
test('Best connection: a new VPN is tested soon, and so are all of them after a failover', async t => {
  const { d, c, flag } = await boot(t); await c.call('login', { password: 'demo-password' }); await c.call('settings', { ...SET, order: 'best', speed: { ...SET.speed, mode: 'hours', every: 168 } }); await add(c, 'nl', 'ch'); await c.on();
  await c.until(s => s.profiles.every(p => p.speed && p.speed.mbps), 'tested without asking'); const n = async () => JSON.parse((await c.call('history')).text).speeds.length; let was = await n(); await wait(1500); A.equal(await n(), was, 'only once');
  await c.call('speedNow'); await add(c, 'us'); await c.until(s => s.profiles[2].speed && s.profiles[2].speed.mbps, 'one that was added during a test is tested too'); const us = (await c.call('status')).profiles[2].id; await c.until(s => !s.speed.running, 'the tests'); await c.call('removeProfile', { id: us }); was = await n();
  flag('dead-203.0.113.9'); await c.until(x => x.publicIp === CH && x.state === 'connected', 'failover'); flag('dead-203.0.113.9', false); for (let i = 0; i < 100 && await n() < was + 2; i++) await wait(50); A.ok(await n() >= was + 2); noLeaks(d);
});
test('Switching VPNs off: one switch closes every tunnel at once, and nothing opens one again', async t => {
  const { d, port, c, ps } = await boot(t); await c.call('login', { password: 'demo-password' }); await c.call('settings', { ...SET, spare: true }); await add(c, 'nl', 'ch', 'us'); await c.on(); await c.until(s => s.spare && s.spare.state === 'ready', 'a hot spare');
  const calls = () => fs.readFileSync(path.join(d, 'calls'), 'utf8'), dials = () => calls().split('link add vpn').length, gone = () => { for (const v of ['vpn0', 'vpn1', 'vpn2']) A.ok(calls().lastIndexOf(`link add ${v}`) <= calls().lastIndexOf(`link del ${v}`), `${v} is closed`); };
  const off = () => c.until(s => s.state === 'stopped' && !s.busy && !s.tests.running && !s.speed.running, 'all off');
  await c.call('speedNow'); await wait(40); A.equal((await c.call('disconnect')).code, 200); gone(); let s = await off(); A.deepEqual([s.enabled, s.current, s.spare.state], [false, '', 'none']);
  const n = dials(); A.equal((await c.call('use', { id: s.profiles[1].id })).code, 400); await c.call('enableProfile', { id: s.profiles[1].id, on: false }); await c.call('enableProfile', { id: s.profiles[1].id, on: true }); await c.call('editProfile', { id: s.profiles[0].id, name: 'nl', text: U.wg('us.example.com') });
  for (const p of s.profiles) await c.call('removeProfile', { id: p.id }); await add(c, 'nl', 'ch'); await c.call('settings', { ...SET, dns: '9.9.9.9' }); A.ok(!(await c.tests(['switching']))[0].ok); const file = JSON.parse((await c.call('export', { password: 'demo-password' })).text); file.gateway.enabled = true; A.equal((await c.call('import', { data: file })).code, 200); await wait(1500);
  s = await off(); A.equal(s.enabled, false); A.equal(dials(), n, 'nothing connected');
  await Promise.all(ps.map(p => new Promise(r => { p.on('exit', r); p.kill(); }))); const again = U.start(d, port); t.after(() => again.forEach(p => p.kill())); for (let i = 0; i < 100; i++) { if (await c.call('methods').then(() => 1, () => 0)) break; await wait(100); } await c.call('login', { password: 'demo-password' }); await wait(1000); await off(); A.equal(dials(), n, 'not after a restart either');
  A.equal((await c.call('connect')).code, 200); await c.on(); await c.call('test', { which: ['drop', 'switching', 'current'] }); await wait(100); await c.call('disconnect'); gone(); const m = dials(); s = await off(); gone(); A.equal(dials(), m, 'also in the middle of a leak test'); A.ok(s.tests.list.some(x => /switched off/.test(x.checks[0].detail)), JSON.stringify(s.tests.list)); noLeaks(d);
});
test('Editing: many VPNs are added and deleted at once, all or none, with one connection for each', async t => {
  const { d, c } = await boot(t, x => fs.writeFileSync(path.join(x, 'openvpn'), '')); await c.call('login', { password: 'demo-password' }); await c.call('settings', { ...SET, order: 'mine', spare: true }); const ov = h => OV.replace('us.example.com', h + '.example.com'), wg = h => U.wg(h + '.example.com'), names = async () => (await c.call('status')).profiles.map(p => p.name).join();
  const saved = i => vault(path.join(d, 'secrets.key')).show(JSON.parse(fs.readFileSync(path.join(d, 'config.json'), 'utf8')).profiles[i].pass), dials = () => fs.readFileSync(path.join(d, 'calls'), 'utf8').split('link add vpn0').length - 1;
  const files = [{ name: 'nl', text: wg('nl') }, { name: 'ch', text: ov('ch') }, { name: 'us', text: ov('us') }], id = (await c.call('addLogin', { name: 'Provider', user: 'me', pass: 'word' })).id;
  // a look first, which adds nothing
  let r = await c.call('checkProfiles', { files: [...files, { name: 'twin', text: wg('nl') + '\n' }, { name: 'notes', text: 'x' }, { name: 'none' }] }); A.equal(r.code, 200, r.text); A.deepEqual(r.files.slice(0, 3).map(f => [f.type, f.server, f.needsAuth]), [['wireguard', 'nl.example.com', false], ['openvpn', 'ch.example.com', true], ['openvpn', 'us.example.com', true]]);
  A.match(r.files[3].error, /same file as "nl"/); A.ok(r.files[4].error && r.files[5].error); A.equal(await names(), '');
  // one bad file, no login or too many: none is added
  r = await c.call('addProfiles', { files: [...files, { name: 'notes', text: 'x' }], login: id }); A.equal(r.code, 400); A.match(r.text, /notes/); A.equal((await c.call('addProfiles', { files })).code, 400); r = await c.call('addProfiles', { files, login: 'gone' }); A.deepEqual([r.code, r.field], [400, 'login']);
  for (const x of [[], 'x', undefined, [null]]) A.equal((await c.call('addProfiles', { files: x, login: id })).code, 400); A.equal(await names(), '');
  r = await c.call('addProfiles', { files, login: id }); A.deepEqual([r.code, r.added], [200, 3], r.text); let s = await c.on(); A.equal(s.profiles[0].current, true); A.equal(dials(), 1, 'connects once'); A.deepEqual(s.profiles.map(p => [p.name, p.login]), [['nl', ''], ['ch', id], ['us', id]]); A.deepEqual([saved(0), saved(1), saved(2)], ['', 'word', 'word']);
  A.match((await c.call('checkProfiles', { files: files.slice(1) })).files[0].error, /"ch"/, 'added before');
  // the one in use and the hot spare go together. The one that is left takes over
  s = await c.until(x => x.spare && x.spare.state === 'ready', 'spare'); A.equal(s.spare.name, 'ch'); const [nl, ch, us] = s.profiles.map(p => p.id);
  for (const ids of [[nl, 'zz'], [], 'x', undefined]) A.equal((await c.call('removeProfiles', { ids })).code, 400); A.equal(await names(), 'nl,ch,us', 'none was deleted');
  A.equal((await c.call('removeProfiles', { ids: [ch, nl, nl] })).code, 200); s = await c.until(x => x.current === us && x.state === 'connected' && !x.busy, 'the last one took over'); A.equal(s.publicIp, '198.51.100.140'); A.equal(await names(), 'us'); await c.until(x => x.spare.state === 'none', 'no spare');
  // big sets fit, and deleting everything only stops
  const big = Array.from({ length: 38 }, (_, i) => ({ name: 'v' + i, text: ov('v' + i) + '#' + 'x'.repeat(23000) })); r = await c.call('addProfiles', { files: big, login: id }); A.deepEqual([r.code, r.added], [200, 38], r.text); A.equal((await c.call('addProfile', { name: 'more', text: wg('nl') })).code, 200, 'there is no limit');
  s = await c.call('status'); A.equal(s.current, us, 'not interrupted'); A.equal((await c.call('removeProfiles', { ids: s.profiles.map(p => p.id) })).code, 200); s = await c.until(x => x.state === 'stopped' && !x.busy, 'stopped'); A.deepEqual(s.profiles, []); A.equal(s.enabled, true); A.equal(s.logins.length, 1); noLeaks(d);
});
test('Live: the public addresses at home and of every connected VPN', async t => {
  const { d, c } = await boot(t), says = ip => fs.writeFileSync(path.join(d, 'router'), ip); await c.call('login', { password: 'demo-password' }); let s = await c.call('status'); A.deepEqual([s.connected, s.home.now], [[], '']);
  await c.call('settings', { ...SET, homeIp: '192.0.2.77', spare: true }); await add(c, 'nl', 'ch', 'us'); await c.on(); s = await c.until(x => x.connected.length === 2, 'the hot spare'); const [nl, ch] = s.profiles.map(p => p.id);
  A.deepEqual(s.connected, [{ id: nl, ip: '198.51.100.24', spare: false }, { id: ch, ip: '198.51.100.88', spare: true }]); A.equal(s.home.now, '192.0.2.77', 'from the settings, while the router says nothing');
  says('192.0.2.99'); s = await c.until(x => x.home.now === '192.0.2.99', 'the router to answer'); A.equal(s.home.ip, '192.0.2.77', 'the leak tests keep to the settings');
  says('100.64.0.9'); await c.until(x => x.home.now === '192.0.2.77', 'an address behind another router not to count');
  await c.call('disconnect'); s = await c.until(x => x.state === 'stopped' && !x.busy, 'stopped'); A.deepEqual(s.connected, []); noLeaks(d);
});
test('Hot spare: takes over without connecting, whatever the kernel can rename, and nothing leaks', async t => {
  const { d, c, flag } = await boot(t); await c.call('login', { password: 'demo-password' }); A.equal((await c.call('status')).settings.spare, false, 'off by default'); await c.call('addClient', { name: 'pc', ip: '192.168.70.51' }); const on = { ...SET, spare: true }; await add(c, 'nl', 'ch', 'us'); await c.on(); A.equal((await c.call('settings', on)).code, 200);
  const calls = () => fs.readFileSync(path.join(d, 'calls'), 'utf8'), dials = () => calls().split('link add vpn0').length - 1, ready = name => c.until(s => s.spare && s.spare.state === 'ready' && s.spare.name === name && !s.busy, `${name} is the spare`);
  await ready('ch'); let was = dials(); flag('dead-203.0.113.9'); await c.until(s => s.publicIp === CH && s.state === 'connected', 'the spare takes over'); A.equal(dials(), was, 'without connecting anything'); await ready('us');
  flag('no-rename'); flag('dead-203.0.113.10'); flag('dead-203.0.113.9', false); let s = await c.until(x => x.state === 'connected' && x.publicIp === US, 'a spare that cannot be renamed is connected again'); A.ok(s.events.some(e => /could not take over/.test(e.m))); flag('no-rename', false); flag('dead-203.0.113.10', false);
  await c.call('use', { id: s.profiles[0].id }); await c.until(x => x.publicIp === NL && x.state === 'connected', 'back to the first'); await ready('ch'); flag('dead-203.0.113.10'); s = await ready('us'); A.ok(!s.profiles[1].result.ok, 'a spare that fails is replaced'); flag('dead-203.0.113.10', false);
  await c.call('speedNow'); await c.until(x => x.profiles.every(p => p.speed && p.speed.mbps) && !x.speed.running, 'speed tests work beside it'); for (const l of await c.tests(['drop', 'switching', 'none'])) A.ok(l.ok, JSON.stringify(l)); s = await c.on(); A.equal(s.publicIp, NL, 'the leak tests end where they began');
  await c.call('enableProfile', { id: s.profiles[1].id, on: false }); await ready('us'); await c.call('enableProfile', { id: s.profiles[2].id, on: false }); await c.until(x => x.spare.state === 'none', 'nothing left'); await c.call('enableProfile', { id: s.profiles[2].id, on: true }); await ready('us');
  await c.call('settings', SET); await c.until(x => x.spare === null && !x.busy, 'off'); await wait(300); A.ok(calls().lastIndexOf('link del vpn2') > calls().lastIndexOf('link add vpn2')); await c.call('settings', on); await ready('us'); await c.call('disconnect'); await c.until(x => x.state === 'stopped' && !x.busy, 'stopped'); A.ok(calls().lastIndexOf('link del vpn2') > calls().lastIndexOf('link add vpn2'), 'gone with the VPN'); noLeaks(d);
});
const happened = async (c, b = { days: 1 }) => JSON.parse((await c.call('activity', b)).text).list, logged = async (c, b = {}) => JSON.parse((await c.call('lines', { days: 1, ...b })).text).list.map(l => `${l.s} ${l.m}`).join('\n');
test('Activity: says why each VPN and hot spare was chosen, and survives a restart', async t => {
  const { d, port, c, ps, flag } = await boot(t), find = async re => (await happened(c)).find(e => re.test(e.m)), why = async re => { const e = await find(re); A.ok(e, `${re} in ${JSON.stringify(await happened(c), null, 1)}`); return (e.why || []).join('. '); };
  await c.call('login', { password: 'demo-password' }); const on = { ...SET, spare: true }; await c.call('settings', on); A.match(await why(/^Settings changed$/), /hot spare/i); await add(c, 'nl', 'ch', 'us'); await c.on();
  A.match(await why(/^Connected to "nl"/), /^It is the first VPN that can be used\. VPNs are used in the order of the list/); await c.until(s => s.spare && s.spare.state === 'ready', 'spare'); await c.until(async () => await find(/^"ch" is connected as the hot spare$/), 'told');
  A.match(await why(/^"ch" is connected as the hot spare$/), /^It is the next one after "nl"/); A.deepEqual((await find(/^"ch" is connected as the hot spare$/)).list.map(x => x.name), ['nl', 'ch', 'us']);
  flag('dead-203.0.113.9'); let s = await c.until(x => x.publicIp === CH && x.state === 'connected', 'the spare takes over');
  A.match(await why(/^Connected to "ch"/), /^"nl" dropped: it stopped passing traffic\. .*"ch" was the hot spare, so it came first\. It was connected already as the hot spare, so it took over at once$/);
  A.equal((await find(/^"nl" dropped/)).level, 'warn'); A.ok((await happened(c, { days: 1, bad: true })).every(e => e.level)); const own = s.events.find(e => /^Connected to "ch"/.test(e.m)); A.deepEqual([own.kind, own.more, /dropped/.test(own.why), own.list], ['vpn', true, true, undefined]);
  await c.call('enableProfile', { id: s.profiles[2].id, on: false }); await c.until(async () => await find(/^The hot spare "us" was closed$/) || await find(/"us" is connected as the hot spare/), 'the spare changes');
  await c.call('use', { id: s.profiles[1].id }); await c.until(async () => (await happened(c)).some(e => /^Connected to "ch"/.test(e.m) && /^You picked it by hand/.test(e.why[0])), 'picked'); await c.call('settings', SET); await c.until(async () => !(await c.call('status')).spare, 'off');
  flag('dead-203.0.113.10'); await c.until(x => x.state !== 'connected', 'all dead'); await c.until(x => x.events.some(e => /^No VPN is working/.test(e.m)), 'a whole round'); await wait(2500); const n = (await happened(c)).filter(e => /^"ch" failed/.test(e.m)).length; A.ok(n >= 1 && n <= 2, `${n}: the same failure is told once`); A.equal((await happened(c)).filter(e => /^No VPN is working/.test(e.m)).length, 1); A.match(await logged(c), /net Trying again/);
  const one = await find(/^No VPN is working/); A.deepEqual(await happened(c, { at: one.t }), [one]); const before = (await happened(c)).length;
  // stopped the hard way, so it says so
  ps.forEach(p => p.kill('SIGKILL')); await wait(300); const again = U.start(d, port); t.after(() => again.forEach(p => p.kill())); for (let i = 0; i < 100; i++) { if (await c.call('login', { password: 'demo-password' }).then(r => r.code === 200, () => 0)) break; await wait(100); }
  await c.until(async () => (await happened(c)).length > before, 'still there'); A.match(await why(/^CMDvpn .* started$/), /^It was not stopped properly/); A.ok(await find(/^Connected to "nl"/)); A.ok((await c.call('status')).events.some(e => /^CMDvpn/.test(e.m)));
  A.equal((await c.call('clearLog', { what: 'x' })).code, 400); await c.call('clearLog', { what: 'activity' }); A.ok(!await find(/^Connected to "ch"/)); A.ok(await find(/^The activity list was cleared$/));
});
test('Activity: wrong passwords are told, and nobody outside can add a line', async t => {
  const { d, c } = await boot(t); for (let i = 0; i < 5; i++) await c.call('login', { password: 'no' }); A.equal((await c.call('webNote', { what: 'in' })).code, 401); const all = () => fs.readdirSync(path.join(d, 'log')).map(f => fs.readFileSync(path.join(d, 'log', f), 'utf8')).join('');
  for (let i = 0; i < 50 && !/5 wrong web/.test(all()); i++) await wait(50); A.match(all(), /5 wrong web passwords in a row from 127\.0\.0\.1/);
});
test('Activity: changes to clients and ports, and the log of every service with its filters', async t => {
  const { d, c } = await boot(t), find = async re => { const l = await happened(c), e = l.find(x => re.test(x.m)); A.ok(e, `${re} in ${l.map(x => x.m).join(' | ')}`); return e; }; await c.call('login', { password: 'demo-password' }); A.equal((await c.call('webNote', { what: 'in' })).code, 404, 'not from outside'); await c.until(async () => (await happened(c)).some(e => /^Signed in to the web page from 127/.test(e.m)), 'signed in');
  await add(c, 'nl'); let s = await c.on(); await c.call('addClient', { name: 'pc', ip: '192.168.70.51' }); s = await c.call('status'); const pc = s.clients[0]; A.equal((await c.call('editClient', { id: pc.id, name: 'desk', ip: pc.ip, mac: '', via: `v:${s.profiles[0].id}` })).code, 200);
  A.deepEqual((await find(/^Client "desk" changed$/)).why, ['Its name was "pc"', 'It now uses only "nl"']); const f = await c.call('forward', { client: pc.id, proto: 'tcp', port: 6881, toPort: 6881 }); A.equal(f.code, 200, f.text); await find(/^Forwarded port 6881 added$/);
  fs.writeFileSync(path.join(d, 'logs/ovpn/log'), JSON.stringify({ t: Date.now(), l: 'warn', m: 'TLS Error: from OpenVPN' }) + '\n'); A.match(await logged(c, { service: 'ovpn' }), /^ovpn TLS Error: from OpenVPN$/); A.match(await logged(c, { level: 'debug', text: '$ ip' }), /net \$ ip /); A.doesNotMatch(await logged(c), /\$ ip /);
  const e = await find(/^Client "desk" changed$/); A.equal(await logged(c, { since: e.t - 20, until: e.t }).then(x => /desk/.test(x) && !/Connected/.test(x)), true); A.equal(await logged(c, { since: Date.now() + 1000 }), '');
  A.doesNotMatch(await logged(c, { level: 'debug' }), /demo-password|PrivateKey/i); for (const b of [{ service: 'x' }, { level: 'x' }]) A.equal((await c.call('lines', b)).code, 400);
  for (const [k, v] of [['keepActivity', 0], ['keepLog', 91]]) A.equal((await c.call('settings', { ...SET, stats: { names: true, keepNames: 7, keep: 365, [k]: v } })).field, k); A.equal((await c.call('settings', { ...SET, stats: { keepLog: 2 } })).code, 200); A.equal((await c.call('status')).settings.stats.keepLog, 2);
});
test('Journal: what services say is read once, filtered, and kept for as long as you chose', () => {
  const { createJournal } = require('../app/journal'), d = U.temp(), root = path.join(d, 'logs'), f = path.join(root, 'ovpn/log'); fs.mkdirSync(path.dirname(f), { recursive: true }); let now = new Date(2027, 0, 10, 12).getTime(); const days = { activity: 30, log: 3 };
  const make = () => createJournal(path.join(d, 'log'), { root, keep: () => days, nameOf: id => ({ ab: 'nl' })[id], now: () => now }), say = (m, x = {}) => fs.appendFileSync(f, JSON.stringify({ t: now++, l: 'info', m, ...x }) + '\n'), got = (j, b = {}) => j.lines(b).list.map(l => l.m);
  let j = make(); A.ok(j.ended); say('one', { id: 'ab' }); fs.appendFileSync(f, '{"t":1,"m":"cut o'); A.deepEqual(got(j), ['"nl": one']); fs.appendFileSync(f, 'ff"}\nnonsense\n[1]\nnull\n{"m":5}\n'); say('two\x1b[31m', { l: 'error', id: {} }); A.deepEqual(got(j).slice(-1), ['two [31m']); A.equal(got(j).length, 3, 'nothing twice');
  fs.renameSync(f, f + '.old'); say('three'); A.ok(got(j).includes('three')); A.equal(got(j).filter(m => /one/.test(m)).length, 1); now += 1000; j.log('net', 'debug', 'detail'); A.ok(!got(j).includes('detail')); A.ok(got(j, { level: 'debug' }).includes('detail')); A.deepEqual(got(j, { level: 'error' }), ['two [31m']); A.deepEqual(got(j, { text: 'THREE' }), ['three']); A.deepEqual(got(j, { service: 'net', level: 'debug' }), ['detail']);
  now += 1000; j = make(); A.ok(!j.ended); A.equal(got(j).filter(m => m === 'three').length, 1, 'nor after a restart'); j.log('net', 'info', 'Stopping'); j = make(); A.ok(j.ended);
  if (process.platform !== 'win32') { fs.rmSync(f); fs.symlinkSync('/etc/hostname', f); j.collect(); fs.rmSync(f); }
  const a = j.add({ kind: 'vpn', m: 'a' }), b = j.add({ kind: 'vpn', m: 'b', level: 'warn' }); A.ok(b.t > a.t); A.deepEqual(j.activity({ bad: true }).list.map(e => e.m), ['b']); A.deepEqual(make().recent(5).map(e => e.m), ['b', 'a']);
  now += 4 * 864e5; j.log('net', 'info', 'new day'); A.deepEqual(got(j), ['new day'], 'the log is gone after 3 days'); A.equal(j.activity({}).list.length, 2); for (let i = 0; i < 3000; i++) j.log('dns', 'info', 'x'.repeat(1000)); A.ok(fs.readdirSync(path.join(d, 'log')).every(x => fs.statSync(path.join(d, 'log', x)).size < 2e6)); days.activity = 1; j.prune(); A.equal(j.activity({}).list.length, 0);
});
test('Going back up the list: once stable, once a day, or not at all, and never when told to stay', async t => {
  const { d, c, flag } = await boot(t); await c.call('login', { password: 'demo-password' }); A.equal((await c.call('settings', SET)).code, 200); await add(c, 'nl', 'ch', 'us'); let s = await c.on(); const [nl, ch] = s.profiles.map(p => p.id), fall = async () => { flag('dead-203.0.113.9'); await c.until(x => x.current === ch && x.state === 'connected', 'failover'); };
  await fall(); flag('dead-203.0.113.9', false); await wait(1500); A.equal((await c.call('status')).current, ch, 'off: it stays'); A.equal((await c.call('status')).failback, null);
  flag('dead-203.0.113.9'); A.equal((await c.call('settings', FAST)).code, 200); await wait(1800); s = await c.call('status'); A.equal(s.current, ch, 'the first one still fails'); A.equal(s.failback.state, 'waiting'); A.ok(!s.profiles[0].result.ok);
  const at = Date.now(); flag('dead-203.0.113.9', false); await c.until(x => x.failback && x.failback.state === 'steady', 'works again, being watched'); await c.until(x => x.current === nl && x.state === 'connected', 'back'); A.ok(Date.now() - at > 1100, 'only after it kept working'); A.ok((await c.call('status')).events.some(e => /Switching back to "nl"/.test(e.m)));
  await c.call('use', { id: ch }); await c.until(x => x.current === ch && x.state === 'connected', 'picked by hand'); await wait(2600); s = await c.call('status'); A.equal(s.current, ch, 'a manual choice is kept'); A.equal(s.failback.state, 'manual');
  await c.call('settings', { ...FAST, failback: { ...FAST.failback, manual: true, after: 0 } }); await c.until(x => x.current === nl && x.state === 'connected', 'unless told otherwise');
  await c.call('settings', { ...FAST, failback: { ...FAST.failback, mode: 'daily', at: '03:00' } }); await fall(); flag('dead-203.0.113.9', false); await wait(1500); s = await c.call('status'); A.equal(s.current, ch); A.equal(s.failback.state, 'daily'); A.equal(new Date(s.failback.at).getMinutes(), 0); A.ok(s.failback.at > Date.now());
  for (const [k, v] of [['mode', 'x'], ['after', -1], ['every', 0], ['at', '25:00'], ['wait', 99], ['to', 'x']]) A.equal((await c.call('settings', { ...FAST, failback: { ...FAST.failback, [k]: v } })).field, k); noLeaks(d);
});
test('Leak tests: a provider that gives each connection another address is no leak', async t => {
  const { c, flag } = await boot(t); await c.call('login', { password: 'demo-password' }); await c.call('settings', SET); flag('rotating'); await add(c, 'nl'); const before = (await c.on()).publicIp;
  let r = await c.tests(['drop']); A.ok(r[0].ok, JSON.stringify(r)); A.notEqual((await c.on()).publicIp, before, 'it did get another one');
  await add(c, 'ch'); r = await c.tests(['drop', 'switching']); A.deepEqual(r.map(x => x.ok), [true, true], JSON.stringify(r)); await c.on();
  flag('weak-both'); r = await c.tests(['drop']); A.ok(!r[0].checks[0].ok); A.match(r[0].checks[0].detail, /192\.0\.2\.77/, 'the home address still counts as a leak');
  A.ok((await c.call('status')).lastLeak.leak); const l = JSON.parse((await c.call('history')).text).leaks[0]; await c.call('dismiss', { kind: 'leaks', t: l.t }); const s = await c.call('status'); A.ok(!s.lastLeak.leak && s.lastLeak.dismissed && !s.lastLeak.ok);
  let x; for (let i = 0; i < 60 && !(x && x.log); i++) { x = JSON.parse((await c.call('history')).text).leaks[0]; await new Promise(r => setTimeout(r, 50)); } const text = (await c.call('testLog', { kind: 'leaks', t: x.t })).text; A.match(text, /Leak test "VPN fails suddenly" started[^]*LEAK: No traffic left[^]*192\.0\.2\.77[^]*\$ ip -4 rule show/); A.doesNotMatch(text, /PrivateKey/);
  for (const b of [{ kind: 'leaks', t: 1 }, { kind: '../x', t: x.t }, { kind: 'leaks', t: '../config' }]) A.equal((await c.call('testLog', b)).code, 400);
});
test('Leak watch: quiet when sound, repairs a removed kill switch, and notices the home address', async t => {
  const { d, port, c, flag } = await boot(t), W = { ...SET, leakWatch: 1 }; await c.call('login', { password: 'demo-password' }); await c.call('settings', W); let s = await c.until(x => x.watch.t, 'runs without a VPN too'); A.ok(s.watch.ok);
  await add(c, 'nl'); await c.on(); s = await c.until(x => x.watch.checks.length >= 5, 'full look'); A.ok(s.watch.ok, JSON.stringify(s.watch)); A.equal(JSON.parse((await get(port + 1, '/health')).body).leakWatch, 'passed');
  flag('unlocked'); s = await c.until(x => !x.watch.ok, 'missing routing lock'); A.ok(!s.watch.leak); A.match(s.watch.checks.find(x => !x.ok).detail, /was gone\. It was added again\. Missing: 5094, .*5099, .*32800$/, 'also 5099, where another rule sits'); await c.until(x => x.watch.ok, 'added again');
  flag('holed'); s = await c.until(x => x.watch.leak, 'noticed'); A.match(s.watch.checks[0].detail, /not loaded\. It was loaded again/); A.equal((await get(port + 1, '/health')).code, 503); await c.until(x => x.watch.ok, 'and repaired'); A.equal((await get(port + 1, '/health')).code, 200);
  await c.call('settings', { ...W, homeIp: '198.51.100.24' }); s = await c.until(x => x.watch.leak, 'home address'); A.equal(s.watch.checks.filter(x => x.leak).length, 2);
  const found = async () => JSON.parse((await c.call('history')).text).watch[0]; await c.call('settings', { ...W, homeIp: '198.51.100.24', leakWatch: 60 }); let f = await c.until(async x => (await found()).leak && x.watch.leak, 'kept').then(found); const health = async () => JSON.parse((await get(port + 1, '/health')).body).leakWatch;
  const bad = async () => JSON.parse((await c.call('stats', { days: 1 })).text).bad, n = await bad(); A.ok(n >= 3, `${n} problems counted`);
  const listed = async days => JSON.parse((await c.call('watchFound', { days })).text); let w = await listed(1); A.equal(w.length, n, 'each counted one can be looked at'); A.equal(w[0].t, f.t); A.ok(w.every(x => x.checks.length && x.checks.every(y => !y.ok)));
  await c.call('dismiss', { kind: 'watch', t: f.t }); w = await listed(1); A.ok(w[0].dismissed && w.length === n, 'still listed'); A.equal(await bad(), n - 1, 'no problem in the statistics any more'); await c.call('dismiss', { kind: 'watch', t: f.t }); A.equal(await bad(), n - 1); await c.call('dismiss', { kind: 'watch', t: f.t, on: false }); A.equal(await bad(), n);
  A.equal(await health(), 'leak'); A.equal((await c.call('dismiss', { kind: 'watch', t: f.t })).code, 200); s = await c.call('status'); A.ok(!s.watch.leak && s.watch.dismissed && !s.watch.ok); A.equal(await health(), 'false alarm'); A.ok((await found()).dismissed);
  await c.call('dismiss', { kind: 'watch', t: f.t, on: false }); A.equal(await health(), 'leak'); A.equal((await c.call('dismiss', { kind: 'speeds', t: f.t })).code, 400); A.ok(JSON.parse((await c.call('history')).text).watch.length >= 2); await c.call('settings', { ...W, leakWatch: 0 }); s = await c.call('status'); A.ok(s.watch.ok && !s.watch.t); noLeaks(d);
});
test('Leak watch: the home address can be a hostname, looked up again each time', async t => {
  const { d, c, flag } = await boot(t), W = { ...SET, leakWatch: 1 }, dnsCheck = s => s.watch.checks.find(x => /^DNS/.test(x.name)); await c.call('login', { password: 'demo-password' });
  for (const homeIp of ['localhost', '1.2.3', '300.1.1.1', 'a b.com', '-x.com', 'x.com;id']) A.equal((await c.call('settings', { ...W, homeIp })).field, 'homeIp', homeIp);
  await c.call('settings', { ...W, homeIp: 'home.example.com' }); let s = await c.call('status'); A.deepEqual([s.settings.homeIp, s.home.ip, s.home.error], ['home.example.com', '', ''], 'not looked up without a VPN');
  await add(c, 'nl'); await c.on(); s = await c.until(x => x.home.ip, 'looked up'); A.equal(s.home.ip, '203.0.113.77', 'the public one'); s = await c.until(x => x.watch.checks.length >= 5, 'full look'); A.ok(s.watch.ok, JSON.stringify(s.watch)); A.doesNotMatch(dnsCheck(s).detail, /Not compared/);
  flag('home-moved'); s = await c.until(x => x.watch.leak, 'the new address counts'); A.equal(s.home.ip, '198.51.100.24'); A.equal(s.watch.checks.filter(x => x.leak).length, 2);
  flag('home-gone'); s = await c.until(x => x.home.error, 'no answer'); A.equal(s.home.ip, '198.51.100.24', 'the last answer still counts'); A.ok(s.watch.leak);
  await c.call('settings', { ...W, homeIp: 'inside.example.com' }); s = await c.until(x => x.home.error, 'private address'); A.equal(s.home.ip, ''); s = await c.until(x => x.watch.ok && dnsCheck(x), 'nothing to compare with'); A.match(dnsCheck(s).detail, /inside\.example\.com could not be looked up/);
  await c.call('settings', { ...W, homeIp: '203.0.113.5' }); s = await c.call('status'); A.deepEqual([s.home.ip, s.home.error], ['203.0.113.5', '']); noLeaks(d);
});
test('Usage: address history, time in use, hostnames and the VPN each client used', async t => {
  const { d, port, c, ps } = await boot(t); await c.call('login', { password: 'demo-password' }); await c.call('settings', SET); await c.call('addClient', { name: 'qb', ip: '192.168.70.51' }); await add(c, 'nl', 'ch'); let s = await c.on(); const [nl, ch] = s.profiles.map(p => p.id), qb = s.clients[0], json = async (n, b) => JSON.parse((await c.call(n, b)).text);
  fs.writeFileSync(path.join(d, 'dns-names.json'), JSON.stringify({ run: 'a', items: [[1, '192.168.70.51', M(51), 'one.com'], [2, '192.168.70.51', M(51), 'one.com'], [3, '192.168.70.99', M(99), 'stranger.com']] })); fs.writeFileSync(path.join(d, 'proxy-names.json'), JSON.stringify({ run: 'b', items: [[1, '192.168.70.9', qb.user, 'two.com']] }));
  await wait(600); await c.call('use', { id: ch }); await c.until(x => x.current === ch && x.state === 'connected', 'second'); await wait(600);
  const n = await json('names', { days: 7 }); A.deepEqual(n.list.map(x => [x.name, x.n]), [['one.com', 2], ['two.com', 1]], 'counted once, and only for clients');
  const o = await json('stats', { days: 7 }); A.equal(o.days.length, 7); A.deepEqual(o.sessions.map(x => [x.name, x.why, x.end]), [['ch', 'manual', ''], ['nl', 'start', 'switched']]); A.equal(o.clients[0].hosts, 2); A.deepEqual(Object.keys(o.clients[0].vpn).sort(), [nl, ch].sort()); A.ok(o.vpns.every(v => v.ms > 0 && v.connects === 1));
  const v = await json('vpnStats', { id: nl, days: 1 }); A.equal(v.ips[0].ip, '198.51.100.24'); A.equal(v.ips[0].times, 1); A.ok(v.total.ms > 300); const u = await json('clientStats', { id: qb.id, days: 1 }); A.deepEqual(u.spells.map(x => x.name), ['ch', 'nl']); A.equal(u.hosts.total, 2); s = await c.call('status'); A.equal(s.clients[0].vpn, ch); A.ok(!s.text.includes('"ips"'));
  A.equal((await c.call('editClient', { id: qb.id, name: 'qb', ip: '192.168.70.51', user: qb.user, names: false })).code, 200); fs.writeFileSync(path.join(d, 'proxy-names.json'), JSON.stringify({ run: 'b', items: [[2, '192.168.70.9', qb.user, 'three.com']] })); await wait(400); A.equal((await json('names', { days: 7 })).total, 0, 'switched off for this client, and its names deleted'); A.equal((await json('stats', { days: 1 })).clients.length, 1, 'the rest stays');
  await c.call('editClient', { id: qb.id, name: 'qb', ip: '192.168.70.51', user: qb.user, names: true }); fs.writeFileSync(path.join(d, 'proxy-names.json'), JSON.stringify({ run: 'b', items: [[3, '192.168.70.9', qb.user, 'four.com']] })); await wait(400);
  A.equal((await c.call('timezone', { zone: 'Africa/Abidjan' })).code, 200); A.equal((await c.call('status')).settings.timezone, 'Africa/Abidjan'); await c.call('timezone', { zone: 'Europe/Paris' }); A.equal((await c.call('status')).settings.timezone, 'Africa/Abidjan', 'only the first time'); A.equal((await c.call('settings', { ...SET, timezone: 'Mars/Base' })).field, 'timezone');
  await Promise.all(ps.map(p => new Promise(r => { p.on('exit', r); p.kill(); }))); const again = U.start(d, port); t.after(() => again.forEach(p => p.kill())); for (let i = 0; i < 100; i++) { if (await c.call('methods').then(() => 1, () => 0)) break; await wait(100); } await c.call('login', { password: 'demo-password' }); await c.on();
  A.equal((await json('names', { days: 7 })).lookups, 1, 'not counted again after a restart'); A.equal((await json('stats', { days: 1 })).sessions.at(-1).name, 'nl'); await c.call('clearStats', { what: 'names' }); A.equal((await json('names', { days: 7 })).total, 0); await c.call('removeClient', { id: qb.id }); A.equal((await json('stats', { days: 1 })).clients.length, 0); noLeaks(d);
});
test('Clients: new devices are approved automatically only when that is switched on', async t => {
  const { d, c } = await boot(t); await c.call('login', { password: 'demo-password' }); await add(c, 'nl'); let s = await c.on();
  s = await c.until(x => x.unknown.length, 'a waiting device'); A.equal(s.settings.autoApprove, false, 'off by default'); await wait(1500); s = await c.call('status'); A.deepEqual([s.clients.length, s.unknown.length > 0], [0, true]);
  A.equal((await c.call('settings', { ...s.settings, autoApprove: true })).code, 200); s = await c.until(x => !x.unknown.length, 'all approved');
  const tv = s.clients.find(x => x.mac === M(77)), n = s.clients.length; A.deepEqual([tv.ip, tv.enabled], ['', true]); A.ok(s.events.some(e => /automatically/.test(e.m)));
  A.equal((await c.call('enableClient', { id: tv.id, on: false })).code, 200); await wait(1500); s = await c.call('status'); A.deepEqual([s.clients.length, s.clients.find(x => x.id === tv.id).enabled], [n, false], 'one that is switched off stays off');
});
test('Clients: hours of the week and an end time, over midnight and when the clocks change', () => {
  const access = require('../app/access'), was = process.env.TZ; process.env.TZ = 'America/New_York'; const t = (...a) => new Date(2026, ...a).getTime(); // 2026-12-27 is a Sunday
  try {
    const day = { enabled: true, hours: [{ days: [1, 2, 3, 4, 5], from: '08:00', to: '17:00' }] }, night = { enabled: true, hours: [{ days: [5], from: '22:00', to: '02:00' }] }, all = { enabled: true, hours: [{ days: [0, 1, 2, 3, 4, 5, 6], from: '00:00', to: '00:00' }] };
    A.deepEqual(access.look(day, t(11, 27, 12)), { open: false, why: 'hours', next: t(11, 28, 8) }); A.deepEqual(access.look(day, t(11, 28, 8)), { open: true, why: '', next: t(11, 28, 17) }); A.equal(access.allowed(day, t(11, 28, 17)), false);
    A.deepEqual(access.look(night, t(11, 26, 1)), { open: true, why: '', next: t(11, 26, 2) }); A.equal(access.allowed(night, t(11, 25, 1)), false, 'the early hours belong to the day before'); A.deepEqual(access.look(all, t(11, 27, 12)), { open: true, why: '', next: 0 });
    A.equal(access.look(day, t(10, 1, 12)).next, t(10, 2, 8), 'the day the clocks go back'); A.equal(access.look(day, t(2, 8, 1)).next, t(2, 9, 8), 'and forward');
    A.deepEqual(access.look({ ...day, until: t(11, 28, 12) }, t(11, 28, 9)), { open: true, why: '', next: t(11, 28, 12) }); A.deepEqual(access.look({ ...day, until: t(11, 28, 12) }, t(11, 28, 12)), { open: false, why: 'ended', next: 0 }); A.equal(access.look({ ...day, until: t(11, 28, 7) }, t(11, 27, 12)).next, 0); A.equal(access.look({ ...day, enabled: false }, t(11, 28, 9)).why, 'off');
  } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
});
test('Clients: access ends by itself, also during a leak test, and automatic approval does not bring it back', async t => {
  const { d, c } = await boot(t, d => fs.writeFileSync(path.join(d, 'config.json'), JSON.stringify({ autoApprove: true, clients: [{ id: 'old', name: 'Guest', ip: '192.168.70.88', lastMac: M(77), until: 1000, enabled: true, user: 'guest', salt: 'aa', hash: '0'.repeat(64) }] })));
  await c.call('login', { password: 'demo-password' }); await add(c, 'nl', 'ch'); await c.on(); let s = await c.until(x => x.unknown.some(u => u.mac === M(77)), 'the device at another address'); await wait(1500); s = await c.call('status'); A.ok(s.clients.length > 1 && !s.clients.some(x => x.mac === M(77)), 'others are approved, but not this one again'); A.equal(s.clients[0].access.why, 'ended'); await c.call('settings', { ...s.settings, autoApprove: false }); for (const x of s.clients.slice(1)) await c.call('removeClient', { id: x.id });
  const rules = () => { const x = fs.readFileSync(path.join(d, 'calls'), 'utf8'); return nft.load(x.slice(x.lastIndexOf('table inet vpngw {}'))); }, out = () => nft.send(rules(), from(51, { oif: 'vpn0', state: 'established' })), users = () => JSON.parse(fs.readFileSync(path.join(d, 'socks.json'), 'utf8')).users.map(u => u.user);
  for (const [field, b] of [['until', { until: 5 }], ['until', { until: 'x' }], ['hours', { hours: [{ days: [], from: '08:00', to: '09:00' }] }], ['hours', { hours: [{ days: [7], from: '08:00', to: '09:00' }] }], ['hours', { hours: [{ days: [1], from: '8', to: '09:00' }] }], ['hours', { hours: 'x' }]]) A.equal((await c.call('addClient', { name: 'x', ip: '192.168.70.51', ...b })).field, field);
  const until = Date.now() + 4000; A.equal((await c.call('addClient', { name: 'pc', ip: '192.168.70.51', until, user: 'pc' })).code, 200); s = await c.call('status'); const pc = s.clients.find(x => x.name === 'pc'); A.deepEqual(pc.access, { open: true, why: '', next: until }); A.equal((await c.call('forward', { proto: 'tcp', port: 6881, client: pc.id })).code, 200); A.equal(out(), 'vpn0'); A.ok(users().includes('pc'));
  await c.call('test', { which: Array(3).fill(['none', 'switching', 'drop', 'none', 'switching']).flat() }); const ended = async () => out() === 'blocked' && !users().includes('pc') && (s = await c.call('status')).events.some(e => /Access for "pc" ended/.test(e.m)); while (Date.now() < until || !await ended() && Date.now() < until + 3000) await wait(20);
  s = await c.call('status'); A.ok(s.tests.running, 'the leak tests are still busy'); A.equal(out(), 'blocked', 'an open connection too'); A.ok(!users().includes('pc'), 'the proxy login too'); A.ok(!/dport 6881/.test(JSON.stringify(rules()))); A.equal(nft.run(rules(), 'input', from(51, { dport: 443 })), 'drop', 'still no web page'); A.ok(s.events.some(e => /Access for "pc" ended/.test(e.m)));
  await c.until(x => !x.tests.running && !x.busy, 'tests finish'); const edit = b => c.call('editClient', { id: pc.id, name: 'pc', ip: '192.168.70.51', user: 'pc', ...b });
  A.equal((await edit({ until })).code, 200, 'an end that is over may stay'); A.equal(out(), 'blocked'); A.equal((await edit({ until: until - 5 })).field, 'until'); await c.call('enableClient', { id: pc.id, on: true }); A.equal(out(), 'vpn0', 'switching on gives access without an end'); A.equal((await c.call('status')).clients.find(x => x.id === pc.id).until, 0);
  const day = (new Date().getDay() + 3) % 7, hours = [{ days: [day], from: '08:00', to: '09:00' }]; A.equal((await edit({ hours })).code, 200); A.equal(out(), 'blocked'); s = await c.call('status'); A.equal(s.clients.find(x => x.id === pc.id).access.why, 'hours'); A.equal((await edit({})).code, 200); A.equal(out(), 'blocked', 'left out means unchanged');
  const file = JSON.parse((await c.call('export', { password: 'demo-password' })).text); A.equal((await c.call('import', { data: file })).code, 200); s = await c.on(); A.deepEqual(s.clients.map(x => [x.until, x.hours]), [[1000, []], [0, hours]], 'part of an export'); A.equal(out(), 'blocked');
  A.equal((await edit({ hours: [] })).code, 200); A.equal(out(), 'vpn0'); noLeaks(d);
});
test('Clients: the proxy login ends with the access, also when something else has just loaded the firewall', async t => {
  const { d, c } = await boot(t, undefined, { MOCK_SECOND: '1000' }), users = () => JSON.parse(fs.readFileSync(path.join(d, 'socks.json'), 'utf8')).users.map(u => u.user); await c.call('login', { password: 'demo-password' });
  A.equal((await c.call('addClient', { name: 'tv', ip: '192.168.70.77' })).code, 200); const tv = (await c.call('status')).clients[0].id, until = Date.now() + 1500; A.equal((await c.call('addClient', { name: 'pc', ip: '192.168.70.51', until, user: 'pc' })).code, 200); A.ok(users().includes('pc'), 'it works until then');
  while (Date.now() <= until) await wait(2); A.equal((await c.call('forward', { proto: 'tcp', port: 6881, client: tv })).code, 200); await wait(2500); A.ok(!users().includes('pc'), 'its login is gone');
});
test('Clients: a device the page is used from is never approved automatically', async t => {
  const { d, port, c } = await boot(t, d => fs.writeFileSync(path.join(d, 'config.json'), JSON.stringify({ autoApprove: true, managers: [M(77)] })));
  await c.call('login', { password: 'demo-password' }); const mine = x => x.unknown.find(u => u.mac === M(77)); await c.until(mine, 'the device'); await wait(1500);
  const s = await c.call('status'); A.equal(mine(s).self, true); A.ok(!s.clients.some(x => x.mac === M(77))); A.ok(!('managers' in (await c.call('export', { password: 'demo-password' })).gateway));
});
test('Data limits: periods follow the calendar, from any start, also when the clocks change', () => {
  const X = require('../app/limits'), was = process.env.TZ; process.env.TZ = 'America/New_York'; const t = (...a) => new Date(...a).getTime(), at = (n, unit, start, ...now) => { const { from, to } = X.period({ bytes: 1e9, n, unit, start }, t(...now)); return [from, to]; };
  try {
    A.deepEqual(at(1, 'month', '2026-12-01', 2026, 11, 27, 12), [t(2026, 11, 1), t(2027, 0, 1)]); A.deepEqual(at(1, 'month', '2026-01-15', 2026, 11, 14, 23, 59), [t(2026, 10, 15), t(2026, 11, 15)]); A.deepEqual(at(1, 'month', '2027-01-15', 2026, 11, 27), [t(2026, 11, 15), t(2027, 0, 15)], 'a start that lies ahead');
    A.deepEqual(at(1, 'month', '2026-01-31', 2026, 1, 28), [t(2026, 1, 28), t(2026, 2, 31)], 'a short month'); A.deepEqual(at(1, 'month', '2026-01-31', 2026, 1, 27, 23), [t(2026, 0, 31), t(2026, 1, 28)]); A.deepEqual(at(3, 'month', '2026-01-10', 2026, 3, 9), [t(2026, 0, 10), t(2026, 3, 10)]);
    A.deepEqual(at(1, 'week', '2026-12-21', 2026, 11, 27, 23), [t(2026, 11, 21), t(2026, 11, 28)]); A.deepEqual(at(2, 'day', '2026-03-07', 2026, 2, 8, 12), [t(2026, 2, 7), t(2026, 2, 9)], 'the clocks go forward'); A.deepEqual(at(1, 'day', '2026-01-01', 2026, 10, 1, 23, 30), [t(2026, 10, 1), t(2026, 10, 2)], 'and back'); A.deepEqual(at(6, 'hour', '2026-12-27', 2026, 11, 27, 13), [t(2026, 11, 27, 12), t(2026, 11, 27, 18)]);
    for (let d = 0, prev = null; d < 800; d++) { const p = X.period({ n: 1, unit: 'month', start: '2026-05-31' }, t(2026, 0, 1 + d, 9)); A.ok(p.from <= t(2026, 0, 1 + d, 9) && p.to > t(2026, 0, 1 + d, 9)); if (prev && p.k !== prev.k) A.deepEqual([p.k, p.from], [prev.k + 1, prev.to], 'one after the other'); prev = p; }
    const bad = (f, m) => Object.assign(new Error(m), { field: f }), ok = { bytes: 1e12, n: 1, unit: 'month', start: '2026-12-01' }; A.deepEqual(X.check({ ...ok, more: 1 }, bad), ok); A.equal(X.check(null, bad), null);
    for (const x of [{ bytes: 5 }, { bytes: '1e9' }, { bytes: 1e16 }, { n: 0 }, { n: 1.5 }, { n: 25 }, { unit: 'year' }, { unit: 'toString' }, { start: '2026-02-30' }, { start: '' }, { start: 5 }]) A.throws(() => X.check({ ...ok, ...x }, bad), e => e.field === 'limit', JSON.stringify(x)); A.throws(() => X.check('x', bad));
  } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
});
const MONTH = { n: 1, unit: 'month', start: '2026-01-01' };
test('Data limits: a client is blocked at its limit, also during a leak test and after a restart, until its count starts again', async t => {
  const { d, port, c, ps } = await boot(t); await c.call('login', { password: 'demo-password' }); await c.call('settings', SET); await add(c, 'nl', 'ch'); await c.on();
  const rules = () => { const x = fs.readFileSync(path.join(d, 'calls'), 'utf8'); return nft.load(x.slice(x.lastIndexOf('table inet vpngw {}'))); }, out = () => nft.send(rules(), from(51, { oif: 'vpn0', state: 'established' })), users = () => JSON.parse(fs.readFileSync(path.join(d, 'socks.json'), 'utf8')).users.map(u => u.user);
  A.equal((await c.call('addClient', { name: 'x', ip: '192.168.70.51', limit: { ...MONTH, bytes: 1 } })).field, 'limit'); A.equal((await c.call('addClient', { name: 'pc', user: 'pc', ip: '192.168.70.51' })).code, 200);
  const pc = async () => (await c.call('status')).clients.find(x => x.name === 'pc'), id = (await pc()).id, edit = b => c.call('editClient', { id, name: 'pc', ip: '192.168.70.51', user: 'pc', ...b }); await c.until(s => s.clients[0].down > 20e6, 'some traffic');
  A.equal((await edit({ limit: { ...MONTH, bytes: 1e12 } })).code, 200); let p = await pc(); A.ok(p.quota.used >= 20e6, 'starts with what was used already'); A.ok(!p.quota.full); A.equal(out(), 'vpn0');
  await c.call('test', { which: ['none', 'switching', 'drop', 'none', 'switching', 'none', 'switching', 'none'] }); const saving = edit({ limit: { ...MONTH, bytes: p.quota.used + 20e6 } }), s = await c.until(x => x.clients[0].quota.full, 'the limit'); A.ok(s.tests.running, 'the leak tests are still busy'); await c.until(() => out() === 'blocked', 'cut, an open connection too');
  p = await pc(); A.deepEqual(p.access, { open: false, why: 'data', next: p.quota.to }); A.ok(!users().includes('pc')); A.equal(nft.run(rules(), 'input', from(51, { dport: 443 })), 'drop', 'still no web page'); A.ok((await c.call('status')).events.some(e => /"pc" reached its data limit/.test(e.m)));
  await c.until(x => !x.tests.running && !x.busy, 'tests finish'); A.equal((await saving).code, 200); await c.call('enableClient', { id, on: false }); A.equal((await pc()).access.why, 'off'); await c.call('enableClient', { id, on: true }); A.equal(out(), 'blocked', 'switching it on does not help'); await c.call('clearStats', { what: 'all' }); A.ok((await pc()).quota.full, 'nor does clearing the statistics'); A.equal((await edit({})).code, 200); A.ok((await pc()).quota.full, 'left out means unchanged');
  const file = JSON.parse((await c.call('export', { password: 'demo-password' })).text); A.equal((await c.call('import', { data: file })).code, 200); await c.on(); A.ok((await pc()).quota.full, 'part of an export'); A.equal(out(), 'blocked');
  const restart = async change => { await Promise.all(ps.splice(0).map(x => new Promise(r => { x.on('exit', r); x.kill(); }))); const f = path.join(d, 'totals.json'), o = JSON.parse(fs.readFileSync(f, 'utf8')); change(o.limits.clients[id]); fs.writeFileSync(f, JSON.stringify(o)); const again = U.start(d, port); ps.push(...again); t.after(() => again.forEach(x => x.kill())); for (let i = 0; i < 100; i++) { if (await c.call('methods').then(() => 1, () => 0)) break; await wait(100); } await c.call('login', { password: 'demo-password' }); await c.on(); };
  await restart(() => {}); A.ok((await pc()).quota.full, 'after a restart'); A.equal(out(), 'blocked'); A.equal((await edit({ limit: { ...MONTH, bytes: 1e12 } })).code, 200); await restart(o => { o.k--; o.used = 2e12; }); p = await pc(); A.ok(p.quota.used < p.limit.bytes, 'a new period begins at zero');
  await edit({ limit: { ...MONTH, bytes: 1e6 } }); await c.until(x => x.clients[0].quota.full && out() === 'blocked', 'a lower limit'); A.equal((await edit({ limit: null })).code, 200); A.equal(out(), 'vpn0'); A.equal((await pc()).quota, null); A.equal((await c.call('resetLimit', { client: id })).code, 400);
  await edit({ limit: { ...MONTH, bytes: 60e6 } }); await c.until(x => x.clients[0].quota.full && out() === 'blocked', 'full again'); A.equal((await c.call('resetLimit', { client: id })).code, 200); A.equal(out(), 'vpn0', 'counting from zero'); noLeaks(d);
});
test('Data limits: a VPN at its limit makes way for the next, and clients stay blocked when all are', async t => {
  const { d, c } = await boot(t); await c.call('login', { password: 'demo-password' }); await c.call('settings', SET); const ONE = 786432000; // what every made-up tunnel carries
  for (const h of ['nl', 'ch']) A.equal((await c.call('addProfile', { name: h, text: U.wg(h + '.example.com'), limit: { ...MONTH, bytes: 5e9 } })).code, 200); let s = await c.on(); const [nl, ch] = s.profiles.map(p => p.id), limit = (id, bytes) => c.call('editProfile', { id, name: id === nl ? 'nl' : 'ch', limit: bytes && { ...MONTH, bytes } });
  await c.until(x => x.profiles[0].quota.used === ONE, 'counted'); A.equal((await limit(nl, 5)).field, 'limit'); A.equal((await limit(nl, 7e8)).code, 200); s = await c.until(x => x.current === ch && x.state === 'connected', 'the next one'); A.ok(s.profiles[0].quota.full); A.equal(s.profiles[0].drops, 0, 'not a drop'); A.ok(s.events.some(e => /"nl" reached its data limit/.test(e.m)));
  A.equal((await c.call('use', { id: nl })).code, 400); A.equal((await c.call('speedNow', { id: nl })).code, 400); await c.call('speedNow'); await c.until(x => x.profiles[1].speed && !x.speed.running, 'speed'); A.equal((await c.call('status')).profiles[0].speed, null, 'no speed test uses its data'); const r = await c.tests(['switching']); A.ok(r[0].checks[0].skipped);
  await c.call('settings', FAST); await wait(1500); s = await c.call('status'); A.equal(s.current, ch, 'never goes back up to it'); A.equal(s.failback, null); await c.call('settings', { ...SET, spare: true }); await wait(800); A.equal((await c.call('status')).spare.state, 'none', 'nor is it the hot spare'); await c.call('settings', SET);
  await limit(ch, 1e6); s = await c.until(x => x.state === 'stopped' && !x.busy, 'none left'); A.equal(s.enabled, true); const rules = fs.readFileSync(path.join(d, 'calls'), 'utf8'), dials = () => fs.readFileSync(path.join(d, 'calls'), 'utf8').split('link add vpn').length, n = dials(); A.equal(nft.send(nft.load(rules.slice(rules.lastIndexOf('table inet vpngw {}'))), { oif: 'eth0', uid: 'vpngw-net', d: '203.0.113.9', proto: 'udp', dport: 51820 }), 'blocked'); await wait(1000); A.equal(dials(), n, 'and nothing tries');
  A.equal((await c.call('connect')).code, 200); await c.until(x => x.state === 'stopped' && !x.busy, 'still none'); await limit(ch, 1e6 + 1); A.ok((await c.call('status')).profiles[1].quota.full); await c.call('resetLimit', { vpn: nl }); s = await c.until(x => x.profiles[0].connects > 1, 'connects again by itself');
  await limit(nl, 5e9); await limit(ch, 5e9); s = await c.on(); A.ok(s.profiles.every(p => !p.quota.full)); await c.call('resetLimit', { vpn: ch }); await c.call('settings', { ...SET, spare: true }); await c.until(x => x.spare.state === 'ready' && x.profiles.every(p => p.quota.used), 'the hot spare counts while it waits'); await c.until(x => !x.busy, 'idle'); s = await c.call('status'); const spare = s.profiles.find(p => p.id === s.spare.id), before = spare.quota.used; await limit(s.current, 1e6);
  s = await c.until(x => x.current === spare.id && x.state === 'connected', 'the hot spare takes over'); await wait(500); s = await c.call('status'); A.equal(s.profiles.find(p => p.id === spare.id).quota.used, before, 'what it carried as the spare is not counted twice');
  await limit(nl, null); s = await c.call('status'); A.equal(s.profiles[0].limit, null); await c.call('removeProfile', { id: ch }); await c.on(); noLeaks(d);
});
const A4 = require('../app/alerts'), T30 = 'a'.repeat(30), ALL = ['leak', 'down', 'switch', 'device'];
const FORMS = { ntfy: { server: 'https://ntfy.sh', topic: 'x_y', token: 'tk_abc' }, discord: { webhook: 'https://discord.com/api/webhooks/123456789012345678/abc-DEF_1' }, fluxer: { webhook: 'https://fluxer.com/api/webhooks/1501314400000098182/' + 'aB-_'.repeat(16) }, telegram: { token: '123456789:ABCdefghijklmnopqrstuvwxyzABCDEFGHI', chat: '-10012345' }, pushover: { user: T30, token: T30 },
  slack: { webhook: 'https://hooks.slack.com/services/T0/B0/example' }, email: { host: 'smtp.example.com', user: 'me@example.com', pass: 'p@ss/w:rd?&', from: 'me@example.com', to: 'a@example.com, b@example.com' }, gotify: { server: 'http://192.168.70.9:8080/sub/', token: 'Aabcdefghijklmn' },
  teams: { webhook: 'https://a1.b2.environment.api.powerplatform.com:443/powerautomate/automations/direct/workflows/abc/triggers/manual/paths/invoke?api-version=1&sig=abc' }, googlechat: { webhook: 'https://chat.googleapis.com/v1/spaces/AAAA/messages?key=k&token=t' }, mattermost: { webhook: 'https://chat.example.com/sub/hooks/abc123' },
  matrix: { server: 'https://matrix.example.com', token: 'syt_a_b', room: '#alerts:example.com' }, signal: { server: 'http://192.168.70.9:8080', from: '+1 555 010 0000', to: '+15550100001' }, homeassistant: { server: 'http://192.168.70.9:8123', token: 'ey.x', service: 'notify.phone' }, pushbullet: { token: 'o.abc' },
  webhook: { webhook: 'https://example.com/a?key=v%261', auth: 'Bearer a+b' }, custom: { url: 'mqtt://192.168.70.9/topic' } };
const make = (kind, fields = FORMS[kind], x = {}) => A4.clean({ name: 'n', kind, events: ALL, fields, ...x });
test('Alert services: 16 forms and a custom one, each turned into an Apprise URL without mixing up its parts', () => {
  A.deepEqual(A4.KINDS.map(k => k.id).sort(), Object.keys(FORMS).sort()); A.equal(A4.KINDS.length, 17); const url = (k, f) => A4.job(k, make(k, f).fields).url;
  for (const k of Object.keys(FORMS)) { const u = url(k); A.match(u, /^[a-z]+:\/\/\S+[^?]$/, k); }
  A.equal(url('ntfy'), 'ntfys://tk_abc@ntfy.sh/x_y?mode=private&auth=token'); A.match(url('email'), /^mailtos:\/\/me%40example\.com:p%40ss%2Fw%3Ard%3F%26@smtp\.example\.com:587\/\?smtp=/); A.equal(url('gotify'), 'gotify://192.168.70.9:8080/sub/Aabcdefghijklmn'); A.equal(url('homeassistant'), 'hassio://192.168.70.9:8123/phone?accesstoken=ey.x'); A.equal(url('webhook'), 'jsons://example.com/a?-key=v%261&%2BAuthorization=Bearer%20a%2Bb');
  const no = (field, k, f, x) => A.throws(() => make(k, { ...FORMS[k], ...f }, x), e => e.field === field, `${k} ${JSON.stringify(f)}`);
  no('webhook', 'discord', { webhook: 'https://evil.example/api/webhooks/1/a' }); no('webhook', 'slack', { webhook: '' }); no('topic', 'ntfy', { topic: 'a/b?x=1' }); no('server', 'ntfy', { server: 'file:///etc' }); no('server', 'gotify', { server: 'http://u:p@192.168.70.9' }); no('url', 'custom', { url: 'no url' }); no('to', 'email', { to: 'x' }); no('port', 'email', { port: 0 }); no('mode', 'email', { mode: 'x' }); no('events', 'ntfy', {}, { events: ['x'] }); no('name', 'ntfy', {}, { name: '' }); no('kind', 'ntfy', {}, { kind: 'x' });
  no('ip', 'ntfy', { ip: '8.8.8.8' }); no('ip', 'ntfy', { ip: '127.0.0.1' }); for (const h of ['http://ntfy', 'http://ntfy.lan', 'http://ntfy.local:80']) no('ip', 'ntfy', { server: h }); A.equal(A4.local('ntfy', make('ntfy', { ...FORMS.ntfy, server: 'http://ntfy.lan', ip: '192.168.70.9' }).fields), '192.168.70.9');
  for (const [k, f, ip] of [['ntfy', {}, ''], ['gotify', {}, '192.168.70.9'], ['custom', {}, '192.168.70.9'], ['custom', { url: 'mailto://a:b@example.com?smtp=192.168.70.8' }, '192.168.70.8'], ['custom', { url: 'json://1.1.1.1/x' }, ''], ['custom', { url: 'slack://a/b/c' }, ''], ['webhook', { webhook: 'http://192.168.70.7/x' }, '192.168.70.7']]) A.equal(A4.local(k, make(k, { ...FORMS[k], ...f }).fields), ip, k);
  const f = make('email').fields; A.ok(!JSON.stringify([A4.shown('email', f), A4.forms()]).includes('p@ss')); A.deepEqual(A4.kept('email', f), ['pass']); A.equal(A4.clean({ name: 'n', kind: 'email', events: ALL, fields: { ...FORMS.email, pass: '' } }, f).fields.pass, f.pass, 'left blank'); A.equal(make('email', { ...FORMS.email, pass: '' }, { forget: ['pass'] }).fields.pass, undefined);
  A.equal(A4.hush('email', f, `x ${A4.job('email', f).url} y ${f.pass} z`), 'x … y … z');
});
test('Alert services: Fluxer gets exactly the address that was pasted, its own or a server at home', () => {
  const id = '1501314400000098182', token = 'aB-_'.repeat(16), at = (w, x = {}) => A4.job('fluxer', make('fluxer', { webhook: `${w}/webhooks/${id}/${token}`, ...x }).fields);
  for (const [w, u] of [['https://api.fluxer.app', `fluxer://${id}/${token}?avatar=no`], ['https://api.fluxer.app/v1', `fluxer://${id}/${token}?avatar=no`], ['https://api.fluxer.com/v1', `fluxers://api.fluxer.com/${id}/${token}?mode=private&path=%2Fv1&avatar=no`], ['https://fluxer.com/api', `fluxers://fluxer.com/${id}/${token}?mode=private&path=%2Fapi&avatar=no`], ['http://192.168.70.9:8080', `fluxer://192.168.70.9:8080/${id}/${token}?mode=private&path=%2F&avatar=no`]]) A.equal(at(w).url, u);
  const home = { ip: '192.168.70.9', loose: true }; A.deepEqual(at('https://fluxer.lan/api', home), { url: `fluxers://fluxer.lan/${id}/${token}?mode=private&path=%2Fapi&avatar=no&verify=no`, ip: '192.168.70.9' });
  for (const [w, field] of [['', 'webhook'], [`https://fluxer.com/api/webhooks/${id}`, 'webhook'], [`https://fluxer.com/api/webhooks/x/${token}`, 'webhook'], [`https://fluxer.com/api/webhooks/${id}/short`, 'webhook'], [`https://u:p@fluxer.com/api/webhooks/${id}/${token}`, 'webhook'], [`ftp://fluxer.com/webhooks/${id}/${token}`, 'webhook'], [`https://fluxer.apps.example.com/api/webhooks/${id}/${token}`, 'webhook'], [`https://fluxer.lan/api/webhooks/${id}/${token}`, 'ip']]) A.throws(() => make('fluxer', { webhook: w }), e => e.field === field && !e.message.includes(token), w);
  const f = make('fluxer').fields; A.equal(A4.place('fluxer', f), 'fluxer.com'); A.ok(!JSON.stringify(A4.shown('fluxer', f)).includes(token)); A.deepEqual(A4.kept('fluxer', f), ['webhook']);
});
test('Alert service at home: only its own user, only its address, never a DNS server', () => {
  const fw = nft.load(L.firewall({ ...base, nets: ['192.168.70.0/24', '192.168.71.0/24'], alertTo: ['192.168.71.9'] })), go = p => nft.send(fw, { oif: 'eth0', uid: 'vpngw-alert', s: '192.168.70.60', d: '192.168.71.9', proto: 'tcp', dport: 8080, ...p });
  A.equal(go({}), 'eth0'); A.equal(go({ proto: 'udp' }), 'eth0'); for (const p of [{ dport: 53 }, { dport: 53, proto: 'udp' }, { dport: 853 }, { d: '192.168.71.10' }, { d: '1.1.1.1' }, { d: '203.0.113.9', proto: 'udp', dport: 51820, oif: 'vpn1' }, { uid: 'vpngw-socks' }, { uid: 'vpngw-web' }, { v6: true }]) A.equal(go(p), 'blocked', JSON.stringify(p));
  A.equal(go({ d: '1.1.1.1', oif: 'vpn0' }), 'vpn0');
});
test('Alerts: sent once for each event, wait for a VPN unless they stay at home, and never show a secret', async t => {
  const { d, c, flag } = await boot(t, d => fs.writeFileSync(path.join(d, 'no-strangers'), '')); await c.call('login', { password: 'demo-password' }); const sent = () => { try { return fs.readFileSync(path.join(d, 'sent'), 'utf8').trim().split('\n').map(x => JSON.parse(x)).filter(x => !x.check); } catch { return []; } }, of = k => sent().filter(x => x.url.startsWith(k));
  const got = async (k, re) => { for (let i = 0; i < 200; i++) { const m = of(k).find(x => re.test(`${x.title}\n${x.body}`)); if (m) return m; await wait(50); } A.fail(`never sent to ${k}: ${re} ${JSON.stringify(sent())}`); };
  await c.until(x => x.lan, 'started'); const save = b => c.call('saveAlert', { events: ALL, ...b }), far = await save({ name: 'Far', kind: 'ntfy', fields: FORMS.ntfy }); A.equal(far.code, 200, far.text); const near = await save({ name: 'Near', kind: 'gotify', fields: FORMS.gotify }); A.equal(near.code, 200, near.text);
  let r = await save({ name: 'near', kind: 'custom', fields: FORMS.custom }); A.equal(r.field, 'name'); r = await save({ name: 'x', kind: 'gotify', fields: { ...FORMS.gotify, server: 'http://192.168.99.1' } }); A.equal(r.field, 'server'); r = await save({ name: 'x', kind: 'gotify', fields: { ...FORMS.gotify, server: 'http://192.168.70.60' } }); A.equal(r.field, 'server');
  r = await c.call('testAlert', { id: far.id }); A.equal(r.code, 400); A.match(r.error, /VPN/); r = await c.call('testAlert', { id: near.id }); A.equal(r.code, 200, r.text); await got('gotify', /test/); flag('no-strangers', false); // both are there before the new device, or only the first hears of it
  await got('gotify', /new devices? (?:is|are) waiting[^]*192\.168\.70\.77/); A.equal(of('ntfy').length, 0, 'nothing leaves without a VPN'); await c.until(x => x.alerts[0].waiting >= 1 && x.alerts[1].waiting === 0, 'only that one waits');
  const conf = fs.readFileSync(path.join(d, 'config.json'), 'utf8') + fs.readFileSync(path.join(d, 'alerts.json'), 'utf8'), s0 = await c.call('status'); for (const x of ['tk_abc', 'Aabcdefghijklmn', 'x_y']) A.ok(!conf.includes(x), 'encrypted'); for (const x of ['tk_abc', 'Aabcdefghijklmn']) A.ok(!s0.text.includes(x));
  await add(c, 'nl', 'ch'); await c.on(); await got('ntfy', /new devices? /); A.ok(!sent().some(x => /down|works again|Switched/.test(x.title)), 'the first connection is no news');
  flag('dead-203.0.113.9'); await c.until(x => x.publicIp === '198.51.100.88' && !x.busy, 'failover'); for (const k of ['ntfy', 'gotify']) A.match((await got(k, /Switched to "ch"/)).body, /"nl" dropped: it stopped passing traffic/);
  flag('dead-203.0.113.10'); await c.until(x => x.state === 'down', 'down'); await got('gotify', /All VPNs are down/); const n = of('ntfy').length; await wait(1500); A.equal(of('ntfy').length, n); A.equal(of('gotify').filter(x => /are down/.test(x.title)).length, 1, 'once, not at every try');
  flag('dead-203.0.113.10', false); await c.on(); const m = await got('ntfy', /All VPNs are down[^]*A VPN works again/); A.match(m.title, /2 alerts/); A.equal(m.type, 'failure'); await got('gotify', /A VPN works again/);
  await c.call('settings', { ...(await c.call('status')).settings, homeIp: '198.51.100.88', leakWatch: 1 }); r = await got('ntfy', /Possible leak/); A.doesNotMatch(r.body, /198\.51\.100\.88/); await wait(3000); A.equal(of('ntfy').filter(x => /Possible leak/.test(x.title + x.body)).length, 1, 'once while it lasts');
  await c.call('settings', { ...(await c.call('status')).settings, homeIp: '' }); await got('ntfy', /fine again/); const before = sent().length; A.ok((await c.tests(['drop', 'switching', 'none'])).length === 3); await wait(500); A.ok(!sent().slice(before).some(x => /down|again|Switched/.test(x.title)), 'the leak tests are no news');
  flag('alert-fail'); r = await c.call('testAlert', { id: far.id }); A.equal(r.code, 400); A.doesNotMatch(r.text, /tk_abc/); A.match((await c.call('status')).alerts[0].last.error, /Failed/); flag('alert-fail', false);
  r = await save({ id: far.id, name: 'Far', kind: 'ntfy', events: ['leak'], fields: { ...FORMS.ntfy, topic: 'other', token: '' } }); A.equal(r.code, 200, r.text); A.equal((await c.call('testAlert', { id: far.id })).code, 200); A.equal(of('ntfy').at(-1).url, 'ntfys://tk_abc@ntfy.sh/other?mode=private&auth=token', 'the token is kept');
  const file = JSON.parse((await c.call('export', { password: 'demo-password' })).text); A.equal((await c.call('removeAlert', { id: near.id })).code, 200); A.equal((await c.call('status')).alerts.length, 1); const bad1 = JSON.parse(JSON.stringify(file)); bad1.gateway.alerts[0].data = '{"server":"x"}'; A.match((await c.call('import', { data: bad1 })).error, /^Alert "Far"/); A.equal((await c.call('import', { data: file })).code, 200); r = await c.on(); A.deepEqual(r.alerts.map(x => [x.name, x.events.length, x.home]), [['Far', 1, ''], ['Near', 4, '192.168.70.9']]);
  const names = r.profiles.map(p => p.name), full = name => c.call('editProfile', { id: r.profiles.find(p => p.name === name).id, name, limit: { ...MONTH, bytes: 1e6 } }), first = r.profiles.find(p => p.id === r.current).name, seen = of('gotify').length, late = re => c.until(() => of('gotify').slice(seen).some(x => re.test(`${x.title}\n${x.body}`)), String(re));
  flag('dead-203.0.113.9', false); await full(first); await late(/Switched to[^]*data limit/); await full(names.find(n => n !== first)); await late(/All VPNs are down\nEvery VPN has reached its data limit/); await wait(1500); A.equal(of('gotify').slice(seen).filter(x => /are down/.test(x.title)).length, 1);
  noLeaks(d);
});
test('Interface files: the built page in app/ui is complete', async t => {
  const { c } = await boot(t), r = await c.req('GET', '/'); A.equal(r.code, 200);
  const files = [...r.text.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map(m => m[1]); A.ok(files.some(f => f.endsWith('.js')) && files.some(f => f.endsWith('.css')));
  for (const f of files) A.equal((await c.req('GET', f)).code, 200, f);
});
test('Interface files: no effect hands React a value by accident', () => {
  // React calls whatever an effect returns when the page changes. A browser that returns a promise from scrollIntoView then breaks the whole page.
  const src = path.join(__dirname, '../web/src'), bad = fs.readdirSync(src, { recursive: true }).filter(f => /\.tsx?$/.test(f)).filter(f => /use(Layout|Insertion)?Effect\(\s*\(\)\s*=>\s*[^{\s]/.test(fs.readFileSync(path.join(src, f), 'utf8')));
  A.deepEqual(bad, [], 'write useEffect(() => { ... })');
});
test('Interface files: sent from memory, never from outside their folder', async t => {
  const dir = U.temp(); fs.mkdirSync(path.join(dir, 'assets')); fs.writeFileSync(path.join(dir, 'index.html'), '<p>new page'); fs.writeFileSync(path.join(dir, 'assets/a-1.js'), 'let a'); fs.writeFileSync(path.join(dir, 'notes.txt'), 'private');
  process.env.WEB_UI = dir; const { c } = await boot(t); delete process.env.WEB_UI; const get = u => c.req('GET', u);
  for (const u of ['/', '/vpns', '/settings/network', '/vpns?open=vpn:x']) { const r = await get(u); A.equal(r.code, 200, u); A.match(r.text, /new page/); A.doesNotMatch(r.headers['content-security-policy'], /script-src[^;]*unsafe/); }
  const js = await get('/assets/a-1.js'); A.equal(js.text, 'let a'); A.match(js.headers['cache-control'], /immutable/);
  for (const u of ['/notes.txt', '/../auth.json', '/assets/../../auth.json', '/%2e%2e/auth.json', '/api/status', '/assets/none.js', '/oidc/x']) A.equal((await get(u)).code, 404, u); A.equal((await get('/health')).code, 503);
});
test('Backup DNS: used through the same VPN when the first server is silent, and the next VPN when none answers', async t => {
  const { d, c, flag } = await boot(t); await c.call('login', { password: 'demo-password' }); await add(c, 'nl', 'ch'); let s = await c.on(); A.deepEqual([s.dns.upstream, s.dns.silent], ['10.2.0.1', '']); const [nl] = s.profiles.map(p => p.id);
  const rules = () => { const x = fs.readFileSync(path.join(d, 'calls'), 'utf8'); return x.slice(x.lastIndexOf('table inet vpngw {}')); };
  flag('dns-10.2.0.1'); s = await c.until(x => x.dns.upstream === '1.1.1.1' && !x.busy, 'backup'); A.equal(s.current, nl, 'same VPN'); A.equal(s.dns.silent, '10.2.0.1'); A.match(rules(), /dport 53 dnat ip to 1\.1\.1\.1/); A.equal(JSON.parse(fs.readFileSync(path.join(d, 'socks.json'), 'utf8')).dns, '1.1.1.1', 'the proxy too');
  flag('dns-1.1.1.1'); await c.until(x => x.dns.upstream === '9.9.9.9', 'second backup'); flag('dns-10.2.0.1', false); s = await c.until(x => x.dns.upstream === '10.2.0.1' && !x.busy, 'back to the first by itself'); A.equal(s.dns.silent, '');
  flag('dns-dead'); s = await c.until(x => x.state === 'down', 'no DNS on any VPN'); A.match(s.profiles.map(p => p.result.error).join(), /DNS/); flag('dns-dead', false); await c.on(); noLeaks(d);
});
test('Updates: the page can only ask for the newest release, and shows what the updater reports', async t => {
  const { d, c } = await boot(t), upd = path.join(d, 'upd'), ask = path.join(upd, 'ask/request'), put = o => { fs.writeFileSync(path.join(upd, 'status.tmp'), JSON.stringify(o)); fs.renameSync(path.join(upd, 'status.tmp'), path.join(upd, 'status.json')); };
  A.equal((await c.call('updateInstall')).code, 401); await c.call('login', { password: 'demo-password' }); let r = await c.call('updateCheck'); A.equal(r.code, 400, 'no updater here'); A.match(r.error, /run: update$/); fs.mkdirSync(path.join(upd, 'ask'), { recursive: true });
  for (const n of ['updateDue', 'updatePlan']) A.equal((await c.call(n)).code, 404); A.equal((await c.call('settings', { ...SET, updates: { mode: 'always' } })).field, 'mode'); A.equal((await c.call('settings', { ...SET, updates: { every: 0 } })).field, 'every'); A.equal((await c.call('settings', { ...SET, updates: { pre: true } })).code, 200);
  r = await c.call('updateCheck'); A.equal(r.code, 200); A.ok(r.running); A.equal(fs.readFileSync(ask, 'utf8'), 'check pre'); const found = { version: '2027.01.01.0000', newer: true, notes: 'New', prerelease: true }; put({ pre: true, step: 'check', started: Date.now() + 5, at: Date.now(), running: false, found, recent: [found], lines: [] });
  r = await c.call('updates'); A.ok(!r.running && r.found.newer); A.equal(r.recent.length, 1); r = await c.call('updateInstall', { version: 'v1; rm -rf /', to: 'x' }); A.equal(fs.readFileSync(ask, 'utf8'), 'install pre', 'nothing else gets through');
  put({ pre: true, step: 'install', started: Date.now() + 5, running: true, lines: ['Updating'] }); A.equal((await c.call('updateCheck')).code, 400, 'one at a time'); put({ pre: true, step: 'install', started: Date.now(), at: Date.now(), running: false, error: 'The download does not match', lines: [] }); A.match((await c.call('updates')).error, /match/);
});
test('Automatic updates: checked on time, installed once in the right hour, told once, and only where a person does not have to', () => {
  const { createSchedule, START } = require('../app/schedule'), d = U.temp(), file = path.join(d, 'mem'), status = path.join(d, 'status'), told = []; let t = new Date(2026, 11, 1, 14, 0).getTime(), set = { ...START, mode: 'auto' }, hands = true;
  const make = () => createSchedule({ file, status, write: (f, x) => fs.writeFileSync(f, x), settings: () => set, quiet: () => '04:00', announce: (k, type, title) => told.push(`${type} ${title}`), log() {}, hands, started: t - 3600e3, now: () => t }), say = o => { fs.writeFileSync(status, JSON.stringify({ running: false, at: t, ...o })); s.look(); s.look(); }, v = n => ({ version: `2027.01.0${n}.0000`, newer: true });
  let s = make(); A.equal(s.due(false), '', 'no VPN'); A.equal(s.due(true), 'check'); A.equal(s.due(true), '', 'not again at once');
  say({ step: 'check', found: v(1) }); A.deepEqual(told, ['info Version 2027.01.01.0000 is out']); A.equal(s.due(true), '', 'not in the afternoon'); A.equal(s.view().waiting, v(1).version);
  t = new Date(2026, 11, 2, 4, 20).getTime(); fs.writeFileSync(status, JSON.stringify({ running: true })); A.equal(s.due(true), '', 'busy'); fs.rmSync(status); hands = false; A.equal(make().due(true), '', 'Docker'); hands = true; s = make(); A.equal(s.due(false), ''); A.equal(s.due(true), 'install', 'after a restart too'); A.equal(s.due(true), '', 'once');
  say({ step: 'install', auto: true, found: v(1), error: 'no VPN connected in time' }); A.equal(told.at(-1), 'failure The automatic update failed'); A.equal(told.length, 2); A.equal(s.view().failed, v(1).version);
  t += 24 * 3600e3; s = make(); A.equal(s.due(true), 'check'); say({ step: 'check', found: v(1) }); A.equal(s.due(true), '', 'not tried again'); A.equal(told.length, 2);
  say({ step: 'check', found: v(2), at: t + 1 }); A.equal(s.due(true), 'install', 'a newer one is'); say({ step: 'install', auto: true, found: v(2), installed: true, at: t + 2 }); A.equal(told.at(-1), 'success Version 2027.01.02.0000 is installed'); A.equal(s.view().waiting, '');
  say({ step: 'check', error: 'no answer', at: t + 3 }); t += 3601e3; A.equal(s.due(true), 'check', 'an hour after a check that failed'); set = { ...set, mode: 'notify' }; say({ step: 'check', found: v(3) }); t = new Date(2026, 11, 4, 4, 10).getTime(); s.due(true); A.equal(s.due(true), '', 'only told'); set = { ...set, mode: 'off' }; t += 90 * 24 * 3600e3; A.equal(s.due(true), '');
});
test('Automatic updates: the web service passes on what is due, and the controller tells how it went', async t => {
  const { d, c } = await boot(t), upd = path.join(d, 'upd'), ask = path.join(upd, 'ask/request'); fs.mkdirSync(path.join(upd, 'ask'), { recursive: true }); await c.call('login', { password: 'demo-password' }); await add(c, 'nl'); await c.on();
  for (let i = 0; i < 80 && !fs.existsSync(ask); i++) await wait(100); A.equal(fs.readFileSync(ask, 'utf8'), 'check auto'); fs.rmSync(ask); fs.writeFileSync(path.join(upd, 'status.json'), JSON.stringify({ step: 'check', started: Date.now() + 5, at: Date.now() + 5, running: false, found: { version: '2027.01.01.0000', newer: true } }));
  await c.until(x => x.events.some(e => /2027.01.01.0000 is out/.test(e.m)), 'told');
});
test('Export and import: moves everything to another gateway, and a bad file changes nothing', async t => {
  const a = await boot(t), b = await boot(t); for (const x of [a, b]) await x.c.call('login', { password: 'demo-password' }); const conf = x => { const o = JSON.parse(fs.readFileSync(path.join(x.d, 'config.json'), 'utf8')), safe = vault(path.join(x.d, 'secrets.key')); for (const p of o.profiles) for (const k of ['text', 'user', 'pass']) p[k] = safe.show(p[k]); return o; };
  await add(a.c, 'nl', 'ch'); await a.c.on(); await a.c.call('settings', { ...SET, dns: '9.9.9.9' }); await a.c.on(); const qb = await a.c.call('addClient', { name: 'qb', ip: '192.168.70.51', mac: M(51) }); A.equal(qb.code, 200); await a.c.call('addClient', { name: 'Proxy only' });
  const id = (await a.c.call('status')).clients[0].id; A.equal((await a.c.call('forward', { proto: 'tcp', port: 6881, client: id })).code, 200);
  for (const n of ['exportSettings', 'importSettings']) A.equal((await a.c.call(n)).code, 404, 'only with the password'); let r = await a.c.call('export', { password: 'no' }); A.deepEqual([r.code, r.field], [400, 'password']); r = await a.c.call('export', { password: 'demo-password' }); A.equal(r.code, 200); const file = JSON.parse(r.text); A.ok(r.text.includes(U.K)); A.doesNotMatch(r.text, /"password":|scrypt/);
  await add(b.c, 'us'); await b.c.on(); const before = JSON.stringify(conf(b)), edit = f => { const x = JSON.parse(JSON.stringify(file)); f(x.gateway, x); return x; };
  for (const [what, f] of Object.entries({ format: (g, x) => { x.format = 'x'; }, newer: (g, x) => { x.version = 2; }, none: (g, x) => { x.gateway = 5; }, ip: g => { g.clients[0].ip = '1.2.3.4 } accept; #'; }, mac: g => { g.clients[0].mac = 'x'; }, twice: g => { g.clients[1].id = g.clients[0].id; }, user: g => { g.clients[1].user = g.clients[0].user; }, hash: g => { g.clients[0].hash = 'x'; }, vpn: g => { g.profiles[1].text = 'x'; }, network: g => { g.lanNets = ['0.0.0.0/0']; }, dns: g => { g.dns = '1.1.1.1; drop'; }, port: g => { g.forwards[0].port = '1 accept'; }, client: g => { g.forwards[0].client = 'zz'; }, list: g => { g.clients = {}; }, zone: g => { g.timezone = '../x'; } })) {
    r = await b.c.call('import', { data: edit(f) }); A.equal(r.code, 400, what); A.equal(JSON.stringify(conf(b)), before, what); }
  A.match((await b.c.call('import', { data: edit(g => { g.profiles[1].text = 'x'; }) })).error, /^VPN "ch": /);
  r = await b.c.call('import', { data: edit((g, x) => { x.signOn = { enabled: true, issuer: 'https://auth.example.com', clientId: 'app', secret: 'shh', baseUrl: 'https://gw.example.com', users: ['jo'], groups: [] }; }) }); A.equal(r.code, 200, r.text); A.ok(!r.warning, r.warning); await b.c.on();
  const x = conf(a), y = conf(b); A.deepEqual(y.webOut, { ip: '', port: 443 }); A.match(y.signOn.secret, /^enc:/); for (const o of [x, y]) { delete o.webOut; delete o.signOn; } A.deepEqual(y, x); A.equal((await b.c.call('methods')).oidc, true); A.match(JSON.parse(fs.readFileSync(path.join(b.d, 'oidc.json'), 'utf8')).secret, /^enc:/); A.equal((await b.c.call('status')).publicIp, '198.51.100.24'); A.equal((await b.c.call('login', { password: 'demo-password' })).code, 200, 'the web password stays'); noLeaks(b.d);
});

test('Settings backups: one for each change, the newest 30, and only for what someone chose', () => {
  const { createBackups, diff } = require('../app/backups'), d = U.temp(), code = f => c => ({ ...c, profiles: c.profiles.map(p => ({ ...p, text: f(p.text) })) }), logs = [];
  const open = (x = {}) => createBackups(d, { write: (f, t) => fs.writeFileSync(f, t), hide: code(t => 'x' + t), show: code(t => { if (t[0] !== 'x') throw new Error('key'); return t.slice(1); }), log: m => logs.push(m), fold: 0, ...x });
  const vpn = (id, x) => ({ id, name: id, text: 'KEY', ...x }), cfg = { profiles: [vpn('a')], clients: [{ id: 'c', name: 'TV', ip: '1' }], logins: [], dns: '', enabled: true, managers: [] };
  let b = open(); b.note(cfg, 'first'); Object.assign(cfg, { managers: ['m'], webOut: {}, enabled: false }); cfg.profiles[0].changed = 5; cfg.clients[0].lastMac = 'x'; b.note(cfg); A.equal(b.list(cfg).length, 1, 'nothing that someone chose');
  for (let i = 0; i < 40; i++) { cfg.dns = '9.9.9.' + i; b.note(cfg); } let l = b.list(cfg); A.equal(l.length, 30); A.equal(fs.readdirSync(d).length, 30); A.deepEqual([l[0].what, l[0].changes, l[1].changes], [['DNS server'], [], ['DNS server']]); A.equal(b.get(l[29].id).gateway.dns, '9.9.9.10'); A.throws(() => b.get(1), /no longer/);
  b = open(); A.deepEqual(b.list(cfg), l, 'the same after a restart'); A.ok(l.every((x, i) => !i || x.id < l[i - 1].id));
  const f = path.join(d, l[3].id + '.json'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('xKEY', 'KEY')); fs.writeFileSync(path.join(d, l[4].id + '.json'), 'half a fi'); b = open(); l = b.list(cfg); A.deepEqual(l.map(x => x.readable).indexOf(false), 3); A.ok(!l[4].readable && l[5].readable); A.throws(() => b.get(l[3].id), /key file/);
  // changes that follow each other are one set, unless they cancel out
  b = open({ fold: 60000 }); const n = l[0].id; cfg.profiles.push(vpn('b')); b.note(cfg, 'before'); cfg.profiles.push(vpn('c')); b.note(cfg); cfg.profiles.push(vpn('e')); b.note(cfg); l = b.list(cfg); A.deepEqual(l.slice(0, 3).map(x => [x.kind, x.what.length]), [['change', 2], ['before', 1], ['change', 1]]); A.equal(l[2].id, n); cfg.profiles.length = 2; b.note(cfg); A.equal(b.list(cfg)[0].kind, 'before');
  b = open({ write: () => { throw new Error('disk full'); } }); cfg.dns = ''; b.note(cfg); A.match(logs.pop(), /disk full/);
  const was = { profiles: [vpn('a'), vpn('b'), vpn('c', { login: 'l', pass: '1' })], clients: [{ id: 'c', name: 'TV' }, { id: 'e', name: 'PC', enabled: true }], stats: 1 }, now = { profiles: [vpn('b', { name: 'B' }), vpn('a', { text: 'OTHER' }), vpn('c', { login: 'l', pass: '2' })], clients: [{ enabled: false, name: 'PC', id: 'e' }], stats: 1, fresh: 1 };
  A.deepEqual(diff(was, now), ['VPN "b" renamed to "B"', 'VPN "a" changed', 'Order of the VPNs', 'Client "PC" switched off', 'Client "TV" deleted']);
});
test('Settings backups: rolling back undoes a change, warns before a lockout, and can be undone', async t => {
  const { d, c } = await boot(t); await c.call('login', { password: 'demo-password' }); const list = async () => (await c.call('backups')).list, pause = () => wait(260), back = (s, x) => c.call('rollback', { id: s.id, ...x });
  const rules = () => { const x = fs.readFileSync(path.join(d, 'calls'), 'utf8'); return nft.load(x.slice(x.lastIndexOf('table inet vpngw {}'))); }, out = n => nft.send(rules(), from(n, { oif: 'vpn0' })), ups = () => fs.readFileSync(path.join(d, 'calls'), 'utf8').split('link add vpn0').length;
  A.equal((await list()).at(-1).kind, 'first'); await pause(); await add(c, 'nl', 'ch'); await c.on(); await c.call('settings', SET); await c.on(); await pause();
  await c.call('addClient', { name: 'TV', ip: '192.168.70.51' }); await pause(); const good = (await list())[0]; A.deepEqual([good.what, good.vpns, good.clients, good.changes], [['Client "TV" added'], 2, 1, []]);
  // only clients changed: the VPN stays connected, and access changes at once
  let s = await c.call('status'); await c.call('removeClient', { id: s.clients[0].id }); await pause(); await c.call('addClient', { name: 'PC', ip: '192.168.70.54' }); A.deepEqual([out(51), out(54)], ['blocked', 'vpn0']); await pause(); let n = ups(), r = await back(good); A.equal(r.code, 200, r.text); A.equal(r.reconnecting, false); A.deepEqual([out(51), out(54)], ['vpn0', 'blocked']);
  await pause(); s = await c.on(); A.equal(ups(), n); A.deepEqual(s.clients.map(x => x.name), ['TV']); let l = await list(); A.deepEqual([l[0].kind, l[0].changes, l[1].what], ['rollback', [], ['Client "PC" added']]);
  A.equal((await back(l[1])).code, 200); A.equal((await c.call('status')).clients[0].name, 'PC', 'undone'); await pause();
  // a VPN that is gone from the set is left; the switch for all VPNs stays off
  await c.call('removeProfile', { id: s.current }); await c.until(x => x.publicIp === '198.51.100.88' && !x.busy, 'the other VPN'); await pause(); r = await back(good); A.equal(r.reconnecting, false, 'the one in use is still fine'); await add(c, 'us'); s = await c.on(); A.deepEqual(s.profiles.map(p => p.name), ['nl', 'ch', 'us']);
  await c.call('use', { id: s.profiles[2].id }); await c.until(x => x.publicIp === '198.51.100.140' && !x.busy, 'one that the set does not have'); await pause(); r = await back(good); A.equal(r.reconnecting, true); s = await c.until(x => x.publicIp === '198.51.100.24' && !x.busy, 'the first of the set'); await pause();
  await c.call('disconnect'); await c.until(x => x.state === 'stopped' && !x.busy, 'off'); await c.call('removeProfile', { id: s.profiles[0].id }); await pause(); n = ups(); A.equal((await back(good)).reconnecting, false); await wait(300); s = await c.call('status'); A.ok(!s.enabled && s.state === 'stopped' && s.profiles.length === 2); A.equal(ups(), n); await c.call('connect'); await c.on(); await pause();
  // a set that would lock this device out
  const file = JSON.parse((await c.call('export', { password: 'demo-password' })).text); file.gateway.clients[0].ip = '127.0.0.1'; A.equal((await c.call('import', { data: file })).code, 409); A.equal((await c.call('import', { data: file, confirmSelf: true })).code, 200); await c.on(); const own = (await list())[0]; A.equal(own.kind, 'import'); await pause(); await back(good); await c.on(); await pause();
  const who = async () => (await c.call('status')).clients.map(x => [x.name, x.ip]), before = await who(); r = await back(own); A.equal(r.code, 409); A.deepEqual(await who(), before); A.equal((await back(own, { confirmSelf: true })).code, 200); await c.on();
  A.equal((await back({ id: 5 })).code, 400); A.equal((await back({ id: '../config' })).code, 400); A.equal((await c.call('signOnNow', {})).code, 404); const all = fs.readdirSync(path.join(d, 'backups')).map(f => fs.readFileSync(path.join(d, 'backups', f), 'utf8')).join(); A.ok(!all.includes(U.K) && !JSON.stringify(await list()).includes(U.K), 'keys stay encrypted, and out of the page'); noLeaks(d);
});
test('Settings backups: single sign-on goes back too, and the password works again when it does', async t => {
  const sso = { enabled: true, issuer: 'https://auth.example.com', clientId: 'app', secret: 'very-secret', ip: '', ca: '', baseUrl: 'https://gw.example.com', users: ['jo'], groups: [] };
  const { d, c } = await boot(t, d => { const safe = (fs.writeFileSync(path.join(d, 'secrets.key'), 'ab'.repeat(32)), vault(path.join(d, 'secrets.key'))); fs.writeFileSync(path.join(d, 'oidc.json'), JSON.stringify({ ...sso, secret: safe.hide(sso.secret) })); }); await c.call('login', { password: 'demo-password' });
  const list = async () => (await c.call('backups')).list, conf = () => JSON.parse(fs.readFileSync(path.join(d, 'config.json'), 'utf8')); for (let i = 0; i < 60 && !conf().signOn; i++) await wait(50); let l = await list(); A.equal(l.length, 1, 'learned from the web service, which is no change'); await wait(260);
  A.equal((await c.call('oidcSave', { enabled: false })).code, 200); l = await list(); A.deepEqual([l.length, l[0].what, l[1].changes], [2, ['Single sign-on'], ['Single sign-on']]); await wait(260); const file = path.join(d, 'oidc.json'), before = JSON.parse(fs.readFileSync(file)); A.equal(before.enabled, false);
  const r = await c.call('rollback', { id: l[1].id }); A.equal(r.code, 200, r.text); A.ok(!r.warning, r.warning); A.ok(!r.text.includes('very-secret')); const now = JSON.parse(fs.readFileSync(file)); A.ok(now.enabled); A.match(now.secret, /^enc:/); A.deepEqual(conf().webOut, { ip: '', port: 443 }); const m = await c.call('methods'); A.ok(m.oidc && m.password); l = await list(); A.deepEqual([l[0].kind, l[0].changes], ['rollback', []]);
  A.equal((await c.call('rollback', { id: l[1].id })).code, 200); A.equal((await c.call('methods')).oidc, false); for (const f of ['config.json', ...fs.readdirSync(path.join(d, 'backups')).map(x => 'backups/' + x)]) A.ok(!fs.readFileSync(path.join(d, f), 'utf8').includes('very-secret'));
});

// ---- isolated clients
const I = require('../app/isolated'), POOL = L.ISO.pool, PLACES = [{ id: 'a', port: 'eth1', vlan: 10, slot: 10 }, { id: 'b', port: 'eth0', vlan: 20, slot: 20 }, { id: 'c', port: 'eth2', vlan: 0, slot: 0 }].map(c => I.place(c, POOL, 'eth0'));
const isoFw = (o = {}, x = {}) => nft.load(L.firewall({ ...base, lanes: [{ k: 10, dev: 'vpn10', dns: '10.3.0.1' }], forwards: [{ proto: 'tcp', port: 9000, ip: PLACES[1].ip, toPort: 80, dev: 'vpn10' }], ...x,
  iso: { places: PLACES, pool: POOL, on: [[PLACES[0], '0x00040000'], [PLACES[1], L.LANE.mark(10)], [PLACES[2], L.LANE.mark(0)]].map(([p, m]) => [p.dev, p.ip, m]), forwards: [{ proto: 'tcp', port: 8443, ip: PLACES[0].ip, toPort: 8080 }], ...o } }));
test('Isolated clients: the firewall lets each into its own VPN and nowhere else', () => {
  const [a, b, c] = PLACES, fw = isoFw(), every = ['eth0', 'eth1', 'eth2', 'iso10', 'iso20', 'vpn0', 'vpn1', 'vpn2', 'vpn10', 'vpnx'], open = []; A.deepEqual(PLACES.map(p => p.dev), ['iso10', 'iso20', 'eth2']); let n = 0;
  for (const p of PLACES) for (const s of [a.ip, b.ip, c.ip, '192.168.70.51', '9.9.9.9']) for (const d of ['1.1.1.1', '192.168.70.9', '192.168.70.60', a.ip, b.ip, c.ip, '100.127.224.10']) for (const proto of ['tcp', 'udp', 'icmp']) for (const dport of [53, 443, 853, 8080]) for (const dir of ['original', 'reply']) for (const state of ['new', 'established']) for (const dnat of [false, true]) for (const oif of every) {
    n++; if (nft.send(fw, { iif: p.dev, oif, s, d, mac: M(51), proto, dport, dir, state, dnat }) === 'blocked') continue; const t = `${p.id} ${s} ${oif}`; if (!open.includes(t)) open.push(t); if (!dnat) A.ok(['1.1.1.1', '100.127.224.10'].includes(d), d);
  }
  A.ok(n > 50000); A.deepEqual(open, [`a ${a.ip} vpn0`, `b ${b.ip} vpn10`], 'with its own address only, and one whose VPN is gone has no way out');
  A.equal(nft.send(isoFw({ on: [] }), { iif: 'iso10', oif: 'vpn0', s: a.ip, d: '1.1.1.1', proto: 'tcp', dport: 443, state: 'established' }), 'blocked', 'switched off');
  // what comes in: answers from the VPN, its forwarded port, and the forwarded ports from home
  const go = (x, f = fw) => nft.send(f, { proto: 'tcp', dport: 8080, sport: 4000, ...x }), home = { iif: 'eth0', s: '192.168.70.9', mac: M(9), oif: 'iso10', d: a.ip };
  A.equal(go({ iif: 'vpn0', oif: 'iso10', s: '1.1.1.1', d: a.ip, dir: 'reply', state: 'established' }), 'iso10'); A.equal(go({ iif: 'vpn0', oif: 'iso10', s: '1.1.1.1', d: a.ip }), 'blocked');
  A.equal(go({ iif: 'vpn10', oif: 'iso20', s: '1.1.1.1', d: b.ip, dnat: true }), 'iso20'); A.equal(go({ iif: 'vpn0', oif: 'iso20', s: '1.1.1.1', d: b.ip, dnat: true }), 'blocked', 'only through its own VPN');
  for (const s of ['192.168.70.9', '192.168.70.51']) { const x = { ...home, s, mac: M(s.slice(-2)) }; A.equal(go(x), 'blocked', 'directly'); A.equal(go({ ...x, dnat: true }), 'blocked'); A.equal(go({ ...x, dnat: true, ctmark: L.ISO.mark }), 'iso10', 'by a forwarded port'); A.equal(go({ ...x, dnat: true, ctmark: L.ISO.mark, v6: true }), 'blocked'); }
  const back = { iif: 'iso10', s: a.ip, oif: 'eth0', d: '192.168.70.9', dir: 'reply', state: 'established', dnat: true }; A.equal(nft.run(fw, 'forward', { proto: 'tcp', dport: 8080, ...back, ctmark: L.ISO.mark }), 'accept'); A.equal(go({ ...back, ctmark: L.ISO.mark }), 'caught', 'the second block sees the gateway as the sender, or stops it'); A.equal(go(back), 'blocked'); A.equal(go({ ...back, ctmark: L.ISO.mark, dir: 'original' }), 'blocked', 'it cannot start one itself'); A.equal(go({ ...home, dnat: true, ctmark: L.ISO.mark }, isoFw({ on: [] })), 'blocked', 'switched off');
  // the gateway itself: nothing but addresses and pings
  for (const p of PLACES) for (const proto of ['tcp', 'udp']) for (const dport of [22, 53, 67, 80, 443, 1080]) A.equal(nft.run(fw, 'input', { iif: p.dev, s: p.ip, d: p.gw, mac: M(1), proto, dport, sport: 68 }), proto === 'udp' && dport === 67 ? 'accept' : 'drop');
  A.equal(nft.run(fw, 'guard', { oif: 'eth0', s: a.ip, d: '1.1.1.1', proto: 'tcp', dport: 443 }), 'drop', 'the second block'); A.equal(nft.send(fw, from(51, { oif: 'vpn0' })), 'vpn0', 'the others are as before');
  const text = o => L.firewall({ ...base, iso: { places: PLACES, pool: POOL, on: [], forwards: [], ...o } }), only = { proto: 'tcp', port: 8444, ip: a.ip, toPort: 80, only: ['192.168.70.7'] }; A.match(text({ on: [['iso10', a.ip, '0x00040000']], forwards: [only] }), /ip saddr \{ 192\.168\.70\.7 \} ip daddr 192\.168\.70\.60 tcp dport 8444 ct mark set 0x200000/); A.doesNotMatch(text({ forwards: [only] }), /8444/);
  A.equal(L.firewall({ ...base, iso: { places: [], pool: POOL, on: [] } }), L.firewall(base), 'nothing extra without one');
});
test('Isolated clients: the DNS service answers them, each through its own VPN', () => {
  const [a, b, c] = PLACES, rules = [{ n: 0, k: 0, port: 20001, all: true }, { n: 2, k: 10, port: 20002, all: true }], on = [['iso10', a.ip, '0x00040000'], ['iso20', b.ip, '0x0201000a'], ['eth2', c.ip, L.LANE.mark(0)]], fw = isoFw({ on }, { dns: rules });
  const at = (p, dport, x = {}, f = fw) => nft.run(f, 'input', { iif: p.dev, s: p.ip, d: p.gw, mac: M(1), mark: Number((on.find(o => o[0] === p.dev) || [])[2]), proto: 'udp', dport, dnat: true, ...x });
  for (const proto of ['udp', 'tcp']) for (const state of ['new', 'established']) {
    const x = { proto, state }; A.equal(at(a, 20001, x), 'accept'); A.equal(at(b, 20002, x), 'accept'); A.equal(at(a, 20002, x), 'drop', 'the port of another VPN'); A.equal(at(b, 20001, x), 'drop'); A.equal(at(c, 20001, x), 'drop', 'its VPN is gone');
    A.equal(at(a, 20001, { ...x, dnat: false }), 'drop', 'directly'); A.equal(at(a, 20001, { ...x, s: b.ip }), 'drop', 'with the address of another'); A.equal(at(a, 20001, x, isoFw({ on: [] }, { dns: rules })), 'drop', 'switched off');
    for (const oif of ['vpn0', 'vpn10', 'eth0']) for (const p of PLACES) for (const dnat of [false, true]) A.equal(nft.send(fw, { iif: p.dev, oif, s: p.ip, d: '8.8.8.8', mac: M(1), proto, dport: 53, state, dnat }), 'blocked', 'no lookup gets past it');
  }
  const text = L.firewall({ ...base, dns: rules, iso: { places: PLACES, pool: POOL, on, forwards: [] } }); A.match(text, /iifname @iso_devs meta mark and 0xff05ffff == 0x0*40000 udp dport 53 redirect to :20001/); A.match(text, /iifname @iso_devs meta mark and 0xff05ffff == 0x0*201000a tcp dport 53 redirect to :20002/);
});
test('Isolated clients: addresses, and what may be chosen', async () => {
  const bad = (f, m) => Object.assign(new Error(m), { field: f }), o = { pool: POOL, nets: ['192.168.70.0/24'], ports: ['eth0', 'eth1'], lan: 'eth0', bad }, no = (b, others, field, x) => A.throws(() => I.check(b, others, { ...o, ...x }), e => e.field === field);
  A.equal(I.check({ port: '' }, [], o), null); A.equal(I.check({}, [], o), null); const a = { name: 'a', ...I.check({ port: 'eth1', vlan: 10 }, [], o) }; A.deepEqual(a, { name: 'a', port: 'eth1', vlan: 10, slot: 10, ip: '10.213.0.42', mac: '' }); A.equal(I.place(a, POOL, 'eth0').gw, '10.213.0.41');
  const b = I.check({ port: 'eth0', vlan: '10' }, [a], o); A.deepEqual([b.vlan, b.slot, b.ip], [10, 4095, '10.213.63.254'], 'the same number on another port'); A.equal(I.check({ port: 'eth1' }, [a, b], o).slot, 0);
  no({ port: 'eth0' }, [], 'vlan'); no({ port: 'eth1', vlan: 10 }, [a], 'vlan'); no({ port: 'eth1' }, [{ name: 'x', port: 'eth1', vlan: 0, slot: 0 }], 'port'); for (const vlan of [-1, 4095, 1.5, 'x']) no({ port: 'eth1', vlan }, [], 'vlan');
  for (const port of ['eth9', 'vpn0', 'iso10', 'lo', 'a b', '$(id)', 7]) no({ port, vlan: 1 }, [], 'port'); no({ port: 'eth1', vlan: 1 }, [], 'port', { nets: ['10.0.0.0/8'] });
  A.equal(I.checkPool('10.99.0.0/18', o.nets, bad), '10.99.0.0/18'); for (const v of ['10.99.0.0/24', '8.8.0.0/18', 'x', '192.168.64.0/18', '100.127.192.0/18']) A.throws(() => I.checkPool(v, o.nets, bad), e => e.field === 'isoNet');
  // DHCP: the one address, and nothing that belongs to another server
  const py = `import sys, json, struct\nsys.path.insert(0, ${JSON.stringify(path.join(__dirname, '../app'))})\nimport dhcp\nhead = bytes([1,1,6,0]) + b'abcd' + bytes(20) + bytes(range(16)) + bytes(192) + b'\\x63\\x82\\x53\\x63'\nask = lambda o: dhcp.answer(head + o + b'\\xff', '10.213.0.42', '10.213.0.41')\ndef show(a):\n    if a is None: return None\n    o = dhcp.options(a[240:]); return [o[53][0], '.'.join(map(str, a[16:20])), len(a) >= 300, '.'.join(map(str, o.get(3, b''))), a[4:8] == b'abcd']\nip = lambda *x: bytes(x)\nprint(json.dumps([show(ask(x)) for x in [bytes([53,1,1]), bytes([53,1,3,50,4,10,213,0,42]), bytes([53,1,3,50,4,192,168,1,9]), bytes([53,1,3,54,4,192,168,1,1,50,4,10,213,0,42]), bytes([53,1,7]), b'', bytes([53,200,1])]] + [dhcp.answer(b'junk', '10.213.0.42', '10.213.0.41')]))`;
  A.deepEqual(JSON.parse(require('child_process').execFileSync('python3', ['-c', py], { encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } })), [[2, '10.213.0.42', true, '10.213.0.41', true], [5, '10.213.0.42', true, '10.213.0.41', true], [6, '0.0.0.0', true, '', true], null, null, null, null, null]);
});
test('Isolated clients: made, moved and removed, with ports from home, and nothing leaks', async t => {
  const { d, c } = await boot(t); await c.call('login', { password: 'demo-password' }); await add(c, 'nl'); await c.on(); const calls = () => fs.readFileSync(path.join(d, 'calls'), 'utf8'), rules = () => { const x = calls(); return nft.load(x.slice(x.lastIndexOf('table inet vpngw {}'))); }, one = async n => (await c.call('status')).clients.find(x => x.name === n), ok = async (...a) => { const r = await c.call(...a); A.equal(r.code, 200, r.error); return r; }, no = async (api, b, field) => { const r = await c.call(api, b); A.deepEqual([r.code, r.field], [400, field], r.error); };
  A.deepEqual((await c.call('status')).ports, [{ name: 'eth0', main: true }, { name: 'eth1', main: false }]); await ok('addClient', { name: 'PC', ip: '192.168.70.51' }); await ok('addClient', { name: 'Cam', port: 'eth1', vlan: 10 }); await ok('addClient', { name: 'Box', port: 'eth0', vlan: 20 });
  let cam = await one('Cam'), pc = await one('PC'); A.deepEqual([cam.ip, cam.port, cam.vlan, cam.fault, cam.ways], ['10.213.0.42', 'eth1', 10, '', ['gateway']]); A.match(calls(), /link add link eth1 name iso10 type vlan id 10/); A.match(calls(), /link add link eth0 name iso20 type vlan id 20/); const out = () => nft.send(rules(), { iif: 'iso10', oif: 'vpn0', s: '10.213.0.42', d: '1.1.1.1', proto: 'tcp', dport: 443 }); A.equal(out(), 'vpn0');
  await no('addClient', { name: 'x', port: 'eth1', vlan: 10 }, 'vlan'); await no('addClient', { name: 'x', port: 'eth0' }, 'vlan'); await no('addClient', { name: 'x', port: 'eth7', vlan: 3 }, 'port');
  // ports from home
  const f = { proto: 'tcp', port: 8443, toPort: 8080, side: 'home' }; await no('forward', { ...f, client: pc.id }, 'client'); for (const port of [22, 443, 1080, 3128, 53]) await no('forward', { ...f, port, client: cam.id }, 'port'); await no('forward', { ...f, client: cam.id, only: ['x'] }, 'only');
  await ok('forward', { ...f, client: cam.id, only: ['192.168.70.7'] }); await ok('forward', { ...f, side: '', client: cam.id }); await no('forward', { ...f, client: cam.id }, 'port'); A.match(calls(), /tcp dport 8443 ct mark set 0x200000 meta mark set 0x200000 dnat ip to 10\.213\.0\.42:8080/); A.match(calls(), /iifname "vpn0" tcp dport 8443 dnat ip to 10\.213\.0\.42:8080/); await no('settings', { ...SET, socks: { enabled: true, port: 8443 } }, 'port'); await no('settings', { ...SET, http: { enabled: true, port: 8443 } }, 'httpPort');
  // the port for devices by WireGuard, which are for the home network only
  const wg = { enabled: true, port: 51820, away: false, host: '' }, now = async () => (await c.call('status')).settings; A.match((await c.call('deviceCode', { id: cam.id })).error, /isolated client/); await ok('settings', { ...await now(), wg }); await no('forward', { proto: 'udp', port: 51820, side: 'home', client: cam.id }, 'port'); await ok('forward', { proto: 'udp', port: 51999, side: 'home', client: cam.id }); await no('settings', { ...await now(), wg: { ...wg, port: 51999 } }, 'wgPort');
  for (const [iif, s, oif, to] of [['wgin0', '100.127.250.2', 'iso10', '10.213.0.42'], ['iso10', '10.213.0.42', 'wgin0', '100.127.250.2']]) for (const state of ['new', 'established']) A.equal(nft.send(rules(), { iif, s, oif, d: to, state, proto: 'tcp', dport: 8080 }), 'blocked'); await ok('forward', { remove: 'home-udp-51999' }); await ok('settings', { ...await now(), wg: { ...wg, enabled: false } });
  const s0 = await now(); await no('settings', { ...s0, isoNet: '192.168.64.0/18' }, 'isoNet'); await no('settings', { ...s0, lanNets: ['10.213.1.0/24'] }, 'isoNet');
  // off and on, and its name without its place
  await ok('editClient', { id: cam.id, name: 'Camera', enabled: true }); cam = await one('Camera'); A.deepEqual([cam.port, cam.vlan, cam.ip], ['eth1', 10, '10.213.0.42']); await ok('enableClient', { id: cam.id, on: false }); A.equal(out(), 'blocked'); A.equal(calls().split('link del iso10').length, 1, 'its network stays'); await ok('enableClient', { id: cam.id, on: true }); A.equal(out(), 'vpn0');
  // a settings file brings them back, and another network gives new addresses
  const file = JSON.parse((await c.call('export', { password: 'demo-password' })).text); await ok('settings', { ...s0, isoNet: '10.99.0.0/18' }); A.equal((await one('Camera')).ip, '10.99.0.42'); await ok('removeClient', { id: (await one('Box')).id });
  await ok('import', { data: file }); const s1 = await c.on(); A.deepEqual(s1.clients.map(x => [x.name, x.ip, x.port, x.vlan]), [['PC', '192.168.70.51', '', 0], ['Camera', '10.213.0.42', 'eth1', 10], ['Box', '10.213.0.82', 'eth0', 20]]); A.deepEqual(s1.forwards.map(x => [x.side, x.only]), [['home', ['192.168.70.7']], [undefined, undefined]]); A.equal(out(), 'vpn0'); cam = await one('Camera');
  for (const change of [g => { g.clients[1].vlan = 9999; }, g => { g.clients[2].port = 'eth0'; g.clients[2].vlan = 0; }, g => { Object.assign(g.clients[2], { port: 'eth1', vlan: 10 }); }, g => { g.isoNet = '0.0.0.0/0'; }]) { const x = structuredClone(file); change(x.gateway); A.equal((await c.call('import', { data: x })).code, 400); }
  // back to the home network
  await no('editClient', { id: cam.id, name: 'Camera', port: '', vlan: 0, ip: '300.1.1.1' }, 'ip'); await ok('editClient', { id: cam.id, name: 'Camera', port: '', vlan: 0, ip: '192.168.70.57' }); cam = await one('Camera'); A.deepEqual([cam.port, cam.vlan, cam.ip], ['', 0, '192.168.70.57']); A.match(calls(), /link del iso10/); A.deepEqual((await c.call('status')).forwards.map(x => x.side || ''), ['']);
  fs.writeFileSync(path.join(d, 'no-vlan'), ''); await ok('editClient', { id: cam.id, name: 'Camera', port: 'eth1', vlan: 11 }); A.equal((await one('Camera')).fault, I.NO_VLAN); fs.rmSync(path.join(d, 'no-vlan')); await c.until(x => x.clients.every(y => !y.fault), 'tried again'); for (const n of ['Camera', 'Box']) await ok('removeClient', { id: (await one(n)).id }); A.doesNotMatch(calls().slice(calls().lastIndexOf('table inet vpngw {}')), /iso_on/); await wait(100); A.match(calls(), /link del iso20/); noLeaks(d);
});

// ---- groups
const lanesFw = o => nft.load(L.firewall({ ...base, lanes: [{ k: 10, dev: 'vpn10', dns: '10.2.0.1', socks: true }, { k: 11, dev: 'vpn11', dns: '10.2.0.1' }, { k: 12, dev: 'vpn0', dns: '10.2.0.1', socks: true }],
  clients: { ...base.clients, to: { ips: [['192.168.70.51', L.LANE.mark(10)]], macs: [[M(52), L.LANE.mark(12)]], pairs: [[`192.168.70.53 . ${M(53)}`, L.LANE.mark(0)]] } }, ...o }));
test('Kill switch: a bound client only ever gets into its own VPN, and nowhere without one', () => {
  for (const forwards of [[], [{ proto: 'tcp', port: 5000, ip: '192.168.70.51', toPort: 5000, dev: 'vpn10' }]]) for (const test of [false, true]) {
    const fw = lanesFw({ forwards, test, probe: true, spare: true }), own = { 51: 'vpn10', 52: 'vpn0', 53: '', 54: '', 99: '' }; let n = 0;
    for (const d of ['1.1.1.1', '8.8.8.8', '203.0.113.9', '10.2.0.1']) for (const proto of ['tcp', 'udp', 'icmp']) for (const dport of [53, 443, 853, 51820]) for (const state of ['new', 'established', 'related']) for (const dnat of [false, true]) for (const c of Object.keys(own)) for (const oif of ['eth0', 'vpn0', 'vpn1', 'vpn2', 'vpn10', 'vpn11', 'vpnx']) {
      const r = nft.send(fw, from(c, { d, proto, dport, state, dnat, oif })); n++; A.equal(r, oif === own[c] ? oif : 'blocked', `${c} by ${oif} ${d} ${proto} ${dport} ${state} ${dnat}`); }
    A.ok(n > 5000);
  }
  // The proxy and everything else on the gateway: only by the address that belongs to the tunnel.
  const fw = lanesFw(), go = (uid, s, oif) => nft.send(fw, { oif, uid, s, d: '1.1.1.1', proto: 'tcp', dport: 443 }), F = L.LANE.from;
  A.equal(go('vpngw-socks', F(10), 'vpn10'), 'vpn10'); A.equal(go('vpngw-socks', F(12), 'vpn0'), 'vpn0'); A.equal(go('vpngw-socks', '10.2.0.2', 'vpn0'), 'vpn0', 'clients without a group');
  for (const [s, oif] of [[F(10), 'vpn0'], [F(11), 'vpn0'], [F(12), 'vpn10'], [F(10), 'vpn11'], [F(11), 'vpn11'], [F(10), 'eth0'], [F(12), 'eth0'], ['192.168.70.60', 'vpn10']]) A.equal(go('vpngw-socks', s, oif), 'blocked', `${s} by ${oif}`);
  for (const uid of ['vpngw-web', 'vpngw-alert', 'vpngw-dns', 'vpngw-ovpn', 'vpngw-test', 0]) for (const oif of ['vpn10', 'vpn11']) A.equal(go(uid, F(10), oif), 'blocked'); A.equal(go('vpngw-net', F(11), 'vpn11'), 'vpn11');
});
test('Groups: who is best, and what a group may hold', () => {
  const G = require('../app/groups'), x = (id, speed, ping, o = {}) => ({ p: { id }, speed, ping, worth: 1, failing: false, ...o }), order = (l, by) => G.rank(l, by).map(r => r.p.id).join('');
  const l = [x('a', 100, 80), x('b', 50, 10), x('c', 0, 0), x('d', 90, 20)]; A.equal(order(l, 'speed'), 'adbc'); A.equal(order(l, 'ping'), 'bdac'); A.equal(order(l, 'both'), 'bdac'); A.equal(order([x('a', 100, 80), x('b', 50, 60), x('d', 90, 20)], 'both'), 'dab');
  A.equal(order([x('a', 100, 10, { failing: true }), x('b', 1, 99)], 'speed'), 'ba'); A.equal(order([x('a', 100, 10, { worth: 0.5 }), x('b', 60, 10)], 'speed'), 'ba');
  const bad = (f, m) => Object.assign(new Error(m), { field: f }), str = v => String(v).trim(), o = { profiles: [{ id: 'a' }, { id: 'b' }], groups: [{ id: 'g1', name: 'One', vpns: ['b', 'gone', 'a'] }], bad, str };
  A.deepEqual(G.check({ name: ' Two ', vpns: ['b', 'a', 'b'] }, o), { name: 'Two', vpns: ['b', 'a'], order: 'mine', by: 'speed', spare: false, many: 2, sites: true }); for (const b of [{ name: 'x', many: 1 }, { name: 'x', many: 2.5 }, { name: 'x', order: 'all' }]) A.throws(() => G.check(b, o)); for (const b of [{ name: '' }, { name: 'one' }, { name: 'x', vpns: ['c'] }, { name: 'x', by: 'luck' }]) A.throws(() => G.check(b, o));
  A.deepEqual(G.members('g:g1', o.profiles, o.groups).map(p => p.id), ['b', 'a']); A.deepEqual(G.members('v:a', o.profiles, o.groups).map(p => p.id), ['a']); A.deepEqual(G.members('g:none', o.profiles, o.groups), []); for (const v of ['g:x', 'v:x', 'a', 7]) A.throws(() => G.checkVia(v, o)); A.equal(G.checkVia('', o), '');
});
test('SOCKS5: a client without a VPN of its own gets nothing, and moving it cuts its connections', async t => {
  const echo = net.createServer(s => { s.on('error', () => {}); s.once('data', d => s.end(`${s.remoteAddress}:${d}`)); }), ep = await new Promise(r => echo.listen(0, '0.0.0.0', () => r(echo.address().port))), asked = [];
  const s = createSocks({ users: [login('ann', 'secret-a', { via: { from: '127.0.0.9', dns: '10.2.0.1' } }), login('bob', 'secret-b', { via: { from: '', dns: '' } }), login('cat', 'secret-c')] }, { allowed: () => true, lookup: async (h, w) => { asked.push(w && w.via && w.via.from); return '127.0.0.1'; } }), p = await listen(s); t.after(() => { echo.close(); s.close(); });
  A.match((await socksReq(p, ep, 'ann', 'secret-a')).toString(), /127\.0\.0\.9:hi$/); A.match((await socksReq(p, ep, 'cat', 'secret-c')).toString(), /127\.0\.0\.1:hi$/); A.equal((await socksReq(p, ep, 'bob', 'secret-b'))[5], 1, 'refused'); A.deepEqual(asked, ['127.0.0.9', undefined]);
  const a = await socksReq(p, ep, 'ann', 'secret-a', { keep: true }); s.setUsers([login('ann', 'secret-a', { via: { from: '127.0.0.8', dns: '10.2.0.1' } })]); await wait(60); A.ok(a.destroyed, 'the old VPN is not hers any more');
});
test('Groups: how a pool shares connections', () => {
  const G = require('../app/groups'), part = (l, id) => l.filter(x => x === id).length / l.length; A.deepEqual([...G.weigh([['a', 200], ['b', 100], ['c', 0], ['d', 2]])].map(x => Math.round(x[1] * 100) / 100), [1, 0.5, 0.5, 0.1]); A.deepEqual([...G.weigh([['a', 0], ['b', 0]]).values()], [1, 1]);
  const l = [{ id: 'a', w: 1 }, { id: 'b', w: 0.5 }, { id: 'c', w: 0.5 }], s = G.slots(l), less = G.slots(l.slice(0, 2)), one = G.slots(l.slice(0, 1)); A.equal(s.length, G.SLOTS); A.ok(part(s, 'a') > 0.4 && part(s, 'a') < 0.6 && part(s, 'b') > 0.15 && part(s, 'c') > 0.15, String([part(s, 'a'), part(s, 'b')]));
  A.deepEqual(G.slots(l), s); s.forEach((id, i) => { if (id !== 'c') A.equal(less[i], id, 'only what the lost VPN had moves'); }); A.ok(one.every(x => x === 'a')); A.equal(G.pick([], 'x'), null);
  for (const [h, w] of [['www.example.com', 'example.com'], ['a.b.example.co.uk.', 'example.co.uk'], ['example.com', 'example.com'], ['192.0.2.9', '192.0.2']]) A.equal(G.siteOf(h), w);
});
const poolFw = (o = {}) => nft.load(L.firewall({ ...base, lanes: [{ k: 10, dev: 'vpn10', dns: '10.2.0.1', socks: true }, { k: 11, dev: 'vpn11', dns: '10.2.0.1', socks: true }, { k: 12, dev: 'vpn12', dns: '10.2.0.1', socks: true }], clients: { ...base.clients, to: { ips: [['192.168.70.51', L.LANE.mark(L.LANE.pool)]], macs: [[M(52), L.LANE.mark(12)]], pairs: [] } }, pools: [{ n: L.LANE.pool, slots: Array.from({ length: 256 }, (_, i) => i < 128 ? 10 : 11), held: [], sites: true, ...o }] }));
test('Kill switch: a client of a pool only gets into the VPNs of its pool, and a connection stays where it is', () => {
  const all = ['eth0', 'vpn0', 'vpn1', 'vpn2', 'vpn10', 'vpn11', 'vpn12', 'vpnx'], outs = (fw, c, p) => all.filter(oif => nft.send(fw, from(c, { proto: 'tcp', dport: 443, ...p, oif })) === oif), hosts = Array.from({ length: 60 }, (_, i) => `1.2.${i}.9`);
  for (const sites of [true, false]) {
    const fw = poolFw({ sites }), used = new Set(); for (const d of hosts) for (const proto of ['tcp', 'udp', 'icmp']) for (const dport of [443, 53, 853]) { const o = outs(fw, 51, { d, proto, dport, sport: 4000 }); A.equal(o.length, 1, 'one way'); A.ok(['vpn10', 'vpn11'].includes(o[0])); used.add(o[0]); } A.equal(used.size, 2, 'both are used');
    const ways = new Set(Array.from({ length: 60 }, (_, i) => outs(fw, 51, { d: '1.2.3.4', sport: 4000 + i })[0])); A.equal(ways.size, sites ? 1 : 2, 'the same website'); if (sites) A.deepEqual(outs(fw, 51, { d: '1.2.3.4' }), outs(fw, 51, { d: '1.2.3.200' }), 'its neighbours count as the same');
    for (const d of hosts) { A.deepEqual(outs(fw, 52, { d }), ['vpn12']); A.deepEqual(outs(fw, 54, { d }), []); A.deepEqual(outs(fw, 51, { d, ctmark: 0x1000b }), ['vpn11'], 'one that exists stays'); A.deepEqual(outs(fw, 51, { d, ctmark: 0x1000a }), ['vpn10']); A.notDeepEqual(outs(fw, 51, { d, ctmark: 0x1000c }), ['vpn12'], 'a mark from another time'); }
  }
  const lost = poolFw({ slots: Array(256).fill(10) }), held = poolFw({ slots: Array(256).fill(10), held: [11] }); for (const d of hosts) { A.deepEqual(outs(lost, 51, { d, ctmark: 0x1000b }), ['vpn10'], 'its VPN is gone'); A.deepEqual(outs(held, 51, { d, ctmark: 0x1000b }), [], 'its VPN is only busy, so it waits'); A.deepEqual(outs(held, 51, { d }), ['vpn10']); }
  for (const d of hosts) A.deepEqual(outs(poolFw({ n: L.LANE.pool + 1 }), 51, { d }), [], 'a pool without rules leads nowhere');
  // Lookups go to the DNS server of the same tunnel, and answers to forwarded ports back through the tunnel that they came from.
  const fw = poolFw(), fx = {}; A.match(['vpn10', 'vpn11'].map(x => nft.ask(fw, { s: '192.168.70.51', mac: M(51), d: '192.168.70.60' }, x)).join(''), /^(10\.2\.0\.1 by vpn10blocked|blocked10\.2\.0\.1 by vpn11)$/); nft.send(fw, { iif: 'vpn11', oif: 'eth0', s: '1.1.1.1', d: '192.168.70.51', proto: 'tcp', dport: 5000, state: 'new', dnat: true }, fx); A.equal(fx.ctmark, 0x1000b);
});
test('SOCKS5: a pool shares connections, keeps a website on one VPN, and only cuts what its lost VPN carried', async t => {
  const echo = net.createServer(s => { s.on('error', () => {}); s.once('data', d => s.end(`${s.remoteAddress}:${d}`)); }), ep = await new Promise(r => echo.listen(0, '0.0.0.0', () => r(echo.address().port)));
  const way = n => ({ id: `v${n}`, w: 1, from: `127.0.0.${n}`, dns: '10.2.0.1' }), ann = (ns, sites) => [login('ann', 'secret-a', { via: { pool: ns.map(way), sites } })], s = createSocks({ users: ann([8, 9], false) }, { allowed: () => true, lookup: async () => '127.0.0.1' }), p = await listen(s); t.after(() => { echo.close(); s.close(); });
  const ask = async () => /127\.0\.0\.(\d)/.exec((await socksReq(p, ep, 'ann', 'secret-a')).toString())[1], many = async () => { const l = []; for (let i = 0; i < 24; i++) l.push(await ask()); return new Set(l).size; }; A.equal(await many(), 2); s.setUsers(ann([8, 9], true)); A.equal(await many(), 1);
  const open = await socksReq(p, ep, 'ann', 'secret-a', { keep: true }), mine = Number(await ask()), other = mine === 8 ? 9 : 8; s.setUsers(ann([mine, 7], true)); await wait(60); A.ok(!open.destroyed, 'another VPN left'); s.setUsers(ann([other, 7], true)); await wait(60); A.ok(open.destroyed, 'its own left');
  s.setUsers(ann([], true)); A.equal((await socksReq(p, ep, 'ann', 'secret-a'))[5], 1, 'nothing without a VPN');
});
const EXITS = { nl: '198.51.100.24', ch: '198.51.100.88', us: '198.51.100.140' }, SERVER = { nl: '203.0.113.9', ch: '203.0.113.10', us: '203.0.113.11' };
// A gateway with three VPNs on a default of its own order, and what the loaded rules do with a client.
async function grouped(t, before, set = {}) {
  const b = await boot(t, before), { c, d } = b; await c.call('login', { password: 'demo-password' }); A.equal((await c.call('settings', { ...SET, ...set })).code, 200); await add(c, 'nl', 'ch', 'us'); await c.on();
  const id = {}; for (const p of (await c.call('status')).profiles) id[p.name] = p.id; const ok = async (n, x) => { const r = await c.call(n, x); A.equal(r.code, 200, `${n}: ${r.text}`); return r; };
  const calls = () => fs.readFileSync(path.join(d, 'calls'), 'utf8'), rules = () => { const x = calls(); return nft.load(x.slice(x.lastIndexOf('table inet vpngw {}'))); };
  const outs = n => { const fw = rules(), o = []; for (const i of [0, 1, 2, ...Array.from({ length: 60 }, (_, k) => k + 10)]) if (nft.send(fw, from(n, { oif: 'vpn' + i })) !== 'blocked') o.push('vpn' + i); return o; };
  const path1 = (name, s) => s.clients.find(x => x.name === name).path, on = (name, v, what) => c.until(s => { const q = path1(name, s); return v ? q.state === 'connected' && q.vpn === id[v] : q.state === 'blocked'; }, what || `${name} on ${v || 'nothing'}`);
  return { ...b, id, ok, outs, on, path1, calls, rules };
}
test('Groups: clients have VPNs of their own, fail over inside the group, and are blocked when it has none', async t => {
  const { d, c, id, ok, outs, on, flag, path1, rules } = await grouped(t);
  const g = (await ok('saveGroup', { name: 'Europe', vpns: [id.ch, id.us] })).id; let s = await c.call('status'); A.equal(s.groups[0].state, 'idle', 'nothing is connected for a group without clients'); A.equal(s.connected.length, 1);
  const a = (await ok('addClient', { name: 'A', ip: '192.168.70.51', via: `g:${g}` })).id; await ok('addClient', { name: 'B', ip: '192.168.70.55' }); s = await on('A', 'ch'); A.equal(s.publicIp, EXITS.nl, 'the default is left alone'); A.deepEqual(path1('B', s), { state: 'connected', vpn: id.nl });
  A.deepEqual(outs(51).length, 1); A.notEqual(outs(51)[0], 'vpn0'); A.deepEqual(outs(55), ['vpn0']); A.equal(s.groups[0].vpn, id.ch); A.deepEqual(s.connected.map(x => x.ip).sort(), [EXITS.nl, EXITS.ch].sort());
  const users = () => Object.fromEntries(JSON.parse(fs.readFileSync(path.join(d, 'socks.json'), 'utf8')).users.map(u => [u.user, u.via])); A.ok(users()[s.clients[0].user].from); A.equal(users()[s.clients[1].user], undefined);
  flag('dead-' + SERVER.ch); s = await on('A', 'us'); A.ok(s.events.some(e => /"ch" dropped/.test(e.m))); A.equal(s.publicIp, EXITS.nl); const cOne = s.profiles.find(p => p.name === 'ch'); A.ok(cOne.drops >= 1);
  flag('dead-' + SERVER.us); s = await on('A', ''); A.deepEqual(outs(51), [], 'the default still works, but is not for this client'); A.deepEqual(outs(55), ['vpn0']); A.equal(s.groups[0].state, 'blocked'); A.deepEqual(users()[s.clients[0].user], { from: '', dns: '' });
  flag('dead-' + SERVER.us, false); flag('dead-' + SERVER.ch, false); await on('A', 'ch', 'recovery by itself');
  // several lanes share one tunnel, also with the default
  await ok('addClient', { name: 'C', ip: '192.168.70.56', via: `v:${id.ch}` }); await ok('addClient', { name: 'D', ip: '192.168.70.57', via: `v:${id.nl}` }); await on('C', 'ch'); s = await on('D', 'nl'); A.equal(s.connected.length, 2); A.deepEqual(outs(56), outs(51)); A.deepEqual(outs(57), ['vpn0']);
  // the default moves to the VPN of the group and away from it again, and nobody gets into another's VPN (the stand-in looks after every change)
  await ok('use', { id: id.ch }); await c.until(x => x.publicIp === EXITS.ch && x.state === 'connected' && !x.busy, 'the default on ch'); await on('A', 'ch'); s = await on('D', 'nl'); A.equal(s.connected.length, 2); A.deepEqual(outs(51), ['vpn0']); A.notEqual(outs(57)[0], 'vpn0'); A.equal(outs(57).length, 1);
  await ok('use', { id: id.us }); await c.until(x => x.publicIp === EXITS.us && x.state === 'connected' && !x.busy, 'the default on us'); await on('A', 'ch'); await on('C', 'ch'); s = await on('D', 'nl'); A.equal(s.connected.length, 3); A.notEqual(outs(51)[0], 'vpn0'); A.equal(outs(51).length, 1);
  A.equal((await c.call('removeGroup', { id: g })).code, 400); A.equal((await c.call('removeProfile', { id: id.nl })).code, 400, 'D only uses it'); A.equal((await c.call('addClient', { name: 'x', via: 'g:nope' })).code, 400);
  await ok('enableProfile', { id: id.nl, on: false }); await on('D', ''); A.deepEqual(outs(57), []); await ok('enableProfile', { id: id.nl, on: true }); await on('D', 'nl');
  await ok('editClient', { id: a, name: 'A', ip: '192.168.70.51', via: '' }); s = await c.call('status'); A.deepEqual(path1('A', s).vpn, id.us); A.deepEqual(outs(51), ['vpn0']);
  await ok('removeGroup', { id: g }); await ok('disconnect'); await c.until(x => x.state === 'stopped' && !x.busy && !x.connected.length, 'all off'); for (const n of [56, 57]) A.deepEqual(outs(n), []);
  A.equal(nft.send(rules(), { oif: 'eth0', uid: 'vpngw-net', d: SERVER.ch, proto: 'udp', dport: 51820 }), 'blocked'); await ok('connect'); await on('D', 'nl'); await on('C', 'ch'); noLeaks(d);
});
test('Groups: with OpenVPN, a maximum, a VPN kept ready, going back and the best order', async t => {
  const { d, c, id, ok, outs, on, flag } = await grouped(t, x => fs.writeFileSync(path.join(x, 'openvpn'), ''));
  for (const [n, h] of [['o1', 'ch'], ['o2', 'us']]) A.equal((await c.call('addProfile', { name: n, text: OV.replace('us.example.com', `${h}.example.com`), user: 'u', pass: 'p' })).code, 200); let s = await c.call('status'); for (const p of s.profiles) id[p.name] = p.id;
  const g = (await ok('saveGroup', { name: 'O', vpns: [id.o1, id.o2], spare: true })).id; await ok('addClient', { name: 'A', ip: '192.168.70.51', via: `g:${g}` }); await on('A', 'o1'); s = await c.until(x => x.groups[0].standby === id.o2, 'o2 kept ready'); A.equal(s.connected.find(x => x.id === id.o2).spare, true); A.equal(s.profiles.find(p => p.id === id.o2).link, 'standby');
  // its tunnels are pinged and can be used for lookups, without connecting anything
  const probes = () => fs.readFileSync(path.join(d, 'calls'), 'utf8').split('\n').filter(l => l.startsWith('probe ')); await ok('pingNow', { id: id.o1 }); await c.until(x => !x.ping.running && x.profiles.find(p => p.id === id.o1).ping.last, 'pinged through the tunnel of the group'); A.match(probes().at(-1), /^probe vpn\d\d/);
  A.equal(JSON.parse((await c.call('lookup', { name: 'example.com', id: id.o1 })).text).answers[0].value, EXITS.ch); A.match(probes().at(-1), /^probe vpn\d\d/); A.ok(!probes().some(l => l.startsWith('probe vpn1 ')));
  flag('dead-' + SERVER.ch); await on('A', 'o2'); flag('dead-' + SERVER.ch, false); // at most two: the one kept ready goes, and the default and the group stay
  await ok('settings', { ...SET, maxVpns: 2 }); s = await c.until(x => x.connected.length === 2, 'no more than two'); await on('A', 'o2'); A.equal(s.publicIp, EXITS.nl);
  await ok('addClient', { name: 'B', ip: '192.168.70.55', via: `v:${id.us}` }); s = await on('B', ''); A.ok(s.connected.length <= 2); await ok('settings', { ...SET, maxVpns: 1 }); s = await on('A', ''); await c.until(x => x.connected.length === 1, 'only the default'); A.equal((await c.call('status')).publicIp, EXITS.nl); A.deepEqual(outs(51), []);
  await ok('settings', { ...SET, maxVpns: 0, failback: { mode: 'stable', after: 0, every: 1, wait: 0 } }); await on('A', 'o1', 'back up the list of the group'); await on('B', 'us');
  // best order: nl is the slowest, so the group leaves it once that has been so for a while
  await ok('saveGroup', { id: g, vpns: [id.nl, id.ch], order: 'best', spare: false }); flag('slow-' + SERVER.nl); await ok('speedNow'); await on('A', 'ch', 'the faster one'); s = await c.call('status'); A.equal(s.publicIp, EXITS.nl);
  // the default can use a group too
  await ok('settings', { ...SET, use: g }); await c.until(x => x.publicIp === EXITS.nl || x.publicIp === EXITS.ch, 'default in the group'); flag('dead-' + SERVER.nl); await c.until(x => x.publicIp === EXITS.ch && x.state === 'connected', 'the other one in the group'); flag('dead-' + SERVER.ch); await c.until(x => x.state === 'down', 'never one outside it'); noLeaks(d);
});
test('Groups: addresses, marks and tables of tunnels are their own', () => {
  for (const k of [L.LANE.first, 255, 256, L.LANE.last]) { A.ok(L.inNet(L.LANE.from(k), L.LANE.net), 'the lock in the routing covers it'); A.ok(!L.inNet(L.LANE.from(k), L.TEST.net)); }
  A.ok(!L.inNet(L.TEST.ip, L.LANE.net), 'the simulated client isn\'t blocked by the lock'); A.match(fs.readFileSync(path.join(__dirname, '../setup.sh'), 'utf8'), new RegExp(`lock 5098 from ${L.LANE.net.replaceAll('.', '\\.')} blackhole`));
});
test('Leak tests: a client in the wrong VPN is found', async t => {
  const { d, c, id, ok, on, flag } = await grouped(t, x => {}, { homeIp: '192.0.2.77' }); await ok('addClient', { name: 'A', ip: '192.168.70.51', via: `v:${id.ch}` }); await on('A', 'ch'); let r = await c.tests(['groups']); A.ok(r[0].ok, JSON.stringify(r)); A.ok(r[0].checks.some(x => /only uses "ch"/.test(x.name)));
  flag('crossed'); r = await c.tests(['groups']); A.ok(!r[0].ok, JSON.stringify(r)); A.ok(r[0].checks.find(x => /only uses "ch"/.test(x.name)).leak); flag('crossed', false);
  const two = (await ok('saveGroup', { name: 'Two', vpns: [id.ch, id.us] })).id, cl = (await c.call('status')).clients.find(x => x.name === 'A'); await ok('editClient', { id: cl.id, name: 'A', ip: cl.ip, via: `g:${two}` }); await on('A', 'ch'); r = await c.tests(['groupDrop']); A.ok(r[0].ok, JSON.stringify(r)); await on('A', 'ch', 'back after the test'); A.equal((await c.call('status')).profiles.find(p => p.id === id.ch).drops, 0, 'the test is not counted as a drop'); A.match(JSON.stringify(r), /Now uses \\?"us/); await ok('editClient', { id: cl.id, name: 'A', ip: cl.ip, via: `v:${id.ch}` }); await on('A', 'ch'); r = await c.tests(['drop', 'switching', 'none']); A.deepEqual(r.map(x => x.ok), [true, true, true], JSON.stringify(r, null, 1)); await on('A', 'ch'); noLeaks(d);
});
test('Groups: with a pool, several VPNs at once share the connections', async t => {
  const { d, c, id, ok, on, flag, path1, rules } = await grouped(t, () => {}, { homeIp: '192.0.2.77', failback: { mode: 'stable', after: 0, every: 1, wait: 0 } }), outs = n => { const fw = rules(), o = new Set(); for (let h = 0; h < 60; h++) for (const i of [0, 1, 2, ...Array.from({ length: 60 }, (_, k) => k + 10)]) if (nft.send(fw, from(n, { d: `1.2.${h}.9`, oif: 'vpn' + i })) !== 'blocked') o.add('vpn' + i); return [...o]; };
  const g = (await ok('saveGroup', { name: 'P', vpns: [id.ch, id.us, id.nl], order: 'pool', many: 2 })).id; await ok('addClient', { name: 'A', ip: '192.168.70.51', via: `g:${g}` }); await ok('addClient', { name: 'B', ip: '192.168.70.55' });
  const uses = (ids, what) => c.until(s => { const q = s.groups[0].pool.map(x => x.id); return q.length === ids.length && ids.every(x => q.includes(x)); }, what), sent = () => JSON.parse(fs.readFileSync(path.join(d, 'socks.json'), 'utf8')).users[0].via;
  const both = async n => { for (let i = 0; i < 40 && outs(n).length !== 2; i++) await wait(50); A.equal(outs(n).length, 2); }; // the status can be a moment ahead of the firewall
  let s = await uses([id.ch, id.us], 'both at once'); A.deepEqual(s.groups[0].pool.reduce((n, x) => n + x.share, 0), 100); A.deepEqual(path1('A', s), { state: 'connected', vpn: id.ch, more: [id.us] }); await both(51); A.deepEqual(outs(55), ['vpn0']); A.equal(sent().pool.length, 2); for (const n of ['ch', 'us']) A.equal(s.profiles.find(p => p.name === n).link, 'connected');
  let r = await c.tests(['groups']); A.ok(r[0].ok, JSON.stringify(r)); A.match(JSON.stringify(r), /only uses \\"ch\\", \\"us\\"/); flag('crossed'); r = await c.tests(['groups']); A.ok(!r[0].ok); flag('crossed', false);
  // one drops: the other carries on without a moment of blocking, the third joins, and the first comes back
  flag('dead-' + SERVER.ch); s = await uses([id.us, id.nl], 'the third one joined'); A.ok(s.events.some(e => /"ch" dropped: .*The other VPNs of its group take over/.test(e.m)), JSON.stringify(s.events.map(e => e.m))); A.ok(!s.events.some(e => /blocked until/.test(e.m))); A.equal(s.publicIp, EXITS.nl); A.ok(outs(51).includes('vpn0'), 'it shares the tunnel of the default');
  flag('dead-' + SERVER.ch, false); await uses([id.ch, id.us], 'back to the first two'); A.ok(!outs(51).includes('vpn0'));
  await c.on(); r = await c.tests(['groupDrop']); A.ok(r[0].ok, JSON.stringify(r)); await uses([id.ch, id.us], 'as before the test');
  for (const n of ['ch', 'us', 'nl']) flag('dead-' + SERVER[n]); s = await on('A', ''); A.deepEqual(outs(51), []); A.deepEqual(sent().pool, []); for (const n of ['ch', 'us', 'nl']) flag('dead-' + SERVER[n], false); await uses([id.ch, id.us], 'recovery');
  // a maximum: the VPNs that only make it faster go first, and the client keeps one
  await ok('settings', { ...(await c.call('status')).settings, maxVpns: 2 }); s = await c.until(x => x.connected.length === 2 && x.groups[0].pool.length === 1, 'one for the pool'); A.equal(outs(51).length, 1); await ok('settings', { ...s.settings, maxVpns: 0 }); await uses([id.ch, id.us], 'room again');
  await ok('saveGroup', { id: g, many: 3 }); await uses([id.ch, id.us, id.nl], 'all three'); await ok('saveGroup', { id: g, many: 2, sites: false }); await uses([id.ch, id.us], 'two again'); A.equal(sent().sites, false);
  // the clients of the default share the connections too, if it uses the pool
  await ok('settings', { ...s.settings, maxVpns: 0, use: g }); await c.until(x => x.publicIp === EXITS.ch && x.state === 'connected' && !x.busy && (path1('B', x).more || []).length === 1, 'the default'); await both(55); s = await c.call('status'); A.equal(s.connected.length, 2); A.equal(s.clients[1].via, '');
  flag('slow'); fs.rmSync(path.join(d, 'twice'), { force: true }); await ok('use', { id: id.us }); await c.until(x => x.publicIp === EXITS.us && x.state === 'connected' && !x.busy, 'the default takes one over'); await uses([id.ch, id.us], 'both still there'); await both(55); flag('dead-' + SERVER.us); await c.until(x => x.publicIp !== EXITS.us && x.state === 'connected', 'the default moves on'); await uses([id.ch, id.nl], 'the pool too'); flag('dead-' + SERVER.us, false); flag('slow', false);
  A.ok(!fs.existsSync(path.join(d, 'twice')), 'no VPN is connected a second time while the default takes it over');
  await ok('saveGroup', { id: g, order: 'mine' }); await c.until(x => !x.groups[0].pool.length && x.clients.every(y => y.path.state === 'connected' && !y.path.more), 'one at a time'); noLeaks(d);
});
test('Groups: with a pool that is given up, the default can take one of its VPNs over', async t => {
  const { d, c, id, ok, flag } = await grouped(t, () => {}, { homeIp: '192.0.2.77' }), g = (await ok('saveGroup', { name: 'P', vpns: [id.ch, id.us], order: 'pool', many: 2 })).id, A1 = await ok('addClient', { name: 'A', ip: '192.168.70.51', via: `g:${g}` });
  await c.until(s => s.groups[0].pool.length === 2, 'both at once'); flag('slow'); await ok('editClient', { id: A1.id, name: 'A', ip: '192.168.70.51', via: '' }); await ok('use', { id: id.us }); // while the tunnels of the pool are being closed
  let s = await c.until(x => x.publicIp === EXITS.us && x.state === 'connected' && !x.busy, 'the default'); await new Promise(r => setTimeout(r, 800)); s = await c.call('status');
  A.equal(s.publicIp, EXITS.us); A.ok(!s.events.some(e => /dropped|failed/.test(e.m)), JSON.stringify(s.events.map(e => e.m))); flag('slow', false);
  const calls = fs.readFileSync(path.join(d, 'calls'), 'utf8').split('\n'), dev = calls.map(l => /^ip link set dev (vpn\d+) name vpn0$/.exec(l)).findLast(Boolean); A.ok(dev, 'it was taken over'); A.ok(!calls.includes(`ip link del ${dev[1]}`), 'nothing closes what the default has now');
});
test('Statistics: a client that uses several VPNs at once', async t => {
  const { createStats } = require('../app/stats'), d = fs.mkdtempSync(path.join(require('os').tmpdir(), 'pool-')); t.after(() => fs.rmSync(d, { recursive: true })); let now = new Date(2027, 0, 2, 12).getTime(); const s = createStats(d, { write: fs.writeFileSync, keep: () => ({ days: 30, names: 7 }), now: () => now });
  for (let i = 0; i <= 10; i++, now += 60e3) { s.client('a', 'down', 300, 'x', true); s.client('a', 'down', 100, 'y', true); } const c = await s.client1('a', 1); A.equal(c.spells.length, 2, 'one line for each VPN'); A.deepEqual(c.spells.map(x => x.down).sort((x, y) => x - y), [1100, 3300]); A.equal((await s.overview(1)).clients[0].ms, 600e3, 'time counts once');
});
test('Groups: 40 VPNs, added switched off, and kept in exports and backups', async t => {
  const { c, id, ok } = await grouped(t); const files = Array.from({ length: 37 }, (_, i) => ({ name: `n${i}`, text: U.wg(`h${i}.example.com`) })), g = (await ok('saveGroup', { name: 'Many', vpns: [id.ch] })).id;
  await ok('addProfiles', { files, enabled: false, groups: [g] }); let s = await c.call('status'); A.equal(s.profiles.length, 40); A.equal(s.profiles[39].enabled, false); A.equal(s.profiles[39].link, 'off'); A.equal(s.groups[0].vpns.length, 38); await c.on();
  await ok('editProfile', { id: id.us, name: 'us', enabled: false }); s = await c.call('status'); A.equal(s.profiles.find(p => p.name === 'us').enabled, false); await ok('addClient', { name: 'A', ip: '192.168.70.51', via: `g:${g}` });
  const { list } = JSON.parse((await ok('backups')).text); A.equal(list[0].vpns, 40); await ok('removeProfiles', { ids: s.profiles.slice(3).map(p => p.id) }); A.equal((await ok('status')).groups[0].vpns.length, 1);
});

test('Devices by WireGuard: keys, files and addresses', () => {
  const W = require('../app/wgin'), k = W.newKeys(), bad = (f, m) => Object.assign(new Error(m), { field: f });
  A.equal(W.pubOf(k.key), k.pub); A.notEqual(W.newKeys().key, k.key);
  A.equal(W.freeIp([]), '100.127.250.2'); A.equal(W.freeIp([{ wg: { ip: '100.127.250.2' } }, {}, { wg: { ip: '100.127.250.4' } }]), '100.127.250.3');
  A.throws(() => W.freeIp(Array.from({ length: 253 }, (_, i) => ({ wg: { ip: `100.127.250.${i + 2}` } }))), /Too many/);
  const conf = W.deviceConf({ key: k.key, ip: '100.127.250.2', server: k.pub, host: 'home.example.com', port: 51820 }), c = L.parseVpn(conf);
  A.match(conf, /AllowedIPs = 0\.0\.0\.0\/0, ::\/0/); A.deepEqual([c.privateKey, c.dns, c.remotes[0].host, c.mtu], [k.key, ['100.127.250.1'], 'home.example.com', 1280]);
  const mine = W.serverConf({ key: k.key, port: 51820 }, [{ ip: '100.127.250.2', pub: k.pub }]); A.match(mine, /AllowedIPs = 100\.127\.250\.2\/32/); A.doesNotMatch(mine, /Endpoint|Keepalive/); // it never writes first
  A.deepEqual(W.check({ enabled: true, port: '51820', away: true, host: ' home.example.com ' }, bad), { enabled: true, port: 51820, away: true, host: 'home.example.com' });
  for (const b of [{ port: 80 }, { port: 'x' }, { port: 51820, host: '192.168.1.5' }, { port: 51820, host: 'a b' }, { port: 51820, host: 'x.example.com\nPostUp = y' }]) A.throws(() => W.check(b, bad));
  const p = { ip: '100.127.250.2', pub: k.pub, made: 1 }; A.deepEqual(W.checkPeer(p, []), { wg: p }); A.deepEqual(W.checkPeer(undefined, []), {});
  for (const w of [{ ...p, ip: '100.127.250.1' }, { ...p, ip: '100.127.250.255' }, { ...p, ip: '192.168.1.5' }, { ...p, pub: 'x' }, { ...p, pub: `${k.pub}\nAllowedIPs = 0.0.0.0/0` }]) A.throws(() => W.checkPeer(w, []));
  A.throws(() => W.checkPeer(p, [{ wg: p }])); A.deepEqual([...W.handshakes(`${k.pub}\t1700000000\nother\t0\n`)], [[k.pub, 17e11]]);
});
test('Devices by WireGuard: the tunnel follows the settings, and a failure stops nothing else', async () => {
  const W = require('../app/wgin'), calls = [], logs = [], files = []; let there = false, broken = false;
  const e = W.createEntrance({ file: 'f', iface: () => there, log: m => logs.push(m), put: (f, t) => files.push(t), rm: () => calls.push('rm'), opened: async () => calls.push('opened'), quiet: async () => '',
    run: async (c, a) => { const s = [c, ...a].join(' '); calls.push(s); if (/link add/.test(s)) { if (broken) throw new Error('no WireGuard'); there = true; } if (/link del/.test(s)) there = false; } });
  const k = W.newKeys(), wg = { enabled: true, port: 51820, key: k.key }, p = { ip: '100.127.250.2', pub: k.pub };
  await e.set({ ...wg, enabled: false }, []); A.deepEqual(calls, []);
  await e.set(wg, [p]); A.ok(there); A.match(files[0], /ListenPort = 51820/); A.ok(calls.includes('wg syncconf wgin0 f') && calls.includes('rm') && calls.includes('opened')); const n = calls.length;
  await e.set(wg, [p]); A.equal(calls.length, n); await e.set(wg, []); A.doesNotMatch(files.at(-1), /Peer/); // no access any more
  there = false; await e.set(wg, []); A.ok(there); await e.set({ ...wg, enabled: false }, []); A.ok(!there);
  broken = true; await e.set(wg, [p]); await e.set(wg, [p]); A.equal(logs.length, 1); A.equal(e.error(), 'no WireGuard'); broken = false; await e.set(wg, [p]); A.ok(there); A.equal(e.error(), '');
});
test('Devices by WireGuard: only into the VPN, only with their own address, and answers outside the home open nothing else', () => {
  const ips = ['100.127.250.2'], load = wg => nft.load(L.firewall({ ...base, wg: wg && { port: 51820, ips, ...wg } })), dev = x => ({ iif: 'wgin0', s: ips[0], d: '1.1.1.1', proto: 'tcp', dport: 443, ...x });
  for (const away of [false, true]) {
    const fw = load({ away }); A.equal(nft.send(fw, dev({ oif: 'vpn0' })), 'vpn0'); A.equal(nft.send(fw, dev({ oif: 'vpn0', s: '100.127.250.3' })), 'blocked', 'no access'); A.equal(nft.send(fw, dev({ oif: 'vpn0', s: '100.127.250.3', state: 'established' })), 'blocked', 'no access any more');
    A.equal(nft.send(fw, dev({ iif: 'eth0', oif: 'vpn0', mac: M(99) })), 'blocked', 'the same address on the local network is nobody');
    for (const state of ['new', 'established']) for (const mark of [0, 0x5162]) for (const [oif, d] of [['eth0', '1.1.1.1'], ['eth0', '192.168.70.51'], ['vpn0', '192.168.70.51'], ['vpn1', '1.1.1.1'], ['wgin0', '100.127.250.3']]) for (const sport of [5000, 51820]) A.equal(nft.send(fw, dev({ oif, d, state, mark, proto: 'udp', sport })), 'blocked', `${oif} ${d}`);
    for (const dport of [22, 80, 443, 1080]) A.equal(nft.run(fw, 'input', dev({ d: '192.168.70.60', dport })), 'drop'); // neither the page nor the proxies
    const knock = s => nft.run(fw, 'input', { iif: 'eth0', s, d: '192.168.70.60', proto: 'udp', dport: 51820 }); A.equal(knock('192.168.70.5'), 'accept'); A.equal(knock('198.51.100.7'), away ? 'accept' : 'drop'); A.equal(nft.run(fw, 'input', { iif: 'eth0', s: '198.51.100.7', d: '192.168.70.60', proto: 'udp', dport: 51820, state: 'established' }), away ? 'accept' : 'drop', 'nor if it is connected already');
    const own = x => nft.send(fw, { oif: 'eth0', s: '192.168.70.60', d: '198.51.100.7', proto: 'udp', sport: 51820, dport: 4000, mark: 0x5162, dir: 'reply', state: 'established', ...x });
    A.equal(own(), away ? 'eth0' : 'blocked'); for (const x of [{ mark: 0 }, { dir: 'original' }, { sport: 51821 }, { proto: 'tcp' }, { oif: 'vpn0' }]) A.equal(own(x), 'blocked', JSON.stringify(x));
  }
  // In a VPN group: only into the tunnel that its group uses now, and nowhere without one.
  const lanes = [{ k: 10, dev: 'vpn10', dns: '10.2.1.1' }, { k: 11, dev: 'vpn11', dns: '10.2.2.1' }], group = k => nft.load(L.firewall({ ...base, lanes, wg: { port: 51820, away: true, ips, to: [[ips[0], L.LANE.mark(k)]] } }));
  for (const [k, own] of [[10, 'vpn10'], [11, 'vpn11'], [0, '']]) for (const oif of ['vpn0', 'vpn10', 'vpn11', 'eth0']) for (const state of ['new', 'established']) for (const dnat of [false, true]) A.equal(nft.send(group(k), dev({ oif, state, dnat })), oif === own ? own : 'blocked', `${k} ${oif}`);
  A.match(L.firewall({ ...base, lanes, wg: { port: 51820, ips } }), /iifname "wgin0" meta mark and 0xff05ffff == 0x0001000a ip daddr \{ 192\.168\.70\.0\/24, 100\.127\.250\.1 \} udp dport 53 dnat ip to 10\.2\.1\.1/);
  const off = load(null); A.equal(nft.send(off, dev({ oif: 'vpn0' })), 'blocked'); A.equal(nft.run(off, 'input', { iif: 'eth0', s: '192.168.70.5', d: '192.168.70.60', proto: 'udp', dport: 51820 }), 'drop');
});
test('Devices by WireGuard: lookups follow the DNS choice of the client, and nobody else gets to its DNS service', () => {
  const ips = ['100.127.250.2', '100.127.250.3', '100.127.250.4'], n = 7, no = 9, mark = (k, c = 0) => `0x${(L.LANE.base + k + c * 2 ** 24).toString(16)}`, mine = `0x${L.LANE.mine.toString(16)}`;
  const fw = nft.load(L.firewall({ ...base, lanes: [{ k: 10, dev: 'vpn10', dns: '10.2.1.1' }], dns: [{ n: 0, k: 0, port: 20001, all: true }, { n, k: 10, port: 20002, all: true }, { n: no, k: 10, ip: '9.9.9.9', all: true }], wg: { port: 51820, away: true, ips, to: [[ips[0], mine], [ips[1], mark(10, n)], [ips[2], mark(10, no)]] } }));
  const q = (i, d, x) => ({ iif: 'wgin0', s: ips[i] || '100.127.250.9', d, proto: 'udp', dport: 53, ...x });
  for (const proto of ['udp', 'tcp']) for (const d of ['100.127.250.1', '192.168.70.60', '8.8.8.8']) for (const oif of ['vpn0', 'vpn10', 'eth0']) {
    A.equal(nft.ask(fw, q(0, d, { proto }), oif), 'service 20001'); A.equal(nft.ask(fw, q(1, d, { proto }), oif), 'service 20002'); A.equal(nft.ask(fw, q(2, d, { proto }), oif), oif === 'vpn10' ? '9.9.9.9 by vpn10' : 'blocked'); A.equal(nft.ask(fw, q(5, d, { proto }), oif), 'blocked');
    for (const i of [0, 1]) for (const state of ['new', 'established']) for (const dnat of [false, true]) A.equal(nft.send(fw, q(i, d, { proto, oif, state, dnat })), 'blocked', 'never past the service'); }
  const input = (i, dport, x) => { const p = q(i, '100.127.250.1', { dport, mark: 0, ...x }); nft.run(fw, 'marks', p); return nft.run(fw, 'input', p); };
  for (const state of ['new', 'established']) for (const [i, port] of [[0, 20001], [1, 20002]]) for (const p of [20001, 20002]) { A.equal(input(i, p, { dnat: true, state }), p === port ? 'accept' : 'drop'); A.equal(input(i, p, { state }), 'drop', 'not directly'); A.equal(input(5, p, { dnat: true, state }), 'drop', 'no access'); }
  for (let i = 0; i < 3; i++) for (const oif of ['vpn0', 'vpn10']) A.equal(nft.send(fw, q(i, '1.1.1.1', { proto: 'tcp', dport: 443, oif })), oif === (i ? 'vpn10' : 'vpn0') ? oif : 'blocked', 'the choice changes nothing for other traffic');
});
test('Devices by WireGuard: a code for each client, its own switch, access that ends, and nothing leaks', async t => {
  const { d, c } = await boot(t); await c.call('login', { password: 'demo-password' }); await add(c, 'nl'); let s = await c.on(); const calls = () => fs.readFileSync(path.join(d, 'calls'), 'utf8'), rules = () => { const x = calls(); return nft.load(x.slice(x.lastIndexOf('table inet vpngw {}'))); };
  const phone = { name: 'phone', user: 'phone', ip: '', mac: '' }, id = (await c.call('addClient', phone)).id, code = b => c.call('deviceCode', { id, ...b }), peers = () => fs.readFileSync(path.join(d, 'wgin0.seen'), 'utf8').match(/PublicKey = \S+/g) || [], gets = () => rules().sets.wg_ips;
  A.match((await code({})).error, /Turn on WireGuard/); A.deepEqual(s.settings.wg, { enabled: false, port: 51820, away: false, host: '' }); A.equal((await c.call('status')).clients[0].wg, null); A.doesNotMatch(calls(), /wgin0 type/);
  const set = async wg => c.call('settings', { ...(await c.call('status')).settings, wg }); A.equal((await set({ enabled: true, port: 51820, away: false, host: '' })).code, 200); A.match(calls(), /link add wgin0 type wireguard/); A.deepEqual(peers(), []); A.match((await code({ away: true })).error, /outside the home/);
  const one = await code({}); A.equal(one.code, 200); const v = L.parseVpn(one.conf); A.equal(v.remotes[0].host, '192.168.70.60'); A.match(one.conf, /Address = 100\.127\.250\.2\/32/); A.deepEqual(peers(), [`PublicKey = ${require('../app/wgin').pubOf(v.privateKey)}`]); A.deepEqual(gets(), ['100.127.250.2']);
  s = await c.call('status'); A.deepEqual(s.clients[0].ways, ['gateway', 'socks', 'http', 'wireguard']); A.equal(s.clients[0].wg.last, 0); A.ok(!JSON.stringify(s).includes(v.privateKey)); for (const f of ['config.json', 'calls']) A.ok(!fs.readFileSync(path.join(d, f), 'utf8').includes(v.privateKey), 'the key of a device is nowhere'); A.ok(!('wgKey' in s.settings));
  const key = /PrivateKey = (\S+)/.exec(fs.readFileSync(path.join(d, 'wgin0.seen'), 'utf8'))[1]; A.ok(!fs.readFileSync(path.join(d, 'config.json'), 'utf8').includes(key), "and the gateway's own is encrypted");
  const old = peers()[0], two = await code({}); A.match(two.conf, /100\.127\.250\.2/); A.equal(peers().length, 1); A.notEqual(peers()[0], old, 'the old code stops working');
  const edit = b => c.call('editClient', { id, ...phone, ...b }); await edit({ ways: ['socks'] }); A.deepEqual([peers(), gets()], [[], []]); await edit({ ways: ['wireguard'] }); A.equal(peers().length, 1); await c.call('enableClient', { id, on: false }); A.deepEqual([peers(), gets()], [[], []]); await c.call('enableClient', { id, on: true }); A.equal(peers().length, 1);
  fs.writeFileSync(path.join(d, 'shakes'), `${peers()[0].split(' = ')[1]}\t1700000000\n`);
  for (const wg of [{ enabled: true, port: 80 }, { enabled: true, port: 51820, host: '10.0.0.1' }]) A.match((await set(wg)).field, /^wg(Port|Host)$/);
  A.doesNotMatch(calls(), /pref 5116|source check off/); await set({ enabled: true, port: 51821, away: true, host: '' }); A.match(calls(), /rule add pref 5116 iif lo fwmark 0x5162 lookup 5162/); A.match(calls(), /route replace 192\.168\.70\.0\/24 dev eth0 table 5162/); A.match(calls(), /source check off for eth0/); A.match((await code({ away: true })).error, /public address/);
  await set({ enabled: true, port: 51821, away: true, host: 'home.example.com' }); A.match((await code({ away: true })).conf, /Endpoint = home\.example\.com:51821/); A.equal((await c.call('status')).wg.address, 'home.example.com');
  const file = JSON.parse((await c.call('export', { password: 'demo-password' })).text), mine = peers(); await set({ enabled: true, port: 51821, away: false, host: '' }); A.match(calls(), /rule del pref 5116/); A.match(calls(), /source check back for eth0/);
  await c.call('removeClient', { id }); A.deepEqual(peers(), []); await wait(300); s = await c.call('status'); A.ok(!s.unknown.some(u => u.ip.startsWith('100.127.')), 'a device that is gone is not offered as a new one');
  A.equal((await c.call('import', { data: file })).code, 200); await c.on(); A.deepEqual(peers(), mine, 'an import brings its key along'); A.equal(/PrivateKey = (\S+)/.exec(fs.readFileSync(path.join(d, 'wgin0.seen'), 'utf8'))[1], key);
  await wait(300); A.ok((await c.call('status')).clients[0].up > 0, 'what it sends is counted'); A.equal((await c.call('test', { which: ['none'] })).code, 200); await wait(600); await set({ enabled: false, port: 51821, away: false, host: '' }); A.match(calls(), /link del wgin0/); noLeaks(d);
});
// ---- DNS choices
const LK = require('../app/lookups'), NO = (f, m) => Object.assign(new Error(m), { field: f }), LISTS = o => ({ ...LK.NONE, ...o }), TLS = 'tls://dns.example.com', DOH = 'https://dns.example.com/dns-query';
test('Lookups: choices of clients, their numbers and the ports of the DNS service', () => {
  const l = LK.createLookups(), T = [{ k: 0, from: '', dns: '10.2.0.1', own: '10.2.0.1', epoch: 1 }, { k: 10, from: '100.127.224.10', dns: '1.1.1.1', own: '', epoch: 2 }], a = {}, b = { dns: '9.9.9.9' }, c = { dns: TLS }, d = { dns: 'vpn' }, e = { block: false }, cfg = { dns: '', blocklists: LISTS(), clients: [a, b, c, d, e] };
  const n = x => l.bits(x, cfg) / 2 ** 24, rule = (p, x, k) => p.rules.find(r => r.n === n(x) && r.k === k); const plan = (k = T) => l.plan(cfg, k, { also: [10], kOf: x => x === c || x === e ? 0 : 10 }); let p = plan();
  A.deepEqual([a, e].map(n), [0, 0], 'without blocklists there is nothing to switch off'); A.equal(new Set([b, c, d].map(n)).size, 3); A.equal(p.main, rule(p, c, 0).port, 'nothing for everyone, so only a service for c'); A.deepEqual(p.rules[0], { n: 0, k: 0, ip: '10.2.0.1', all: false });
  A.deepEqual([rule(p, b, 10).ip, rule(p, b, 10).all, rule(p, d, 10).ip, rule(p, b, 0)], ['9.9.9.9', true, '1.1.1.1', undefined]); A.deepEqual(p.ways.map(w => [w.from, w.servers[0], w.plain, w.block]), [['', TLS, '10.2.0.1', false]]);
  A.equal(p.where(c, 0), `127.0.0.1:${rule(p, c, 0).port}`); A.equal(p.where(c, 11), ''); A.equal(p.where(null, 0), '10.2.0.1');
  const was = rule(p, c, 0).port; cfg.dns = DOH; cfg.blocklists = LISTS({ own: 'ads.example' }); p = plan(); A.ok(n(e) > 0); A.ok(p.rules.filter(r => r.n !== n(e) && r.n !== n(b)).every(r => r.port)); A.notEqual(rule(p, c, 0).port, was, 'another way of looking up, another port');
  const way = (x, k) => p.ways.find(w => w.port === rule(p, x, k).port); A.deepEqual([way(a, 0), way(b, 10), way(d, 10), way(e, 0)].map(w => [w.servers[0], w.plain, w.block]), [[DOH, '10.2.0.1', true], ['vpn', '9.9.9.9', true], ['vpn', '1.1.1.1', true], [DOH, '10.2.0.1', false]]);
  const keep = way(a, 0).port; A.equal(plan().ways.find(w => w.port === keep).servers[0], DOH, 'ports stay'); { const { rules, ways, main } = plan([]); A.deepEqual([rules, ways, main], [[], [], null]); }
  const many = Array.from({ length: 300 }, (_, i) => ({ dns: `9.9.${i >> 8}.${i & 255}` })); A.equal(l.tooMany(cfg, many), true); A.equal(l.tooMany(cfg, many.slice(0, 250)), false); cfg.clients = many.slice(0, 255); A.equal(new Set(cfg.clients.map(n)).size, 255); cfg.clients = many.slice(20, 275); l.plan(cfg, T); A.equal(new Set(cfg.clients.map(n)).size, 255); A.ok(cfg.clients.every(x => n(x) > 0 && n(x) < 256));
});
test('Lookups: what can be typed in', () => {
  const o = { bad: NO, inLan: ip => ip.startsWith('192.168.70.') }, c = (v, more) => LK.checkChoice(v, { ...o, ...more }); A.equal(c(' tls://DNS.example.com , quic://b.example '), 'tls://dns.example.com, quic://b.example'); A.equal(c('vpn'), ''); A.equal(c('vpn', { client: true }), 'vpn'); A.equal(c(undefined), '');
  for (const v of ['x', '1.1.1.1, 9.9.9.9', 'tls://dns.example.com, x', '192.168.70.1', 'tls://192.168.70.1', 'http://a.example', 'tls://a.example, tls://b.example, tls://c.example, tls://d.example']) A.throws(() => c(v), e => e.field === 'dns', v);
  const b = v => LK.checkBlocklists(v, NO), r = b({ lists: [{ url: 'https://lists.example.com/a.txt', name: '' }, { url: 'https://lists.example.com/b.txt', name: 'B', on: false }], own: '# mine\n203.0.113.0/24\n\nads.example.com', allow: 'ok.example.com' }); A.deepEqual(r.lists.map(l => [l.name, l.on]), [['lists.example.com', true], ['B', false]]); A.notEqual(r.lists[0].id, r.lists[1].id); A.equal(r.own, '# mine\n203.0.113.0/24\nads.example.com'); A.deepEqual(b(undefined), LK.NONE);
  for (const v of [{ lists: [{ url: 'http://lists.example.com/a' }] }, { lists: [{ url: 'https://192.168.1.2/a' }] }, { lists: [{ url: 'https://nas/a' }] }, { lists: [{ url: 'https://u:p@lists.example.com/a' }] }, { lists: [{ url: 'https://a.example/a' }, { url: 'https://a.example/a' }] }, { own: 'not a name!' }, { allow: '1.2.3.4' }]) A.throws(() => b(v), e => !!e.field, JSON.stringify(v));
});
const dnsFw = (cfg, o = {}) => { // clients 51 (own VPN, k 10), 52 (default), 53 (no VPN now), 55 and 56 (default, with choices of their own)
  const l = LK.createLookups(), t = { clients: [{ n: 51, k: 10, ...cfg.a }, { n: 52, k: 12 }, { n: 55, k: 0, dns: '9.9.9.9' }, { n: 56, k: 0, dns: TLS }], dns: cfg.dns || '', blocklists: LISTS(cfg.lists) }, tunnels = [{ k: 0, from: '', dns: '10.2.0.1', own: '10.2.0.1' }, ...[10, 11, 12].map(k => ({ k, from: L.LANE.from(k), dns: '10.2.0.1', own: '10.2.0.1' }))], p = l.plan(t, tunnels, { kOf: c => c.k });
  const mark = c => `0x${((c.k ? L.LANE.base + c.k : L.LANE.mine) + l.bits(c, t)).toString(16)}`, ip = n => `192.168.70.${n}`, [c51, c52, c55, c56] = t.clients;
  return { p, l, t, fw: nft.load(L.firewall({ ...base, lanes: [{ k: 10, dev: 'vpn10', dns: '10.2.0.1', socks: true }, { k: 11, dev: 'vpn11', dns: '10.2.0.1' }, { k: 12, dev: 'vpn0', dns: '10.2.0.1', socks: true }], dns: p.rules, clients: { ...base.clients, ips: [51, 55, 56].map(ip), to: { ips: [[ip(51), mark(c51)], [ip(55), mark(c55)], [ip(56), mark(c56)]], macs: [[M(52), mark(c52)]], pairs: [[`${ip(53)} . ${M(53)}`, L.LANE.mark(0)]] } }, ...o })) };
};
test('Kill switch: with encrypted DNS no plain lookup leaves, and each goes to the service for its own tunnel', () => {
  for (const lists of [{}, { own: 'ads.example' }]) for (const test of [false, true]) {
    const { fw, p } = dnsFw({ dns: DOH, lists }, { test }), port = (n, k) => `service ${p.rules.find(r => r.n === n && r.k === k).port}`, GW = '192.168.70.60';
    for (const proto of ['udp', 'tcp']) for (const d of [GW, '8.8.8.8', '203.0.113.9']) for (const oif of ['vpn0', 'vpn10', 'vpn11', 'eth0']) {
      const ask = n => nft.ask(fw, from(n, { d, proto, dport: 53 }), oif); A.equal(ask(51), port(0, 10)); A.equal(ask(52), port(0, 12)); A.match(ask(56), /^service/); A.notEqual(ask(56), port(0, 0)); A.match(ask(55), lists.own ? /^service/ : oif === 'vpn0' ? /^9\.9\.9\.9 by vpn0$/ : /^blocked$/); for (const n of [53, 54, 99]) A.equal(ask(n), 'blocked');
    }
    // a lookup that Linux remembers from before the change, a direct one to a port of the service, and one to the port of another client's tunnel
    for (const dnat of [false, true]) for (const state of ['new', 'established']) for (const n of [51, 52, 56]) for (const oif of ['vpn0', 'vpn10', 'eth0']) A.equal(nft.send(fw, from(n, { d: '10.2.0.1', proto: 'udp', dport: 53, state, dnat, oif })), 'blocked');
    const input = (n, dport, x) => { const q = from(n, { d: GW, proto: 'udp', dport, mark: 0, ...x }); nft.run(fw, 'marks', q); return nft.run(fw, 'input', q); };
    for (const w of p.ways) for (const n of [51, 52, 53, 54, 99]) { A.equal(input(n, w.port), 'drop'); const mine = `service ${w.port}` === { 51: port(0, 10), 52: port(0, 12) }[n]; for (const state of ['new', 'established']) A.equal(input(n, w.port, { dnat: true, state }), mine ? 'accept' : 'drop', `${n} on ${w.port}`); }
    // the service itself: only into the tunnel whose address it uses, and never out of the LAN port
    const go = (s, oif, uid = 'vpngw-dns', dport = 443) => nft.send(fw, { oif, uid, s, d: '1.1.1.1', proto: 'tcp', dport }), F = L.LANE.from; A.equal(go(F(10), 'vpn10'), 'vpn10'); A.equal(go(F(12), 'vpn0'), 'vpn0'); A.equal(go('10.2.0.2', 'vpn0'), 'vpn0');
    for (const [s, oif] of [[F(10), 'vpn0'], [F(10), 'vpn11'], [F(10), 'eth0'], ['10.2.0.2', 'vpn10'], ['192.168.70.60', 'eth0'], ['192.168.70.60', 'vpn1'], ['192.168.70.60', 'vpn2']]) for (const dport of [53, 443, 853]) A.equal(go(s, oif, 'vpngw-dns', dport), 'blocked', `${s} by ${oif}`);
    const lo = (uid, dport, proto = 'udp') => nft.run(fw, 'output', { oif: 'lo', uid, s: '127.0.0.1', d: '127.0.0.1', proto, dport }); A.equal(lo('vpngw-socks', p.ways[0].port), 'accept'); for (const x of [53, 22, 443, 1080]) A.equal(lo('vpngw-socks', x, 'tcp'), 'drop');
  }
});
test('Kill switch: plain DNS of a client\'s own, and unknown devices that only look names up are still noticed', () => {
  const { fw } = dnsFw({ a: { dns: '9.9.9.9' } }), GW = '192.168.70.60', ask = (n, d, oif, fx) => nft.ask(fw, from(n, { d, proto: 'udp', dport: 53 }), oif, fx);
  A.equal(ask(51, GW, 'vpn10'), '9.9.9.9 by vpn10'); A.equal(ask(51, '8.8.8.8', 'vpn10'), '9.9.9.9 by vpn10', 'also what was meant for another server'); A.equal(ask(51, GW, 'vpn0'), 'blocked'); A.equal(ask(52, GW, 'vpn0'), '10.2.0.1 by vpn0'); A.equal(ask(52, '8.8.8.8', 'vpn0'), '8.8.8.8 by vpn0', 'as before');
  const fx = {}; A.equal(ask(99, GW, 'vpn0', fx), 'blocked'); A.ok(fx.seen.has('192.168.70.99')); for (const d of [GW, '8.8.8.8']) for (const oif of ['vpn0', 'vpn10', 'eth0']) A.equal(ask(53, d, oif), 'blocked', 'a client without a VPN');
  const down = nft.load(L.firewall({ ...base, vpnDns: '', lanes: [], dns: [] })); for (const d of [GW, '8.8.8.8']) A.equal(nft.ask(down, from(51, { d }), 'eth0'), 'blocked');
});
test('Gateway: encrypted DNS and blocklists for everyone, and other choices for single clients', async t => {
  const { d, c, id, ok, rules, calls } = await grouped(t), no = async (n, x, field) => { const r = await c.call(n, x); A.equal(r.code, 400, n); A.equal(JSON.parse(r.text).field, field, r.text); }, read = f => JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')), GW = '192.168.70.60', where = (n, oif = 'vpn0', to = GW) => nft.ask(rules(), from(n, { d: to, proto: 'udp', dport: 53 }), oif);
  const a = (await ok('addClient', { name: 'A', ip: '192.168.70.51' })), b = (await ok('addClient', { name: 'B', ip: '192.168.70.55', dns: '9.9.9.9' })).id; A.equal(where(51), '10.2.0.1 by vpn0'); A.equal(where(55, 'vpn0', '8.8.8.8'), '9.9.9.9 by vpn0'); A.deepEqual(read('dns.json'), { ways: [], main: null, block: null }); A.equal(read('socks.json').users.find(u => u.ip === '192.168.70.55').dns, '9.9.9.9');
  // an encrypted server for everyone is used at once, without connecting again
  await no('settings', { ...SET, dns: 'tls://192.168.71.2' }, 'dns'); await no('settings', { ...SET, dns: 'ftp://x.example' }, 'dns'); const before = calls().split('wg setconf').length, r = await ok('settings', { ...SET, dns: TLS }); A.ok(!JSON.parse(r.text).reconnecting); A.equal(calls().split('wg setconf').length, before);
  const w = read('dns.json').ways; A.equal(w.length, 1); A.deepEqual([w[0].servers, w[0].from, w[0].plain, w[0].block], [[TLS], '', '10.2.0.1', false]); A.equal(where(51), `service ${w[0].port}`); A.equal(where(51, 'vpn0', '8.8.8.8'), `service ${w[0].port}`); A.equal(where(55), '9.9.9.9 by vpn0'); A.equal(read('socks.json').dns, `127.0.0.1:${w[0].port}`);
  let s = await c.call('status'); A.equal(s.settings.dns, TLS); A.deepEqual(s.dns.secure, { servers: [TLS], server: '', ok: null, error: '', ms: 0 }); A.equal(s.clients.find(x => x.id === b).dns, '9.9.9.9');
  // one that fails is said once, and lookups stay blocked
  const state = (ok, error = '') => fs.writeFileSync(path.join(d, 'dns-state.json'), JSON.stringify({ ways: { [w[0].port]: { ok, error, server: TLS, ms: 20, t: 1 } }, block: {} })); state(false, `${TLS}: It refused the connection`); s = await c.until(x => x.events.some(e => /Encrypted DNS does not work/.test(e.m)), 'the failure in the log'); A.equal(s.state, 'connected'); A.equal(s.dns.secure.ok, false); A.equal(s.dns.failing.length, 1); A.equal(where(51), `service ${w[0].port}`); state(true); await c.until(x => x.events.some(e => /Encrypted DNS works again/.test(e.m)) && x.dns.secure.ok, 'working again');
  // a group's tunnel has a way of its own; a client can use the VPN's server instead
  await ok('editClient', { id: b, name: 'B', ip: '192.168.70.55', via: `v:${id.ch}`, dns: '' }); await c.until(x => x.clients.find(y => y.id === b).path.state === 'connected', 'B on ch'); const x = read('dns.json').ways; A.equal(x.length, 2); const dev = 'vpn10'; A.match(x[1].from, /^100\.127\./); A.equal(where(55, dev), `service ${x[1].port}`); A.deepEqual(read('socks.json').users.find(u => u.ip === '192.168.70.55').via, { from: x[1].from, dns: `127.0.0.1:${x[1].port}` });
  await ok('editClient', { id: b, name: 'B', ip: '192.168.70.55', dns: 'vpn' }); A.equal(where(55, dev), '10.2.0.1 by vpn10'); A.equal(read('dns.json').ways.length, 1);
  // blocklists
  await no('blocklists', { lists: [{ url: 'http://x.example/a' }] }, 'lists'); await no('blocklists', { own: 'a b' }, 'own'); await ok('blocklists', { lists: [{ url: 'https://lists.example.com/ips.txt', name: 'Bad IPs' }], own: '203.0.113.0/24', allow: '' }); let j = read('dns.json'); A.equal(j.block.lists.length, 1); A.ok(j.ways.every(y => y.block)); A.match(where(55, dev), /^service/, 'its plain lookups are filtered too');
  await ok('editClient', { id: b, name: 'B', ip: '192.168.70.55', block: false }); A.equal(where(55, dev), '10.2.0.1 by vpn10'); s = await c.call('status'); A.equal(s.clients.find(y => y.id === b).block, false); A.equal(s.clients.find(y => y.id === b).dns, 'vpn', 'kept'); A.equal(s.dns.block.on, true); A.equal(s.dns.block.lists[0].name, 'Bad IPs');
  fs.writeFileSync(path.join(d, 'dns-state.json'), JSON.stringify({ ways: {}, block: { on: true, entries: 5, lists: { [s.dns.block.lists[0].id]: { n: 4, t: 9, error: '' } }, count: 2, by: {}, recent: [{ t: 1, who: '192.168.70.51', name: 'x.example', list: s.dns.block.lists[0].id, ip: '203.0.113.9' }] } })); s = await c.call('status'); A.deepEqual(s.dns.block.recent, [{ t: 1, name: 'x.example', ip: '203.0.113.9', list: 'Bad IPs', own: false, client: 'A' }]); A.equal(s.dns.block.lists[0].n, 4); await ok('refreshLists'); A.ok(read('dns.json').block.again > 0);
  // tried before it is saved
  A.deepEqual(JSON.parse((await ok('tryDns', { dns: `${TLS}, tls://bad.example` })).text).results, [{ server: TLS, ok: true, ms: 12, error: '' }, { server: 'tls://bad.example', ok: false, ms: 0, error: 'It refused the connection' }]); await no('tryDns', { dns: '' }, 'dns');
  // export and import carry all of it, and with the VPN off nobody gets an answer
  const file = JSON.parse((await ok('export', { password: 'demo-password' })).text), keep = read('config.json'); await ok('settings', SET); await ok('blocklists', {}); await ok('removeClient', { id: b }); A.deepEqual(read('dns.json').ways, []); await ok('import', { data: file }); const now = read('config.json'); A.deepEqual([now.dns, now.blocklists, now.clients.map(y => [y.dns, y.block])], [keep.dns, keep.blocklists, [[undefined, undefined], ['vpn', false]]]); await c.until(y => y.state === 'connected' && !y.busy, 'connected again'); A.match(where(51), /^service/); await ok('disconnect'); await c.until(y => y.state === 'stopped' && !y.busy, 'off'); A.deepEqual(read('dns.json').ways, []); for (const n of [51, 55]) for (const to of [GW, '8.8.8.8']) A.equal(where(n, 'eth0', to), 'blocked'); noLeaks(d); void a;
});
