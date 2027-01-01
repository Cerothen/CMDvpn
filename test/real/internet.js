'use strict';
// The made-up internet and the VPN servers' DNS. Every request is written down with the address it came from.
//   node internet.js internet LOG      web sites and DNS servers, on every address
//   node internet.js hook LOG ADDRESS  a server at home that alerts are sent to
//   node internet.js router LOG ADDRESS PUBLIC   the home router, which tells its public address to whoever asks (NAT-PMP)
//   node internet.js dns ADDRESS       a VPN's own DNS server: asks the internet, so its lookups come from the VPN's address
const dgram = require('dgram'), net = require('net'), https = require('https'), fs = require('fs'), path = require('path');
const [mode, arg] = process.argv.slice(2), NAMES = { 'example.com': '192.0.2.1', 'cloudflare.com': '192.0.2.2', 'speed.cloudflare.com': '192.0.2.50', 'api.github.com': '192.0.2.60', 'files.test': '192.0.2.50', 'vpn1.test': '203.0.113.11', 'vpn2.test': '203.0.113.12', 'vpn3.test': '203.0.113.13' };
const log = o => fs.appendFileSync(arg, JSON.stringify({ t: Date.now(), ...o }) + '\n');
function question(q) { const labels = []; let i = 12; while (q[i]) { labels.push(q.toString('latin1', i + 1, i + 1 + q[i])); i += q[i] + 1; } return { name: labels.join('.').toLowerCase(), type: q.readUInt16BE(i + 1), end: i + 5 }; }
function answer(q, src) {
  const { name, type, end } = question(q), ip = NAMES[name];
  const data = name === 'o-o.myaddr.l.google.com' && type === 16 ? Buffer.concat([Buffer.from([src.length]), Buffer.from(src)]) : type === 1 && ip ? Buffer.from(ip.split('.').map(Number)) : null;
  const h = Buffer.from(q.subarray(0, 12)); h.writeUInt16BE(0x8180 | (data || ip ? 0 : 3), 2); h.writeUInt16BE(1, 4); h.writeUInt16BE(data ? 1 : 0, 6); h.fill(0, 8, 12);
  if (!data) return Buffer.concat([h, q.subarray(12, end)]);
  const r = Buffer.alloc(12); r.writeUInt16BE(0xc00c, 0); r.writeUInt16BE(type, 2); r.writeUInt16BE(1, 4); r.writeUInt32BE(0, 6); r.writeUInt16BE(data.length, 10);
  return Buffer.concat([h, q.subarray(12, end), r, data]);
}
if (mode === 'dns') {
  const s = dgram.createSocket('udp4');
  s.on('message', (q, from) => { const up = dgram.createSocket('udp4'), t = setTimeout(() => up.close(), 3000); up.on('message', a => { clearTimeout(t); up.close(); s.send(a, from.port, from.address); }); up.on('error', () => {}); up.send(q, 53, '216.239.32.10'); });
  s.bind(53, arg);
} else if (mode === 'router') {
  const [at, ip] = process.argv.slice(4), s = dgram.createSocket('udp4'), b = Buffer.alloc(12); b[1] = 128; Buffer.from(ip.split('.').map(Number)).copy(b, 8);
  s.on('message', (q, from) => { log({ src: from.address, kind: 'router', size: q.length }); if (q.length === 2 && !q[0] && !q[1]) s.send(b, from.port, from.address); }); s.bind(5351, at);
} else if (mode === 'hook') {
  require('http').createServer((q, s) => { let b = ''; q.on('data', d => { b += d; }); q.on('end', () => { log({ src: q.socket.remoteAddress, body: b }); s.end('ok'); }); }).listen(8090, process.argv[4]);
} else {
  for (const at of ['1.1.1.1', '9.9.9.9', '8.8.8.8', '216.239.32.10']) {
    const s = dgram.createSocket('udp4'); s.on('message', (q, from) => { try { log({ src: from.address, kind: 'dns', at, name: question(q).name }); s.send(answer(q, from.address), from.port, from.address); } catch { /* not a question */ } }); s.bind(53, at);
    net.createServer(c => { log({ src: c.remoteAddress, kind: 'dns', at, name: 'over tcp' }); c.destroy(); }).listen(53, at);
  }
  const pki = f => fs.readFileSync(path.join(__dirname, 'pki', f)), DIST = path.join(__dirname, 'dist');
  require('http').createServer((q, s) => { s.writeHead(302, { Location: `https://${q.headers.host}${q.url}` }); s.end(); }).listen(80, '192.0.2.50');
  require('child_process').spawn('iperf3', ['-s', '-p', '5202', '-B', '192.0.2.50'], { stdio: 'ignore' }); // nothing answers on 5201
  https.createServer({ key: pki('internet.key'), cert: pki('internet.crt') }, (q, s) => {
    const src = q.socket.remoteAddress.replace('::ffff:', ''); log({ src, kind: 'web', name: `${q.headers.host}${q.url}` });
    if (q.url === '/hook') { let b = ''; q.on('data', d => { b += d; }); return q.on('end', () => { log({ src, kind: 'hook', body: b }); s.end('ok'); }); }
    if (q.url === '/cdn-cgi/trace') return s.end(`ip=${src}\nloc=NL\n`);
    if (q.url === '/200MB.bin' && !q.headers.range) { s.writeHead(400); return s.end(); } // a test that would fetch all of it
    if (q.url.startsWith('/__down') || q.url === '/200MB.bin') { let left = q.headers.range ? Number(q.headers.range.split('-')[1]) + 1 : Number(new URL(q.url, 'https://x').searchParams.get('bytes')); if (q.headers.range) s.writeHead(206); const b = Buffer.alloc(65536), more = () => { while (left > 0) { const n = Math.min(left, b.length); left -= n; if (!s.write(b.subarray(0, n))) return s.once('drain', more); } s.end(); }; return more(); }
    if (q.url.startsWith('/repos/')) return s.end(fs.existsSync(path.join(DIST, 'releases.json')) ? fs.readFileSync(path.join(DIST, 'releases.json')) : '[]');
    const f = path.join(DIST, path.dirname(q.url).split('/').pop(), path.basename(q.url)); if (q.url.startsWith('/dist/') && fs.existsSync(f)) return fs.createReadStream(f).pipe(s);
    s.writeHead(404); s.end();
  }).listen(443, '0.0.0.0');
}
