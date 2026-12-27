'use strict';
// A small interpreter for the rules lib.js generates. Unknown syntax throws, so a new kind of rule must be taught here.
const L = require('../app/lib');
function load(text) {
  const sets = {}, chains = {}; let cur = null;
  for (const raw of text.split('\n')) {
    const l = raw.trim(); let m;
    if ((m = /^set (\w+) \{ type ([^;]+);(?:.*elements = \{ ([^}]*) \};)?/.exec(l))) sets[m[1]] = m[3] ? m[3].split(', ') : [];
    else if ((m = /^chain (\w+) \{/.exec(l))) { cur = chains[m[1]] = { policy: 'return', rules: [] }; }
    else if (l === '}') cur = null;
    else if (cur && l.startsWith('type ')) cur.policy = /policy (\w+)/.exec(l)[1];
    else if (cur && l) cur.rules.push(l);
  }
  return { sets, chains };
}
// packet: iif oif s d mac proto sport dport dir state dnat uid v6
function run(fw, chain, p, fx = {}) {
  const inAddr = (ip, spec) => spec.startsWith('@') ? (fx[spec.slice(1)] || new Set()).has(ip) || (fw.sets[spec.slice(1)] || []).includes(ip) : spec.replace(/[{}]/g, '').split(',').some(c => L.inNet(ip, c.trim()));
  const inList = (v, spec) => spec.replace(/[{}"]/g, '').split(',').map(x => x.trim()).includes(String(v));
  const V = String.raw`(\{[^}]*\}|@\w+|[^\s{]+)`;
  const T = [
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
      let m; if ((m = /^(accept|drop|return)$/.exec(r))) return m[1];
      if ((m = /^jump (\w+)$/.exec(r))) { const v = run(fw, m[1], p, fx); if (v !== 'return') return v; break; }
      const t = T.find(([re]) => re.test(r)); if (!t) throw new Error(`Unknown rule syntax: ${r}`);
      m = t[0].exec(r); ok = t[1](m); r = r.slice(m[0].length).trim();
    }
  }
  return fw.chains[chain].policy;
}
// Follows one packet the way the kernel would. Returns 'blocked' or the interface it left by.
function send(fw, p, fx = {}) {
  const first = p.iif ? run(fw, 'forward', p, fx) : run(fw, 'output', p, fx);
  if (first !== 'accept') return 'blocked';
  return run(fw, 'guard', p, fx) === 'accept' ? p.oif : 'caught';
}
module.exports = { load, run, send };
