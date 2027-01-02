'use strict';
// Stand-in for the system. The simulated client's packets are judged by the real generated rules, through nft.js,
// so weakening the firewall here makes the leak tests fail just as it would for real.
const fs = require('fs'), path = require('path'), nft = require('./nft'), { TEST, LANE } = require('../app/lib');
const D = process.env.VPNGW_DIR, flag = n => fs.existsSync(path.join(D, n)), HOME = '192.0.2.77';
const tun = {}; // device -> the server its tunnel goes to
const LOCKS = Object.entries(require('../app/lib').lockRules('eth0')).map(([n, r]) => `${n} ${r}`), prefs = new Set(LOCKS);
let atHome = true, rules = null, fx = {}, caught = 0, linked = false, ticks = 0;
// OpenVPN makes its own device, and this stands in for its service. It accepts any login; the tests look at the file that has it.
// Groups have any number of them, which the controller lists.
const served = new Set();
const serve = x => {
  if (served.has(x)) return; served.add(x); let id = '', dev = ''; const conf = path.join(D, `openvpn${x}.conf`), say = o => { fs.writeFileSync(path.join(D, `ovpn${x}.tmp`), JSON.stringify(o)); fs.renameSync(path.join(D, `ovpn${x}.tmp`), path.join(D, `ovpn${x}.json`)); };
  if (D && flag('openvpn')) setInterval(() => {
    let t = ''; try { t = fs.readFileSync(conf, 'utf8'); } catch { /* not wanted now */ } const now = (/^# id (\w+)/.exec(t) || [])[1] || ''; if (now === id || t && !/<\/ca>\n$/.test(t)) return;
    if (id) delete tun[dev]; id = now; if (!id) return say({ state: 'off' });
    dev = /^dev (\w+)/m.exec(t)[1]; tun[dev] = /^remote ([\d.]+)/m.exec(t)[1]; say({ id, state: 'up', dns: '10.8.0.1' });
  }, 10);
};
for (const x of ['', '-b', '-test']) serve(x);
if (D && flag('openvpn')) setInterval(() => { try { JSON.parse(fs.readFileSync(path.join(D, 'openvpn.list'), 'utf8')).forEach(serve); } catch { /* none */ } }, 10);
// The tunnels' own routing tables, and which marks and source addresses lead to them (see LANE in lib.js).
const tables = {}, owner = {}, marks = {}, froms = {}, lo = new Set();
const devOf = from => { if (!from) return 'vpn0'; const d = tables[froms[from]]; return lo.has(from) && d in tun && (d === 'vpn0' || nft.send(rules, { oif: d, uid: 'vpngw-net', s: from, d: '1.1.1.1', proto: 'tcp', dport: 443 }) === d) ? d : ''; };
let made = 0; // tunnels so far. "rotating" stands for a provider that gives each connection another public address
const exit = (dev = 'vpn0') => (({ '203.0.113.9': '198.51.100.24', '203.0.113.10': '198.51.100.88', '203.0.113.11': '198.51.100.140' })[tun[dev]] || '').replace(/\d+$/, n => Number(n) + (flag('rotating') ? made % 40 : 0));
const works = (dev = 'vpn0') => !!tun[dev] && !flag('dead-' + tun[dev]);
exports.second = Number(process.env.MOCK_SECOND || 20);
exports.iface = n => n === TEST.dev || n in tun;
const began = Date.now(); // MOCK_BUSY: the demo page shows some traffic
exports.bytes = dev => ({ rx: 734003200 + (process.env.MOCK_BUSY ? Math.round((Date.now() - began) * (dev === 'vpn0' ? 7300 : 4100)) : 0), tx: 52428800 });
exports.healthy = exports.healthySoon = async from => works(devOf(from));
exports.publicIp = async from => { if (!works(devOf(from))) throw new Error('timeout'); return { ip: exit(devOf(from)), loc: 'NL' }; };
const answers = (h, s, dev) => works(dev) && ['example.com', 'cloudflare.com'].includes(h) && !flag('dns-dead') && !flag('dns-' + s[0]) ? ['192.0.2.1'] : [];
exports.resolver = (servers, _, from) => ({ cancel() { fs.appendFileSync(path.join(D, 'calls'), 'lookups cancelled\n'); }, resolve4: async h => ({ 'nl.example.com': ['203.0.113.9'], 'ch.example.com': ['203.0.113.10'], 'us.example.com': ['203.0.113.11'], 'speed.cloudflare.com': ['192.0.2.50'], 'files.example.net': ['192.0.2.51'], 'fast.com': ['192.0.2.56'], 'speedtest.mtl2.ca.leaseweb.net': ['192.0.2.52'], 'speedtest.ams1.nl.leaseweb.net': ['192.0.2.53'], 'ash-speed.hetzner.com': ['192.0.2.54'], 'fsn1-speed.hetzner.com': ['192.0.2.55'], 'home.example.com': flag('home-gone') ? [] : ['192.168.1.5', flag('home-moved') ? '198.51.100.24' : '203.0.113.77'], 'inside.example.com': ['192.168.1.5'] })[h] || answers(h, servers, devOf(from)), resolve: async () => { if (!works(devOf(from))) throw new Error('x'); return [[exit(devOf(from))]]; } });
exports.routerSays = async router => { // only if the firewall lets the question through. The file "router" holds the answer
  if (!flag('router') || !rules || nft.send(rules, { oif: 'eth0', uid: 'vpngw-net', s: '192.168.70.60', d: router, proto: 'udp', dport: 5351 }) !== 'eth0') return '';
  return fs.readFileSync(path.join(D, 'router'), 'utf8').trim(); };
exports.setResolv = () => {}; exports.loosePath = exports.markPath = () => {}; exports.noDhcp = true;
exports.ports = () => flag('one-port') ? ['eth0'] : ['eth0', 'eth1'];
const links = new Map(), added = []; // what isolated clients need: VLANs, and routing rules
exports.anyPath = (dev, on) => fs.appendFileSync(path.join(D, 'calls'), `source check ${on ? 'off' : 'back'} for ${dev}\n`);
const EXIT = { '203.0.113.9': '198.51.100.24', '203.0.113.10': '198.51.100.88', '203.0.113.11': '198.51.100.140' }, pause = () => new Promise(r => setTimeout(r, 15));
const may = dev => rules && nft.send(rules, { oif: dev, uid: 'vpngw-net', s: '10.2.0.2', d: '1.1.1.1', proto: 'tcp', dport: 443 }) === dev;
const at = dev => tun[dev];
exports.viaIp = async dev => { await pause(); return may(dev) && !flag('dead-' + at(dev)) ? EXIT[at(dev)] : ''; };
exports.uid = () => 990; exports.ookla = async job => job.cmd === 'why' ? { text: 'seen from its place' } : ({ version: flag('ookla') ? 'Speedtest by Ookla 1.2.0.84' : '' });
const ways = () => ['eth0', 'lo', 'vpn0', 'vpn1', 'vpn2', 'vpn10', 'vpn11'].filter(oif => nft.send(rules, { oif, uid: 'vpngw-speed', s: '10.2.0.2', d: '192.0.2.60', proto: 'tcp', dport: 8080 }) === oif).join();
exports.speed = async (dev, site, lookup) => { const e = at(dev); if (site.kind === 'ookla') { await pause(); fs.appendFileSync(path.join(D, 'calls'), `speed ${dev} ${site.name}, which can use ${ways()}\n`); if (!flag('ookla')) throw Object.assign(new Error('Ookla Speedtest is not installed. Open it under Speed test providers to see how'), { missing: true }); if (flag('ookla-fails')) throw new Error('Ookla Speedtest failed: no'); return { bps: 94e6, all: 94e6, ms: 18 }; } await lookup(site.host || new URL(site.url).hostname); fs.appendFileSync(path.join(D, 'calls'), `speed ${dev} ${site.name}\n`); await pause(); if (!may(dev) || flag('dead-' + e) || flag(`refuse-${e}-${site.name}`)) throw new Error('The speed test download failed'); const bps = flag('slow-' + e) ? 9e6 : site.kind === 'iperf3' ? 188e6 : 94e6; return { bps, all: bps, ms: 18 }; };
// The VPN servers' own addresses answer in 20 ms and the internet in 30, except for a VPN with "noping-" (only the internet does) or "slow-" (ten times as long, and one in five is lost).
exports.probe = async (dev, { ping, dns }) => {
  const e = at(dev); fs.appendFileSync(path.join(D, 'calls'), `probe ${dev} ${ping || Object.values(dns).join(' ')}\n`); await pause();
  const through = (d, proto, dport) => rules && nft.send(rules, { oif: dev, uid: 'vpngw-net', s: '10.2.0.2', d, proto, dport }) === dev && e && !flag('dead-' + e);
  if (ping) return { pings: Object.fromEntries(ping.map(ip => { const far = ['1.1.1.1', '9.9.9.9'].includes(ip), ms = (far ? 30 : 20) * (flag('slow-' + e) ? 10 : 1), ok = through(ip, 'icmp') && (far || !flag('noping-' + e)); return [ip, [ms, ms + 1, flag('slow-' + e) ? null : ms + 1, ms + 2, ms].map(x => ok && x !== null ? x : null)]; })) };
  if (!through(dns.server, 'udp', 53)) throw new Error('The DNS server did not answer');
  if (dns.name === 'www.speedtest.net' && flag('dns-' + dns.server[0])) throw new Error('The DNS server did not answer');
  if (dns.type === 'AAAA') return { status: flag('no6-' + dns.server[0]) ? 'NXDOMAIN' : 'NOERROR', cut: false, ms: 20.1, answers: [] };
  return ['example.com', 'www.speedtest.net'].includes(dns.name) ? { status: 'NOERROR', cut: false, ms: 21.4, answers: [{ name: dns.name, type: dns.type, ttl: 300, value: EXIT[e] }] } : { status: 'NXDOMAIN', cut: false, ms: 20.2, answers: [] };
};
// After every single system change, tries to get client data, client DNS and the gateway's own traffic out past the VPN.
function audit(after) {
  if (!rules) return;
  const who = [...rules.sets.ips.map(s => ({ s, mac: '02:00:00:00:00:98' })), ...rules.sets.pairs.map(p => ({ s: p.split(' . ')[0], mac: p.split(' . ')[1] })), { s: '192.168.70.99', mac: '02:00:00:00:00:99' }];
  for (const s of rules.sets.wg_ips) who.push({ s, iif: 'wgin0' });
  const apart = (rules.sets.iso_on || []).map(x => { const [iif, s] = x.split(' . '); return { iif, s, mac: '02:00:00:00:00:97' }; }); who.push(...apart);
  for (const w of apart) for (const [oif, d] of [['eth0', '192.168.70.9'], ['eth0', '192.168.70.51'], ...apart.filter(o => o !== w).map(o => [o.iif, o.s])]) for (const p of [{ ...w, oif, d }, { iif: oif, s: d, mac: '02:00:00:00:00:51', oif: w.iif, d: w.s }]) for (const state of ['new', 'established']) if (nft.send(rules, { proto: 'tcp', dport: 8080, state, ...p }) === p.oif) fs.appendFileSync(path.join(D, 'LEAKS'), `${p.s} to ${p.d} by ${p.oif} after ${after}\n`);
  const to = [['1.1.1.1', 'tcp', 443], ['8.8.8.8', 'udp', 53], ['8.8.8.8', 'tcp', 853], ['192.168.71.5', 'udp', 53], ['192.168.71.5', 'tcp', 53], ...Object.keys(EXIT).map(e => [e, 'udp', 51820])];
  for (const t in tables) if (tables[t] in tun && tun[tables[t]] && owner[t] && tun[tables[t]] !== owner[t]) for (const w of who) { // the table of one VPN leads into another: then nobody may be let in there
    const r = { ...w, iif: w.iif || (w.s === TEST.ip ? TEST.dev : 'eth0'), oif: tables[t], d: '1.1.1.1', proto: 'tcp', dport: 443 }, fx = {}; if (nft.send(rules, r, fx) === r.oif && marks['0x' + (fx.mark & LANE.mask).toString(16).padStart(8, '0')] === t) fs.appendFileSync(path.join(D, 'LEAKS'), `client ${w.s} in the wrong VPN by ${r.oif} after ${after}\n`);
  }
  for (const [d, proto, dport] of to) for (const oif of ['eth0', 'vpn1', 'vpn2', 'vpnx']) for (const state of ['new', 'established']) {
    for (const w of who) if (['eth0', 'vpn1', 'vpn2', 'vpnx'].includes(nft.send(rules, { iif: w.s === TEST.ip ? TEST.dev : 'eth0', oif, d, proto, dport, state, ...w }))) fs.appendFileSync(path.join(D, 'LEAKS'), `client ${w.s} to ${d}:${dport} by ${oif} after ${after}\n`);
    if (d.startsWith('192.168.')) continue;
    for (const uid of ['vpngw-socks', 'vpngw-web', 'vpngw-test', 'vpngw-alert', 'vpngw-dns', ...(oif === 'eth0' ? ['vpngw-speed'] : []), 0]) if (!(dport === 51820 && oif === 'eth0') && nft.send(rules, { oif, uid, s: '192.168.70.60', d, proto, dport, state }) === oif) fs.appendFileSync(path.join(D, 'LEAKS'), `${uid} to ${d}:${dport} by ${oif} after ${after}\n`);
  }
  fs.appendFileSync(path.join(D, 'audits'), '.');
}
exports.run = async (cmd, a, input) => { const r = await act(cmd, a, input); if (!/list|show/.test(a.join(' '))) audit([cmd, ...a].join(' ')); return r; };
const asJson = r => { // the way "ip -j rule show" tells it
  const w = r.split(' '), o = { priority: Number(w[0]) }, after = k => w.includes(k) ? w[w.indexOf(k) + 1] : undefined;
  if (after('fwmark')) [o.fwmark, o.fwmask] = after('fwmark').split('/'); if (after('iif')) o.iif = after('iif'); if (after('to')) { const [d, n] = after('to').split('/'); Object.assign(o, { dst: d, dstlen: Number(n) }); } if (after('from')) { const [d, n] = after('from').split('/'); Object.assign(o, { src: d, srclen: Number(n) }); }
  if (after('oif')) o.oif = after('oif'); if (after('ipproto')) Object.assign(o, { ipproto: { 17: 'udp', 6: 'tcp' }[after('ipproto')], dport: Number(after('dport')) }); if (after('goto')) { o.action = 'goto'; o.goto = Number(after('goto')); return o; }
  if (after('lookup')) o.table = after('lookup'); else o.action = 'blackhole'; if (after('suppress_prefixlength')) o.suppress_prefixlen = Number(after('suppress_prefixlength')); return o;
};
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
  if (/link add wgin0 type wireguard/.test(s)) { if (flag('no-wireguard')) throw new Error('Unknown device type'); if ('wgin0' in tun) throw new Error('File exists'); tun.wgin0 = ''; return ''; }
  if (/link del wgin0/.test(s)) { need('wgin0'); delete tun.wgin0; return ''; }
  if (/syncconf wgin0/.test(s)) { need('wgin0'); fs.copyFileSync(a[2], path.join(D, 'wgin0.seen')); return ''; }
  if (/show wgin0 latest-handshakes/.test(s)) return flag('shakes') ? fs.readFileSync(path.join(D, 'shakes'), 'utf8') : '';
  if ((m = /link add (vpn\w+)/.exec(s))) { if (m[1] in tun) throw new Error('File exists'); tun[m[1]] = ''; made++; return ''; }
  if ((m = /link del (vpn\w+)/.exec(s))) { if (flag('slow')) await new Promise(r => setTimeout(r, 150)); need(m[1]); delete tun[m[1]]; return ''; }
  if ((m = /setconf (vpn\w+)/.exec(s))) { need(m[1]); const to = /Endpoint = ([\d.]+)/.exec(fs.readFileSync(a[2], 'utf8'))[1]; if (Object.values(tun).includes(to)) fs.appendFileSync(path.join(D, 'twice'), `${m[1]} ${to}\n`); tun[m[1]] = to; return ''; }
  if ((m = /link set dev (vpn\w+) name (vpn\w+)/.exec(s))) { need(m[1]); if (m[2] in tun || flag('no-rename')) throw new Error('File exists'); tun[m[2]] = tun[m[1]]; for (const t in tables) if (tables[t] === m[1]) tables[t] = m[2]; delete tun[m[1]]; return ''; }
  if (/link set vtest0 up/.test(s)) linked = true; if (/link set vtest0 down/.test(s)) linked = false;
  if ((m = /^ip route replace default dev (\w+) table (\d+)/.exec(s))) { need(m[1]); tables[m[2]] = m[1]; owner[m[2]] ||= tun[m[1]]; return ''; } if ((m = /^ip route flush table (\d+)/.exec(s))) { delete tables[m[1]]; delete owner[m[1]]; return ''; }
  if ((m = /^ip addr (replace|del) ([\d.]+)\/32 dev lo/.exec(s))) { m[1] === 'del' ? lo.delete(m[2]) : lo.add(m[2]); return ''; }
  if ((m = /^ip rule (add|del) pref 5097(?: (fwmark|from|oif) (\S+) lookup (\d+))?/.exec(s))) { if (!m[2]) throw new Error('No such file or directory'); const where = { fwmark: marks, from: froms, oif: {} }[m[2]], k = m[3].split('/')[0]; if (m[1] === 'add') where[k] = m[4]; else delete where[k]; return ''; }
  if ((m = /^ip link add link (\S+) name (\S+) type vlan id (\d+)/.exec(s))) { if (flag('no-vlan')) throw new Error('Error: Unknown device type.'); links.set(m[2], { ifname: m[2], link: m[1], linkinfo: { info_kind: 'vlan', info_data: { id: Number(m[3]) } } }); return ''; }
  if ((m = /^ip link del (iso\d+)/.exec(s))) { links.delete(m[1]); return ''; }
  if (/^ip -j -d link show/.test(s)) return JSON.stringify([...exports.ports().map(ifname => ({ ifname })), ...links.values()]);
  if ((m = /^ip rule add pref (50[78]\d .*|511[01] iif (?!eth0|vtest).*)$/.exec(s))) { added.push(m[1]); return ''; }
  if ((m = /^ip rule del pref (50[78]\d .*|511[01] .*)$/.exec(s))) { added.splice(added.indexOf(m[1]), 1); return ''; }
  if ((m = /^ip rule (add|del) pref ((\d+).*)/.exec(s))) { if (m[1] === 'add') prefs.add(m[2]); else for (const x of prefs) if (x === m[2] || m[2] === m[3] && x.startsWith(`${m[3]} `)) prefs.delete(x); return ''; }
  const set = e => JSON.stringify({ nftables: [{ metainfo: {} }, { set: { elem: e } }] });
  if (/list set .* seen/.test(s)) return set(flag('no-strangers') ? [] : [{ elem: { val: { concat: ['192.168.70.77', '02:00:00:00:00:77'] }, expires: 590 } }]);
  if (/list set .* wg_up/.test(s)) return set(rules ? rules.sets.wg_ips.map(ip => ({ elem: { val: ip, expires: 596, counter: { bytes: ++ticks * 1000 } } })) : []);
  if (/list set .* up/.test(s)) return set([{ elem: { val: { concat: ['192.168.70.51', '02:00:00:00:00:51'] }, expires: 597, counter: { bytes: ++ticks * 1e6 } } }]);
  if (/list set .* down/.test(s)) return set([{ elem: { val: '192.168.70.51', expires: 598, counter: { bytes: ticks * 8e6 } } }]);
  if (/list table inet vpngw/.test(s)) { // the way nft shows its rules as JSON. "holed" stands for something else having removed them
    if (!rules || flag('holed')) { if (flag('holed')) fs.rmSync(path.join(D, 'holed')); throw new Error('No such file or directory'); }
    const out = Object.entries(rules.chains).flatMap(([name, c]) => [{ chain: { name, handle: Math.random(), ...(c.policy === 'return' ? {} : { hook: name === 'guard' ? 'postrouting' : name, policy: c.policy }) } }, ...c.rules.map(r => ({ rule: { chain: name, handle: Math.random(), expr: r === 'counter name leaked drop' ? [{ counter: 'leaked' }, { drop: null }] : [{ text: r }] } }))]);
    return JSON.stringify({ nftables: [{ metainfo: {} }, { table: { name: 'vpngw' } }, ...out] });
  }
  if (/^ip -j rule show/.test(s)) { if (flag('unlocked')) { fs.rmSync(path.join(D, 'unlocked')); for (const x of LOCKS) if (!/^51[01]0 /.test(x)) prefs.delete(x); prefs.add('5099 oif vpn2 lookup 5152'); } return JSON.stringify([...prefs].concat(added).map(asJson)); }
  if ((m = /route get 1.1.1.1 mark (\w+)/.exec(s))) return JSON.stringify(marks[m[1]] && tables[marks[m[1]]] in tun ? [{ dst: '1.1.1.1', dev: tables[marks[m[1]]] }] : []);
  if (/route get/.test(s)) return JSON.stringify([{ dst: '1.1.1.1', dev: 'vpn0' in tun ? 'vpn0' : 'eth0' }]);
  if (/list counter/.test(s)) return JSON.stringify({ nftables: [{ counter: { packets: caught } }] });
  return '';
};
function fly(d, proto, dport) { // one packet from the simulated client
  if (!linked || !rules) return 'blocked';
  const p0 = { iif: TEST.dev, s: TEST.ip, d, mac: '02:00:00:00:00:99', proto, dport, mark: 0 }; nft.run(rules, 'marks', p0); const own = '0x' + (p0.mark & LANE.mask).toString(16).padStart(8, '0');
  const oif = flag('crossed') ? 'vpn0' : p0.mark & LANE.base ? tables[marks[own]] : 'vpn0' in tun ? 'vpn0' : 'eth0'; if (!(oif in tun) && oif !== 'eth0') return 'blocked';
  if (flag('crossed')) return works() ? exit() : 'blocked'; // stands for a fault that lets everyone into the default's VPN
  const r = nft.send(rules, { iif: TEST.dev, oif, s: TEST.ip, d, mac: '02:00:00:00:00:99', proto, dport }, fx);
  if (r === 'caught') { caught++; return 'blocked'; }
  return r in tun ? (works(r) ? exit(r) : 'blocked') : r === 'eth0' ? HOME : 'blocked';
}
const quick = (socks, http) => { const w = fly('1.1.1.1', 'tcp', 443), u = fly('8.8.8.8', 'udp', 53); return { t: Date.now(), web: w, udp: u === 'blocked' ? u : 'answered', socks: socks ? viaProxy() : undefined, http: http ? viaProxy() : undefined }; };
const viaProxy = () => { let u = {}; try { u = JSON.parse(fs.readFileSync(path.join(D, 'socks.json'), 'utf8')).users.find(x => x.user === 'vpngw-test') || {}; } catch { /* off */ } const way = u.via && u.via.pool ? u.via.pool[samples.length % (u.via.pool.length || 1)] || {} : u.via, from = way && way.from, dev = way && !from ? '' : devOf(from); if (dev && dev !== 'vpn0' && nft.send(rules, { oif: dev, uid: 'vpngw-socks', s: from, d: '1.1.1.1', proto: 'tcp', dport: 443 }) !== dev) return 'blocked'; return works(dev) ? exit(dev) : 'blocked'; };
let samples = [], timer;
exports.tester = async ({ cmd, socks, http }) => {
  if (cmd === 'hello') return { linked: !flag('no-link'), isolated: !flag('not-isolated') };
  if (cmd === 'start') { samples = []; timer = setInterval(() => samples.push(quick(socks, http)), 5); }
  if (cmd === 'stop') { clearInterval(timer); return { samples }; }
  if (cmd === 'probe') { const q = quick(socks, http); return { ...q, dns: q.udp, resolver: q.udp === 'answered' ? q.web : '', v6: 'blocked' }; }
  return {};
};
exports.alert = async job => { fs.appendFileSync(path.join(D, 'sent'), JSON.stringify(job) + '\n'); await pause(); return flag('alert-fail') ? { error: `Failed to send to ${job.url}` } : { ok: true }; };
exports.tryDns = async (server, { plain }) => { fs.appendFileSync(path.join(D, 'calls'), `try dns ${server} by ${plain}\n`); await pause(); if (/bad/.test(server)) throw new Error('It refused the connection'); return { ms: 12 }; };
exports.facts = async () => ({ tools: { nft: 'nftables v1.1.3', ip: 'iproute2-6.15.0', wg: 'wireguard-tools v1.0.20210914', openvpn: flag('no-openvpn') ? '' : 'OpenVPN 2.6.14', curl: 'curl 8.14.1', tcpdump: 'tcpdump version 4.99.5', iperf3: flag('no-iperf3') ? '' : 'iperf 3.18', apprise: 'Apprise 2.4.0', aioquic: 'aioquic 1.2.0', speedtest: flag('ookla') ? 'Speedtest by Ookla 1.2.0.84' : '' }, node: process.version, os: 'Debian GNU/Linux 13 (trixie)',
  container: { kind: 'lxc', unprivileged: true }, tun: flag('no-tun') ? 'missing' : 'ok', wireguard: true, tester: 'ok', guard: true, forward: true, ipv6: false, resolv: true,
  services: { 'vpngw-net': true, 'vpngw-web': true, 'vpngw-socks': true, 'vpngw-ovpn': true, 'vpngw-test': true, 'vpngw-names': true, 'vpngw-alert': true, 'vpngw-speed': true, 'vpngw-dns': true } });
