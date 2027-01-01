'use strict';
// VPN groups and what a client is bound to. Only rules and choices, without side effects, so they can be tested.
// A group: { id, name, vpns: [VPN ids, in order], order: 'mine' or 'best', by: 'speed', 'ping' or 'both', spare }.
// A client's via: '' for the default, 'g:<group>' or 'v:<VPN>'. The same text names the lane that it uses.
const BY = ['speed', 'ping', 'both'];

function check(b, { profiles, groups, old, bad, str }) { // returns it clean. What is left out stays as it is
  const was = old || { name: '', vpns: [], order: 'mine', by: 'speed', spare: false }, name = b.name === undefined ? was.name : str(b.name, 60, 'name');
  if (!name) throw bad('name', 'Give the group a name');
  if (groups.some(g => g !== old && g.name.toLowerCase() === name.toLowerCase())) throw bad('name', 'Another group already has that name');
  const vpns = b.vpns === undefined ? was.vpns : b.vpns; if (!Array.isArray(vpns) || vpns.some(id => !profiles.some(p => p.id === id))) throw bad('vpns', 'Choose VPNs from the list');
  const order = b.order === undefined ? was.order : b.order, by = b.by === undefined ? was.by : b.by; if (!['mine', 'best'].includes(order)) throw bad('order', 'Choose one of the options'); if (!BY.includes(by)) throw bad('by', 'Choose one of the options');
  return { name, vpns: [...new Set(vpns)], order, by, spare: b.spare === undefined ? was.spare : b.spare === true };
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
module.exports = { BY, check, checkVia, members, rank };
