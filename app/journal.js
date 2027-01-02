'use strict';
// What happened, for the web page. Two kinds of file, one of each a day, with an entry on each line:
//   activity: what the gateway did and why, in sentences. Kept for months.
//   log: the technical log of every service, for finding faults. Kept for days.
// Used by the controller only. The other services leave their lines in files (see say.js), which this reads, so they need no way in here.
const fs = require('fs'), path = require('path'), { dayOf } = require('./stats');
const LEVELS = ['debug', 'info', 'warn', 'error'], KINDS = ['vpn', 'spare', 'clients', 'settings', 'checks', 'system'], SERVICES = ['web', 'socks', 'ovpn', 'dns', 'names', 'updater'];
const MOST = { activity: 4e6, net: 6e6, other: 15e5 }; // bytes a day, so that nothing that goes wrong over and over fills the disk

function createJournal(dir, { keep, root, nameOf = () => '', now = Date.now }) { // keep: days of each. root: where the services' files are. nameOf: what a tunnel is called
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = (kind, day) => path.join(dir, `${kind}-${day}.jsonl`), days = kind => fs.readdirSync(dir).map(f => (new RegExp(`^${kind}-(\\d{4}-\\d\\d-\\d\\d)\\.jsonl$`).exec(f) || [])[1]).filter(Boolean).sort().reverse();
  const parse = text => text.split('\n').flatMap(l => { try { return l ? [JSON.parse(l)] : []; } catch { return []; } }); // a line may be cut off by a power cut
  const read = (kind, day) => { try { return parse(fs.readFileSync(file(kind, day), 'utf8')); } catch { return []; } };
  let day = dayOf(now()), used = {}, newest = 0, before = null; const last = {}; // last: of each service, when its newest line is from. before: the controller's last line
  for (const d of days('log').slice(0, 2)) for (const e of read('log', d)) { const n = JSON.stringify(e).length + 1; if (d === day) used[e.s] = (used[e.s] || 0) + n; last[e.s] = Math.max(last[e.s] || 0, e.t); if (e.s === 'net' && !(before && before.t > e.t)) before = e; }
  try { used.activity = fs.statSync(file('activity', day)).size; } catch { /* none today */ }
  const ended = !before || before.m === 'Stopping'; // whether the controller stopped properly the last time

  function prune() { const k = keep(); for (const kind of ['activity', 'log']) { const d = new Date(now()); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - k[kind] + 1); const first = dayOf(d); for (const x of days(kind)) if (x < first) fs.rmSync(file(kind, x), { force: true }); } }
  function append(kind, who, e, most) { // whether there was room
    const d = dayOf(now()); if (d !== day) { day = d; used = {}; prune(); }
    const s = JSON.stringify(e) + '\n', n = (used[who] || 0) + Buffer.byteLength(s); if (n > most) return false;
    try { fs.appendFileSync(file(kind, day), s, { mode: 0o600 }); used[who] = n; } catch { /* a full disk must not stop the gateway */ } return true;
  }
  function log(s, l, m, t = now()) {
    const most = s === 'net' ? MOST.net : MOST.other, e = { t, s, l, m: String(m).slice(0, 4000) };
    append('log', s, e, l === 'debug' ? most / 2 : most); // details go first when a day gets too long
  }

  // ---- the other services' files. They write them, so nothing in there is taken for granted
  const at = new Map(), { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = fs.constants;
  function rest(f, was) { // what is new in this file: { ino, pos, text }, or null without one. was: what was read of it before
    let fd; try { fd = fs.openSync(f, O_RDONLY | O_NOFOLLOW | O_NONBLOCK); } catch { return null; }
    try {
      const i = fs.fstatSync(fd); if (!i.isFile()) return null; const pos = was && was.ino === i.ino && was.pos <= i.size ? was.pos : 0; if (pos === i.size) return { ino: i.ino, pos, text: '' }; const b = Buffer.alloc(Math.min(i.size - pos, 4e5)), n = fs.readSync(fd, b, 0, b.length, pos), end = b.subarray(0, n).lastIndexOf(10) + 1;
      return { ino: i.ino, pos: pos + (end || (n === 4e5 ? n : 0)), text: b.toString('utf8', 0, end) };
    } catch { return null; } finally { fs.closeSync(fd); }
  }
  function collect() {
    for (const s of SERVICES) {
      const f = path.join(root, s, 'log'), was = at.get(s), r = rest(f, was); if (!r) continue;
      const old = !was || was.ino !== r.ino ? rest(f + '.old', was) : null; at.set(s, { ino: r.ino, pos: r.pos });
      for (const e of parse((old && (!was || old.ino === was.ino) ? old.text : '') + r.text)) {
        if (!e || typeof e.m !== 'string' || !(e.t > 0) || !was && e.t <= (last[s] || 0)) continue; const t = Math.min(e.t, now()); // the last: read before the controller started again
        const vpn = typeof e.id === 'string' && nameOf(e.id); log(s, LEVELS.includes(e.l) ? e.l : 'info', (vpn ? `"${vpn}": ` : '') + e.m.slice(0, 2000).replace(/[\0-\x08\x0b-\x1f\x7f]/g, ' '), t);
      }
    }
  }

  prune();
  return {
    ended, log, collect, prune,
    // e: { kind, m, level?, why?: sentences, list?: what was chosen from }. Each gets a time of its own, which it is known by.
    add(e) { newest = Math.max(now(), newest + 1); const x = { t: newest, ...e }; append('activity', 'activity', x, MOST.activity); return x; },
    recent(n) { const out = []; for (const d of days('activity')) { out.push(...read('activity', d).reverse()); if (out.length >= n) break; } out.sort((a, b) => b.t - a.t); newest = out.length ? out[0].t : 0; return out.slice(0, n); },
    activity({ from = 0, bad = false, most = 2000 }) { // newest first
      const out = []; for (const d of days('activity')) { if (out.length > most || d < dayOf(from)) break; for (const e of read('activity', d).reverse()) if (e.t >= from && (!bad || e.level)) out.push(e); }
      return { list: out.sort((a, b) => b.t - a.t).slice(0, most), more: out.length > most };
    },
    one(t) { return read('activity', dayOf(t)).filter(e => e.t === t); },
    lines({ from = 0, to = Infinity, service = '', level = 'info', text = '', most = 2000 }) { // the newest that fit, oldest first
      collect(); const out = [], low = LEVELS.indexOf(level), want = text.toLowerCase();
      for (const d of days('log')) { if (out.length > most || d < dayOf(from)) break; out.push(...read('log', d).filter(e => e.t >= from && e.t <= to && (!service || e.s === service) && LEVELS.indexOf(e.l) >= low && (!want || e.m.toLowerCase().includes(want))).reverse().sort((a, b) => b.t - a.t)); }
      return { list: out.slice(0, most).reverse(), more: out.length > most };
    },
    clear(kind) { for (const d of days(kind)) fs.rmSync(file(kind, d), { force: true }); if (kind === 'activity') used.activity = 0; else used = { activity: used.activity }; },
  };
}
module.exports = { createJournal, LEVELS, KINDS, SERVICES };
