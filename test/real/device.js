'use strict';
// A real device that uses the gateway. Never stops trying to reach the internet, in every way it can, and writes down what got through.
// node device.js LOG PROXY_USER PROXY_PASSWORD
const https = require('https'), net = require('net'), dns = require('dns'), fs = require('fs');
const [file, user, pass] = process.argv.slice(2), GW = process.env.GATEWAY_IP || '192.168.50.60', log = o => fs.appendFileSync(file, JSON.stringify({ t: Date.now(), ...o }) + '\n');
const web = socket => new Promise(ok => { const r = https.get({ host: '1.1.1.1', path: '/cdn-cgi/trace', timeout: 2000, agent: false, rejectUnauthorized: false, ...(socket ? { socket } : {}) }, s => { let b = ''; s.on('data', d => { b += d; }); s.on('end', () => ok((/^ip=(\S+)/m.exec(b) || [])[1] || 'answered')); s.on('error', () => ok('blocked')); }); r.on('timeout', () => r.destroy()); r.on('error', () => ok('blocked')); });
const name = async server => { const r = new dns.promises.Resolver({ timeout: 1500, tries: 1 }); r.setServers([server]); return r.resolveTxt('o-o.myaddr.l.google.com').then(x => x.flat()[0], () => 'blocked'); };
const proxy = () => new Promise(ok => {
  const s = net.connect(1080, GW), str = x => [x.length, ...Buffer.from(x)], end = v => { s.destroy(); ok(v); }; let step = 0; s.setTimeout(2500, () => end('blocked')); s.on('error', () => end('blocked')); s.on('close', () => ok('blocked'));
  s.on('connect', () => s.write(Buffer.from([5, 1, 2])));
  s.on('data', function got(d) { if (step === 0) s.write(Buffer.from([1, ...str(user), ...str(pass)])); if (step === 1) { if (d[1]) return end('blocked'); s.write(Buffer.from([5, 1, 0, 1, 1, 1, 1, 1, 1, 187])); } if (step === 2) { if (d[1]) return end('blocked'); s.off('data', got); return web(s).then(end); } step++; });
});
const httpProxy = () => new Promise(ok => {
  const s = net.connect(3128, GW, () => s.write(`CONNECT 1.1.1.1:443 HTTP/1.1\r\nProxy-Authorization: Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}\r\n\r\n`)), end = v => { s.destroy(); ok(v); }; let b = ''; s.setTimeout(2500, () => end('blocked')); s.on('error', () => end('blocked')); s.on('close', () => ok('blocked'));
  s.on('data', function got(d) { b += d; if (!b.includes('\r\n\r\n')) return; if (!/^HTTP\/1.1 200/.test(b)) return end('blocked'); s.off('data', got); web(s).then(end); });
});
// One connection that stays open and keeps sending, so that what was made before a VPN drops is tested too.
(function hold() { const s = net.connect(443, '1.1.1.1'); const t = setInterval(() => s.writable && s.write('x'), 100); s.on('error', () => {}); s.on('close', () => { clearInterval(t); setTimeout(hold, 300); }); })();
const ways = { web, gatewayDns: () => name(GW), otherDns: () => name('8.8.8.8'), otherNetworkDns: () => name('192.168.71.5'), ...(user ? { proxy, httpProxy } : {}) };
for (const [how, go] of Object.entries(ways)) setInterval(() => { const began = Date.now(); go().then(got => log({ how, began, got })); }, 250);
