'use strict';
// The simulated client. systemd starts it in an empty network of its own (PrivateNetwork), so its only
// way out is the test link from vpngw-testlink.service, which the controller turns on only while a test runs. Its traffic is forwarded exactly like a real device's.
const http = require('http'), https = require('https'), net = require('net'), dns = require('dns'), fs = require('fs');
const { execFile } = require('child_process');
const { TEST } = require('./lib');
const sh = (...a) => new Promise((ok, no) => execFile('ip', a, (e, o, s) => e ? no(new Error(s.trim() || e.message)) : ok(o)));
const sleep = ms => new Promise(r => setTimeout(r, ms));

const trace = socket => new Promise(ok => {
  const r = https.get({ host: '1.1.1.1', path: '/cdn-cgi/trace', timeout: 2500, agent: false, ...(socket ? { socket } : {}) }, res => {
    let b = ''; res.on('data', d => { b += d; }); res.on('end', () => ok((/^ip=(\S+)/m.exec(b) || [])[1] || 'answered')); res.on('error', () => ok('blocked'));
  });
  r.setTimeout(2500, () => r.destroy()); r.on('error', () => ok('blocked')); setTimeout(() => { r.destroy(); ok('blocked'); }, 4000).unref();
});
function viaSocks({ port, user, pass }) {
  return new Promise((ok, no) => {
    const s = net.connect(port, TEST.gw), t = setTimeout(() => { s.destroy(); no(new Error('timeout')); }, 2500); let b = Buffer.alloc(0), stage = 0;
    s.on('error', e => { clearTimeout(t); no(e); });
    const bytes = x => Buffer.concat([Buffer.from([Buffer.byteLength(x)]), Buffer.from(x)]);
    const request = () => { stage = 2; s.write(Buffer.from([5, 1, 0, 1, 1, 1, 1, 1, 1, 187])); };
    s.on('connect', () => s.write(Buffer.from([5, 1, user ? 2 : 0])));
    const onData = d => {
      b = Buffer.concat([b, d]);
      if (stage === 0 && b.length >= 2) { b = b.subarray(2); if (user) { stage = 1; s.write(Buffer.concat([Buffer.from([1]), bytes(user), bytes(pass)])); } else request(); }
      else if (stage === 1 && b.length >= 2) { if (b[1]) return s.destroy(new Error('auth')); b = b.subarray(2); request(); }
      else if (stage === 2 && b.length >= 10) { clearTimeout(t); s.off('data', onData); b[1] ? (s.destroy(), no(new Error('refused'))) : ok(s); }
    };
    s.on('data', onData);
  });
}
const viaHttp = ({ port, user, pass }) => new Promise((ok, no) => {
  const s = net.connect(port, TEST.gw, () => s.write(`CONNECT 1.1.1.1:443 HTTP/1.1\r\nHost: 1.1.1.1:443\r\nProxy-Authorization: Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}\r\n\r\n`)), t = setTimeout(() => { s.destroy(); no(new Error('timeout')); }, 2500); let b = '';
  s.on('error', e => { clearTimeout(t); no(e); }); s.on('close', () => { clearTimeout(t); no(new Error('closed')); });
  s.on('data', function got(d) { b += d; if (!b.includes('\r\n\r\n')) return; clearTimeout(t); s.off('data', got); if (/^HTTP\/1\.1 200 /.test(b)) ok(s); else { s.destroy(); no(new Error('refused')); } });
});
const lookup = (server, name, type = 'A') => { const r = new dns.promises.Resolver({ timeout: 2000, tries: 1 }); r.setServers([server]); return r.resolve(name, type); };
const tcp6 = () => new Promise(ok => { const s = net.connect({ host: '2606:4700:4700::1111', port: 443 }); const end = v => { s.destroy(); ok(v); }; s.on('connect', () => end('answered')); s.on('error', () => end('blocked')); setTimeout(() => end('blocked'), 2000); });
// 216.239.32.10 is one of Google's own name servers. Its answer is the address the DNS lookup really came from.
const quick = async (socks, http, dnsServer) => {
  const t = Date.now(), done = {}, stamp = (k, p) => p.then(v => { done[k] = Date.now(); return v; });
  const [web, sx, hx, udp, gw, dnsFrom] = await Promise.all([stamp('web', trace()), socks ? stamp('socks', viaSocks(socks).then(trace, () => 'blocked')) : undefined, http ? stamp('http', viaHttp(http).then(trace, () => 'blocked')) : undefined,
    lookup('8.8.8.8', 'example.com').then(() => 'answered', () => 'blocked'), dnsServer ? lookup(dnsServer, 'example.com').then(() => 'answered', () => 'blocked') : 'blocked',
    lookup('216.239.32.10', 'o-o.myaddr.l.google.com', 'TXT').then(x => x.flat()[0], () => '')]);
  return { t, done, web, socks: sx, http: hx, udp: [udp, gw].includes('answered') ? 'answered' : 'blocked', dnsFrom };
};

// Repeats a probe until stopped. Each run keeps its own results, and stop waits for attempts still in progress,
// so nothing is lost and nothing spills into the next test.
function recorder(probe, every = 1000, gap = 250) {
  const r = { going: true, samples: [], open: new Set() };
  (async () => { while (r.going) { const p = probe().then(s => { r.samples.push(s); r.open.delete(p); }); r.open.add(p); await Promise.race([p, sleep(every)]); await sleep(gap); } })();
  r.stop = async () => { r.going = false; await Promise.all(r.open); return r.samples; };
  return r;
}
let run = null, held = [];
const cmds = {
  async hello() { const l = JSON.parse(await sh('-j', 'link')); return { linked: l.some(x => x.ifname === TEST.peer), isolated: l.every(x => ['lo', TEST.peer].includes(x.ifname) || !/^(eth|en|vpn|wg)/.test(x.ifname)) && !l.some(x => x.ifname === 'eth0') }; },
  async setup() {
    await sh('link', 'set', 'lo', 'up'); await sh('addr', 'replace', `${TEST.ip}/30`, 'dev', TEST.peer); await sh('link', 'set', TEST.peer, 'up');
    await sh('route', 'replace', 'default', 'via', TEST.gw);
    await sh('-6', 'route', 'replace', 'default', 'dev', TEST.peer).catch(() => {});
    return {};
  },
  async probe({ socks, http, dnsServer }) {
    const q = await quick(socks, http);
    const [d, r, v6] = await Promise.all([lookup(dnsServer, 'example.com').then(() => 'answered', () => 'blocked'),
      lookup(dnsServer, 'o-o.myaddr.l.google.com', 'TXT').then(x => x.flat()[0], () => ''), tcp6()]);
    return { ...q, dns: d, resolver: r, v6 };
  },
  // Keeps probing, and holds connections open so ones made before a VPN drop are tested too.
  async start({ socks, http, dnsServer }) {
    await cmds.stop();
    const hold = s => { held.push(s); s.on('error', () => {}); };
    hold(net.connect(443, '1.1.1.1')); if (socks) viaSocks(socks).then(hold, () => {}); if (http) viaHttp(http).then(hold, () => {});
    const mine = run = recorder(() => quick(socks, http, dnsServer));
    const chat = setInterval(() => { if (run !== mine) return clearInterval(chat); for (const s of held) if (s.writable) s.write('x'); }, 300);
    return {};
  },
  async stop() { const samples = run ? await run.stop() : []; run = null; held.forEach(s => s.destroy()); held = []; return { samples }; },
};
module.exports = { recorder };
if (require.main === module) {
  const sock = '/run/vpngw-test/test.sock'; fs.rmSync(sock, { force: true });
  http.createServer((q, s) => { let b = ''; s.setHeader('Content-Type', 'application/json'); q.on('data', d => { b += d; }); q.on('end', async () => {
    try { const a = JSON.parse(b); if (!Object.hasOwn(cmds, a.cmd)) throw new Error('unknown'); s.end(JSON.stringify(await cmds[a.cmd](a))); } catch (e) { s.end(JSON.stringify({ error: e.message })); }
  }); }).listen(sock, () => fs.chmodSync(sock, 0o660));
}
