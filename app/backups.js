'use strict';
// Keeps the newest sets of settings, one file each, so that a change can be undone. A set holds the settings as they were right after a change.
const fs = require('fs'), path = require('path');
const LISTS = [['profiles', 'VPN'], ['groups', 'Group'], ['clients', 'Client'], ['logins', 'Saved login'], ['speedSources', 'Speed test provider'], ['alerts', 'Alert']];
const NAMES = { forwards: 'Forwarded ports', lanNets: 'Local networks', isoNet: 'Addresses for isolated clients', dns: 'DNS server', blocklists: 'Blocklists', bootstrapDns: 'DNS servers for VPN addresses', homeIp: 'Home public IP', autoApprove: 'Automatic approval', socks: 'SOCKS5 proxy', http: 'HTTP proxy', pac: 'Automatic proxy setup', wg: 'WireGuard for devices', wgKey: 'WireGuard for devices', order: 'How the VPN is chosen', spare: 'Hot spare', by: 'How the VPN is chosen', use: 'VPNs of the default', maxVpns: 'Most VPNs at once',
  speed: 'Speed tests', leakEvery: 'Leak checks', leakWatch: 'Leak watch', failback: 'Going back up the list', stats: 'What statistics keep', timezone: 'Time zone', updates: 'Updates', ping: 'Ping tests', signOn: 'Single sign-on' };
// Not settings, or not something to go back to. enabled is the switch for all VPNs: undoing a change never opens or closes every tunnel.
const SKIP = ['managers', 'webOut', 'enabled'], NOTED = { profiles: ['changed'], clients: ['lastMac'] };

const without = (o, keys) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
function clean(cfg) { // a copy of what belongs in a set
  const o = JSON.parse(JSON.stringify(without(cfg, SKIP)));
  if (!o.timezone) delete o.timezone; // not known yet: the page offers the browser's
  for (const [k, keys] of Object.entries(NOTED)) o[k] = (o[k] || []).map(x => without(x, keys));
  return o;
}
// The same text for the same settings, whatever order they were written in. A value that is blank counts as missing.
const print = v => JSON.stringify(v, (_, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).filter(k => x[k] !== '').sort().map(k => [k, x[k]])) : x);
const same = (a, b) => print(a) === print(b);

// What is different in b, in words. Names only, never keys or passwords.
function diff(a, b) {
  const out = [];
  for (const [key, what] of LISTS) {
    const old = a[key] || [], now = b[key] || [], view = x => x.login ? without(x, ['user', 'pass']) : x; // a VPN's copy of a saved login
    for (const x of now) {
      const was = old.find(y => y.id === x.id), is = t => out.push(`${what} "${x.name}" ${t}`); if (!was) { is('added'); continue; }
      const [p, q] = [view(was), view(x)]; if (same(p, q)) continue;
      const on = y => y.enabled !== false;
      if (on(p) !== on(q)) is(`switched ${on(q) ? 'on' : 'off'}`);
      if (p.name !== q.name) out.push(`${what} "${p.name}" renamed to "${q.name}"`);
      if (!same(without(p, ['enabled', 'name']), without(q, ['enabled', 'name']))) is('changed');
    }
    for (const x of old) if (!now.some(y => y.id === x.id)) out.push(`${what} "${x.name}" deleted`);
    const both = (l, m) => l.filter(x => m.some(y => y.id === x.id)).map(x => x.id); if (key === 'profiles' && !same(both(old, now), both(now, old))) out.push('Order of the VPNs');
  }
  // One that is only in b came with an update of the gateway, and one that is not known (signOn) can't be compared.
  for (const k of Object.keys(b)) if (!LISTS.some(l => l[0] === k) && k in a && !same(a[k], b[k])) { const t = NAMES[k] || 'Other settings'; if (!out.includes(t)) out.push(t); }
  return out;
}

// hide and show encrypt and decrypt the secrets in settings. Changes that follow each other within "fold" ms become one set.
function createBackups(dir, { write, hide, show, log, keep = 30, fold = 10000 }) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = s => path.join(dir, `${s.id}.json`), sets = []; // newest first. gateway is missing if the set can't be read
  for (const f of fs.readdirSync(dir)) {
    const id = Number((/^(\d+)\.json$/.exec(f) || [])[1]); if (!id) continue;
    try { const s = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')), o = { id, t: Number(s.t), kind: String(s.kind), what: s.what.map(String) }; sets.push(o); o.gateway = show(s.gateway); } catch { if (!sets.some(s => s.id === id)) sets.push({ id, t: id, kind: 'change', what: [] }); }
  }
  sets.sort((a, b) => b.id - a.id);
  const store = s => write(file(s), JSON.stringify({ t: s.t, kind: s.kind, what: s.what, gateway: hide(s.gateway) }, null, 1));
  const drop = s => { sets.splice(sets.indexOf(s), 1); fs.rmSync(file(s), { force: true }); };
  const trying = fn => (...a) => { try { fn(...a); } catch (e) { log(`The settings are saved, but no backup of them: ${e.message}`); } }; // such as a full disk
  return {
    // kind: first, change, before (what a rollback replaced), rollback or import.
    note: trying((cfg, kind = 'change') => {
      const gateway = clean(cfg), last = sets[0]; if (kind !== 'import' && last && last.gateway && same(last.gateway, gateway)) return; // an import's single sign-on settings are still to come
      const now = Date.now(), add = kind === 'change' && last && last.kind === 'change' && last.gateway && now - last.t >= 0 && now - last.t < fold ? last : null, prior = add ? sets[1] : last;
      if (add && prior && prior.gateway && same(prior.gateway, gateway)) return drop(add); // changed and straight back
      const s = add || { id: Math.max(now, last ? last.id + 1 : 0), kind };
      Object.assign(s, { t: now, gateway, what: prior && prior.gateway ? diff(prior.gateway, gateway) : [] }); store(s); if (!add) sets.unshift(s);
      while (sets.length > keep) drop(sets.at(-1));
    }),
    // The web service reports the single sign-on settings a moment after the rest. They belong to the newest set.
    signOn: trying(signOn => { const s = sets[0]; if (!s || !s.gateway || 'signOn' in s.gateway && same(s.gateway.signOn, signOn)) return; s.gateway.signOn = JSON.parse(JSON.stringify(signOn)); store(s); }),
    list(cfg) {
      const now = clean(cfg), n = (s, k) => s.gateway ? (s.gateway[k] || []).length : 0;
      return sets.map(s => ({ id: s.id, t: s.t, kind: s.kind, what: s.what, readable: !!s.gateway, vpns: n(s, 'profiles'), clients: n(s, 'clients'), changes: s.gateway ? diff(now, s.gateway) : [] }));
    },
    get(id) {
      const s = sets.find(x => x.id === id); if (!s) throw new Error('That set is no longer there. Only the newest are kept');
      if (!s.gateway) throw new Error('This set can\'t be read, because the key file was replaced since then'); return { t: s.t, gateway: structuredClone(s.gateway) };
    },
    empty: () => !sets.length,
  };
}
module.exports = { createBackups, clean, diff, same };
