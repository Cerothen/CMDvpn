'use strict';
// Statistics by day, kept in one small file a day, so only today's is ever rewritten. Hostnames are in files of their own, because
// they are kept for a shorter time. Used by the controller only.
const fs = require('fs'), path = require('path');
const two = n => String(n).padStart(2, '0'), HOUR = 3600e3;
const dayOf = t => { const d = new Date(t); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
const daysBack = (n, t = Date.now()) => { const out = []; for (let i = n - 1; i >= 0; i--) { const d = new Date(t); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - i); out.push(dayOf(d)); } return out; };
// The next time the clock shows this, such as "04:30".
function nextAt(clock, now = Date.now()) { const [h, m] = clock.split(':').map(Number), d = new Date(now); d.setHours(h, m, 0, 0); if (d <= now) { d.setDate(d.getDate() + 1); d.setHours(h, m, 0, 0); } return d.getTime(); }
const SPELL = 5 * 60e3, HOSTS = 1000; // a client silent for this long starts a new line; most hostnames kept per client and day

// How long these took together. With several VPNs at once they overlap, and time only counts once.
function lasted(spells) { let ms = 0, end = 0; for (const p of [...spells].sort((a, b) => a.from - b.from)) { ms += Math.max(0, p.to - Math.max(p.from, end)); end = Math.max(end, p.to); } return ms; }

function createStats(dir, { write, keep, now = Date.now }) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = (kind, day) => path.join(dir, `${kind}-${day}.json`), SESSIONS = path.join(dir, 'sessions.json');
  const read = (f, d) => { try { return { ...d, ...JSON.parse(fs.readFileSync(f, 'utf8')) }; } catch { return d; } };
  const blank = () => ({ on: 0, down: 0, off: 0, watch: 0, bad: 0, hours: Array(24).fill(0), vpn: {}, clients: {} });
  let day = dayOf(now()), today = read(file('day', day), blank()), names = read(file('names', day), { clients: {} }), sessions = read(SESSIONS, { list: [] }).list;
  const dirty = { day: false, names: false, sessions: false }; let open = null, quiet = 4;

  function save() {
    if (open) { open.to = now(); dirty.sessions = true; }
    if (dirty.day) write(file('day', day), JSON.stringify(today));
    if (dirty.names) { for (const c of Object.values(names.clients)) trim(c); write(file('names', day), JSON.stringify(names)); }
    if (dirty.sessions) write(SESSIONS, JSON.stringify({ list: sessions }));
    dirty.day = dirty.names = dirty.sessions = false;
  }
  function trim(c) { const l = Object.entries(c); if (l.length <= HOSTS) return; l.sort((a, b) => b[1][0] - a[1][0] || b[1][1] - a[1][1]); for (const [k] of l.slice(HOSTS * 0.8)) delete c[k]; }
  function prune() {
    const k = keep(), first = { day: daysBack(k.days, now())[0], names: daysBack(k.names, now())[0] };
    for (const f of fs.readdirSync(dir)) { const m = /^(day|names)-(\d{4}-\d\d-\d\d)\.json$/.exec(f); if (m && m[2] < first[m[1]]) fs.rmSync(path.join(dir, f), { force: true }); }
  }
  // Every change goes through here, so a new day starts by itself.
  function turn() { const d = dayOf(now()); if (d === day) return; save(); day = d; today = read(file('day', day), blank()); names = read(file('names', day), { clients: {} }); prune(); findQuiet().catch(() => {}); }
  const touch = () => { turn(); dirty.day = true; };
  const vpn = (id, name) => { const v = today.vpn[id] ||= { name: '', rx: 0, tx: 0, ms: 0, connects: 0, drops: 0, fails: 0, peak: 0 }; if (name) v.name = name; return v; };

  const load = async (kind, d) => d === day ? (kind === 'day' ? today : names) : fs.promises.readFile(file(kind, d), 'utf8').then(JSON.parse).catch(() => null);
  async function range(kind, n) { const out = []; for (const d of daysBack(n, now())) { const x = await load(kind, d); out.push([d, x]); } return out; }
  // The hour in which clients used the least over two weeks. 4 o'clock until there are three days to go by, and whenever it is a tie.
  async function findQuiet() {
    const sum = Array(24).fill(0); let n = 0;
    for (const [d, x] of await range('day', 15)) if (x && d !== day && x.hours.some(Boolean)) { n++; x.hours.forEach((b, h) => { sum[h] += b; }); }
    quiet = n < 3 ? 4 : [...sum.keys()].sort((a, b) => sum[a] - sum[b] || Math.abs(a - 4) - Math.abs(b - 4))[0]; return quiet;
  }

  const total = (x, kind, id) => { const o = x[kind][id]; return !o ? 0 : kind === 'vpn' ? o.rx + o.tx : o.up + o.down; };
  const api = {
    vpnAdd(id, k, n, name) { touch(); vpn(id, name)[k] += n; },
    peak(id, bps, name) { touch(); const v = vpn(id, name); v.peak = Math.max(v.peak, Math.round(bps)); },
    // state: 'on', 'down' or 'off'. While on, the time also counts for that VPN.
    time(state, ms, id, name) { touch(); today[state] += ms; if (state === 'on' && id) vpn(id, name).ms += ms; },
    watched(ok) { touch(); today.watch++; if (!ok) today.bad++; },
    // One look at that time was judged a false alarm (-1), or is a problem after all (1).
    rejudge(t, n) { turn(); const d = dayOf(t), f = file('day', d), x = d === day ? today : fs.existsSync(f) && read(f, blank()); if (!x) return; x.bad = Math.min(x.watch, Math.max(0, x.bad + n)); if (d === day) dirty.day = true; else write(f, JSON.stringify(x)); },
    client(id, k, n, vpnId, several) { // k: 'up' or 'down'. vpnId: the VPN that carried it. several: one of those it uses at the same time
      touch(); const t = now(), h = new Date(t).getHours(), c = today.clients[id] ||= { up: 0, down: 0, hours: Array(24).fill(0), vpn: {}, spells: [] };
      c[k] += n; c.hours[h] += n; today.hours[h] += n; if (!vpnId) return;
      const v = c.vpn[vpnId] ||= { up: 0, down: 0 }; v[k] += n;
      let s = several && c.spells.findLast(x => x.vpn === vpnId) || c.spells.at(-1); if (!s || s.vpn !== vpnId || t - s.to > SPELL) { s = { vpn: vpnId, from: t, to: t, up: 0, down: 0 }; c.spells.push(s); if (c.spells.length > 300) c.spells.shift(); }
      s.to = t; s[k] += n;
    },
    // What a VPN ('vpn') or client ('clients') moved since this time, by whole days.
    sum(kind, id, from) { turn(); let n = 0; const first = dayOf(from); for (const f of fs.readdirSync(dir)) { const m = /^day-(.*)\.json$/.exec(f); if (m && m[1] >= first && m[1] < day) n += total(read(path.join(dir, f), blank()), kind, id); } return n + total(today, kind, id); },
    using(id) { const c = today.clients[id], s = c && c.spells.at(-1); return s ? s.vpn : ''; },
    host(id, name) { turn(); dirty.names = true; const c = names.clients[id] ||= {}, h = c[name] ||= [0, 0]; h[0]++; h[1] = now(); if (Object.keys(c).length > HOSTS * 2) trim(c); },
    session(o) { api.sessionEnd('switched'); open = { ...o, from: now(), to: now(), end: '' }; sessions.unshift(open); sessions.length = Math.min(sessions.length, 2000); dirty.sessions = true; },
    sessionIp(ip, country) { if (open) { open.ip = ip; open.country = country || open.country; dirty.sessions = true; } },
    sessionEnd(end) { if (!open) return; open.to = now(); open.end = end; open = null; dirty.sessions = true; },
    since: n => new Date(`${daysBack(n, now())[0]}T00:00:00`).getTime(), // when the first of these days began
    save, prune, findQuiet, quietClock: () => `${two(quiet)}:00`,

    async overview(n) {
      const days = [], hours = Array(24).fill(0), vpns = {}, clients = {}; let watch = 0, bad = 0;
      for (const [d, x] of await range('day', n)) {
        const o = { day: d, on: 0, down: 0, off: 0, vpn: {}, clients: {} }; days.push(o); if (!x) continue;
        for (const k of ['on', 'down', 'off']) o[k] = x[k]; watch += x.watch; bad += x.bad; x.hours.forEach((b, h) => { hours[h] += b; });
        for (const [id, v] of Object.entries(x.vpn)) {
          const s = vpns[id] ||= { id, name: '', rx: 0, tx: 0, ms: 0, connects: 0, drops: 0, fails: 0, peak: 0 }; s.name = v.name || s.name;
          for (const k of ['rx', 'tx', 'ms', 'connects', 'drops', 'fails']) s[k] += v[k]; s.peak = Math.max(s.peak, v.peak); o.vpn[id] = v.rx + v.tx;
        }
        for (const [id, c] of Object.entries(x.clients)) {
          const s = clients[id] ||= { id, up: 0, down: 0, ms: 0, vpn: {}, hosts: 0 }; s.up += c.up; s.down += c.down; o.clients[id] = c.up + c.down;
          s.ms += lasted(c.spells); for (const [v, b] of Object.entries(c.vpn)) s.vpn[v] = (s.vpn[v] || 0) + b.up + b.down;
        }
      }
      const seen = {}; for (const [, x] of await range('names', Math.min(n, keep().names))) for (const [id, c] of Object.entries(x ? x.clients : {})) { const set = seen[id] ||= new Set(); for (const h of Object.keys(c)) set.add(h); }
      for (const id of Object.keys(seen)) if (clients[id]) clients[id].hosts = seen[id].size;
      const from = api.since(n);
      return { days, hours, vpns: Object.values(vpns), clients: Object.values(clients), watch, bad, sessions: sessions.filter(s => s.to >= from).slice(0, 300) };
    },
    async client1(id, n) {
      const days = [], hours = Array(24).fill(0), vpn = {}, spells = [];
      for (const [d, x] of await range('day', n)) { const c = x && x.clients[id]; days.push({ day: d, up: c ? c.up : 0, down: c ? c.down : 0 }); if (!c) continue; c.hours.forEach((b, h) => { hours[h] += b; });
        for (const [v, b] of Object.entries(c.vpn)) { const s = vpn[v] ||= { id: v, name: '', up: 0, down: 0 }; s.up += b.up; s.down += b.down; s.name = (x.vpn[v] || {}).name || s.name; }
        for (const s of c.spells) spells.push({ ...s, name: (x.vpn[s.vpn] || {}).name || '' }); }
      return { days, hours, vpns: Object.values(vpn), spells: spells.reverse().slice(0, 300) };
    },
    async vpn1(id, n) {
      const days = []; for (const [d, x] of await range('day', n)) { const v = x && x.vpn[id]; days.push({ day: d, rx: v ? v.rx : 0, tx: v ? v.tx : 0, ms: v ? v.ms : 0 }); }
      return { days, sessions: sessions.filter(s => s.vpn === id).slice(0, 200) };
    },
    async hosts(n, id) { // how often each name was looked up, by whom, and when last
      const sum = new Map(); let lookups = 0;
      for (const [, x] of await range('names', Math.min(n, keep().names))) for (const [cid, c] of Object.entries(x ? x.clients : {})) if (!id || cid === id) for (const [name, [k, last]] of Object.entries(c)) {
        const s = sum.get(name) || { name, n: 0, last: 0, by: {} }; sum.set(name, s); s.n += k; s.last = Math.max(s.last, last); s.by[cid] = (s.by[cid] || 0) + k; lookups += k; }
      return { total: sum.size, lookups, list: [...sum.values()].sort((a, b) => b.n - a.n).slice(0, 1000) };
    },
    // Deleting a client also deletes what it did. onlyNames: just its hostnames.
    forget(id, onlyNames) {
      save(); for (const f of fs.readdirSync(dir)) if (onlyNames ? f.startsWith('names-') : /^(day|names)-/.test(f)) { const p = path.join(dir, f), x = read(p, {}); if (x.clients && x.clients[id]) { delete x.clients[id]; write(p, JSON.stringify(x)); } }
      if (!onlyNames) delete today.clients[id]; delete names.clients[id];
    },
    clear(what) {
      for (const f of fs.readdirSync(dir)) if (what === 'names' ? f.startsWith('names-') : /^(day|names|sessions)/.test(f)) fs.rmSync(path.join(dir, f), { force: true });
      names = { clients: {} }; dirty.names = false; if (what === 'names') return;
      today = blank(); dirty.day = false; sessions = open ? [open] : []; quiet = 4;
    },
  };
  prune(); return api;
}
module.exports = { createStats, nextAt, dayOf, HOUR };
