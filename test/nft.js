'use strict';
// A small interpreter for the rules lib.js generates. Unknown syntax throws, so a new kind of rule must be taught here.
const L = require('../app/lib');
function load(text) {
  const sets = {}, chains = {}, maps = {}; let cur = null;
  for (const raw of text.split('\n')) {
    const l = raw.trim(); let m;
    if ((m = /^set (\w+) \{ type ([^;]+);(?:.*elements = \{ ([^}]*) \};)?/.exec(l))) sets[m[1]] = m[3] ? m[3].replace(/"/g, '').split(', ') : [];
    else if ((m = /^map (\w+) \{ type ([^;]+);(?:.*elements = \{ ([^}]*) \};)?/.exec(l))) maps[m[1]] = new Map((m[3] ? m[3].replace(/"/g, '').split(', ') : []).map(x => x.split(' : ')));
    else if ((m = /^chain (\w+) \{/.exec(l))) { cur = chains[m[1]] = { policy: 'return', rules: [] }; }
    else if (l === '}') cur = null;
    else if (cur && l.startsWith('type ')) cur.policy = /policy (\w+)/.exec(l)[1];
    else if (cur && l) cur.rules.push(l);
  }
  return { sets, chains, maps };
}
// packet: iif oif s d mac proto sport dport dir state dnat uid v6 ctmark
function run(fw, chain, p, fx = {}) {
  const inAddr = (ip, spec) => spec.startsWith('@') ? (fx[spec.slice(1)] || new Set()).has(ip) || (fw.sets[spec.slice(1)] || []).includes(ip) : spec.replace(/[{}]/g, '').split(',').some(c => L.inNet(ip, c.trim()));
  const inList = (v, spec) => spec.startsWith('@') ? fw.sets[spec.slice(1)].includes(String(v)) : spec.replace(/[{}"]/g, '').split(',').map(x => x.trim()).includes(String(v));
  const V = String.raw`(\{[^}]*\}|@\w+|[^\s{]+)`;
  const num = p.mark || 0, key = x => x.startsWith('iif') ? `${p.iif} . ${p.s}` : x.startsWith('ip') ? /ether/.test(x) ? `${p.s} . ${p.mac}` : p.s : p.mac;
  const T = [
    [/^meta mark set (iifname \. ip saddr|ip saddr \. ether saddr|ip saddr|ether saddr) map @(\w+)/, m => { const v = fw.maps[m[2]].get(key(m[1])); if (v === undefined) return false; p.mark = Number(v); return true; }],
    [/^meta mark set meta mark or (\w+)/, m => { p.mark = (num | Number(m[1])) >>> 0; return true; }], [/^meta mark set (0x\w+)/, m => { p.mark = Number(m[1]); return true; }],
    [/^meta mark and (\w+) == (\w+)/, m => (num & Number(m[1])) >>> 0 === Number(m[2])], [/^meta mark (!= )?(0x\w+)/, m => (num === Number(m[2])) !== !!m[1]],
    [new RegExp(`^th dport ${V}`), m => inList(p.dport, m[1])],
    [/^(iifname \. ip saddr|oifname \. ip daddr) (!= )?@(\w+)/, m => fw.sets[m[3]].includes(m[1][0] === 'i' ? `${p.iif} . ${p.s}` : `${p.oif} . ${p.d}`) !== !!m[2]], [/^ct mark (0x\w+)/, m => (p.ctmark || 0) === Number(m[1])],
    [new RegExp(`^(iifname|oifname) (!= )?${V}`), m => inList(m[1] === 'iifname' ? p.iif : p.oif, m[3]) !== !!m[2]],
    [/^ip saddr \. ether saddr (!= )?@(\w+)/, m => (fw.sets[m[2]] || []).includes(`${p.s} . ${p.mac}`) !== !!m[1]],
    [new RegExp(`^ip (saddr|daddr) (!= )?${V}`), m => !p.v6 && inAddr(m[1] === 'saddr' ? p.s : p.d, m[3]) !== !!m[2]],
    [/^ether saddr @(\w+)/, m => (fw.sets[m[1]] || []).includes(p.mac)],
    [/^tcp flags syn tcp option maxseg size set rt mtu/, () => true],
    [new RegExp(`^(tcp|udp) (dport|sport) ${V}`), m => p.proto === m[1] && inList(p[m[2]], m[3])],
    [new RegExp(`^meta l4proto ${V}`), m => inList(p.proto, m[1])], [/^icmp type echo-request/, () => p.proto === 'icmp'],
    [/^ct direction (\w+)/, m => (p.dir || 'original') === m[1]], [/^ct state (\S+)/, m => m[1].split(',').includes(p.state || 'new')], [/^ct status dnat/, () => !!p.dnat],
    [/^meta nfproto ipv6/, () => !!p.v6], [new RegExp(`^meta skuid ${V}`), m => inList(p.uid, m[1])],
    [/^update @(\w+) \{ ([^}]*) \}/, m => { (fx[m[1]] ||= new Set()).add(/^ip daddr/.test(m[2]) ? p.d : p.s); return true; }],
    [/^counter name (\w+)/, m => { fx.counted = (fx.counted || 0) + 1; return true; }]];
  for (const rule of fw.chains[chain].rules) {
    let r = rule, ok = true;
    while (r && ok) {
      let m; if ((m = /^(accept|drop|return)$/.exec(r))) return m[1]; if ((m = /^(?:redirect to :|dnat ip to )(\S+)$/.exec(r))) return m[1]; // where it is sent instead
      if ((m = /^jump (\w+)$/.exec(r))) { const v = run(fw, m[1], p, fx); if (v !== 'return') return v; break; }
      const t = T.find(([re]) => re.test(r)); if (!t) throw new Error(`Unknown rule syntax: ${r}`);
      m = t[0].exec(r); ok = t[1](m); r = r.slice(m[0].length).trim();
    }
  }
  return fw.chains[chain].policy;
}
// Follows one packet the way the kernel would. Returns 'blocked' or the interface it left by.
function send(fw, p, fx = {}) {
  if (p.iif) { p = { ...p, mark: 0 }; run(fw, 'marks', p, fx); fx.mark = p.mark; }
  const first = p.iif ? run(fw, 'forward', p, fx) : run(fw, 'output', p, fx);
  if (first !== 'accept') return 'blocked';
  return run(fw, 'guard', p, fx) === 'accept' ? p.oif : 'caught';
}
// Where a lookup from a device ends: the address it is sent to and the tunnel, "service 20000" for the DNS service on that port, or "blocked".
function ask(fw, p, oif, fx = {}) {
  p = { iif: 'eth0', proto: 'udp', dport: 53, mark: 0, ...p }; run(fw, 'marks', p, fx); const to = run(fw, 'prerouting', p, fx);
  if (/^\d+$/.test(to)) return run(fw, 'input', { ...p, dport: Number(to), dnat: true }, fx) === 'accept' ? `service ${to}` : 'blocked';
  const own = p.d === '192.168.70.60' && to === 'accept'; if (own) return run(fw, 'input', p, fx) === 'accept' ? 'gateway' : 'blocked';
  return send(fw, { ...p, oif, ...(to === 'accept' ? {} : { d: to, dnat: true }) }, fx) === oif ? `${to === 'accept' ? p.d : to} by ${oif}` : 'blocked';
}
module.exports = { load, run, send, ask };
