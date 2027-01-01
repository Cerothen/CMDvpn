'use strict';
// Stand-in for the system. The simulated client's packets are judged by the real generated rules, through nft.js,
// so weakening the firewall here makes the leak tests fail just as it would for real.
const fs = require('fs'), path = require('path'), nft = require('./nft'), { TEST } = require('../app/lib');
const D = process.env.VPNGW_DIR, flag = n => fs.existsSync(path.join(D, n)), HOME = '192.0.2.77';
const tun = {}; // device -> the server its tunnel goes to
let atHome = true, rules = null, fx = {}, caught = 0, linked = false, ticks = 0;
// OpenVPN makes its own device, and this stands in for its service. It accepts any login; the tests look at the file that has it.
for (const x of ['', '-b', '-test']) {
  let id = '', dev = ''; const conf = path.join(D, `openvpn${x}.conf`), say = o => { fs.writeFileSync(path.join(D, `ovpn${x}.tmp`), JSON.stringify(o)); fs.renameSync(path.join(D, `ovpn${x}.tmp`), path.join(D, `ovpn${x}.json`)); };
  if (D && flag('openvpn')) setInterval(() => {
    let t = ''; try { t = fs.readFileSync(conf, 'utf8'); } catch { /* not wanted now */ } const now = (/^# id (\w+)/.exec(t) || [])[1] || ''; if (now === id || t && !/<\/ca>\n$/.test(t)) return;
    if (id) delete tun[dev]; id = now; if (!id) return say({ state: 'off' });
    dev = /^dev (\w+)/m.exec(t)[1]; tun[dev] = /^remote ([\d.]+)/m.exec(t)[1]; say({ id, state: 'up', dns: '10.8.0.1' });
  }, 10);
}
const exit = () => ({ '203.0.113.9': '198.51.100.24', '203.0.113.10': '198.51.100.88', '203.0.113.11': '198.51.100.140' })[tun.vpn0] || '';
const works = () => !!tun.vpn0 && !flag('dead-' + tun.vpn0);
exports.second = Number(process.env.MOCK_SECOND || 20);
exports.iface = n => n === TEST.dev || n in tun;
exports.bytes = () => ({ rx: 734003200, tx: 52428800 });
exports.healthy = exports.healthySoon = async () => works();
exports.publicIp = async () => { if (!works()) throw new Error('timeout'); return { ip: exit(), loc: 'NL' }; };
const answers = (h, s) => works() && ['example.com', 'cloudflare.com'].includes(h) && !flag('dns-dead') && !flag('dns-' + s[0]) ? ['192.0.2.1'] : [];
exports.resolver = servers => ({ cancel() { fs.appendFileSync(path.join(D, 'calls'), 'lookups cancelled\n'); }, resolve4: async h => ({ 'nl.example.com': ['203.0.113.9'], 'ch.example.com': ['203.0.113.10'], 'us.example.com': ['203.0.113.11'], 'speed.cloudflare.com': ['192.0.2.50'], 'files.example.net': ['192.0.2.51'], 'speedtest.mtl2.ca.leaseweb.net': ['192.0.2.52'], 'speedtest.ams1.nl.leaseweb.net': ['192.0.2.53'], 'ash-speed.hetzner.com': ['192.0.2.54'], 'fsn1-speed.hetzner.com': ['192.0.2.55'], 'home.example.com': flag('home-gone') ? [] : ['192.168.1.5', flag('home-moved') ? '198.51.100.24' : '203.0.113.77'], 'inside.example.com': ['192.168.1.5'] })[h] || answers(h, servers), resolve: async () => { if (!works()) throw new Error('x'); return [[exit()]]; } });
exports.routerSays = async router => { // only if the firewall lets the question through. The file "router" holds the answer
  if (!flag('router') || !rules || nft.send(rules, { oif: 'eth0', uid: 'vpngw-net', s: '192.168.70.60', d: router, proto: 'udp', dport: 5351 }) !== 'eth0') return '';
  return fs.readFileSync(path.join(D, 'router'), 'utf8').trim(); };
exports.setResolv = () => {}; exports.loosePath = () => {};
const EXIT = { '203.0.113.9': '198.51.100.24', '203.0.113.10': '198.51.100.88', '203.0.113.11': '198.51.100.140' }, pause = () => new Promise(r => setTimeout(r, 15));
const may = dev => rules && nft.send(rules, { oif: dev, uid: 'vpngw-net', s: '10.2.0.2', d: '1.1.1.1', proto: 'tcp', dport: 443 }) === dev;
const at = dev => tun[dev];
exports.viaIp = async dev => { await pause(); return may(dev) && !flag('dead-' + at(dev)) ? EXIT[at(dev)] : ''; };
exports.speed = async (dev, site, lookup) => { const e = at(dev); await lookup(site.host || new URL(site.url).hostname); fs.appendFileSync(path.join(D, 'calls'), `speed ${dev} ${site.name}\n`); await pause(); if (!may(dev) || flag('dead-' + e) || flag(`refuse-${e}-${site.name}`)) throw new Error('The speed test download failed'); const bps = flag('slow-' + e) ? 9e6 : site.kind === 'iperf3' ? 188e6 : 94e6; return { bps, all: bps, ms: 18 }; };
// The VPN servers' own addresses answer in 20 ms and the internet in 30, except for a VPN with "noping-" (only the internet does) or "slow-" (ten times as long, and one in five is lost).
exports.probe = async (dev, { ping, dns }) => {
  const e = at(dev); fs.appendFileSync(path.join(D, 'calls'), `probe ${dev} ${ping || Object.values(dns).join(' ')}\n`); await pause();
  const through = (d, proto, dport) => rules && nft.send(rules, { oif: dev, uid: 'vpngw-net', s: '10.2.0.2', d, proto, dport }) === dev && e && !flag('dead-' + e);
  if (ping) return { pings: Object.fromEntries(ping.map(ip => { const far = ['1.1.1.1', '9.9.9.9'].includes(ip), ms = (far ? 30 : 20) * (flag('slow-' + e) ? 10 : 1), ok = through(ip, 'icmp') && (far || !flag('noping-' + e)); return [ip, [ms, ms + 1, flag('slow-' + e) ? null : ms + 1, ms + 2, ms].map(x => ok && x !== null ? x : null)]; })) };
  if (!through(dns.server, 'udp', 53)) throw new Error('The DNS server did not answer');
  return dns.name === 'example.com' ? { status: 'NOERROR', cut: false, ms: 21.4, answers: [{ name: dns.name, type: dns.type, ttl: 300, value: EXIT[e] }] } : { status: 'NXDOMAIN', cut: false, ms: 20.2, answers: [] };
};
// After every single system change, tries to get client data, client DNS and the gateway's own traffic out past the VPN.
function audit(after) {
  if (!rules) return;
  const who = [...rules.sets.ips.map(s => ({ s, mac: '02:00:00:00:00:98' })), ...rules.sets.pairs.map(p => ({ s: p.split(' . ')[0], mac: p.split(' . ')[1] })), { s: '192.168.70.99', mac: '02:00:00:00:00:99' }];
  const to = [['1.1.1.1', 'tcp', 443], ['8.8.8.8', 'udp', 53], ['8.8.8.8', 'tcp', 853], ['192.168.71.5', 'udp', 53], ['192.168.71.5', 'tcp', 53], ...Object.keys(EXIT).map(e => [e, 'udp', 51820])];
  for (const [d, proto, dport] of to) for (const oif of ['eth0', 'vpn1', 'vpn2', 'vpnx']) for (const state of ['new', 'established']) {
    for (const w of who) if (['eth0', 'vpn1', 'vpn2', 'vpnx'].includes(nft.send(rules, { iif: w.s === TEST.ip ? TEST.dev : 'eth0', oif, d, proto, dport, state, ...w }))) fs.appendFileSync(path.join(D, 'LEAKS'), `client ${w.s} to ${d}:${dport} by ${oif} after ${after}\n`);
    if (d.startsWith('192.168.')) continue;
    for (const uid of ['vpngw-socks', 'vpngw-web', 'vpngw-test', 'vpngw-alert', 0]) if (!(dport === 51820 && oif === 'eth0') && nft.send(rules, { oif, uid, s: '192.168.70.60', d, proto, dport, state }) === oif) fs.appendFileSync(path.join(D, 'LEAKS'), `${uid} to ${d}:${dport} by ${oif} after ${after}\n`);
  }
  fs.appendFileSync(path.join(D, 'audits'), '.');
}
exports.run = async (cmd, a, input) => { const r = await act(cmd, a, input); if (!/list|show/.test(a.join(' '))) audit([cmd, ...a].join(' ')); return r; };
const act = async (cmd, a, input) => {
  const s = [cmd, ...a].join(' ');
  fs.appendFileSync(path.join(D, 'calls'), s + '\n' + (input ? input + '\n' : ''));
  if (cmd === 'nft' && a[0] === '-f') {
    if (flag('weak-main') || flag('weak-both')) input = input.replace('hook forward priority filter; policy drop', 'hook forward priority filter; policy accept');
    if (flag('weak-both')) input = input.replace('  counter name leaked drop\n }', '  accept\n }');
    rules = nft.load(input); fx = {}; caught = ticks = 0; return '';
  }
  if (/addr show dev eth0/.test(s)) return JSON.stringify([{ addr_info: [{ local: '192.168.70.60', prefixlen: 24, scope: 'global' }] }]);
  if (/route show default/.test(s)) return JSON.stringify(/table main/.test(s) !== atHome ? [] : [{ gateway: '192.168.70.1' }]);
  if (/route show table 5161/.test(s)) return '[]';
  if (/route del default .* table main/.test(s)) atHome = false; // the controller moved it to its own table
  if (/neigh show/.test(s)) return JSON.stringify([{ dst: '192.168.70.1', lladdr: '02:00:00:00:00:01' }, { dst: '192.168.70.5', lladdr: '02:00:00:00:00:05' }]);
  let m; const need = d => { if (!(d in tun)) throw new Error(`Cannot find device "${d}"`); };
  if ((m = /link add (vpn\w)/.exec(s))) { if (m[1] in tun) throw new Error('File exists'); tun[m[1]] = ''; return ''; }
  if ((m = /link del (vpn\w)/.exec(s))) { need(m[1]); delete tun[m[1]]; return ''; }
  if ((m = /setconf (vpn\w)/.exec(s))) { need(m[1]); tun[m[1]] = /Endpoint = ([\d.]+)/.exec(fs.readFileSync(a[2], 'utf8'))[1]; return ''; }
  if ((m = /link set dev (vpn\w) name (vpn\w)/.exec(s))) { need(m[1]); if (m[2] in tun || flag('no-rename')) throw new Error('File exists'); tun[m[2]] = tun[m[1]]; delete tun[m[1]]; return ''; }
  if (/link set vtest0 up/.test(s)) linked = true; if (/link set vtest0 down/.test(s)) linked = false;
  const set = e => JSON.stringify({ nftables: [{ metainfo: {} }, { set: { elem: e } }] });
  if (/list set .* seen/.test(s)) return set([{ elem: { val: { concat: ['192.168.70.77', '02:00:00:00:00:77'] }, expires: 590 } }]);
  if (/list set .* up/.test(s)) return set([{ elem: { val: { concat: ['192.168.70.51', '02:00:00:00:00:51'] }, expires: 597, counter: { bytes: ++ticks * 1e6 } } }]);
  if (/list set .* down/.test(s)) return set([{ elem: { val: '192.168.70.51', expires: 598, counter: { bytes: ticks * 8e6 } } }]);
  if (/list table inet vpngw/.test(s)) { // the way nft shows its rules as JSON. "holed" stands for something else having removed them
    if (!rules || flag('holed')) { if (flag('holed')) fs.rmSync(path.join(D, 'holed')); throw new Error('No such file or directory'); }
    const out = Object.entries(rules.chains).flatMap(([name, c]) => [{ chain: { name, handle: Math.random(), ...(c.policy === 'return' ? {} : { hook: name === 'guard' ? 'postrouting' : name, policy: c.policy }) } }, ...c.rules.map(r => ({ rule: { chain: name, handle: Math.random(), expr: r === 'counter name leaked drop' ? [{ counter: 'leaked' }, { drop: null }] : [{ text: r }] } }))]);
    return JSON.stringify({ nftables: [{ metainfo: {} }, { table: { name: 'vpngw' } }, ...out] });
  }
  if (/^ip -j rule show/.test(s)) { const cut = flag('unlocked'); if (cut) fs.rmSync(path.join(D, 'unlocked')); return JSON.stringify((cut ? [5100, 5110] : [5100, 5101, 5102, 5103, 5105, 5110, 5111, 5112, 5113, 5120, 32800]).map(priority => ({ priority }))); }
  if (/route get/.test(s)) return JSON.stringify([{ dst: '1.1.1.1', dev: 'vpn0' in tun ? 'vpn0' : 'eth0' }]);
  if (/list counter/.test(s)) return JSON.stringify({ nftables: [{ counter: { packets: caught } }] });
  return '';
};
function fly(d, proto, dport) { // one packet from the simulated client
  if (!linked || !rules) return 'blocked';
  const r = nft.send(rules, { iif: TEST.dev, oif: 'vpn0' in tun ? 'vpn0' : 'eth0', s: TEST.ip, d, mac: '02:00:00:00:00:99', proto, dport }, fx);
  if (r === 'caught') { caught++; return 'blocked'; }
  return r === 'vpn0' ? (works() ? exit() : 'blocked') : r === 'eth0' ? HOME : 'blocked';
}
const quick = socks => { const w = fly('1.1.1.1', 'tcp', 443), u = fly('8.8.8.8', 'udp', 53); return { t: Date.now(), web: w, udp: u === 'blocked' ? u : 'answered', socks: socks ? (works() ? exit() : 'blocked') : undefined }; };
let samples = [], timer;
exports.tester = async ({ cmd, socks }) => {
  if (cmd === 'hello') return { linked: !flag('no-link'), isolated: !flag('not-isolated') };
  if (cmd === 'start') { samples = []; timer = setInterval(() => samples.push(quick(socks)), 5); }
  if (cmd === 'stop') { clearInterval(timer); return { samples }; }
  if (cmd === 'probe') { const q = quick(socks); return { ...q, dns: q.udp, resolver: q.udp === 'answered' ? exit() : '', v6: 'blocked' }; }
  return {};
};
exports.alert = async job => { fs.appendFileSync(path.join(D, 'sent'), JSON.stringify(job) + '\n'); await pause(); return flag('alert-fail') ? { error: `Failed to send to ${job.url}` } : { ok: true }; };
exports.facts = async () => ({ tools: { nft: 'nftables v1.1.3', ip: 'iproute2-6.15.0', wg: 'wireguard-tools v1.0.20210914', openvpn: flag('no-openvpn') ? '' : 'OpenVPN 2.6.14', curl: 'curl 8.14.1', tcpdump: 'tcpdump version 4.99.5', iperf3: flag('no-iperf3') ? '' : 'iperf 3.18', apprise: 'Apprise 2.4.0' }, node: process.version, os: 'Debian GNU/Linux 13 (trixie)',
  container: { kind: 'lxc', unprivileged: true }, tun: flag('no-tun') ? 'missing' : 'ok', wireguard: true, tester: 'ok', guard: true, forward: true, ipv6: false, resolv: true,
  services: { 'vpngw-net': true, 'vpngw-web': true, 'vpngw-socks': true, 'vpngw-ovpn': true, 'vpngw-test': true, 'vpngw-names': true, 'vpngw-alert': true } });
