'use strict';
// Isolated clients. Each has a network of its own: a VLAN on the main network port or on another one, or a whole other port without a
// VLAN. Only the gateway and that one device are on it. The device gets out through its VPN like any client, and can't reach the home
// network or another client. From the home network only its forwarded ports can be reached. The firewall for this is in lib.js.
const { spawn } = require('child_process'), path = require('path'), L = require('./lib');
const { ISO } = L, hex = n => '0x' + n.toString(16);

// The network of a client: room for the gateway and one device. slot is chosen once, so the address stays the same.
function place(c, pool, lan = L.LAN) {
  const base = ip2n(pool.split('/')[0]) + c.slot * 4, tagged = c.vlan > 0;
  return { id: c.id, parent: c.port, vlan: c.vlan, tagged, dev: tagged ? `iso${c.slot}` : c.port, gw: n2ip(base + 1), ip: n2ip(base + 2), net: `${n2ip(base)}/30`, own: c.port !== lan };
}
const ip2n = ip => ip.split('.').reduce((n, x) => n * 256 + Number(x), 0), n2ip = n => [24, 16, 8, 0].map(s => Math.floor(n / 2 ** s) % 256).join('.');
// The VLAN's own number if it is free, so that VLAN 10 is easy to find among the addresses. Otherwise the highest free one.
function freeSlot(vlan, used) { if (!used.includes(vlan)) return vlan; for (let i = 4095; i >= 0; i--) if (!used.includes(i)) return i; throw new Error('There is no room for another isolated client'); }

// Checks the choice of network port for a client. Returns what to store, or null for a client on the home network as usual.
// others: the other clients. ports: what this machine has, or null if that doesn't matter yet, as in a settings file.
function check(b, others, { pool, nets, ports, lan = L.LAN, bad }) {
  const port = b.port === undefined || b.port === null ? '' : b.port, vlan = b.vlan === undefined || b.vlan === '' || b.vlan === null ? 0 : Number(b.vlan);
  if (port === '') return null;
  if (typeof port !== 'string' || !PORT.test(port) || OWN.test(port) || ports && !ports.includes(port)) throw bad('port', 'That network port is not there. Choose another');
  if (!Number.isInteger(vlan) || vlan < 0 || vlan > 4094) throw bad('vlan', 'Enter a VLAN number from 1 to 4094');
  if (port === lan && !vlan) throw bad('vlan', 'The main port needs a VLAN number, to keep this client apart from your home network');
  const twin = others.find(c => c.port === port && (c.vlan || 0) === vlan); if (twin) throw bad(vlan ? 'vlan' : 'port', vlan ? `"${twin.name}" already uses that VLAN. Each isolated client needs its own` : `"${twin.name}" already uses that port without a VLAN`);
  const clash = nets.find(n => L.within(L.parseCidr(pool), L.parseCidr(n)) || L.within(L.parseCidr(n), L.parseCidr(pool))); if (clash) throw bad('port', `The addresses for isolated clients (${pool}) overlap with your network ${clash}. Choose others under Settings, Network`);
  const used = others.filter(c => c.port).map(c => c.slot), slot = Number.isInteger(b.slot) && b.slot >= 0 && b.slot < 4096 && !used.includes(b.slot) ? b.slot : freeSlot(vlan, used);
  return { port, vlan, slot, ip: place({ port, vlan, slot }, pool, lan).ip, mac: '' };
}
// Where their addresses come from: room for 4096 of them.
function checkPool(v, nets, bad) {
  let c = null; try { c = L.parseCidr(L.cleanLanNets([v || ISO.pool])[0]); } catch { /* said below */ }
  if (!c || !/\/18$/.test(c.text)) throw bad('isoNet', 'Enter a private network that ends in /18, such as 10.213.0.0/18');
  for (const n of [...nets, '100.127.0.0/16']) if (L.within(c, L.parseCidr(n)) || L.within(L.parseCidr(n), c)) throw bad('isoNet', `That overlaps with ${n}`);
  return c.text;
}
const PORT = /^[A-Za-z0-9_.-]{1,15}$/, OWN = /^(lo|vpn.*|vtest\d|iso\d+|wgin\d*)$/;

// Which routes each network port may use. The firewall decides too, but when a container is killed Linux removes that first.
function rulesFor(places, nets, pool, lan = L.LAN) {
  const m = `fwmark ${hex(ISO.mark)}/${hex(ISO.mark)}`; if (!places.length) return [];
  return [
    // Connections from the home network to a forwarded port. Only the firewall sets the mark, so without it there are none.
    `5080 ${m} lookup ${ISO.table}`, `5081 ${m} lookup 5161`, `5082 ${m} blackhole`, ...[lan, L.WG.dev].map(d => `5083 iif ${d} to ${pool} blackhole`),
    // From an isolated network there is no way to the home network, to another client or to the gateway's own addresses for tunnels.
    ...places.flatMap(p => [...nets, pool, ISO.inner].map(n => `5084 iif ${p.dev} to ${n} blackhole`)),
    `5085 to ${pool} lookup ${ISO.table}`, `5086 to ${pool} blackhole`,
    ...places.flatMap(p => [`5110 iif ${p.dev} lookup main suppress_prefixlength 0`, `5111 iif ${p.dev} blackhole`])];
}
// A rule the way "ip -j rule show" describes it, in the words that made it.
function ruleText(r) {
  const long = (a, n) => `${a}/${n === undefined ? 32 : n}`, out = [r.priority];
  if (r.fwmark) out.push('fwmark', `${r.fwmark}/${r.fwmask || '0xffffffff'}`);
  if (r.iif) out.push('iif', r.iif); if (r.oif) out.push('oif', r.oif); if (r.src && r.src !== 'all') out.push('from', long(r.src, r.srclen)); if (r.dst && r.dst !== 'all') out.push('to', long(r.dst, r.dstlen));
  if (r.ipproto) out.push('ipproto', r.ipproto); if (r.dport) out.push('dport', r.dport);
  out.push(...(r.action === 'goto' || r.goto ? ['goto', r.goto] : r.table ? ['lookup', r.table] : [r.action])); if (r.suppress_prefixlen !== undefined) out.push('suppress_prefixlength', r.suppress_prefixlen);
  return out.join(' ');
}

// x: { run, quiet, sys, log, lan }
function createIsolated(x) {
  const lan = x.lan || L.LAN; let now = [], child = null, sent = '', closing = false, slow = 1;
  const ours = r => r.priority >= 5080 && r.priority <= 5086 || [5110, 5111].includes(r.priority) && r.iif && r.iif !== lan && r.iif !== L.TEST.dev && (/^iso\d+$/.test(r.iif) || now.some(p => p.dev === r.iif) || stale.has(r.iif));
  const stale = new Set(); // ports that were whole networks until just now
  async function rules(want) { // what is missing goes in before what is left over goes out
    const there = JSON.parse(await x.run('ip', ['-j', 'rule', 'show'])), have = new Set(there.map(ruleText));
    for (const r of want) if (!have.has(r)) await x.run('ip', ['rule', 'add', 'pref', ...r.split(' ')]);
    const keep = new Set(want); for (const r of there) if (ours(r) && !keep.has(ruleText(r))) await x.quiet('ip', ['rule', 'del', 'pref', ...ruleText(r).split(' ')]);
    return want.filter(r => !have.has(r)).map(r => r.split(' ')[0]);
  }
  const links = async () => JSON.parse(await x.quiet('ip', ['-j', '-d', 'link', 'show']) || '[]');
  // Makes the network ports what they should be. Called after the firewall knows the new ones, and before it forgets the old ones.
  async function sync(places, nets, pool) {
    const all = await links(), old = now; for (const p of old) if (!places.some(q => q.dev === p.dev)) stale.add(p.dev);
    now = places; const failed = new Map(), fits = (l, p) => l.link === p.parent && ((l.linkinfo || {}).info_data || {}).id === p.vlan;
    await rules([...new Set([...rulesFor(places, nets, pool, lan), ...(old.length ? rulesFor([...old, ...places], nets, pool, lan) : [])])]);
    for (const l of all) if (/^iso\d+$/.test(l.ifname)) { const p = places.find(q => q.dev === l.ifname); if (!p || !fits(l, p)) await x.quiet('ip', ['link', 'del', l.ifname]); else p.there = true; }
    for (const d of stale) if (!/^iso\d+$/.test(d)) await x.quiet('ip', ['addr', 'flush', 'dev', d]);
    if (places.length) x.sys.markPath(lan, true); // or Linux takes connections to a forwarded port for forged, because without the mark there is no way back
    for (const p of places) try {
      if (!all.some(l => l.ifname === p.parent)) throw new Error(`There is no network port ${p.parent}`);
      if (p.own) { await clear(p.parent, p.tagged ? '' : p.gw); await x.run('ip', ['link', 'set', p.parent, 'up']); }
      if (p.tagged && !p.there) await x.run('ip', ['link', 'add', 'link', p.parent, 'name', p.dev, 'type', 'vlan', 'id', String(p.vlan)]);
      x.sys.markPath(p.dev); await x.run('ip', ['addr', 'replace', `${p.gw}/30`, 'dev', p.dev, 'noprefixroute']); await x.run('ip', ['link', 'set', p.dev, 'up']);
      await x.run('ip', ['route', 'replace', p.net, 'dev', p.dev, 'table', String(ISO.table)]);
    } catch (e) { failed.set(p.id, /vlan|not supported|Unknown device type/i.test(e.message) && p.tagged && !/^There is/.test(e.message) ? NO_VLAN : e.message); }
    if (places.length) await x.run('ip', ['route', 'replace', nets[0], 'dev', lan, 'table', String(ISO.table)]);
    for (const r of JSON.parse(await x.quiet('ip', ['-j', '-4', 'route', 'show', 'table', String(ISO.table)]) || '[]')) if (!places.length || r.dst !== nets[0] && !places.some(p => p.net === r.dst)) await x.quiet('ip', ['route', 'del', r.dst, 'table', String(ISO.table)]);
    await rules(rulesFor(places, nets, pool, lan)); stale.clear(); tell(places.filter(p => !failed.has(p.id))); return failed;
  }
  // Another port is only for isolated clients, so an address that the system gave it goes away.
  async function clear(dev, keep) {
    for (const a of (JSON.parse(await x.quiet('ip', ['-j', '-4', 'addr', 'show', 'dev', dev]) || '[]')[0] || {}).addr_info || []) if (a.local !== keep) await x.quiet('ip', ['addr', 'del', `${a.local}/${a.prefixlen}`, 'dev', dev]);
    await x.quiet('ip', ['-4', 'route', 'flush', 'table', 'main', 'dev', dev]);
  }
  const check = (nets, pool) => rules(rulesFor(now, nets, pool, lan)); // puts back what is missing, and says which
  function tell(places) {
    const line = JSON.stringify(places.map(({ dev, ip, gw }) => ({ dev, ip, gw }))); if (line === sent && child || !places.length && !child) { sent = line; return; }
    sent = line; if (!places.length) { child.kill(); child = null; return; } if (!child) start(); else child.stdin.write(line + '\n');
  }
  function start() {
    if (x.sys.noDhcp) return; const c = child = spawn('python3', ['-I', path.join(__dirname, 'dhcp.py')], { stdio: ['pipe', 'pipe', 'inherit'] }), at = Date.now();
    c.stdin.on('error', () => {}); c.stdout.on('data', b => x.log(`Addresses for isolated clients: ${String(b).trim()}`)); c.stdin.write(sent + '\n');
    const end = () => { if (child !== c) return; child = null; if (closing) return; slow = Date.now() - at > 60e3 ? 1 : Math.min(60, slow * 2); setTimeout(() => { if (!child && !closing && sent && sent !== '[]') start(); }, slow * 1000).unref(); };
    c.on('error', end); c.on('exit', end);
  }
  return { sync, check, stop: () => { closing = true; if (child) child.kill(); } };
}
const NO_VLAN = 'VLANs don\'t work here. On a Proxmox host, run: modprobe 8021q';
module.exports = { createIsolated, place, check, checkPool, OWN, freeSlot, rulesFor, ruleText, NO_VLAN };
