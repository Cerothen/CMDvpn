'use strict';
// Everything the controller does to the actual system, in one place so tests can swap it out.
const fs = require('fs'), net = require('net'), https = require('https'), http = require('http'), { execFile } = require('child_process');
exports.run = (cmd, args, input) => new Promise((ok, no) => {
  const p = execFile(cmd, args, { timeout: 30000, maxBuffer: 8e6 }, (e, out, err) => e ? no(new Error(`${cmd}: ${(err || e.message).trim().split('\n').pop()}`)) : ok(out));
  if (input !== undefined) p.stdin.end(input);
});
exports.second = 1000;
exports.iface = n => fs.existsSync(`/sys/class/net/${n}`);
exports.bytes = n => { const g = f => Number(fs.readFileSync(`/sys/class/net/${n}/statistics/${f}`, 'utf8')); try { return { rx: g('rx_bytes'), tx: g('tx_bytes') }; } catch { return { rx: 0, tx: 0 }; } };
// Healthy means a real connection through the tunnel works. Two addresses, so one outage elsewhere is not our outage.
const tcp = host => new Promise(ok => { const s = net.connect({ host, port: 443 }); const end = v => { s.destroy(); ok(v); }; s.on('connect', () => end(true)); s.on('error', () => end(false)); setTimeout(() => end(false), 3000); });
exports.healthy = async () => (await tcp('1.1.1.1')) || (await tcp('9.9.9.9'));
exports.publicIp = () => new Promise((ok, no) => {
  const r = https.get('https://1.1.1.1/cdn-cgi/trace', { timeout: 6000, agent: false }, res => {
    let b = ''; res.on('data', d => { b += d; if (b.length > 4096) r.destroy(); });
    res.on('end', () => { const g = k => (new RegExp(`^${k}=(.*)$`, 'm').exec(b) || [])[1] || ''; ok({ ip: g('ip'), loc: g('loc') }); });
  });
  r.on('timeout', () => r.destroy(new Error('timeout'))); r.on('error', no);
});
exports.resolver = (servers, timeout = 4000) => { const r = new (require('dns').promises.Resolver)({ timeout, tries: 2 }); r.setServers(servers); return r; };
exports.tester = cmd => new Promise((ok, no) => {
  const q = http.request({ socketPath: '/run/vpngw-test/test.sock', method: 'POST', timeout: 30000 }, r => { let b = ''; r.on('data', d => { b += d; }); r.on('end', () => { try { const j = JSON.parse(b); j.error ? no(new Error(j.error)) : ok(j); } catch (e) { no(e); } }); });
  q.on('error', () => no(new Error('The test client is not running'))); q.on('timeout', () => q.destroy()); q.end(JSON.stringify(cmd));
});
exports.gid = name => { const l = fs.readFileSync('/etc/group', 'utf8').split('\n').find(x => x.startsWith(name + ':')); if (!l) throw new Error(`Group ${name} is missing`); return Number(l.split(':')[2]); };
exports.setResolv = ip => fs.writeFileSync('/etc/resolv.conf', `nameserver ${ip}\n`);
// Speed tests use curl because it can be tied to one tunnel ("if!vpn1"), whatever the routes say.
const curl = (dev, args) => new Promise(ok => execFile('curl', ['-q', '-s', '-4', '--interface', `if!${dev}`, ...args], { timeout: 20000 }, (e, out) => ok(out || '')));
exports.viaIp = async dev => (/^ip=(\S+)/m.exec(await curl(dev, ['--max-time', '6', 'https://1.1.1.1/cdn-cgi/trace'])) || [])[1] || '';
exports.speed = async (dev, ip) => { // downloads up to 50 MB for up to 10 seconds
  const before = exports.bytes(dev).rx, t = Date.now();
  const out = await curl(dev, ['-o', '/dev/null', '--connect-timeout', '5', '--max-time', '10', '--resolve', `speed.cloudflare.com:443:${ip}`, '-w', '%{http_code} %{size_download} %{time_starttransfer} %{time_total} %{time_connect}', 'https://speed.cloudflare.com/__down?bytes=50000000']);
  const [code, size, first, total, connect] = out.split(' ').map(Number), moved = exports.bytes(dev).rx - before;
  if (code !== 200 || !(size > 0) || !(total > first)) throw new Error(code && code !== 200 ? `The speed test site refused this VPN (${code})` : 'The speed test download failed');
  if (moved < size * 0.9) throw new Error('The speed test did not go through this VPN');
  return { bps: size * 8 / (total - first), all: moved * 8000 / (Date.now() - t), ms: Math.round(connect * 1000) };
};
exports.loosePath = dev => { try { fs.writeFileSync(`/proc/sys/net/ipv4/conf/${dev}/rp_filter`, '2'); } catch { /* already loose */ } };
