'use strict';
// Everything the controller does to the actual system, in one place so tests can swap it out.
const fs = require('fs'), net = require('net'), https = require('https'), http = require('http'), { execFile } = require('child_process'), { webAddress, fast, together } = require('./speed');
exports.run = (cmd, args, input) => new Promise((ok, no) => {
  const p = execFile(cmd, args, { timeout: 30000, maxBuffer: 8e6 }, (e, out, err) => e ? no(new Error(`${cmd}: ${(err || e.message).trim().split('\n').pop()}`)) : ok(out));
  if (input !== undefined) p.stdin.end(input);
});
exports.second = 1000;
exports.iface = n => fs.existsSync(`/sys/class/net/${n}`);
exports.bytes = n => { const g = f => Number(fs.readFileSync(`/sys/class/net/${n}/statistics/${f}`, 'utf8')); try { return { rx: g('rx_bytes'), tx: g('tx_bytes') }; } catch { return { rx: 0, tx: 0 }; } };
// Healthy means a real connection through the tunnel works. Two addresses, so one outage elsewhere is not our outage.
// from: the address of a tunnel on "lo", to use that tunnel instead of the default. See LANE in lib.js.
const tcp = (host, ms = 3000, from) => new Promise(ok => { const s = net.connect({ host, port: 443, ...(from ? { localAddress: from } : {}) }); const end = v => { s.destroy(); ok(v); }; s.on('connect', () => end(true)); s.on('error', () => end(false)); setTimeout(() => end(false), ms); });
exports.healthy = async from => (await tcp('1.1.1.1', 3000, from)) || (await tcp('9.9.9.9', 3000, from));
exports.healthySoon = () => Promise.any(['1.1.1.1', '9.9.9.9'].map(async h => { if (!await tcp(h, 1500)) throw new Error('silent'); })).then(() => true, () => false);
exports.publicIp = from => new Promise((ok, no) => {
  const r = https.get('https://1.1.1.1/cdn-cgi/trace', { timeout: 6000, agent: false, ...(from ? { localAddress: from } : {}) }, res => {
    let b = ''; res.on('data', d => { b += d; if (b.length > 4096) r.destroy(); });
    res.on('end', () => { const g = k => (new RegExp(`^${k}=(.*)$`, 'm').exec(b) || [])[1] || ''; ok({ ip: g('ip'), loc: g('loc') }); });
  });
  r.on('timeout', () => r.destroy(new Error('timeout'))); r.on('error', no);
});
// The home router's own answer to "what is your public address" (NAT-PMP, RFC 6886), or '' without one: two bytes to its address on the local
// network, and twelve back. Nothing leaves the home network for it. The socket is connected, so only the router itself can answer.
exports.routerSays = router => new Promise(ok => {
  const s = require('dgram').createSocket('udp4'); let timer, n = 0;
  const end = ip => { clearTimeout(timer); try { s.close(); } catch { /* closed already */ } ok(ip); }, none = () => end('');
  const ask = () => { if (++n > 4) return none(); s.send(Buffer.from([0, 0]), e => { if (e) none(); }); timer = setTimeout(ask, 250 * 2 ** (n - 1)); };
  s.on('error', none); s.on('message', b => { if (b.length >= 12 && b[0] === 0 && b[1] === 128) end(b.readUInt16BE(2) ? '' : [...b.subarray(8, 12)].join('.')); });
  s.connect(5351, router, e => { if (e) none(); else ask(); });
});
exports.resolver = (servers, timeout = 4000, from = '') => { const r = new (require('dns').promises.Resolver)({ timeout, tries: 2 }); r.setServers(servers); if (from) r.setLocalAddress(from); return r; };
exports.tester = cmd => new Promise((ok, no) => {
  const q = http.request({ socketPath: '/run/vpngw-test/test.sock', method: 'POST', timeout: 30000 }, r => { let b = ''; r.on('data', d => { b += d; }); r.on('end', () => { try { const j = JSON.parse(b); j.error ? no(new Error(j.error)) : ok(j); } catch (e) { no(e); } }); });
  q.on('error', () => no(new Error('The test client is not running'))); q.on('timeout', () => q.destroy()); q.end(JSON.stringify(cmd));
});
// job: see alert.py. Answers { ok } or { error }.
exports.alert = job => ask('/run/vpngw-alert/alert.sock', job, 60000, 'The service that sends alerts is not running. See System');
// job: see ookla.py. Answers with what it measured, or { error }.
exports.ookla = job => ask('/run/vpngw-speed/speed.sock', job, 100000, 'The service for Ookla Speedtest is not running. See System');
const ask = (socketPath, job, timeout, off) => new Promise((ok, no) => {
  const q = http.request({ socketPath, path: '/', method: 'POST', timeout }, r => { let b = ''; r.on('data', d => { b += d; }); r.on('end', () => { try { ok(JSON.parse(b)); } catch (e) { no(e); } }); });
  q.on('error', () => no(new Error(off))); q.on('timeout', () => q.destroy()); const b = JSON.stringify(job); q.setHeader('Content-Length', Buffer.byteLength(b)); q.end(b);
});
exports.gid = name => { const l = fs.readFileSync('/etc/group', 'utf8').split('\n').find(x => x.startsWith(name + ':')); if (!l) throw new Error(`Group ${name} is missing`); return Number(l.split(':')[2]); };
exports.uid = name => { const l = fs.readFileSync('/etc/passwd', 'utf8').split('\n').find(x => x.startsWith(name + ':')); if (!l) throw new Error(`User ${name} is missing`); return Number(l.split(':')[2]); };
exports.setResolv = ip => fs.writeFileSync('/etc/resolv.conf', `nameserver ${ip}\n`);
// Speed tests use curl because it can be tied to one tunnel ("if!vpn1"), whatever the routes say.
const curl = (dev, args) => new Promise(ok => execFile('curl', ['-q', '-s', '-4', '--interface', `if!${dev}`, ...args], { timeout: 20000, maxBuffer: 8e6 }, (e, out) => ok(out || '')));
exports.viaIp = async dev => (/^ip=(\S+)/m.exec(await curl(dev, ['--max-time', '6', 'https://1.1.1.1/cdn-cgi/trace'])) || [])[1] || '';
// Pings and DNS lookups through one tunnel. See probe.py for the jobs and answers.
exports.probe = (dev, job) => new Promise((ok, no) => {
  const p = execFile('python3', ['-I', require('path').join(__dirname, 'probe.py')], { timeout: 20000, maxBuffer: 4e6 }, (e, out) => {
    if (e && e.code === 'ENOENT') return no(new Error('Python is not installed. The System page says how to add it'));
    let r; try { r = JSON.parse(out); } catch { return no(new Error('The test through the tunnel stopped unexpectedly')); }
    r.error ? no(new Error(r.error)) : ok(r);
  });
  p.stdin.on('error', () => {}); p.stdin.end(JSON.stringify({ dev, ...job }));
});
// lookup finds a host's address through the VPN in use. Neither tool may look anything up itself.
exports.speed = (dev, site, lookup) => ({ iperf3, ookla, fast: fastCom }[site.kind] || download)(dev, site, lookup);
const through = (dev, size, before) => { const moved = exports.bytes(dev).rx - before; if (moved < size * 0.9) throw new Error('The speed test did not go through this VPN'); return moved; };
const at = (u, ip) => ['--resolve', `${u.hostname}:${u.port || (u.protocol === 'https:' ? 443 : 80)}:${ip}`], refused = code => new Error(`The speed test site refused this VPN (${code})`);
async function download(dev, site, lookup) { // for up to 10 seconds
  let u = webAddress(site.url);
  for (let hop = 0; hop < 4; hop++) {
    const ip = await lookup(u.hostname), before = exports.bytes(dev).rx, t = Date.now(), part = site.whole ? [] : ['-r', `0-${site.size * 1e6 - 1}`];
    const out = await curl(dev, ['-g', '-o', '/dev/null', '--proto', '=http,https', '--connect-timeout', '5', '--max-time', '10', ...part, ...at(u, ip), '-w', '%{http_code} %{size_download} %{time_starttransfer} %{time_total} %{time_connect} %{redirect_url}', u.href]);
    const [code, size, first, total, connect] = out.split(' ').map(Number), next = out.split(' ')[5];
    if (code >= 300 && code < 400 && next) { u = webAddress(next); continue; }
    if (code !== 200 && code !== 206 || !(size > 0) || !(total > first)) throw code && code !== 200 && code !== 206 ? refused(code) : new Error('The speed test download failed');
    if (size < 1e6 && total < 9) throw new Error('The speed test file is too small to measure with');
    const moved = through(dev, size, before);
    return { bps: size * 8 / (total - first), all: moved * 8000 / (Date.now() - t), ms: Math.round(connect * 1000) };
  }
  throw new Error('The speed test site keeps sending the test on to another address');
}
async function fastCom(dev, site, lookup) { // see fast in speed.js. Side by side from a few servers, as its page does, for up to 10 seconds
  const read = async url => {
    const u = webAddress(url), out = await curl(dev, ['-g', '--proto', '=https', '--connect-timeout', '5', '--max-time', '10', ...at(u, await lookup(u.hostname)), '-w', '\n%{http_code}', u.href]), i = out.lastIndexOf('\n'), code = Number(out.slice(i + 1));
    if (code !== 200) throw code ? refused(code) : new Error('The speed test download failed'); return out.slice(0, i);
  };
  const files = fast.files(await read(fast.api(await read(fast.script(await read(site.url))))), site.size), found = []; let error;
  for (const u of files) try { found.push([u, await lookup(u.hostname)]); } catch (e) { error = e; } // one server less is no reason to stop
  if (!found.length) throw error;
  const before = exports.bytes(dev).rx, t = Date.now();
  const out = await curl(dev, ['-Z', '--parallel-immediate', '-g', '--proto', '=https', '--connect-timeout', '5', '--max-time', '10', ...found.flatMap(([u, ip]) => at(u, ip)), '-w', '%{http_code} %{size_download} %{time_starttransfer} %{time_total} %{time_connect}\n', ...found.flatMap(([u]) => ['-o', '/dev/null', u.href])]);
  const all = out.trim().split('\n').map(l => l.split(' ').map(Number)).map(([code, size, first, end, connect]) => ({ code, size, first, end, connect })), good = all.filter(x => (x.code === 200 || x.code === 206) && x.size > 0 && x.end > x.first);
  if (!good.length) { const no = all.find(x => x.code >= 300); throw no ? refused(no.code) : new Error('The speed test download failed'); }
  const moved = through(dev, good.reduce((n, x) => n + x.size, 0), before);
  return { bps: together(good), all: moved * 8000 / (Date.now() - t), ms: Math.round(Math.min(...good.map(x => x.connect)) * 1000) };
}
async function ookla(dev) { // the controller has closed every other way for it, see onlyThrough() in net.js
  const before = exports.bytes(dev).rx, r = await exports.ookla({ cmd: 'test' }); if (r.error) throw Object.assign(new Error(r.error), { missing: r.missing });
  through(dev, r.bytes, before); return { bps: r.bps, all: r.bps, ms: Math.round(r.ms) };
}
async function iperf3(dev, site, lookup) {
  const ip = await lookup(site.host), n = site.portTo - site.port + 1, first = Math.floor(Math.random() * n);
  for (let i = 0; ; i++) { // one port serves one visitor at a time, so a busy one is not the end
    const port = site.port + (first + i) % n, before = exports.bytes(dev).rx, t = Date.now();
    const o = await new Promise(ok => execFile('iperf3', ['-c', ip, '-p', port, '-4', '-R', '-J', '-t', site.secs, '--connect-timeout', '4000', '--bind-dev', dev].map(String), { timeout: (site.secs + 10) * 1000, maxBuffer: 8e6 }, (e, out) => {
      if (e && e.code === 'ENOENT') return ok({ error: 'iperf3 is not installed. The System page says how to add it', stop: true });
      try { ok(JSON.parse(out)); } catch { ok({ error: 'no answer' }); }
    }));
    const sum = o.end && o.end.sum_received;
    if (!o.error && sum && sum.bytes > 0) {
      const moved = through(dev, sum.bytes, before), took = Date.now() - t;
      const [connect] = (await curl(dev, ['-o', '/dev/null', '--max-time', '5', '-w', '%{time_connect}', 'https://1.1.1.1/cdn-cgi/trace'])).split(' ').map(Number); // iperf3 doesn't say
      return { bps: sum.bits_per_second, all: moved * 8000 / took, ms: Math.round((connect || 0) * 1000) };
    }
    if (o.stop) throw new Error(o.error);
    if (i + 1 < Math.min(n, 4)) continue;
    throw new Error(/busy/.test(o.error || '') ? 'The iperf3 server is busy. Try again later' : 'The iperf3 server did not answer');
  }
}
exports.loosePath = dev => { try { fs.writeFileSync(`${process.env.VPNGW_SYSCTL || '/proc/sys/net/ipv4'}/conf/${dev}/rp_filter`, '2'); } catch { /* already loose */ } };
// Lets the firewall's mark decide where answers from a tunnel belong. Without it Linux drops them, because its usual way to the internet is another tunnel.
exports.markPath = (dev, strict) => { if (!strict) exports.loosePath(dev); try { fs.writeFileSync(`${process.env.VPNGW_SYSCTL || '/proc/sys/net/ipv4'}/conf/${dev}/src_valid_mark`, '1'); } catch (e) { console.error(`Could not prepare ${dev}: ${e.message}`); } };
// Linux drops a packet if its answer would leave another way, and answers to devices outside the home do: see AWAY in net.js. So while those may
// connect, this check is off for the local port. The firewall decides what comes in, and it doesn't depend on this. The stricter of "all" and the port counts.
const pathWas = new Map();
exports.anyPath = (dev, on) => { for (const d of ['all', dev]) { const f = `${process.env.VPNGW_SYSCTL || '/proc/sys/net/ipv4'}/conf/${d}/rp_filter`; try {
  if (on) { const v = fs.readFileSync(f, 'utf8').trim(); if (v === '0') continue; pathWas.set(d, v); fs.writeFileSync(f, '0'); } else if (pathWas.has(d)) { fs.writeFileSync(f, pathWas.get(d)); pathWas.delete(d); }
} catch { /* devices outside the home may not get through */ } } };
// What the System page needs to know. Only looks, apart from one test link that is removed again at once.
let looking = null;
exports.facts = o => looking ||= facts(o).finally(() => { looking = null; });
exports.tryDns = (server, how) => require('./dns').tryServer(server, how);
async function facts({ wireguard }) {
  const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
  // Some tools end with an error code after printing their version, so only the text counts.
  const version = (cmd, ...a) => new Promise(ok => execFile(cmd, a, { timeout: 5000 }, (e, out, err) => ok(e && e.code === 'ENOENT' ? '' : `${out}${err}`.trim().split('\n')[0].slice(0, 60) || 'Installed')));
  const works = (...a) => exports.run(...a).then(() => true, () => false);
  const python = new Promise(ok => execFile('python3', ['-I', '-c', 'import sys; sys.path.insert(0, "/opt/vpngw-apprise"); import apprise; print("Apprise", apprise.__version__)'], { timeout: 10000 }, (e, out) => ok(e ? '' : out.trim())));
  const quic = new Promise(ok => execFile('python3', ['-I', '-c', 'import aioquic; print("aioquic", aioquic.__version__)'], { timeout: 10000 }, (e, out) => ok(e ? '' : out.trim())));
  const [aioquic, speedtest, apprise, nft, ip, wg, openvpn, curl, tcpdump, iperf3] = await Promise.all([quic, exports.ookla({ cmd: 'version' }).then(r => r.version || '', () => ''), python, version('nft', '--version'), version('ip', '-V'), version('wg', '--version'), version('openvpn', '--version'), version('curl', '--version'), version('tcpdump', '--version'), version('iperf3', '--version')]);
  const link = 'vpncheck'; let wire = wireguard;
  if (!wire && ip) { wire = await works('ip', ['link', 'add', link, 'type', 'wireguard']); if (wire) await works('ip', ['link', 'del', link]); }
  let tun = 'ok'; try { fs.accessSync('/dev/net/tun', fs.constants.R_OK | fs.constants.W_OK); } catch (e) { tun = e.code === 'ENOENT' ? 'missing' : 'denied'; }
  const tester = await exports.tester({ cmd: 'hello' }).then(h => !h.isolated ? 'not isolated' : h.linked && exports.iface('vtest0') ? 'ok' : 'not linked', () => 'silent');
  const groups = '/sys/fs/cgroup/system.slice', services = {};
  if (fs.existsSync(groups)) for (const u of Object.keys(require('./checks').SERVICES)) services[u] = /^populated 1$/m.test(read(`${groups}/${u}.service/cgroup.events`));
  const docker = !!process.env.VPNGW_DOCKER;
  if (docker || process.env.VPNGW_HOST) { // no systemd here, so the running processes tell
    const running = fs.readdirSync('/proc').filter(p => /^\d+$/.test(p)).map(p => read(`/proc/${p}/cmdline`).split('\0')).filter(a => /\/(node|python3)$/.test(a[0])).map(a => a.find(x => x.startsWith('/opt/vpngw/app/')));
    for (const u of Object.keys(require('./checks').SERVICES)) services[u] = running.includes(`/opt/vpngw/app/${{ 'vpngw-test': 'tester.js', 'vpngw-alert': 'alert.py', 'vpngw-speed': 'ookla.py' }[u] || `${u.slice(6)}.js`}`);
  }
  return { tools: { nft, ip, wg, openvpn, curl, tcpdump, iperf3, apprise, speedtest, aioquic }, node: process.version, os: (/^PRETTY_NAME="?([^"\n]*)/m.exec(read('/etc/os-release')) || [])[1] || 'Linux',
    container: { kind: docker ? 'docker' : read('/opt/vpngw/package').trim() ? 'package' : read('/run/systemd/container').trim(), package: read('/opt/vpngw/package').trim(), unprivileged: !/^\s*0\s+0\s/m.test(read('/proc/self/uid_map')) }, tun, wireguard: wire, tester,
    guard: await works('nft', ['list', 'chain', 'inet', 'vpngw', 'guard']), forward: read('/proc/sys/net/ipv4/ip_forward').trim() === '1',
    ipv6: read('/proc/sys/net/ipv6/conf/all/disable_ipv6').trim() === '0', resolv: docker || fs.existsSync('/opt/vpngw/package') || fs.existsSync('/etc/.pve-ignore.resolv.conf'), services };
}
// Network ports like the one to the home network: Ethernet, and not made by this program.
exports.ports = () => { try { return fs.readdirSync('/sys/class/net').filter(n => !require('./isolated').OWN.test(n) && !/^(docker|br-|veth|virbr|dummy|bond_masters)/.test(n) && fs.readFileSync(`/sys/class/net/${n}/type`, 'utf8').trim() === '1').sort(); } catch { return []; } };
