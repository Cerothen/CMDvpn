'use strict';
// VPN groups and what a client is bound to. Only rules and choices, without side effects, so they can be tested.
// A group: { id, name, vpns: [VPN ids, in order], order: 'mine', 'best' or 'pool', by: 'speed', 'ping' or 'both', spare, many, sites }.
// A pool uses several VPNs at once: the first "many" in the list that work. Each connection goes through one of them. sites: all connections of a
// client to the same website go through the same one, because many websites sign out someone whose address changes.
// A client's via: '' for the default, 'g:<group>' or 'v:<VPN>'. The same text names the lane that it uses.
const net = require('net'), crypto = require('crypto');
const BY = ['speed', 'ping', 'both'];

function check(b, { profiles, groups, old, bad, str }) { // returns it clean. What is left out stays as it is
  const was = { name: '', vpns: [], order: 'mine', by: 'speed', spare: false, many: 2, sites: true, ...old }, name = b.name === undefined ? was.name : str(b.name, 60, 'name');
  if (!name) throw bad('name', 'Give the group a name');
  if (groups.some(g => g !== old && g.name.toLowerCase() === name.toLowerCase())) throw bad('name', 'Another group already has that name');
  const vpns = b.vpns === undefined ? was.vpns : b.vpns; if (!Array.isArray(vpns) || vpns.some(id => !profiles.some(p => p.id === id))) throw bad('vpns', 'Choose VPNs from the list');
  const order = b.order === undefined ? was.order : b.order, by = b.by === undefined ? was.by : b.by; if (!['mine', 'best', 'pool'].includes(order)) throw bad('order', 'Choose one of the options'); if (!BY.includes(by)) throw bad('by', 'Choose one of the options');
  const many = b.many === undefined ? was.many : b.many; if (!Number.isInteger(many) || many < 2 || many > 1e6) throw bad('many', 'Use at least 2 VPNs at once');
  return { name, vpns: [...new Set(vpns)], order, by, spare: b.spare === undefined ? was.spare : b.spare === true, many, sites: b.sites === undefined ? was.sites : b.sites !== false };
}
function checkVia(v, { profiles, groups, bad }) {
  if (v === undefined || v === '' || v === null) return ''; const [, kind, id] = /^([gv]):(\w{1,40})$/.exec(v) || [];
  if (!kind || !(kind === 'g' ? groups : profiles).some(x => x.id === id)) throw bad('via', 'Choose a group or a VPN from the list'); return v;
}
// The VPNs a lane may use, in the order of the list.
function members(via, profiles, groups) {
  const id = via.slice(2); if (via[0] === 'v') return profiles.filter(p => p.id === id);
  const g = groups.find(x => x.id === id); return g ? g.vpns.map(v => profiles.find(p => p.id === v)).filter(Boolean) : [];
}
// Best first. list: [{ p, speed, ping, worth, failing }], with speed on any scale that is the same for all of them, ping in milliseconds, and 0
// for what is not known. worth is from 0 to 1, less for a VPN that drops. Each score compares a VPN with the best of the list, so that
// "30% better" means the same for speed, for ping and for both. One that hasn't been measured comes after those that have.
function rank(list, by) {
  const fast = Math.max(0, ...list.map(x => x.speed)), near = Math.min(Infinity, ...list.filter(x => x.ping > 0).map(x => x.ping));
  const of = x => { const s = fast ? x.speed / fast : 0, n = x.ping > 0 ? near / x.ping : 0; return by === 'speed' ? s : by === 'ping' ? n : Math.sqrt(s * n); };
  return list.map(x => ({ ...x, score: of(x) * x.worth })).sort((a, b) => a.failing - b.failing || b.score - a.score); // equal ones stay in the order of the list
}
// ---- pools: which VPN a connection goes through
// How much each VPN gets, from its measured speed: 1 for the fastest, and never less than a tenth of that. One that wasn't measured counts as average.
function weigh(speeds) { // [[id, speed or 0]]
  const known = speeds.map(x => x[1]).filter(n => n > 0), top = Math.max(0, ...known), mean = known.length ? known.reduce((a, b) => a + b, 0) / known.length / top : 1;
  return new Map(speeds.map(([id, n]) => [id, n > 0 ? Math.max(0.1, n / top) : mean]));
}
// The one for this key, out of [{ id, w }]. The same key always gets the same one, and when a VPN comes or goes only the keys it gains or had
// move (weighted rendezvous hashing).
const draw = text => (crypto.createHash('sha1').update(text).digest().readUIntBE(0, 6) + 1) / (2 ** 48 + 1);
function pick(list, key) { let best = null, least = Infinity; for (const x of list) { const n = -Math.log(draw(`${key}|${x.id}`)) / x.w; if (n < least) { least = n; best = x; } } return best; }
const SLOTS = 256; // the firewall puts each connection in one of these, and each belongs to a VPN
const slots = list => Array.from({ length: SLOTS }, (_, i) => pick(list, `slot ${i}`).id);
// "a.b.example.co.uk" to "example.co.uk". Not perfect for every country, but close. Of an address, its neighbours count as the same website.
const siteOf = host => { if (net.isIPv4(host)) return host.split('.').slice(0, 3).join('.'); const p = host.toLowerCase().replace(/\.$/, '').split('.'); return p.slice(p.length > 2 && p.at(-1).length === 2 && p.at(-2).length <= 3 ? -3 : -2).join('.'); };
module.exports = { BY, SLOTS, check, checkVia, members, rank, weigh, pick, slots, siteOf };
