'use strict';
// Controller: owns the tunnel, routes, firewall and saved VPNs. It has no network listener of its own;
// the web service talks to it over a Unix socket. Runs as vpngw-net with CAP_NET_ADMIN, and CAP_NET_BIND_SERVICE for dhcp.py.
const http = require('http'), fs = require('fs'), path = require('path'), net = require('net'), crypto = require('crypto');
const L = require('./lib'), access = require('./access'), limits = require('./limits'), checks = require('./checks'), alerts = require('./alerts'), isolated = require('./isolated'), { hashLogin } = require('./socks'), { siteOf } = require('./pac'), { createStats, nextAt } = require('./stats'), { vault } = require('./vault'), speedSites = require('./speed'), lookupsOf = require('./lookups'), { createBackups, same: sameAs, clean: cleanCfg, diff } = require('./backups'), updating = require('./schedule'), G = require('./groups'), { createLanes } = require('./lanes'), reach = require('./reach'), { createJournal, LEVELS, SERVICES } = require('./journal'), wgin = require('./wgin'), { TEST, LANE, WG } = L;
const MOCK = process.env.VPNGW_MOCK === '1', sys = MOCK ? require('../test/mock') : require('./real');
const DIR = process.env.VPNGW_DIR || '/etc/vpngw', RUN = process.env.VPNGW_RUN || '/run/vpngw';
const SOCKS_STATS = process.env.SOCKS_STATS || '/run/vpngw-socks/stats.json', OVPN_STATUS = process.env.OVPN_STATUS || '/run/vpngw-ovpn/status.json';
const NAMES = { dns: process.env.DNS_NAMES || '/run/vpngw-names/names.json', proxy: process.env.SOCKS_NAMES || '/run/vpngw-socks/names.json' };
const SOCK = process.env.VPNGW_SOCK || path.join(RUN, 'control.sock');
const DNS_STATE = process.env.DNS_STATE || '/run/vpngw-dns/state.json';
const CFG = path.join(DIR, 'config.json'), LAN = L.LAN, DEFAULT_DNS = '1.1.1.1', BACKUP_DNS = ['1.1.1.1', '9.9.9.9'];
const sleep = s => new Promise(r => setTimeout(r, s * sys.second));
const lines = [];
// The activity list and the technical log that the page shows, see journal.js. Until the settings are read, the usual times apply.
const KEEP = { activity: 90, log: 7 }, tunnelNames = new Map(), journal = createJournal(path.join(DIR, 'log'), { root: process.env.VPNGW_LOGS || '/run/vpngw-log', nameOf: id => tunnelNames.get(id), keep: () => ({ activity: KEEP.activity, log: KEEP.log }) }); // tunnelNames: what OpenVPN's tunnels are for
const events = journal.recent(80);
const trace = (m, level = 'info') => { if (level !== 'debug') { lines.push([Date.now(), m]); if (lines.length > 1500) lines.splice(0, 500); } journal.log('net', level, m); }; // only for the technical log. lines: what testLogs saves with a failed result
// Something worth telling. kind: see KINDS in journal.js. level: warn or error for what went wrong. why: the reasons, in sentences that the page can
// translate. list: what a VPN was chosen from, see field().
function log(m, { kind = 'system', level, why = [], list } = {}) {
  const reasons = why.filter(Boolean), text = reasons.length ? `${m} (${reasons.join('. ')})` : m; console.log(text); trace(text, level);
  events.unshift(journal.add({ kind, m, ...(level ? { level } : {}), ...(reasons.length ? { why: reasons } : {}), ...(list && list.length ? { list } : {}) })); events.length = Math.min(events.length, 80);
}
const as = (kind, level) => (m, o) => log(m, { kind, level, ...o }), toldOf = new Map();
// Something went wrong that nobody expected. Once every 10 minutes, if it goes on.
function oops(e) { const now = Date.now(); if (now - (toldOf.get(e.message) || 0) < 6e5) return; if (toldOf.size > 200) toldOf.clear(); toldOf.set(e.message, now); log(e.message, { level: 'error' }); if (e.stack) trace(e.stack, 'debug'); }
process.on('uncaughtExceptionMonitor', e => trace(`The controller stopped: ${e && e.stack || e}`, 'error'));
const LOOKS = /\b(show|list|get|latest-handshakes)\b/; // commands that change nothing
const run = (...a) => { const s = `$ ${a[0]} ${a[1].join(' ')}`; if (!LOOKS.test(s)) trace(s, 'debug'); return sys.run(...a); }, quiet = (...a) => run(...a).catch(() => '');
function put(f, s, group) { // group: which other service may read it
  fs.writeFileSync(f + '.tmp', s, { mode: 0o600 });
  if (group && !MOCK) { fs.chownSync(f + '.tmp', -1, sys.gid(group)); fs.chmodSync(f + '.tmp', 0o640); }
  fs.renameSync(f + '.tmp', f);
}

// ---- saved settings
function newLogin(name, user, pass) { // returns the plain password once, separately from what is stored
  const salt = crypto.randomBytes(12).toString('hex'), plain = pass || crypto.randomBytes(15).toString('base64url');
  const o = { user: user || `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'client'}-${crypto.randomBytes(2).toString('hex')}`, salt, hash: hashLogin(plain, salt) };
  Object.defineProperty(o, 'plain', { value: plain, enumerable: false }); return o;
}
let cfg = { lanNets: [], dns: '', blocklists: lookupsOf.NONE, bootstrapDns: [], homeIp: '', profiles: [], logins: [], enabled: true, socks: { enabled: true, port: 1080 }, pac: { enabled: false, mode: 'only', sites: [] }, clients: [], autoApprove: false, managers: [], forwards: [], isoNet: L.ISO.pool, webOut: null, // managers: MAC or IP addresses the web page was used from
  // Speed tests: mode is off, daily or hours (every so many). A blank time of day means the quietest hour. slower: percent. delay: minutes.
  // order: best (by speed tests and drops) or mine (the list). spare: keep the next VPN connected.
  // source: the main speed test provider, for the VPNs that have no providers of their own. speedSources: the ones added by hand, beside those in speed.js.
  // ookla: someone accepted Ookla's terms for its Speedtest tool.
  // providers, of a VPN: the speed test providers to try for it, in this order.
  // by: what the best is judged by, speed, ping or both. use: the group that the default uses, or blank for every VPN. maxVpns: most connections at once, 0 for any number.
  order: 'best', by: 'speed', use: '', groups: [], maxVpns: 0, spare: false, speed: {}, speedSources: [], alerts: [], leakEvery: 24, leakWatch: 5, timezone: '', // hours, minutes
  // Going back up the list after a failover. mode: off, stable (once it has worked for "after" minutes) or daily. every: minutes between tries.
  // wait: hours to hold out for a quiet moment. to: any or first. manual: also leave a VPN that was picked by hand.
  failback: {}, stats: {},
  wg: {}, // for devices that connect to the gateway with WireGuard, see wgin.js. Its private key is wgKey, made when this is first switched on
  ping: {}, // every: minutes between pings of connected VPNs. others: hours between those of the rest, which connect for it. 0 is off
  updates: {}, // looking for new versions, see schedule.js
  ...JSON.parse(fs.readFileSync(CFG, 'utf8')) };
const safe = vault(), SECRETS = ['text', 'user', 'pass', 'data']; // of each VPN, saved login and alert (its data is all it needs to reach the service). They are only encrypted in the file
const each = (list, fn) => list.map(p => ({ ...p, ...Object.fromEntries(SECRETS.filter(k => p[k]).map(k => [k, fn(p[k])])) }));
// Every secret in the settings goes through here, on its way to a file (hide) and back (show). signOn: a copy of the web service's single sign-on settings, for the backups.
const coded = fn => c => ({ ...c, profiles: each(c.profiles || [], fn), logins: each(c.logins || [], fn), alerts: each(c.alerts || [], fn), ...(c.wgKey ? { wgKey: fn(c.wgKey) } : {}), ...(c.signOn ? { signOn: { ...c.signOn, secret: fn(c.signOn.secret) } } : {}) });
const hidden = coded(safe.hide), shown = coded(safe.show);
try { cfg = shown(cfg); } catch {
  fs.copyFileSync(CFG, CFG + '.unreadable'); cfg.profiles = []; cfg.logins = []; cfg.alerts = []; delete cfg.signOn; delete cfg.wgKey; if (cfg.wg) cfg.wg.enabled = false; // another key file may still open it
  log(`The saved VPNs, logins and alerts can't be read, because the key file is missing or was replaced. Add them again, or put the old key file back. They are kept in ${CFG}.unreadable`, { level: 'error' });
}
// A saved login can be used by several VPNs. Each keeps a copy, so whatever connects needs to know nothing about it, and an older version that is
// put back still works. The saved login is the one that counts.
const link = (p, l) => Object.assign(p, { login: l.id, user: l.user, pass: l.pass });
for (const p of cfg.profiles) if (p.login) { const l = cfg.logins.find(x => x.id === p.login); if (l) link(p, l); else delete p.login; }
{ // choices that are not in the file yet
  const c = cfg;
  c.speed = { mode: 'daily', at: '', every: 6, slower: 30, delay: 30, source: speedSites.MAIN, ookla: false, ...c.speed };
  c.failback = { mode: 'stable', after: 30, every: 5, at: '', wait: 2, to: 'any', manual: false, ...c.failback };
  c.stats = { names: true, keepNames: 7, keep: 365, keepActivity: 90, keepLog: 7, ...c.stats };
  c.updates = { ...updating.START, ...c.updates };
  c.ping = { every: 5, others: 0, ...c.ping };
  c.wg = { ...wgin.START, ...c.wg };
  c.http = { enabled: true, port: c.socks.port === 3128 ? 3129 : 3128, ...c.http }; // next to a SOCKS5 proxy that has that port already
}
const keepLogs = () => { Object.assign(KEEP, { activity: cfg.stats.keepActivity, log: cfg.stats.keepLog }); journal.prune(); }; keepLogs();
const ownZone = process.env.TZ, useZone = () => { if (cfg.timezone) process.env.TZ = cfg.timezone; else if (ownZone) process.env.TZ = ownZone; else delete process.env.TZ; }; useZone();
const isOn = p => p.enabled !== false, ready = p => isOn(p) && !full('vpn', p), // lineup: the VPNs of the default, in order: all of them, or those of a group. usable: of those, the ones switched on and not at their data limit
  useGroup = () => cfg.groups.find(g => g.id === cfg.use), lineup = () => cfg.use ? G.members(`g:${cfg.use}`, cfg.profiles, cfg.groups) : cfg.profiles, usable = () => lineup().filter(ready),
  rule = () => useGroup() || cfg, // whose order counts: the group's or the default's own
  nameOf = id => (cfg.profiles.find(p => p.id === id) || {}).name;
const read1 = new WeakMap(), parsed = p => { let o = read1.get(p); if (!o || o.text !== p.text) read1.set(p, o = { text: p.text, c: L.parseVpn(p.text) }); return o.c; }; // the page asks about all of them every few seconds
// Kept across restarts: test history and data totals.
const HIST = path.join(DIR, 'history.json'), TOTALS = path.join(DIR, 'totals.json');
const load = (f, d) => { try { return { ...d, ...JSON.parse(fs.readFileSync(f, 'utf8')) }; } catch { return d; } };
const hist = load(HIST, { leaks: [], speeds: [], watch: [], drops: [] }), totals = load(TOTALS, { since: Date.now(), vpn: {}, clients: {}, proxy: {}, limits: {} });
const stats = createStats(path.join(DIR, 'stats'), { write: put, keep: () => ({ days: cfg.stats.keep, names: cfg.stats.keepNames }) });
let histAt = Date.now(), dirty = false, savedAt = 0;
// The gateway's own log from around a failed leak test or look of the leak watch, and its network as it was right after. Kept in a file each, for the newest ones.
const LOGS = path.join(DIR, 'testlogs'), logFile = (kind, t) => path.join(LOGS, `${kind}-${t}.txt`), KEEP_LOGS = 30;
async function keepLog(kind, t, since, detail = '') { // detail: what was seen during the test
  try {
    const utc = x => new Date(x).toISOString().replace('T', ' ').slice(0, 19), said = lines.filter(l => l[0] >= since - 60000).slice(-400).map(([at, m]) => `${utc(at)} ${m}`);
    const seen = await Promise.all([['ip', ['-4', 'rule', 'show']], ['ip', ['-4', 'route', 'show', 'table', 'all']], ['ip', ['-br', '-4', 'addr', 'show']], ['nft', ['-t', 'list', 'table', 'inet', 'vpngw']]].map(async ([c, a]) => `$ ${c} ${a.join(' ')}\n${(await quiet(c, a) || 'no answer').split('\n').filter(l => !/ table local /.test(l)).join('\n').trim()}`));
    fs.mkdirSync(LOGS, { recursive: true, mode: 0o700 }); put(logFile(kind, t), [`CMDvpn ${require('./version')}, times in UTC`, said.join('\n'), ...(detail ? [detail] : []), ...seen].join('\n\n').slice(0, 200000) + '\n');
    const x = hist[kind].find(y => y.t === t); if (x) x.log = true; const old = fs.readdirSync(LOGS).sort((a, b) => Number(/\d+/.exec(b)) - Number(/\d+/.exec(a))).slice(KEEP_LOGS); for (const f of old) fs.rmSync(path.join(LOGS, f), { force: true });
    for (const k of ['leaks', 'watch', 'speeds']) for (const y of hist[k]) if (y.log && old.includes(`${k}-${y.t}.txt`)) delete y.log; histAt = Date.now(); put(HIST, JSON.stringify(hist));
  } catch (e) { log(`The log of a failed test could not be saved: ${e.message}`, { level: 'warn' }); }
}
function record(kind, o) { hist[kind].unshift({ t: Date.now(), ...o }); hist[kind].length = Math.min(hist[kind].length, kind === 'leaks' ? 300 : kind === 'speeds' ? Math.max(2000, cfg.profiles.length * 30) : 2000); histAt = Date.now(); put(HIST, JSON.stringify(hist)); }
// Data limits. What was used in the current period is counted apart from the statistics, so clearing those changes nothing. A limit that is
// new, or whose period was changed, starts with what the statistics know about its period.
function used(kind, x) { // kind: vpn or clients. x: one of them
  if (!x || !x.limit) return null;
  const p = limits.period(x.limit), key = limits.key(x.limit), all = totals.limits[kind] ||= {}; let o = all[x.id];
  if (!o || o.key !== key) { o = all[x.id] = { key, k: p.k, used: x.limit.unit === 'hour' ? 0 : stats.sum(kind, x.id, p.from) }; dirty = true; } // the statistics are by day
  else if (p.k > o.k) { o.k = p.k; o.used = 0; dirty = true; } // never back, so a clock that is set wrong for a moment gives nothing away
  return { o, ...p };
}
const clientOf = id => cfg.clients.find(x => x.id === id);
const full = (kind, x) => { const u = used(kind, x); return !!u && u.o.used >= x.limit.bytes; };
const limitView = (kind, x) => { const u = used(kind, x); return u ? { limit: x.limit, quota: { used: u.o.used, from: u.from, to: u.to, full: full(kind, x) } } : { limit: null, quota: null }; };
const setLimit = (kind, x, b) => { const l = limits.check(b, bad); if (l) x.limit = l; else { delete x.limit; if (totals.limits[kind]) delete totals.limits[kind][x.id]; } };
const allowed = c => access.allowed(c) && !full('clients', c);
function look(c) { // access.look(), with the data limit
  const a = access.look(c); if (['off', 'ended'].includes(a.why) || !full('clients', c)) return a;
  const to = used('clients', c).to, then = access.look(c, to); return { open: false, why: 'data', next: then.open ? to : then.next };
}
function count(kind, id, k, n) { if (!(n > 0)) return; const u = used(kind, cfg[kind === 'vpn' ? 'profiles' : 'clients'].find(x => x.id === id)); if (u) u.o.used += n; const o = totals[kind][id] ||= {}; o[k] = (o[k] || 0) + n; dirty = true;
  if (kind === 'vpn') stats.vpnAdd(id, k, n, nameOf(id)); else { const c = clientOf(id), via = c ? viaOf(c) : '', parts = spread.get(via); if (!parts) return stats.client(id, k, n, via ? lanes.vpnOf(via) : carrier); let left = n; parts.forEach(([v, part], i) => { const m = i === parts.length - 1 ? left : Math.round(n * part); left -= m; if (m > 0) stats.client(id, k, m, v, true); }); } }
// A client of a pool uses several VPNs. The firewall counts what it moved, but not by which of them, so that is taken from what each moved meanwhile.
let spread = new Map();
function spreadNow() {
  const at = new Map(lanes.poolVpns().flatMap(([, ids]) => ids).map(id => { const t = lanes.up(id); if (!t || !sys.iface(t.dev)) return [id, 0]; const b = sys.bytes(t.dev), n = b.rx + b.tx, was = t.spreadAt || 0; t.spreadAt = n; return [id, Math.max(0, n - was)]; }));
  spread = new Map(lanes.poolVpns().map(([via, ids]) => { const all = ids.reduce((n, id) => n + at.get(id), 0); return [via, ids.map(id => [id, all ? at.get(id) / all : 1 / ids.length])]; }));
}
function saveTotals(now) { if (dirty && (now || Date.now() - savedAt > 60 * sys.second)) { dirty = false; savedAt = Date.now(); put(TOTALS, JSON.stringify(totals)); stats.save(); } }
let carrier = '', pace = { t: 0, n: 0 }, rate = 0, quietFrom = 0; // the VPN that client data belongs to, and how busy it is in bits a second
const QUIET = 1e6;
// Counts what a tunnel carried since the last time, whoever asks and however often.
function tally(t, dev) { if (!t || !sys.iface(dev)) return null; const b = sys.bytes(dev), was = t.moved || { rx: 0, tx: 0 }; t.moved = b; for (const k of ['rx', 'tx']) count('vpn', t.id, k, b[k] - was[k]); return b; }
function countVpn() { tally(probe, 'vpn1'); if (spare) tally(spare, spare.dev || 'vpn2'); for (const t of lanes.tunnels.values()) { const n = tally(t, t.dev); if (n) busyOf(t, n); } const b = tally(live, 'vpn0'); if (!b) return; if (live) busyOf(live, b);
  const n = b.rx + b.tx, now = Date.now(), gone = now - pace.t; if (gone < 3 * sys.second) return;
  if (pace.t && n >= pace.n) { rate = live.rate = (n - pace.n) * 8000 / gone; stats.peak(live.id, rate, nameOf(live.id)); if (rate >= QUIET) quietFrom = 0; else quietFrom ||= now; }
  pace = { t: now, n }; }
function busyOf(t, b) { const n = b.rx + b.tx, now = Date.now(), p = t.pace, gone = p ? now - p.t : 0; if (p && gone < 3 * sys.second) return; if (p && n >= p.n) { const r = (n - p.n) * 8000 / gone; t.rate = r; if (t !== live) stats.peak(t.id, r, nameOf(t.id)); if (r >= QUIET) t.quietFrom = 0; else t.quietFrom ||= now; } t.pace = { t: now, n }; } // how busy each tunnel is
// Time in use, and time without a VPN. Called before every change of state, and every few seconds in between.
let clockAt = Date.now();
function clock() {
  const now = Date.now(), ms = Math.max(0, Math.min(now - clockAt, 6e5)); clockAt = now; if (!ms) return; dirty = true; // a longer gap means the clock was changed or the host slept
  if (st.state === 'connected' && st.current) { const o = totals.vpn[st.current] ||= {}; o.ms = (o.ms || 0) + ms; stats.time('on', ms, st.current, nameOf(st.current)); } else stats.time(st.state === 'stopped' ? 'off' : 'down', ms);
}
const setState = o => { clock(); Object.assign(st, o); };
function noteVpn(id, k) { if (!nameOf(id)) return; const o = totals.vpn[id] ||= {}; o[k] = (o[k] || 0) + 1; stats.vpnAdd(id, k, 1, nameOf(id)); dirty = true; }
// Every public address a VPN has had.
function noteIp(id, ip, country, connected) {
  if (!ip || !nameOf(id)) return; exits.set(id, ip); if (tests.running) inTest.add(`${id} ${ip}`); const list = (totals.vpn[id] ||= {}).ips ||= []; let e = list.find(x => x.ip === ip);
  if (!e) { list.unshift(e = { ip, country: '', first: Date.now(), last: 0, times: 0 }); list.length = Math.min(list.length, 200); }
  e.last = Date.now(); if (country) e.country = country; if (connected) e.times++; dirty = true;
}
const proxyStats = () => { try { if (Date.now() - fs.statSync(SOCKS_STATS).mtimeMs < 15000) return JSON.parse(fs.readFileSync(SOCKS_STATS, 'utf8')); } catch { /* proxy off */ } return []; };
function countProxy() {
  for (const p of proxyStats()) {
    const key = `${p.ip}|${p.user}`, was = totals.proxy[key] || { up: 0, down: 0 }, c = cfg.clients.find(x => x.user === p.user);
    for (const k of ['up', 'down']) if (c) count('clients', c.id, k, p[k] >= was[k] ? p[k] - was[k] : p[k]); // lower means the proxy restarted
    if (p.up !== was.up || p.down !== was.down) { totals.proxy[key] = { up: p.up, down: p.down }; dirty = true; }
  }
  const keys = Object.keys(totals.proxy); if (keys.length > 2000) for (const k of keys.slice(0, 1000)) delete totals.proxy[k];
}
// Hostnames, from the listener (DNS lookups) and the proxy. Only the names of clients are kept.
function countNames() {
  if (!cfg.stats.names) return;
  for (const [kind, file] of Object.entries(NAMES)) {
    let o; try { o = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
    const at = (totals.names ||= {})[kind] || {}, from = at.run === o.run ? at.seq : 0; let seq = from;
    for (const [n, ip, who, name] of o.items) { if (n <= from) continue; seq = n; const c = cfg.clients.find(x => allowed(x) && x.names !== false && (kind === 'proxy' ? x.user === who : matches(x, ip, who))); if (c) stats.host(c.id, name); }
    if (seq !== from || at.run !== o.run) { totals.names[kind] = { run: o.run, seq }; dirty = true; }
  }
}
const writeNames = () => put(path.join(RUN, 'names.json'), JSON.stringify({ on: cfg.stats.names, devs: [...placesNow().map(p => p.dev), ...(cfg.wg.enabled && sys.iface(WG.dev) ? [WG.dev] : [])] }), 'vpngw-names');
const backups = createBackups(path.join(DIR, 'backups'), { write: put, hide: hidden, show: shown, log: as('settings', 'warn'), fold: 10 * sys.second });
// Also keeps a backup, if a setting changed. kind says why, see backups.js. write() alone is for what nobody chose: it goes into the next backup.
// Otherwise devices that come and go would push out the changes people made.
const write = () => put(CFG, JSON.stringify(hidden(cfg), null, 1));
const save = kind => { if (cfg.wg.enabled) cfg.wgKey ||= wgin.newKeys().key; write(); backups.note(cfg, kind); };

// ---- state
const st = { state: 'stopped', since: Date.now(), error: '', current: '', publicIp: '', country: '', resolver: '', leaked: 0 };
let info = null, live = null, fails = 0, rounds = 0, retryAt = 0, gen = 0, dnsFails = 0, dnsBack = 0, testing = false, testApproved = true, testVia = '', epoch = 0; // testVia: the group or VPN that the simulated client belongs to
const exits = new Map(), results = {}; // exits: profile id -> last public IP
// Every address the VPNs had since the leak test began. Some providers give each connection another one, and what was sent before the test cut the VPN came from the old one.
const inTest = new Set(), exitsOf = ids => new Set(ids.flatMap(id => [exits.get(id), ...[...inTest].filter(x => x.startsWith(`${id} `)).map(x => x.slice(id.length + 1))]).filter(Boolean));
const tests = { running: false, step: '', list: [], at: 0 };
const seen = new Map(); // ip -> traffic and last activity
const testLogin = { user: 'vpngw-test', pass: crypto.randomBytes(18).toString('hex') };
let routerMac = '', because = '', counted = false; // because: why the VPN in use was chosen. counted: the firewall's counters have been read once

let neigh = new Map();
// Moves the route to the home router out of the main table, into one that nothing looks at: VPN servers and lookups of
// their names get a route each, and nothing else may go there. So even the gateway itself has no way to the internet without a VPN. While a container is
// being killed Linux drops the firewall first and, in some versions, the routing rules next. What is left then must not lead anywhere.
async function homeRoute() {
  const ways = async table => JSON.parse(await quiet('ip', ['-j', '-4', 'route', 'show', 'default', 'dev', LAN, 'table', table]) || '[]').filter(r => r.gateway), main = await ways('main');
  if (main.length) {
    if (info) routesLost = true; // not the first time, so the container's network service put it back, and may have removed what the gateway had set up
    await run('ip', ['route', 'replace', 'default', 'via', main[0].gateway, 'dev', LAN, 'table', '5162']); await routeLock();
    for (const r of main) await quiet('ip', ['route', 'del', 'default', 'via', r.gateway, 'dev', LAN, 'table', 'main']);
  }
  const known = (main[0] || (await ways('5162'))[0] || {}).gateway; if (known || !info) return known;
  // The container's network service removed both. The router is still the one from before, or the gateway would have no way to any VPN server until a restart.
  await run('ip', ['route', 'replace', 'default', 'via', info.router, 'dev', LAN, 'table', '5162']); routesLost = true; return info.router;
}
async function lanInfo() {
  const a = JSON.parse(await run('ip', ['-j', '-4', 'addr', 'show', 'dev', LAN])), r = await homeRoute();
  const x = (a[0] && a[0].addr_info || []).find(i => i.scope === 'global');
  if (!x || !r) throw new Error(`${LAN} has no address or no default gateway`);
  const own = L.parseCidr(`${x.local}/${x.prefixlen}`).text;
  const nb = JSON.parse(await quiet('ip', ['-j', '-4', 'neigh', 'show', 'dev', LAN]) || '[]'); neigh = new Map(nb.filter(n => n.lladdr).map(n => [n.dst, n.lladdr.toLowerCase()]));
  routerMac = neigh.get(r) || routerMac;
  const nets = L.cleanLanNets([own, ...cfg.lanNets]), others = nets.filter(n => n !== own);
  for (const o of JSON.parse(await quiet('ip', ['-j', '-4', 'route', 'show', 'table', '5161']) || '[]')) if (!others.includes(o.dst)) await quiet('ip', ['route', 'del', o.dst, 'table', '5161']);
  for (const n of others) await run('ip', ['route', 'replace', n, 'via', r, 'dev', LAN, 'table', '5161']);
  return { ip: x.local, own, router: r, nets };
}
const hex = n => `0x${n.toString(16).padStart(8, '0')}`;
const inLan = ip => info && info.nets.some(n => L.inNet(ip, n));
// What a client uses: its own choice, or the group of the default if that is a pool, because the default's own tunnel is only one of its VPNs.
let poolOk = false; // whether this system can share connections among VPNs, found out at the start
const viaOf = c => c.via || (!c.test && poolOk && (useGroup() || {}).order === 'pool' ? `g:${cfg.use}` : '');
const onOwnNet = ip => L.inNet(ip, info.own), markOf = c => hex(Number(lanes.mark(viaOf(c)) || LANE.mine) + lookup.bits(c, cfg)); // markOf: the way a client's traffic goes, and its DNS choice
// The ways a client may connect. One that says nothing has those every client had before there was a choice.
const WAYS = ['gateway', 'socks', 'http', 'wireguard'], waysOf = c => c.port ? ['gateway'] : c.ways || ['gateway', 'socks', 'http'], can = (c, way) => allowed(c) && waysOf(c).includes(way);
function identities() {
  const home = cfg.clients.filter(c => !c.port), on = home.filter(c => can(c, 'gateway')), usable = c => c.ip && inLan(c.ip), mark = markOf, test = testing && testApproved;
  const to = { ips: [...on.filter(c => usable(c) && !c.mac).map(c => [c.ip, mark(c)]), ...(test ? [[TEST.ip, mark({ via: testVia, test: true })]] : [])], macs: on.filter(c => c.mac && !c.ip).map(c => [c.mac, mark(c)]), pairs: on.filter(c => usable(c) && c.mac).map(c => [`${c.ip} . ${c.mac}`, mark(c)]) };
  return { to, ips: [...on.filter(c => usable(c) && !c.mac).map(c => c.ip), ...(testing && testApproved ? [TEST.ip] : [])], macs: on.filter(c => c.mac && !c.ip).map(c => c.mac),
    pairs: on.filter(c => usable(c) && c.mac).map(c => [c.ip, c.mac]), bound: cfg.clients.filter(c => usable(c) && c.mac && (can(c, 'socks') || can(c, 'http'))).map(c => [c.ip, c.mac]), ownIps: home.filter(usable).map(c => c.ip), ownMacs: home.filter(c => c.mac).map(c => c.mac) };
}
// A forwarded port is open on the VPN that its client uses, or on each of them for a pool.
const portList = () => cfg.forwards.filter(f => !atHome(f)).flatMap(f => { const c = cfg.clients.find(x => x.id === f.client && can(x, 'gateway')) || {}, via = viaOf(c); return (via ? lanes.tunnelsOf(via) : [{ dev: 'vpn0' }]).map(t => ({ ...f, ip: c.ip, dev: t.dev })); }).filter(f => f.ip && (inLan(f.ip) || inIso(f.ip)));
// ---- isolated clients. See isolated.js. One has a "port", and maybe a "vlan", and its address comes from its place there
const iso = isolated.createIsolated({ run, quiet, sys, log: m => trace(m), lan: LAN }); let isoDone = '', isoFailed = new Map(), isoAt = 0, isoTurn = Promise.resolve();
const placesNow = () => cfg.clients.filter(c => c.port).map(c => isolated.place(c, cfg.isoNet, LAN)), atHome = f => f.side === 'home', inIso = ip => cfg.clients.some(c => c.port && c.ip === ip);
function isoFirewall() {
  const places = placesNow(); if (!places.length) return null; const may = new Map(cfg.clients.filter(c => c.port && allowed(c)).map(c => [c.id, c]));
  return { pool: cfg.isoNet, places, on: places.filter(p => may.has(p.id)).map(p => [p.dev, p.ip, markOf(may.get(p.id))]), forwards: cfg.forwards.filter(f => atHome(f) && may.has(f.client)).map(f => ({ ...f, ip: may.get(f.client).ip })) };
}
// Makes their network ports, after the firewall knows them. Tries again now and then if something is missing, such as a port that Proxmox adds later.
const isoSync = () => isoTurn = isoTurn.catch(() => {}).then(async () => {
  const places = placesNow(), want = JSON.stringify([places, info.nets, cfg.isoNet]); if (want === isoDone && !(isoFailed.size && Date.now() - isoAt > 30 * sys.second)) return;
  const was = isoFailed; isoDone = ''; isoAt = Date.now(); isoFailed = await iso.sync(places, info.nets, cfg.isoNet); isoDone = want; writeNames();
  for (const [id, why] of isoFailed) if (was.get(id) !== why) log(`The isolated network of "${(cfg.clients.find(c => c.id === id) || {}).name}" doesn't work: ${why}`, { kind: 'clients', level: 'warn' });
});
const byWg = (c, ip, mac) => !!c.wg && c.wg.ip === ip && !mac; // packets in a tunnel have no MAC address, so nobody on the local network can pass for one of these
const matches = (c, ip, mac) => byWg(c, ip, mac) || (c.ip || c.mac) && (!c.ip || c.ip === ip) && (!c.mac || c.mac === mac);

// One at a time: counters read while the firewall is being reloaded would be counted twice, or not at all.
let turn = Promise.resolve();
const inTurn = f => turn = turn.catch(() => {}).then(f), harvest = () => inTurn(collect);
// Reads the firewall's per-device counters. They restart whenever the firewall is reloaded, so totals are kept here.
let countedAt = 0;
async function collect() {
  clock(); countedAt = Date.now(); spreadNow();
  const list = async name => { try { return ((JSON.parse(await run('nft', ['-j', 'list', 'set', 'inet', 'vpngw', name])).nftables.find(o => o.set) || { set: {} }).set.elem || []).map(x => x.elem || x); } catch { return []; } };
  await entrance.look();
  for (const set of ['seen', 'up', 'down', ...(cfg.wg.enabled ? ['wg_up'] : [])]) for (const e of await list(set)) {
    const v = e.val === undefined ? e : e.val, [ip, mac] = typeof v === 'string' ? [v] : v.concat, name = set.replace('wg_', '');
    if (!(L.inNet(ip, WG.net) ? set === 'wg_up' || set === 'down' : inLan(ip)) && !inIso(ip) || ip === TEST.ip || (!seen.has(ip) && seen.size >= 1000)) continue;
    const s = seen.get(ip) || { mac: '', base: { up: 0, down: 0 }, cur: { up: 0, down: 0 }, last: 0 }; seen.set(ip, s);
    if (mac) s.mac = mac.toLowerCase();
    const known = s.mac && s.mac !== routerMac && onOwnNet(ip) && cfg.clients.find(x => x.ip === ip && !x.mac); // which device it is, for autoApprove()
    if (known && known.lastMac !== s.mac && allowed(known)) { known.lastMac = s.mac; write(); }
    s.last = Math.max(s.last, Date.now() - (600 - (e.expires === undefined ? 600 : e.expires)) * 1000);
    if (name !== 'seen') {
      const b = e.counter ? e.counter.bytes : 0, c = cfg.clients.find(x => matches(x, ip, s.mac)); if (c && counted) count('clients', c.id, name, b >= s.cur[name] ? b - s.cur[name] : b);
      if (b < s.cur[name]) s.base[name] += s.cur[name]; s.cur[name] = b; }
  }
  counted = true; // what they held when this started was already counted, before the restart
  for (const [ip, s] of seen) if (Date.now() - s.last > 864e5) seen.delete(ip);
  const had = leakNow;
  try { leakNow = JSON.parse(await run('nft', ['-j', 'list', 'counter', 'inet', 'vpngw', 'leaked'])).nftables.find(o => o.counter).counter.packets; } catch { leakNow = 0; }
  st.leaked = leakBase + leakNow;
  if (leakNow > had) { lastCaught = (await list('caught')).slice(0, 5).map(e => { const [from, to, proto, port] = (e.val || e).concat; return `${proto} from ${from} to ${to}:${port}`; }).join(', '); log(`The backup block stopped ${leakNow - had} packets that got past the main firewall. ${lastCaught}`, { kind: 'checks', level: 'error' }); }
  countVpn(); countProxy(); countNames(); newDevices(); saveTotals();
}
let leakBase = 0, leakNow = 0, lastCaught = ''; // lastCaught: what the backup block stopped last, for the log and the leak tests
function fold() { for (const s of seen.values()) for (const k of ['up', 'down']) { s.base[k] += s.cur[k]; s.cur[k] = 0; } leakBase += leakNow; leakNow = 0; }

// ---- devices that connect with WireGuard, see wgin.js
const wgClients = () => cfg.clients.filter(c => c.wg && can(c, 'wireguard')), wgPeers = () => wgClients().map(c => c.wg);
const entrance = wgin.createEntrance({ run, quiet, put, rm: f => fs.rmSync(f, { force: true }), iface: sys.iface, log: as('clients', 'warn'), file: path.join(RUN, 'wgin0.conf'), opened: async () => {} });
// Answers to devices outside the home are the only thing that may use the route to the home router. WireGuard marks its own encrypted packets, and
// these rules send what has the mark there and nowhere else. "iif lo" means: made by the gateway itself, so nothing that is forwarded can match.
const AWAY = { 5116: `iif lo fwmark ${WG.mark} lookup 5162`, 5117: `iif lo fwmark ${WG.mark} blackhole` }, away = () => cfg.wg.enabled && cfg.wg.away;
let backNow = ''; // what wayBack() has set up
async function wayBack() {
  const want = away() ? info.own : ''; if (want === backNow) return;
  if (backNow) await quiet('ip', ['route', 'del', backNow, 'dev', LAN, 'table', '5162']);
  if (want) { sys.anyPath(LAN, true); await run('ip', ['route', 'replace', want, 'dev', LAN, 'table', '5162']); } else sys.anyPath(LAN, false);
  backNow = want; await routeLock();
}
// What a device outside the home connects to. A hostname comes first, because it stays right when the address changes.
const outside = () => cfg.wg.host || (cfg.homeIp && !net.isIPv4(cfg.homeIp) ? cfg.homeIp : router.ip || homeIp());

let rulesNow = ''; // the loaded rules as the leak watch first saw them
let asking = []; // DNS servers that may be asked for VPN servers' names, only while that happens
// Everything it needs is known here, so it can run at any moment, also while a VPN is connecting or a leak test runs.
const applyFirewall = () => inTurn(async () => {
  await collect(); fold(); rulesNow = ''; const open = accessKey(), dns = writeDns();
  await run('nft', ['-f', '-'], L.firewall({ lan: LAN, ip: info.ip, nets: info.nets, endpoints: [...(live ? live.endpoints : []), ...(probe ? probe.endpoints : []), ...(spare ? spare.endpoints : []), ...[...closing].flatMap(t => t.endpoints), ...lanes.endpoints()], lanes: lanes.rules(), pools: lanes.pools(), dns: dns.rules, probe: !!probe, spare: !!spare, ookla, vpnDns: live ? live.dns : '',
    socksPort: cfg.socks.enabled ? cfg.socks.port : 0, httpPort: cfg.http.enabled ? cfg.http.port : 0, clients: identities(), iso: isoFirewall(), forwards: portList(), webOut: cfg.webOut && (!cfg.webOut.ip || inLan(cfg.webOut.ip)) ? cfg.webOut : null, alertTo: [...new Set(cfg.alerts.map(alertHome).filter(ip => ip && inLan(ip)))], askRouter: askable(), test: testing, bootstrapDns: asking, wg: cfg.wg.enabled ? { port: cfg.wg.port, away: cfg.wg.away, ips: wgPeers().map(p => p.ip), to: wgClients().map(c => [c.wg.ip, markOf(c)]) } : null }));
  accessNow = open; const had = sys.iface(WG.dev); await entrance.set({ ...cfg.wg, key: cfg.wgKey }, wgPeers()); if (sys.iface(WG.dev) !== had) writeNames(); await wayBack();
});
// Encrypted DNS, blocklists and the DNS choices of single clients: see lookups.js. The DNS service gets its settings just before the firewall sends lookups to it.
const lookup = lookupsOf.createLookups(), ownDns = t => ((t.choices || []).find(x => ['the VPN server', 'the VPN file'].includes(x.source)) || {}).ip || '';
const plainOnly = dns => net.isIPv4(dns) ? dns : ''; // encrypted servers are changed without reconnecting
let dnsFile = null, listsAgain = 0;
function planDns() {
  const tunnels = live && live.dns ? [{ k: 0, from: '', dns: live.dns, own: ownDns(live), epoch }] : []; for (const t of lanes.rules()) if (t.dns) tunnels.push({ k: t.k, from: LANE.from(t.k), dns: t.dns, own: t.own, epoch: t.at });
  const k = via => { if (!via) return [0]; const l = lanes.tunnelsOf(via); return l.length ? l.map(t => t.k) : [null]; };
  return lookup.plan(cfg, tunnels, { avoid: [cfg.socks.port, cfg.http.port, cfg.wg.port], also: testing ? k(testVia) : [], kOf: c => allowed(c) ? k(viaOf(c)) : null });
}
function writeDns() {
  const p = planDns(), b = cfg.blocklists, text = JSON.stringify({ ways: p.ways, main: p.main, block: lookupsOf.filters(cfg) ? { lists: b.lists.filter(l => l.on).map(({ id, url }) => ({ id, url })), own: b.own, allow: b.allow, again: listsAgain } : null });
  if (text !== dnsFile) { put(path.join(RUN, 'dns.json'), text, 'vpngw-dns'); dnsFile = text; } return p;
}
const dnsState = () => { try { const s = JSON.parse(fs.readFileSync(DNS_STATE, 'utf8')); return s && s.ways ? s : null; } catch { return null; } };
// What the page shows about the servers in use, the lists and what they blocked.
function dnsView() {
  const s = dnsState() || { ways: {}, block: {} }, p = planDns(), used = p.ways.map(w => ({ ...w, ...(s.ways[w.port] || {}) })), at = r => used.find(w => w.port === r.port), b = s.block || {}, names = cfg.stats.names;
  const main = p.rules.find(r => !r.k && !r.n), on = main && main.port && at(main), bad = [...new Map(used.filter(w => w.ok === false).map(w => [w.error, w])).values()].map(w => w.error);
  const who = ip => { const mac = (seen.get(ip) || {}).mac; return cfg.clients.find(c => matches(c, ip, mac)) || null; };
  return { secure: on && on.servers[0] !== 'vpn' ? { servers: on.servers, server: on.server || '', ok: on.ok === undefined ? null : on.ok, error: on.error || '', ms: on.ms || 0 } : null, failing: bad,
    block: { on: lookupsOf.filters(cfg), entries: b.entries || 0, count: b.count || 0, by: b.by || {}, lists: cfg.blocklists.lists.map(l => { const x = (b.lists || {})[l.id] || {}; return { ...l, n: x.n || 0, t: x.t || 0, error: x.error || '' }; }), own: cfg.blocklists.own, allow: cfg.blocklists.allow,
      recent: !names ? [] : (b.recent || []).map(r => ({ r, c: who(r.who) })).filter(({ c }) => !c || c.names !== false).map(({ r, c }) => ({ t: r.t, name: r.name, ip: r.ip, list: r.list === 'own' ? '' : (cfg.blocklists.lists.find(l => l.id === r.list) || {}).name || '', own: r.list === 'own', client: c ? c.name : r.who === '127.0.0.1' ? '' : r.who })) } };
}
// Encrypted lookups that don't work are blocked, never sent unencrypted. Says so once, and when they work again.
const dnsDown = new Map(); // what is wrong -> since when, and whether it was said
function checkSecure() {
  const s = dnsState(); if (!s || !live || st.state !== 'connected') return dnsDown.clear(); const t = Date.now(), ways = JSON.parse(dnsFile || '{"ways":[]}').ways.filter(w => w.servers[0] !== 'vpn' && s.ways[w.port]), now = new Map(ways.filter(w => s.ways[w.port].ok === false).map(w => [w.servers.join(', '), s.ways[w.port].error]));
  for (const [servers, error] of now) { const d = dnsDown.get(servers) || { t, said: false }; dnsDown.set(servers, d); if (!d.said && t - d.t >= 20 * sys.second) { d.said = true; log(`Encrypted DNS does not work, so lookups are blocked: ${error}`, { level: 'warn' }); announce('down', 'failure', 'Encrypted DNS does not work', `Lookups are blocked until it works again.\n${error}`); } }
  for (const [servers, d] of dnsDown) if (!now.has(servers)) { dnsDown.delete(servers); if (d.said && ways.some(w => w.servers.join(', ') === servers)) { log('Encrypted DNS works again'); announce('down', 'success', 'Encrypted DNS works again', `Lookups go to ${servers}.`); } }
}
// Lookups meant for the tunnel. All are cancelled before it goes away, so none can be retried outside it.
const lookups = new Set();
function viaVpn(servers = [live.dns], timeout) { const r = sys.resolver(servers, timeout); lookups.add(r); return r; }
// A VPN whose DNS is dead is as good as down: pages stop loading while plain connections still work.
async function answers(server) {
  const r = viaVpn([server], 2000);
  try { await Promise.any(['example.com', 'cloudflare.com'].map(async n => { if (!(await r.resolve4(n)).length) throw new Error('empty'); })); return true; } catch { return false; } finally { lookups.delete(r); }
}
// The servers to use through this VPN, best first. The backups are reached through the VPN too, like all DNS.
function dnsChoices(c, pushed, t = live) {
  const all = [[net.isIPv4(cfg.dns) ? cfg.dns : '', 'your setting'], [pushed, 'the VPN server'], ...c.dns.map(ip => [ip, 'the VPN file'])].filter(x => x[0]);
  if (!all.length) all.push([DEFAULT_DNS, 'the built-in default']);
  for (const ip of BACKUP_DNS) all.push([ip, 'the built-in backup']);
  return all.filter(([ip], i) => all.findIndex(x => x[0] === ip) === i && !t.endpoints.some(e => e.ip === ip)).map(([ip, source]) => ({ ip, source }));
}
// Moves everyone to the best server that answers. False if none does.
async function pickDns() {
  const ok = await Promise.all(live.choices.map(c => answers(c.ip))), best = live.choices[ok.indexOf(true)];
  if (!best) return false;
  dnsFails = 0; dnsBack = Date.now() + 300 * sys.second;
  if (best.ip !== live.dns) { Object.assign(live, { dns: best.ip, source: best.source }); await applyFirewall(); sys.setResolv(live.dns); epoch++; writeSocks(); }
  return true;
}
// Which DNS server do websites see? Proves lookups use the VPN too.
function seeResolver() { const id = st.current; viaVpn().resolve('o-o.myaddr.l.google.com', 'TXT').then(x => { if (st.current === id) st.resolver = x.flat()[0] || ''; }).catch(() => {}); }
// Home's public address, for the leak tests. A hostname is looked up through the VPN, again before each comparison, because the address may
// change. If that fails, the last answer still counts.
const home = { host: '', ip: '', error: '' };
const homeIp = () => net.isIPv4(cfg.homeIp) ? cfg.homeIp : cfg.homeIp && home.host === cfg.homeIp ? home.ip : '';
const noHome = () => cfg.homeIp ? `because ${cfg.homeIp} could not be looked up` : 'because it is not set';
async function lookHome() {
  const host = cfg.homeIp; if (home.host !== host) Object.assign(home, { host, ip: '', error: '' });
  if (!host || net.isIPv4(host) || !live || st.state !== 'connected') return;
  const r = viaVpn([live.dns], 2000); let ip = '', error = '';
  try { const all = await r.resolve4(host); ip = all.find(L.isPublic) || ''; if (!ip) error = `${host} has no public IPv4 address`; } catch { error = `${host} could not be looked up`; } finally { lookups.delete(r); }
  if (cfg.homeIp !== host) return; if (ip) home.ip = ip; home.error = error;
}
// Home's public address as the page shows it. The home router is asked for it, over the local network only: asking a website without the VPN would
// need a hole in the kill switch. Many routers have this turned off, or sit behind another one. Then it is the address from the settings, if any.
// The leak tests don't use the router's answer: they compare with what the person entered.
const router = { at: '', ip: '', next: 0, fails: 0, asking: false };
const askable = () => info && net.isIPv4(info.router) && onOwnNet(info.router) ? info.router : '';
async function askRouter() {
  const at = askable(); if (router.at !== at) Object.assign(router, { at, ip: '', next: 0, fails: 0 });
  if (!at || router.asking || Date.now() < router.next) return; router.asking = true;
  const ip = await sys.routerSays(at); router.asking = false; if (router.at !== at) return;
  router.ip = L.isPublic(ip) ? ip : ''; router.fails = router.ip ? 0 : router.fails + 1;
  router.next = Date.now() + (router.ip ? 300 : Math.min(1800, 15 * 2 ** router.fails)) * sys.second;
}
// Every VPN that traffic gets through now, the one in use first. spare: it is only kept ready.
const connectedView = () => [...(live && st.state === 'connected' ? [{ id: st.current, ip: st.publicIp, spare: false }] : []), ...lanes.views().filter(t => t.ready).map(({ id, ip, spare: s }) => ({ id, ip, spare: s })), ...(spare && spare.ready ? [{ id: spare.id, ip: spare.ip, spare: true }] : [])];
const bootstrap = () => cfg.bootstrapDns.length ? cfg.bootstrapDns : [DEFAULT_DNS];
let resolving = Promise.resolve(); const resolveAll = remotes => { const r = resolving.then(() => lookUp(remotes)); resolving = r.catch(() => {}); return r; }; // one at a time, because each opens the firewall for a moment
async function lookUp(remotes) {
  const out = [], need = remotes.some(r => !net.isIPv4(r.host)), far = need ? bootstrap().filter(d => !inLan(d)) : [];
  for (const d of far) await run('ip', ['route', 'replace', `${d}/32`, 'via', info.router, 'dev', LAN, 'table', '5160']);
  if (need) { asking = bootstrap(); await applyFirewall(); }
  try {
    const res = sys.resolver(bootstrap());
    for (const r of remotes) for (const ip of net.isIPv4(r.host) ? [r.host] : (await res.resolve4(r.host).catch(() => [])).slice(0, 2)) out.push({ ip, port: r.port, proto: r.proto });
  } finally { asking = []; for (const d of far) await quiet('ip', ['route', 'del', `${d}/32`, 'table', '5160']); if (need) await applyFirewall(); }
  if (!out.length) throw new Error('Could not look up the VPN server address');
  return out;
}
async function routeServers() { for (const ip of new Set(live.endpoints.map(e => e.ip))) await run('ip', ['route', 'replace', `${ip}/32`, 'via', info.router, 'dev', LAN]); }
async function routes() {
  await routeServers();
  for (const n of ['0.0.0.0/1', '128.0.0.0/1', ...live.choices.map(c => `${c.ip}/32`)]) await run('ip', ['route', 'replace', n, 'dev', 'vpn0']);
}
const ovpnStatus = (x = '') => { try { return JSON.parse(fs.readFileSync(OVPN_STATUS.replace(/\.json$/, x + '.json'), 'utf8')); } catch { return {}; } };
// x names a tunnel's files: '' or '-b' for the one in use (vpn0) and the hot spare (vpn2), which take turns, and '-test' for one being tested (vpn1).
async function stopOpenvpn(x = '') {
  const conf = path.join(RUN, `openvpn${x}.conf`); if (!fs.existsSync(conf)) return;
  fs.rmSync(conf, { force: true }); fs.rmSync(path.join(RUN, `openvpn${x}.auth`), { force: true });
  for (let i = 0; i < 10 && !['off', undefined].includes(ovpnStatus(x).state); i++) await sleep(0.4);
  if (slots.delete(x)) listSlots();
}
// The OpenVPN service can't look into this folder, so it gets a list of the tunnels for groups.
const slots = new Set(), listSlots = () => put(path.join(RUN, 'openvpn.list'), JSON.stringify([...slots]), 'vpngw-ovpn');
const byWhom = (c, list) => list.map(e => c.type === 'wireguard' ? e : { ...e, by: 'vpngw-ovpn' });
async function startTunnel(p, c, endpoints, x, dev) {
  if (!cfg.enabled) throw new Stopped('All VPNs are switched off'); // every tunnel starts here, whatever it is for
  trace(`Connecting "${p.name}" as ${dev}, with ${c.type === 'wireguard' ? 'WireGuard' : 'OpenVPN'} to ${endpoints.map(e => `${e.ip}:${e.port}`).join(', ')}`);
  if (c.type === 'wireguard') {
    await run('ip', ['link', 'add', dev, 'type', 'wireguard']);
    const f = path.join(RUN, `wg${x}.conf`); put(f, L.wgSetconf(c, endpoints[0].ip));
    try { await run('wg', ['setconf', dev, f]); } finally { fs.rmSync(f, { force: true }); }
    for (const a of c.addresses) await run('ip', ['-4', 'addr', 'add', a, 'dev', dev]);
    await run('ip', ['link', 'set', dev, 'mtu', String(c.mtu), 'up']); return '';
  }
  const token = crypto.randomBytes(6).toString('hex'); tunnelNames.set(token, p.name); if (tunnelNames.size > 500) tunnelNames.delete(tunnelNames.keys().next().value); const auth = path.join(RUN, `openvpn${x}.auth`);
  put(auth, `${p.user || ''}\n${p.pass || ''}\n`, 'vpngw-ovpn');
  if (!['', '-b', '-test'].includes(x)) { slots.add(x); listSlots(); }
  put(path.join(RUN, `openvpn${x}.conf`), `# id ${token}\n${L.ovpnConf(c, endpoints, auth, dev)}`, 'vpngw-ovpn');
  return token;
}
async function waitOpenvpn(token, alive, x = '') {
  let s = {};
  for (let i = 0; i < 60; i++) { alive(); s = ovpnStatus(x); if (s.id === token && s.state !== 'starting') break; await sleep(0.5); }
  if (s.id !== token || s.state !== 'up') throw new Error(s.id === token && s.error || 'OpenVPN did not connect in 30 seconds');
  return s;
}
async function teardown(end = 'switched') {
  if (live) await harvest(); // count what clients moved while it is still known through which VPN
  clock(); stats.sessionEnd(end);
  for (const r of lookups) r.cancel(); lookups.clear();
  await dropProbe(); countVpn();
  if (!spare || live && live.renamed) await dropSpare(); // OpenVPN takes its address back from the name it started with, which the spare has now
  const old = live, kept = old && await lanes.adopt(old); // clients of a group or this VPN may still use it
  if (kept) for (const n of ['0.0.0.0/1', '128.0.0.0/1', ...old.choices.map(c => `${c.ip}/32`)]) await quiet('ip', ['route', 'del', n, 'dev', old.dev]);
  if (old && !kept) closing.add(old); // no group connects this VPN again before it is closed
  try {
    live = null; for (const x of SLOTS) if (!spare || spare.slot !== x) await stopOpenvpn(x);
    if (!kept && old && SLOTS.indexOf(old.slot) < 0) await stopOpenvpn(old.slot);
    if (sys.iface('vpn0')) await quiet('ip', ['link', 'del', 'vpn0']);
    if (old && !kept) await lanes.unplumb(old);
  } finally { closing.delete(old); }
  if (old && !kept) await dropRoutes(old);
  pace = { t: 0, n: 0 }; rate = quietFrom = 0; setState({ current: '', publicIp: '', country: '', resolver: '' });
}
class Stopped extends Error {}
const TUNNELS = ['vpn0', 'vpn1', 'vpn2', 'vpnx'], SLOTS = ['', '-b'], freeSlot = () => SLOTS.find(x => ![live, spare].some(t => t && t.slot === x));
// The way to a VPN server goes when no tunnel needs it any more.
async function dropRoutes(old) { const kept = [live, probe, spare, ...lanes.tunnels.values(), ...closing].filter(Boolean).flatMap(t => t.endpoints.map(e => e.ip)); for (const ip of new Set(old.endpoints.map(e => e.ip))) if (!kept.includes(ip)) await quiet('ip', ['route', 'del', `${ip}/32`]); }
const useChoices = (c, pushed) => { live.choices = dnsChoices(c, pushed); Object.assign(live, { dns: live.choices[0].ip, source: live.choices[0].source }); };
// Connects one VPN and returns only once traffic really passes. Throws otherwise.
async function bringUp(p, my, why) {
  const alive = () => { if (my !== gen) throw new Stopped('Stopped'); };
  await teardown(); info = await lanInfo(); await applyFirewall(); await isoSync(); alive();
  setState({ state: 'connecting', current: p.id, since: Date.now() });
  const c = L.parseVpn(p.text), endpoints = byWhom(c, await resolveAll(c.remotes)); alive();
  if (spare && (spare.id === p.id || sameServer(endpoints, spare))) await dropSpare(spare.id === p.id ? '' : 'The VPN that is used now has the same server');
  await lanes.drop(p.id); await lanes.gone(p.id); alive(); // it isn't ready there, or raise() would have taken it
  live = { id: p.id, type: c.type, signature: signature(p), movable: c.type === 'wireguard', dev: 'vpn0', slot: freeSlot(), endpoints: c.type === 'wireguard' ? endpoints.slice(0, 1) : endpoints, choices: [] }; useChoices(c, '');
  while (lanes.used() > lanes.most()) if (!await lanes.makeRoom(p.id) && !await lanes.yield()) break; alive(); // the default comes first
  await applyFirewall(); await routeServers();
  const token = await startTunnel(p, c, live.endpoints, live.slot, 'vpn0');
  if (token) {
    const s = await waitOpenvpn(token, alive, live.slot);
    live.gateway = s.gateway || ''; if (s.dns) { useChoices(c, s.dns); await applyFirewall(); }
  }
  await routes(); return settle(p, alive, why);
}
// Lets the hot spare take over, or a tunnel that a group or client uses already (shared). It is up already, so all it takes is the name vpn0.
async function promote(p, my, why, shared) {
  story.why.push(shared ? 'It was connected already for other clients, so it took over at once' : 'It was connected already as the hot spare, so it took over at once');
  const me = shared || spare, alive = () => { if (my !== gen) throw new Stopped('Stopped'); }, c = L.parseVpn(p.text);
  try {
    if (!shared) { await quiet('ip', ['rule', 'del', 'oif', 'vpn2', 'lookup', '5152']); await rename('vpn2', 'vpnx'); me.dev = 'vpnx'; } // out of the way of the old tunnel, whichever name that started with
    if (live) live.renamed = false; await teardown();
    setState({ state: 'connecting', current: p.id, since: Date.now() });
    const from = me.dev;
    if (shared) { await quiet('ip', ['rule', 'del', 'pref', '5097', 'oif', from, 'lookup', LANE.table(me.k)]); live = Object.assign(me, { dev: 'vpn0', movable: true, renamed: false }); } // its name was only ever its own, so OpenVPN can't take another's address with it
    else { live = { id: p.id, type: me.type, signature: me.signature, dev: 'vpn0', movable: me.type === 'wireguard', slot: me.slot, endpoints: me.endpoints, gateway: me.gateway, choices: [], renamed: me.type === 'openvpn', moved: me.moved }; spare = null; useChoices(c, me.dns); }
    await applyFirewall(); await rename(from, 'vpn0'); await routes(); alive();
    const seenAs = ((totals.vpn[p.id] || {}).ips || []).find(x => x.ip === me.ip);
    await settle(p, alive, why, { ip: me.ip, loc: seenAs ? seenAs.country : '' }); return true;
  } catch (e) { story.why.pop(); if (shared && live !== me && !(live && live.id === p.id)) { closing.add(me); await stopOpenvpn(me.slot); for (const d of [me.dev]) if (sys.iface(d)) await quiet('ip', ['link', 'del', d]); await lanes.unplumb(me); closing.delete(me); await dropRoutes(me); } if (e instanceof Stopped) throw e; log(`The ${shared ? 'tunnel of' : 'hot spare'} "${p.name}" could not take over: ${e.message}. Connecting it again`, { kind: 'spare', level: 'warn' }); return false; }
}
async function rename(from, to) {
  try { await run('ip', ['link', 'set', 'dev', from, 'name', to]); } catch { // older kernels only rename a link that is down
    await run('ip', ['link', 'set', from, 'down']); await run('ip', ['link', 'set', 'dev', from, 'name', to]); await run('ip', ['link', 'set', to, 'up']);
  }
}
const signature = p => JSON.stringify([p.id, p.text, p.user, p.pass]);
const raise = async (p, my, why) => {
  if (!cfg.enabled) throw new Stopped('All VPNs are switched off'); lanes.move(p.id);
  try { if (spare && spare.ready && spare.signature === signature(p) && await promote(p, my, why)) return; const shared = lanes.release(p); if (shared && await promote(p, my, why, shared)) return; await bringUp(p, my, why); } finally { lanes.move(''); }
};
// Waits until traffic and DNS really work through vpn0, then tells everyone about it.
async function settle(p, alive, why, known) {
  let ok = false; for (let i = 0; i < (known ? 2 : 5) && !ok; i++) { alive(); ok = await sys.healthy(); if (!ok) await sleep(1); }
  if (!ok) throw new Error('No traffic gets through this VPN');
  ok = false; for (let i = 0; i < 2 && !ok; i++) { alive(); ok = await pickDns(); }
  alive(); if (!ok) throw new Error('DNS does not work through this VPN');
  const who = known || await sys.publicIp().catch(() => sys.publicIp()).catch(() => ({ ip: '', loc: '' })); alive();
  noteIp(p.id, who.ip, who.loc, true); noteVpn(p.id, 'connects'); carrier = p.id; because = why; stats.session({ vpn: p.id, name: p.name, ip: who.ip, country: who.loc, why });
  sys.setResolv(live.dns); epoch++; writeSocks();
  fails = rounds = 0; results[p.id] = { ok: true, t: Date.now() };
  setState({ state: 'connected', since: Date.now(), error: '', publicIp: who.ip, country: who.loc });
  log(`Connected to "${p.name}"${who.ip ? `, public IP ${who.ip}` : ''}`, { kind: 'vpn', ...story }); failTold.clear(); downTold = false;
  trace(`DNS lookups go to ${live.dns}, from ${live.source}`);
  if (live.dns !== live.choices[0].ip) log(`DNS server ${live.choices[0].ip} does not answer. Using ${live.dns} through the VPN`, { kind: 'vpn', level: 'warn' });
  alertConnected(p, why); seeResolver(); void lookHome();
}
// ---- why: what the activity page says about a choice
const RULES = { speed: 'The fastest VPN comes first. Each drop in the last week counts a fifth against it', ping: 'The VPN with the shortest ping comes first. Each drop in the last week counts a fifth against it', both: 'The VPN with the best speed and ping comes first. Each drop in the last week counts a fifth against it' };
const ruleText = () => [useGroup() && `Only VPNs of the group "${useGroup().name}" are used`, best() ? RULES[rule().by] : 'VPNs are used in the order of the list'];
// What there was to choose from, in the order that counted. by: what the best is judged by, or nothing for the order of the list.
function field(list = lineup(), by = best() ? rule().by : '') {
  const known = new Map(ranking(list).map(x => [x.p, x])), order = by ? [...ranked(list.filter(ready), by).map(x => x.p), ...list.filter(p => !ready(p))] : list;
  return order.slice(0, 30).map(p => { const x = known.get(p), ping = (pingOf(p.id) || { ms: 0 }).ms; return { name: p.name, ...(x.mbps ? { mbps: x.mbps } : {}), ...(ping ? { ping } : {}), ...(x.drops ? { drops: x.drops } : {}), ...(!isOn(p) ? { note: 'off' } : full('vpn', p) ? { note: 'full' } : x.failing ? { note: 'failed' } : {}) }; });
}
let story = { why: [], list: [] }; // of the connection that is being made now
const failTold = new Map(); let downTold = false; // while no VPN works each is tried again and again. Only what is new about that is told
// ---- which VPN is best
// By the usual speed in recent tests, a fifth less for each time it dropped in the last week. VPNs that just failed come last.
const best = () => rule().order === 'best', DAY = 86400 * sys.second;
const dropsOf = id => hist.drops.filter(x => x.id === id && Date.now() - x.t < 7 * DAY).length, worth = id => 0.8 ** Math.min(dropsOf(id), 10);
const failing = id => !!results[id] && !results[id].ok && Date.now() - results[id].t < 3600 * sys.second;
// mbps is what was measured, with the provider "source". as is the same on a scale that the whole list shares, see compare() in speed.js. VPNs whose
// speed can't be compared with the others come after those, and untested ones after that.
function ranking(list = usable()) {
  const r = speedResults(), { scale, of } = speedSites.compare(list.map(p => ({ id: p.id, pool: r.pool(p.id, sourcesOf(p).map(x => x.id)) })), r, mainSource().id);
  return list.map(p => { const x = of.get(p.id); return { p, ...x, scale, drops: dropsOf(p.id), failing: failing(p.id), score: (x.comparable ? x.as : x.mbps) * worth(p.id) }; })
    .sort((a, b) => a.failing - b.failing || b.comparable - a.comparable || b.score - a.score); // equal ones stay in the order of the list
}
// Best first, for a group or the default. by: what counts, see groups.js.
const ranked = (list, by = rule().by) => by === 'speed' ? ranking(list).map(r => ({ ...r, score: r.comparable ? r.score : 0 })) : G.rank(ranking(list).map(r => ({ ...r, speed: r.comparable ? r.as : 0, ping: (pingOf(r.p.id) || { ms: 0 }).ms, worth: worth(r.p.id) })), by);
// The VPNs to try, in order. pin: begin with the one at this position, also when the best is wanted.
function ways(from, why, pin) {
  const line = lineup(), first = cfg.profiles[from], i = Math.max(0, line.indexOf(first)), all = [...line.slice(i), ...line.slice(0, i)].filter(ready), rest = best() ? ranked(usable()).map(x => x.p) : all;
  const l = pin && first && ready(first) ? [first, ...rest.filter(p => p !== first)] : rest; // one that was picked by hand may be outside the group
  const s = ['failover', 'limit'].includes(why) && (spare && spare.ready && l.find(p => spare.signature === signature(p)) || cfg.spare && l.find(p => p.id !== st.current && lanes.up(p.id))); return s ? [s, ...l.filter(p => p !== s)] : l;
}
// Results of a provider that a VPN isn't linked to are only for the person who asked, and for bringing providers onto one scale. Older results have no source.
const allSources = () => [...speedSites.BUILTIN, ...cfg.speedSources], mainSource = () => allSources().find(x => x.id === cfg.speed.source) || speedSites.BUILTIN[0];
const testable = () => cfg.profiles.filter(ready); // what a round of speed tests goes through
const sourcesOf = p => { const l = (p.providers || []).flatMap(id => allSources().find(x => x.id === id) || []); return l.length ? l : [mainSource()]; }, countsFor = p => { const l = sourcesOf(p).map(x => x.id); return x => l.includes(x.source || speedSites.MAIN); };
function speedResults() { const from = new Map(cfg.profiles.map(p => [p.id, Math.max(p.changed || 0, Date.now() - 14 * DAY)])); return speedSites.results(hist.speeds, id => from.get(id) ?? Infinity); }
let soon = 0; // when to test speeds outside the schedule: after a VPN was added, or some time after a failover
const testSoon = minutes => { if (best()) soon ||= Date.now() + minutes * 60 * sys.second; };

const after = id => { const l = lineup(), i = l.findIndex(p => p.id === id), p = l[(i + 1) % (l.length || 1)]; return p ? cfg.profiles.indexOf(p) : 0; }; // the next one in the list
// Works down the list from the given position, wrapping round once. Until one works, nothing gets out.
// VPNs that are switched off or at their data limit are passed over. why: start, retry, manual, failover, limit, failback, faster, changed or test.
// cause: the same in a sentence, for the activity page.
async function connect(from = 0, why = 'start', pin = ['manual', 'failback', 'faster', 'changed'].includes(why), cause = '') {
  const my = gen, all = ways(from, why, pin), reasons = [cause], ahead = all[0] && !pin && (spare && spare.ready && spare.id === all[0].id ? 'hot spare' : lanes.up(all[0].id) ? 'other' : '');
  if (!pin) reasons.push(...ruleText(), ahead === 'hot spare' ? `"${all[0].name}" was the hot spare, so it came first` : ahead && cfg.spare && ['failover', 'limit'].includes(why) ? `"${all[0].name}" was connected already for other clients, so it came first` : ''); story = { why: reasons, list: field() };
  if (!cfg.enabled || !all.length) { const was = outage; await disconnect(); if (cfg.enabled && lineup().some(isOn)) { outage = was; alertDown('Every VPN has reached its data limit, so clients have no internet until a period ends.'); } return false; }
  for (const p of all) {
    if (!cfg.profiles.includes(p) || !ready(p)) continue; // changed meanwhile
    try { await raise(p, my, p === all[0] ? why : 'failover'); if (because === 'failover') testSoon(cfg.speed.delay); return true; } catch (e) {
      if (e instanceof Stopped || my !== gen) return false;
      noteVpn(p.id, 'fails');
      results[p.id] = { ok: false, t: Date.now(), error: e.message }; reasons.push(`"${p.name}" was tried before and failed: ${e.message}`); st.error = `"${p.name}": ${e.message}`;
      if (failTold.get(p.id) === e.message) trace(`"${p.name}" failed again: ${e.message}`, 'warn'); else { failTold.set(p.id, e.message); log(`"${p.name}" failed: ${e.message}`, { kind: 'vpn', level: 'warn' }); }
    }
  }
  await teardown('failed'); await dropSpare(); await applyFirewall();
  const wait = Math.min(300, 15 * 2 ** rounds++); retryAt = Date.now() + wait * sys.second;
  setState({ state: 'down', since: Date.now() }); (downTold ? m => trace(m, 'warn') : as('vpn', 'error'))(`No VPN is working. Traffic stays blocked. Trying again in ${wait} seconds`); downTold = true; alertDown();
  return false;
}
async function disconnect() { if (!tests.running) outage = 0; await teardown('off'); await dropSpare(); info = await lanInfo(); await applyFirewall(); writeSocks(); setState({ state: 'stopped', since: Date.now(), error: '' }); }
async function dropped(why, test) {
  if (!cfg.enabled) return false;
  const p = cfg.profiles.find(x => x.id === st.current), next = after(st.current);
  if (live) live.dead = true; log(`"${p ? p.name : 'VPN'}" dropped: ${why}. Traffic is blocked`, { kind: 'vpn', level: 'warn' }); if (p) results[p.id] = { ok: false, t: Date.now(), error: why };
  if (p && !test) {
    lastDrop = { id: p.id, why };
    noteVpn(p.id, 'drops'); record('drops', { id: p.id, why });
    if (because === 'failback' && Date.now() - st.since < 3600 * sys.second) back.strikes.set(p.id, (back.strikes.get(p.id) || 0) + 1); else back.strikes.delete(p.id);
  }
  await harvest(); setState({ state: 'down', since: Date.now(), error: why }); stats.sessionEnd(test ? 'test' : 'dropped');
  return connect(next, 'failover', undefined, `"${p ? p.name : 'VPN'}" dropped: ${why}`); // the next one in the list, and this one last
}
// Which tunnel the proxy uses for a client that is bound to one. from is blank while it has none, and then it gets nothing.
const wayOf = (via, c, p) => { if (!via) { const dns = c && lookup.choiceOf(c, cfg) ? p.where(c, 0) : ''; return dns ? { dns } : {}; } const to = t => ({ from: LANE.from(t.k), dns: p.where(c, t.k) }), t = lanes.tunnelOf(via);
  if (lanes.isPool(via)) return { via: { pool: lanes.tunnelsOf(via).map(y => ({ id: y.id, w: lanes.weight(via, y.id), ...to(y) })), sites: lanes.sites(via) } }; return { via: t ? to(t) : { from: '', dns: '' } }; };
let proxyNow = ''; // who the proxy lets in, as accessNow for the firewall
function writeSocks() {
  proxyNow = accessKey();
  const f = path.join(RUN, 'socks.json');
  const p = writeDns(); if (!cfg.socks.enabled && !cfg.http.enabled) return fs.rmSync(f, { force: true });
  const users = cfg.clients.filter(c => can(c, 'socks') || can(c, 'http')).map(c => ({ user: c.user, salt: c.salt, hash: c.hash, ...(c.ip ? { ip: c.ip } : {}), ...wayOf(viaOf(c), c, p), ...(can(c, 'socks') ? {} : { socks: false }), ...(can(c, 'http') ? {} : { http: false }) }));
  users.push( // only works from the simulated client's own address
    { user: testLogin.user, salt: 'test', hash: hashLogin(testLogin.pass, 'test'), ip: TEST.ip, ...wayOf(testing ? testVia : '', null, p) });
  put(f, JSON.stringify({ port: cfg.socks.enabled ? cfg.socks.port : 0, http: cfg.http.enabled ? { port: cfg.http.port, pac: cfg.pac.enabled ? { mode: cfg.pac.mode, sites: cfg.pac.sites } : null } : null, names: cfg.stats.names, dns: live ? p.where(null, 0) || live.dns : DEFAULT_DNS, epoch, users }), 'vpngw-socks');
}

// ---- access that starts or ends by itself
// Looked at every second, whatever else is going on: a VPN that is connecting or a leak test must not give anyone extra time.
const accessKey = () => cfg.clients.filter(c => allowed(c)).map(c => c.id).join();
let accessNow = '', accessWait = 0, accessWas = new Map(); // accessNow: who the loaded firewall lets in. accessWas: for the log
async function accessCheck() {
  if (!info || Date.now() < accessWait) return;
  const now = new Map(cfg.clients.map(c => [c.id, look(c)]));
  for (const c of cfg.clients) {
    const a = accessWas.get(c.id), b = now.get(c.id); if (!a || a.open === b.open || [a.why, b.why].includes('off')) continue;
    as('clients')(b.open ? `Client "${c.name}" has access again` : b.why === 'data' ? `"${c.name}" reached its data limit and is blocked` : `Access for "${c.name}" ended${b.why === 'hours' ? ', by its hours' : ''}`);
  }
  accessWas = now; if (accessKey() !== proxyNow) writeSocks(); // on its own: something else may have loaded the firewall since the access ended
  if (accessKey() === accessNow) return;
  try { await applyFirewall(); } catch (e) { accessWait = Date.now() + 10 * sys.second; throw e; }
}
// Data limits of VPNs. One that reaches its limit makes way for the next, and if all have, clients stay blocked until a period ends.
let fullWas = null, leaving = false;
async function limitCheck() {
  if (!info) return;
  if (Date.now() - countedAt > 5 * sys.second && [...cfg.profiles, ...cfg.clients].some(x => x.limit)) await harvest(); // the usual count waits while a VPN connects or a leak test runs
  const now = new Set(cfg.profiles.filter(p => full('vpn', p)).map(p => p.id));
  if (fullWas) for (const p of cfg.profiles) if (now.has(p.id) !== fullWas.has(p.id)) { log(now.has(p.id) ? `"${p.name}" reached its data limit. It isn't used until the period ends` : `"${p.name}" can be used again after its data limit`, { kind: 'vpn' }); if (!now.has(p.id)) back.since.delete(p.id); }
  fullWas = now; if (!cfg.enabled || tests.running || leaving) return;
  const i = cfg.profiles.findIndex(p => p.id === st.current), go = (from, why, cause) => { leaving = true; rounds = 0; gen++; later(() => connect(from, why, undefined, cause).finally(() => { leaving = false; })); };
  if (i >= 0 && now.has(st.current)) go(after(st.current), 'limit', `"${nameOf(st.current)}" reached its data limit`);
  else if (st.state === 'stopped' && !busy && usable().length) go(0, 'start', 'A data limit ended, so a VPN can be used again');
}
let accessing = false; const doorman = setInterval(() => { void askRouter(); if (accessing) return; accessing = true; limitCheck().catch(oops).then(accessCheck).catch(oops).finally(() => { accessing = false; }); }, sys.second);

// ---- one network change at a time
let chain = Promise.resolve(), busy = 0;
const lock = fn => { busy++; const p = chain.then(fn); chain = p.catch(() => {}).finally(() => { busy--; }); return p; };
const later = fn => { lock(fn).catch(e => { setState({ state: 'down' }); st.error = e.message; oops(e); }); return {}; };
let tick = 0;
const timer = setInterval(() => { const ready = spare && spare.ready; if (busy || (++tick % 2 && !ready)) return; lock(async () => {
  await harvest();
  if (!cfg.enabled || !usable().length) return;
  if (live && st.state === 'connected') {
    if (!sys.iface('vpn0')) return dropped('the tunnel closed');
    if (ready) { // with a hot spare that works, giving up sooner costs little
      for (let i = 0; i < 3; i++) if (await sys.healthySoon()) { fails = 0; return checkDns(); }
      if (spare && spare.ready && await sys.viaIp('vpn2')) { fails = 0; return dropped('it stopped passing traffic'); }
    }
    if (!await sys.healthy()) { trace(`"${nameOf(st.current)}" did not pass traffic (${fails + 1} of 3)`, 'warn'); if (++fails >= 3) { fails = 0; return dropped('it stopped passing traffic'); } return; }
    fails = 0; checkSecure(); return checkDns();
  } else if (Date.now() >= retryAt) { trace('Trying again'); return connect(0, 'retry', undefined, 'No VPN worked before, so each is tried again from time to time'); }
}).catch(oops); }, 2.5 * sys.second);

// Another server through the same VPN comes first, because that cuts nobody off. Only when none answers is the VPN given up.
async function checkDns() {
  const was = live.dns, first = live.choices[0].ip;
  if (await answers(was)) dnsFails = 0;
  else if (++dnsFails < 3) return trace(`DNS server ${was} did not answer (${dnsFails} of 3)`, 'warn');
  else if (!await pickDns()) { dnsFails = 0; return dropped('its DNS stopped working'); }
  else if (live.dns !== was) { log(`DNS server ${was} stopped answering. Using ${live.dns} through the same VPN`, { kind: 'vpn', level: 'warn' }); return seeResolver(); }
  if (live.dns !== first && Date.now() >= dnsBack) { await pickDns(); if (live.dns === first) log(`DNS server ${first} answers again and is back in use`, { kind: 'vpn' }); seeResolver(); }
}

// ---- speed checks
// Each VPN is tested with its own providers, in order, until one works. The one in use is tested in place; any other through vpn1, a second tunnel that only
// this process can use. Clients stay on vpn0 throughout. Only the short set-up steps hold the lock.
let probe = null, speeding = '', pending = null, nextSpeed = 0;
const clockOf = at => at || stats.quietClock(); // a blank time of day means the quietest hour
const planSpeed = first => { nextSpeed = cfg.speed.mode === 'off' ? 0 : cfg.speed.mode === 'daily' ? nextAt(clockOf(cfg.speed.at)) : Date.now() + (first ? 120 : cfg.speed.every * 3600) * sys.second; };
planSpeed(true); stats.findQuiet().then(() => { if (cfg.speed.mode === 'daily') planSpeed(); }).catch(() => {});
// Tunnels that are being closed. Their server stays allowed until they are gone, or their last packets would run into the backup block.
const closing = new Set();
async function dropProbe() {
  const old = probe; probe = null; if (old) closing.add(old);
  tally(old, 'vpn1');
  await stopOpenvpn('-test');
  if (sys.iface('vpn1')) await quiet('ip', ['link', 'del', 'vpn1']);
  if (!old) return; closing.delete(old);
  await quiet('ip', ['rule', 'del', 'oif', 'vpn1', 'lookup', '5151']); await dropRoutes(old);
}
const undisturbed = on => () => { if (st.current !== on || st.state !== 'connected' || tests.running || !cfg.enabled) throw new Stopped('Interrupted'); };
class Untestable extends Error {}
async function measure(p, sources) { // returns what the first provider that works measured, and which ones failed before it
  const on = st.current, ok = undisturbed(on); ok();
  const res = viaVpn(), lookup = async h => { const ip = net.isIPv4(h) ? h : (await res.resolve4(h).catch(() => [])).find(L.isPublic); ok(); if (!ip) throw new Error('Could not look up the speed test site'); return ip; };
  const run1 = async (dev, t) => {
    const failed = []; for (const source of sources) try { const test = () => sys.speed(dev, source, lookup); return { ...await (source.kind === 'ookla' ? onlyThrough(dev, { ...await nameServer(dev, t), wg: parsed(cfg.profiles.find(p => p.id === t.id)).type === 'wireguard' }, test) : test()), source, failed }; } catch (e) { if (e instanceof Stopped) throw e; ok(); failed.push({ source, error: e.message, detail: e.detail }); }
    throw Object.assign(new Error(failed.at(-1).error), { failed });
  };
  if (p.id === on) { // clients share this tunnel, so count what they moved too: a busy VPN is not a slow one
    const r = await run1('vpn0', { ...live, backups: live.choices.map(x => x.ip), still: () => true }); ok(); return { ...r, bps: Math.max(r.bps, r.all) };
  }
  const shared = lanes.tunnels.has(p.id), r = await beside(p, run1); return shared ? { ...r, bps: Math.max(r.bps, r.all) } : r;
}
// Ookla's tool can't be told reliably which way to go. So its user gets a way of its own, into the tunnel under test, and the firewall closes all others.
let ookla = null; // { dev, dns } while it may run
// It looks names up itself, and a VPN's first DNS server may not do. Only the VPN in use moves on to another one on its own, so this finds one that works.
// The tool also asks for the IPv6 address and takes "no such name" there for both, as musl does. Some VPNs' servers say that to keep IPv6 out.
async function nameServer(dev, t) {
  if (!cfg.speed.ookla) throw new Error('Accept Ookla\'s terms first. Open Ookla Speedtest under Speed test providers');
  let first = null; const ask = async (server, type) => { const r = await sys.probe(dev, { dns: { server, name: 'www.speedtest.net', type } }).catch(() => ({ status: 'no answer', answers: [] })); if (!t.still()) throw new Stopped('Interrupted'); return r; };
  for (const ip of new Set([t.dns, ...t.backups])) {
    if (!(await ask(ip, 'A')).answers.some(a => a.type === 'A' && L.isPublic(a.value))) continue;
    const { status } = await ask(ip, 'AAAA'); first ||= { ip, status }; if (status !== 'NOERROR') continue;
    if (ip !== t.dns) log(`Ookla Speedtest can't use DNS server ${t.dns} of "${nameOf(t.id)}". It uses ${ip} through the same VPN`, { kind: 'checks' }); return { ip, status };
  }
  if (first) return first; throw new Error('No DNS server of this VPN finds the address of Ookla\'s website');
}
async function onlyThrough(dev, dns, fn) {
  const me = { dev, dns: dns.ip, wg: dns.wg }, uid = sys.uid('vpngw-speed'), rule = ['rule', 'del', 'pref', '5093'];
  try {
    await lock(async () => {
      if (!sys.iface(dev)) throw new Stopped('Interrupted'); ookla = me; for (const _ of [1, 2]) await quiet('ip', rule); await run('ip', ['route', 'replace', 'default', 'dev', dev, 'table', '5164']);
      await run('ip', ['rule', 'add', 'pref', '5093', 'uidrange', `${uid}-${uid}`, 'lookup', '5164']); await run('ip', ['rule', 'add', 'pref', '5093', 'fwmark', L.SPEED_MARK, 'lookup', '5164']);
      if (me.wg) await run('wg', ['set', dev, 'fwmark', L.CARRIER_MARK]); await applyFirewall(); // the mark stays: without the tool it means nothing
    });
    return await fn().catch(async e => { // while its way is still open, it is looked at from where the tool stands
      if (e instanceof Stopped || e.missing) throw e; const seen = await Promise.all([sys.ookla({ cmd: 'why' }).then(r => r.text || r.error, x => x.message), ...[['ip', ['-4', 'rule', 'show']], ['ip', ['-4', 'route', 'show', 'table', '5164']], ['ip', ['-4', 'route', 'get', dns.ip, 'uid', String(uid)]], ['ip', ['-4', 'route', 'get', dns.ip, 'mark', L.SPEED_MARK]], ['nft', ['-t', 'list', 'table', 'inet', 'vpngw']]].map(async ([c, a]) => `$ ${c} ${a.join(' ')}\n${(await quiet(c, a) || 'no answer').trim()}`)]);
      throw Object.assign(new Error(e.message), { detail: [e.message, `Ookla Speedtest through ${dev}, DNS server ${dns.ip} (IPv6: ${dns.status})`, ...seen].join('\n\n') });
    });
  } finally { await lock(async () => { if (ookla !== me) return; ookla = null; await applyFirewall(); for (const _ of [1, 2]) await quiet('ip', rule); await quiet('ip', ['route', 'flush', 'table', '5164']); }); }
}
const sameServer = (endpoints, tunnel) => endpoints.some(e => tunnel.endpoints.some(x => x.ip === e.ip));
async function endpointsOf(c, ok) { // looked up through the VPN in use
  const res = viaVpn(); let endpoints = [];
  for (const r of c.remotes) for (const ip of net.isIPv4(r.host) ? [r.host] : (await res.resolve4(r.host).catch(() => [])).slice(0, 2)) endpoints.push({ ip, port: r.port, proto: r.proto });
  ok(); if (!endpoints.length) throw new Error('Could not look up the VPN server address');
  if (c.type === 'wireguard') endpoints = endpoints.slice(0, 1);
  if (sameServer(endpoints, live)) throw new Untestable('Uses the same server as the VPN in use, so it cannot be connected beside it');
  return byWhom(c, endpoints);
}
// Gives a tunnel beside the one in use its own way out, and returns the public address it has there.
async function wayOut(dev, table, alive) {
  sys.loosePath(dev); await quiet('ip', ['rule', 'del', 'oif', dev, 'lookup', table]);
  await run('ip', ['route', 'replace', 'default', 'dev', dev, 'table', table]); await run('ip', ['rule', 'add', 'pref', '5092', 'oif', dev, 'lookup', table]); // without a number, Linux takes the one before the first rule, which the next version may need for the lock
  let ip = ''; for (let i = 0; i < 4 && !ip; i++) { alive(); ip = await sys.viaIp(dev); if (!ip) await sleep(1); }
  alive(); if (!ip) throw new Error('No traffic gets through this VPN'); return ip;
}
// Connects a VPN through vpn1, beside the one in use, and runs fn once traffic passes. The hot spare is connected already. Every VPN is pinged while
// it is connected for something else. ping: false if fn does that itself, or has no time for it.
async function beside(p, fn, ping = true) {
  const ok = undisturbed(st.current); ok();
  if (spare && spare.id === p.id) {
    const me = spare, ip = me.ready && await sys.viaIp('vpn2'); ok(); if (ip && spare === me) { const r = await fn('vpn2', { ...tunnelOf(L.parseVpn(p.text), 'vpn2', me, me.dns), still: () => spare === me }); ok(); return r; }
    await lock(async () => { if (spare === me) { await dropSpare(); await applyFirewall(); } }); ok();
  }
  const own = lanes.tunnels.get(p.id); if (own) { // a group or a client uses it, so it is tried in place
    if (!own.ready) throw new Untestable('It is just being connected'); const dev = own.dev, r = await fn(dev, laneTunnel(own)); ok(); if (own.dev !== dev) throw new Stopped('Interrupted'); return r;
  }
  if (lanes.used() >= lanes.most()) throw new Untestable('The maximum number of connected VPNs is reached');
  const c = L.parseVpn(p.text), endpoints = await endpointsOf(c, ok);
  const me = { id: p.id, endpoints }, alive = () => { ok(); if (probe !== me) throw new Stopped('Interrupted'); };
  try {
    const token = await lock(async () => {
      ok(); await dropProbe(); if (spare && sameServer(endpoints, spare)) await dropSpare(); probe = me; await applyFirewall();
      for (const ip of new Set(endpoints.map(e => e.ip))) await run('ip', ['route', 'replace', `${ip}/32`, 'via', info.router, 'dev', LAN]);
      return startTunnel(p, c, endpoints, '-test', 'vpn1');
    });
    const s = token ? await waitOpenvpn(token, alive, '-test') : {};
    alive(); noteIp(p.id, await wayOut('vpn1', '5151', alive));
    const t = { ...tunnelOf(c, 'vpn1', me, s.dns), still: () => probe === me }; if (ping) { await pingVia(p, t).catch(() => {}); alive(); }
    const r = await fn('vpn1', t); alive(); return r;
  } finally { await lock(async () => { if (probe === me) { await dropProbe(); await applyFirewall(); } }); }
}
// ---- pings and DNS lookups through a tunnel
// Each goes through the tunnel it is about and no other way: probe.py ties its sockets to the tunnel's device, and the firewall lets nothing of it out elsewhere.
const pings = reach.createPings(path.join(DIR, 'pings.json'), put, 10 * sys.second), pingOf = pings.of; // pingOf: what to compare VPNs by
let reaching = '', pingAt = Date.now() + 30 * sys.second, othersAt = 0, pingingUp = false; // reaching: the VPN that is connected for a ping or a lookup
const planPings = () => { pingAt = Date.now() + 30 * sys.second; othersAt = Date.now() + cfg.ping.others * 3600 * sys.second; }; planPings();
// dns: what its lookups use. servers: every address that may be the VPN server's own.
const tunnelOf = (c, dev, { id, endpoints, gateway = '' }, pushed = '') => ({ id, dev, dns: plainOnly(cfg.dns) || pushed || c.dns[0] || DEFAULT_DNS, backups: dnsChoices(c, pushed, { endpoints }).map(x => x.ip), servers: reach.targets({ gateway, dns: [pushed, ...c.dns], endpoints }) });
const laneTunnel = t => { const dev = t.dev, p = cfg.profiles.find(x => x.id === t.id); return p && { ...tunnelOf(parsed(p), dev, t, (t.choices.find(x => x.source === 'the VPN server') || {}).ip), dns: t.dns, still: () => lanes.tunnels.get(t.id) === t && t.dev === dev }; }; // one that a group or a client uses
// Every tunnel that passes traffic now.
function tunnelsUp() {
  const at = (me, dev, pushed, more) => { const p = cfg.profiles.find(x => x.id === me.id); return p && { ...tunnelOf(L.parseVpn(p.text), dev, me, pushed), ...more }; }, was = live, next = spare;
  return [live && st.state === 'connected' && at(live, 'vpn0', (live.choices.find(x => x.source === 'the VPN server') || {}).ip, { dns: live.dns, still: () => live === was }), spare && spare.ready && at(spare, 'vpn2', spare.dns, { still: () => spare === next }), ...[...lanes.tunnels.values()].filter(t => t.ready).map(laneTunnel)].filter(Boolean);
}
async function pingVia(p, t) {
  const { pings: got } = await sys.probe(t.dev, { ping: [...new Set([...t.servers, ...reach.INTERNET])] });
  if (!t.still()) throw new Stopped('Interrupted'); if (cfg.profiles.includes(p)) pings.add(p.id, reach.result(got, t.servers));
}
async function pingUp() { // those that are connected, side by side. Nobody notices
  pingingUp = true; try { await Promise.all(tunnelsUp().map(t => pingVia(cfg.profiles.find(p => p.id === t.id), t).catch(e => { if (!(e instanceof Stopped)) trace(`Ping through "${nameOf(t.id)}" failed: ${e.message}`, 'warn'); }))); } finally { pingingUp = false; }
}
// Runs fn(tunnel) with a tunnel of this VPN. If it has none, it is connected beside the others for just that long.
async function through(p, fn) {
  const t = tunnelsUp().find(x => x.id === p.id); if (t) return fn(t);
  reaching = p.name;
  for (let i = 0; back.trying; i++) { if (i >= 40) throw new Error('The gateway is busy trying another VPN. Try again in a minute'); await sleep(0.5); }
  return beside(p, (dev, x) => fn(x), false);
}
async function pingRound(list) {
  try {
    for (const p of list) {
      if (!cfg.profiles.includes(p)) continue; reaching = p.name;
      try { await through(p, t => pingVia(p, t)); } catch (e) {
        if (e instanceof Stopped || !cfg.enabled) return log('The ping test was interrupted', { kind: 'checks' });
        if (cfg.profiles.includes(p)) pings.add(p.id, { ...reach.FAILED, error: e.message, ...(e instanceof Untestable ? { skipped: true } : {}) });
      }
    }
  } finally { reaching = ''; }
}
// The address, or that of the name, is pinged through one VPN. Blank: its server, as in every other ping test.
async function pingTo(p, t, host) {
  if (!host) { await pingVia(p, t); const r = pings.last(p.id) || reach.FAILED; return { ...r, vpn: p.name, name: '' }; }
  let ip = host; if (!net.isIPv4(host)) { const r = await sys.probe(t.dev, { dns: { server: t.dns, name: host, type: 'A' } }); if (!t.still()) throw new Stopped('Interrupted'); ip = (r.answers.find(a => a.type === 'A') || {}).value; if (!ip) throw bad('name', `No IPv4 address was found for "${host}"`); }
  if (inLan(ip)) throw bad('name', 'That address is on your local network, which can\'t be reached through a VPN');
  const { pings: got } = await sys.probe(t.dev, { ping: [ip] }); if (!t.still()) throw new Stopped('Interrupted'); return { ...reach.result(got, [ip]), ip, vpn: p.name, name: host };
}
function canReach(p) { // p: a VPN that may have to be connected for it, if only one
  if (tests.running) throw new Error('Wait for the leak test to finish'); if (p && tunnelsUp().some(t => t.id === p.id)) return;
  if (st.state !== 'connected') throw new Error('Connect a VPN first');
  if (speeding) throw new Error('A speed test is already running'); if (reaching) throw new Error('A ping or DNS lookup is already running'); if (p && full('vpn', p)) throw new Error('This VPN has reached its data limit');
}
// ---- hot spare
// Optional: the VPN that would be next stays connected as vpn2, which only this process can use. When the one in use drops, it takes over
// without connecting first. It never takes over by itself: connect() decides, as always.
let spare = null, sparing = false, spareError = ''; const benched = new Map(); // benched: VPN id -> { until, n } after it could not be kept ready
async function dropSpare(why = '', list) { // why: for the activity page, if it says nothing else about it
  const old = spare; spare = null; if (old && old.ready) (why ? as('spare') : m => trace(m))(`The hot spare "${old.name}" was closed`, { why: [why], list }); if (old) closing.add(old);
  for (const dev of ['vpn2', 'vpnx']) tally(old, dev);
  if (old) await stopOpenvpn(old.slot);
  for (const dev of ['vpn2', 'vpnx']) if (sys.iface(dev)) await quiet('ip', ['link', 'del', dev]);
  if (!old) return; closing.delete(old);
  await quiet('ip', ['rule', 'del', 'oif', 'vpn2', 'lookup', '5152']); await dropRoutes(old);
}
const nextUp = () => lanes.used() - (spare ? 1 : 0) >= lanes.most() ? null : ways(after(st.current), 'spare').find(p => p.id !== st.current && !lanes.tunnels.has(p.id) && !lanes.wanted(p.id) && !((benched.get(p.id) || {}).until > Date.now()));
function bench(p, e) { const n = (benched.get(p.id) || { n: 0 }).n; benched.set(p.id, { n: n + 1, until: Date.now() + Math.min(360, 10 * 2 ** n) * 60 * sys.second }); spareError = `"${p.name}": ${e.message}`; }
const restText = p => `It is tried again in ${Math.max(1, Math.round((benched.get(p.id).until - Date.now()) / (60 * sys.second)))} minutes`;
async function spareCheck() {
  const want = cfg.spare ? nextUp() : null;
  if (spare && (!want || spare.signature !== signature(want))) {
    const why = !cfg.spare ? 'Keeping a hot spare was switched off' : !want ? 'There is no other VPN to keep ready' : want.id === spare.id ? 'Its file or login was changed' : `"${want.name}" comes next now`;
    await lock(async () => { await dropSpare(why, want && want.id !== spare?.id ? field() : undefined); await applyFirewall(); });
  }
  if (!want) return;
  if (spare) {
    const me = spare; if (Date.now() < me.next) return;
    const ip = await sys.viaIp('vpn2'); if (spare !== me) return;
    if (ip) { Object.assign(me, { ip, fails: 0, next: Date.now() + 30 * sys.second }); return noteIp(me.id, ip); }
    if (!cfg.enabled || ++me.fails < 2) return;
    results[me.id] = { ok: false, t: Date.now(), error: 'It stopped passing traffic while it was the hot spare' }; bench(want, new Error('It stopped passing traffic')); log(`The hot spare "${want.name}" stopped passing traffic`, { kind: 'spare', level: 'warn', why: [restText(want)] });
    return lock(async () => { if (spare === me) { await dropSpare(); await applyFirewall(); } });
  }
  const p = want, on = st.current, me = { id: p.id, name: p.name, signature: signature(p), ready: false, fails: 0, next: 0, ip: '', dns: '', endpoints: [] };
  const ok = undisturbed(on), alive = () => { ok(); if (spare !== me) throw new Stopped('Interrupted'); };
  try {
    const c = L.parseVpn(p.text); me.type = c.type; me.endpoints = await endpointsOf(c, ok);
    const token = await lock(async () => {
      ok(); await dropSpare(); if (probe && sameServer(me.endpoints, probe)) throw new Stopped('Interrupted');
      me.slot = freeSlot(); spare = me; await applyFirewall();
      for (const ip of new Set(me.endpoints.map(e => e.ip))) await run('ip', ['route', 'replace', `${ip}/32`, 'via', info.router, 'dev', LAN]);
      return startTunnel(p, c, me.endpoints, me.slot, 'vpn2');
    });
    if (token) { const s = await waitOpenvpn(token, alive, me.slot); me.dns = s.dns || ''; me.gateway = s.gateway || ''; }
    alive(); me.ip = await wayOut('vpn2', '5152', alive); noteIp(p.id, me.ip);
    Object.assign(me, { ready: true, next: Date.now() + 30 * sys.second }); benched.delete(p.id); spareError = ''; results[p.id] = { ok: true, t: Date.now() }; log(`"${p.name}" is connected as the hot spare`, { kind: 'spare', list: field(), why: [`It is the next one after "${nameOf(on)}"`, ...ruleText(),
      ...[...benched].filter(([id, b]) => b.until > Date.now() && nameOf(id) && id !== on).slice(0, 5).map(([id]) => `"${nameOf(id)}" is left out for now, because it could not be kept ready`)] });
  } catch (e) {
    await lock(async () => { if (spare === me && !me.ready) { await dropSpare(); await applyFirewall(); } });
    if (e instanceof Stopped || !cfg.enabled) return;
    bench(p, e); if (!(e instanceof Untestable)) results[p.id] = { ok: false, t: Date.now(), error: e.message }; log(`"${p.name}" could not be connected as the hot spare: ${e.message}`, { kind: 'spare', level: 'warn', why: [restText(p)] });
  }
}
async function speedRound(list, auto, only) { // returns what was measured by VPN id, or null if the VPN in use changed meanwhile. only: with this provider
  const began = Date.now(), out = new Map(), note = (p, source, { detail, ...o }) => { if (o.error) trace(`Speed test of "${p.name}" with ${source.name} failed: ${o.error}`, 'warn'); record('speeds', { id: p.id, name: p.name, ...o, auto, source: source.id, via: source.name }); if (detail) void keepLog('speeds', hist.speeds[0].t, began, detail); };
  try {
    for (const p of list) {
      speeding = p.name;
      try { const r = await measure(p, only ? [only] : sourcesOf(p)), mbps = Math.round(r.bps / 1e5) / 10; for (const x of r.failed) note(p, x.source, { error: x.error, detail: x.detail }); note(p, r.source, { mbps, ms: r.ms }); trace(`Speed test of "${p.name}" with ${r.source.name}: ${mbps} Mbps, ${r.ms} ms`); out.set(p.id, { source: r.source.id, mbps }); results[p.id] = { ok: true, t: Date.now() }; } catch (e) {
        if (e instanceof Stopped || !cfg.enabled) return null;
        if (e.failed) for (const x of e.failed) note(p, x.source, { error: x.error, detail: x.detail }); else note(p, only || sourcesOf(p)[0], { error: e.message, link: true });
      }
    }
    return out;
  } finally { speeding = ''; }
}
const moves = () => best() && !chosen(); // whether speed may change the VPN in use
const fresh = speeds => speedSites.compare([...speeds].map(([id, x]) => ({ id, pool: [x] })), speedResults(), mainSource().id);
function faster(speeds) { // the best other VPN, if the one in use is worse than it by the chosen margin
  if (!speeds || !speeds.has(st.current)) return null;
  const l = G.rank([...fresh(speeds).of].filter(([id]) => id === st.current || usable().some(p => p.id === id)).map(([id, x]) => ({ p: { id }, speed: x.comparable ? x.as : 0, ping: (pingOf(id) || { ms: 0 }).ms, worth: worth(id), failing: false })), rule().by);
  const mine = l.find(x => x.p.id === st.current), top = l.find(x => x !== mine); return mine.score && top && mine.score < top.score * (1 - cfg.speed.slower / 100) ? top.p.id : null;
}
// Two VPNs are only switched between after a test of both with the same provider: one they share, or else one that works for the VPN to go to.
function shared(from, to) { const r = speedResults(), all = sourcesOf(to), good = all.filter(x => r.works(to.id, x.id)), l = good.length ? good : all, mine = sourcesOf(from); return l.find(x => mine.includes(x)) || l[0]; }
// If no VPN was tested with both of two providers, their results can't be compared. Then the VPN in use is, without bothering clients.
async function calibrate(speeds, auto) { // returns false if it was interrupted
  const { scale, of } = fresh(speeds), on = cfg.profiles.find(p => p.id === st.current); if (!on) return true;
  for (const s of new Set([...of.values()].filter(x => !x.comparable && x.source).map(x => x.source))) {
    const need = [scale, s].filter(x => !speedResults().works(on.id, x)).map(id => allSources().find(x => x.id === id)).filter(Boolean);
    for (const source of need) { const r = await speedRound([on], auto, source); if (!r) return false; if (!r.size) break; }
  }
  return true;
}
async function speedCheck(auto) {
  if (speeding || tests.running || st.state !== 'connected') return;
  if (pending && (pending.from !== st.current || !moves() || !usable().some(p => p.id === pending.id))) pending = null;
  if (pending && Date.now() >= pending.at) { // the delay is over: measure both again before deciding
    const want = pending, two = [want.from, want.id].map(id => cfg.profiles.find(p => p.id === id)), r = await speedRound(two, true, shared(...two)); if (!r || pending !== want) return;
    pending = null; if (faster(r) !== want.id) return log(`Staying on "${nameOf(want.from)}". It is no longer much slower`, { kind: 'vpn', list: field() });
    return lock(async () => {
      const i = cfg.profiles.findIndex(p => p.id === want.id); if (i < 0 || !ready(cfg.profiles[i]) || st.current !== want.from || st.state !== 'connected' || !moves()) return;
      log(`"${nameOf(want.from)}" is still much slower. Switching to "${nameOf(want.id)}"`, { kind: 'vpn' }); await connect(i, 'faster', undefined, `"${nameOf(want.from)}" was much slower in two tests`);
    });
  }
  const early = auto && cfg.speed.mode !== 'off' && soon && Date.now() >= soon;
  if (auto && !early && !(nextSpeed && Date.now() >= nextSpeed)) return;
  const late = auto && !early && cfg.speed.mode === 'daily' && Date.now() - nextSpeed > 2 * 3600e3; planSpeed(); if (late) return; // the quiet hour has passed: wait for the next one
  const asked = soon, r = await speedRound(testable(), auto); if (!r || [best() && rule(), ...cfg.groups.filter(g => g.order === 'best')].some(x => x && x.by !== 'ping') && !await calibrate(r, auto)) return; const id = faster(r);
  if (soon === asked) soon = 0; // not if a VPN was added meanwhile: it still has to be tested
  if (!id || !moves()) pending = null;
  if (!pending) log('The speed tests are finished', { kind: 'checks', list: field(), why: [!nameOf(st.current) ? '' : id && moves() ? '' : !best() ? `"${nameOf(st.current)}" stays in use, because VPNs are used in the order of the list` : chosen() ? `"${nameOf(st.current)}" stays in use, because you picked it by hand` : !r.has(st.current) ? `"${nameOf(st.current)}" stays in use, because it could not be tested` : `"${nameOf(st.current)}" stays in use, because no other VPN is at least ${cfg.speed.slower}% better`] });
  if (!id || !moves()) return;
  if (!pending) { pending = { from: st.current, id, at: Date.now() + cfg.speed.delay * 60 * sys.second }; log(`"${nameOf(st.current)}" is much slower than "${nameOf(id)}". Checking again in ${cfg.speed.delay} minutes before switching`, { kind: 'vpn', list: field(), why: [`A VPN has to be at least ${cfg.speed.slower}% better than the one in use`] }); }
}
// ---- going back up the list
// VPNs above the one in use are tried through vpn1, so clients notice nothing until the switch itself. One that drops soon after
// the gateway went back to it has to work twice as long the next time, and so on, up to a day.
const back = { on: '', since: new Map(), strikes: new Map(), next: 0, ready: '', readyAt: 0, due: 0, trying: '' };
function above() {
  if (st.state !== 'connected') return [];
  const line = lineup(), at = line.findIndex(p => p.id === st.current), l = line.slice(0, at < 0 ? line.length : at).filter(ready); return cfg.failback.to === 'first' ? l.slice(0, 1) : l;
}
const chosen = () => because === 'manual' && !cfg.failback.manual ? 'manual' : ''; // a reason to stay
const mustLast = id => { const n = back.strikes.get(id) || 0; return Math.min(1440, (n ? Math.max(cfg.failback.after, 5) : cfg.failback.after) * 2 ** n) * 60 * sys.second; };
const restart = () => { back.since.clear(); Object.assign(back, { on: st.current, next: 0, ready: '', due: 0 }); };
async function failbackCheck() {
  const f = cfg.failback, now = Date.now(); if (back.on !== st.current) restart();
  if (best() || f.mode === 'off' || chosen() || !above().length) { back.since.clear(); back.ready = ''; back.due = 0; return; }
  if (f.mode === 'daily') {
    back.due ||= nextAt(clockOf(f.at)); if (now < back.due) return;
    if (now > back.due + (f.wait + 1) * 3600 * sys.second) { back.due = nextAt(clockOf(f.at)); back.ready = ''; return; }
  }
  if (now >= back.next) {
    back.next = now + f.every * 60 * sys.second; let pick = null;
    try {
      for (const p of above()) {
        back.trying = p.name;
        try { await beside(p, () => {}); } catch (e) {
          if (e instanceof Stopped || !cfg.enabled) return;
          if (e instanceof Untestable) { if (f.mode === 'daily') { pick = p; break; } continue; } // worth one try a day
          (back.since.delete(p.id) ? as('vpn', 'warn') : m => trace(m))(`"${p.name}" doesn't work yet: ${e.message}`, { why: [`"${nameOf(st.current)}" stays in use`] }); results[p.id] = { ok: false, t: Date.now(), error: e.message }; continue;
        }
        results[p.id] = { ok: true, t: Date.now() }; if (!back.since.has(p.id)) { back.since.set(p.id, Date.now()); log(`"${p.name}" works again`, { kind: 'vpn', why: [`It is higher in your list than "${nameOf(st.current)}"`, f.mode === 'stable' && `It is used once it has worked for ${Math.round(mustLast(p.id) / (60 * sys.second))} minutes`] }); }
        if (f.mode === 'daily' || Date.now() - back.since.get(p.id) >= mustLast(p.id)) { pick = p; break; }
      }
    } finally { back.trying = ''; }
    if (!pick) back.ready = ''; else if (back.ready !== pick.id) { back.ready = pick.id; back.readyAt = Date.now(); trace(`"${pick.name}" may be used again${f.wait ? '. Waiting for a quiet moment' : ''}`); }
  }
  if (!back.ready || (f.wait && !(quietFrom && Date.now() - quietFrom >= 120 * sys.second) && Date.now() - back.readyAt < f.wait * 3600 * sys.second)) return;
  const id = back.ready, from = st.current;
  return lock(async () => {
    const i = cfg.profiles.findIndex(p => p.id === id); if (i < 0 || st.current !== from || chosen() || !above().some(p => p.id === id)) return;
    log(`Switching back to "${nameOf(id)}"`, { kind: 'vpn' }); await connect(i, 'failback', undefined, `It works again and is higher in your list than "${nameOf(from)}"`); if (st.current !== id) back.strikes.set(id, (back.strikes.get(id) || 0) + 1); restart();
  });
}
function failbackView() { // what the page says about it
  if (best()) return chosen() && st.state === 'connected' && usable().length > 1 ? { name: '', state: 'picked', at: 0 } : null;
  const f = cfg.failback, l = above(); if (f.mode === 'off' || !l.length || tests.running) return null;
  if (chosen()) return { name: l[0].name, state: chosen(), at: 0 };
  if (back.ready && nameOf(back.ready)) return { name: nameOf(back.ready), state: 'quiet', at: back.readyAt + f.wait * 3600 * sys.second };
  if (f.mode === 'daily') return { name: l[0].name, state: 'daily', at: back.due || nextAt(clockOf(f.at)) };
  const p = l.find(x => back.since.has(x.id)); return p ? { name: p.name, state: 'steady', at: back.since.get(p.id) + mustLast(p.id) } : { name: l[0].name, state: 'waiting', at: back.next };
}

// ---- groups, and VPNs of single clients
const lanes = createLanes({ ownDns, sys, run, quiet, log: as('vpn'), trace, oops, field, RULES, sleep, Stopped, LAN, allowed, isOn, ready, signature, dnsChoices, startTunnel, waitOpenvpn, stopOpenvpn, dropRoutes, closing, tally, rename, noteIp, noteVpn, inNet: L.inNet, parse: parsed, rank: ranked, viaOf, canPool: () => poolOk, speeds: list => ranking(list).map(r => [r.p.id, r.comparable ? r.as : 0]),
  cfg: () => cfg, info: () => info, live: () => live, state: () => st, testing: () => testing && testVia ? lanes.vpnOf(testVia) : '',
  apply: async () => { if (!info) return; await applyFirewall(); writeSocks(); },
  others: () => [live, spare, probe].filter(Boolean).length,
  announce: (...a) => { if (!tests.running) announce(...a); },
  time: (id, ms) => { const o = totals.vpn[id] ||= {}; o.ms = (o.ms || 0) + ms; stats.vpnAdd(id, 'ms', ms, nameOf(id)); dirty = true; },
  result: (id, o) => { results[id] = { t: Date.now(), ...o }; }, resultOf: id => results[id], recordDrop: (id, why) => record('drops', { id, why }), daily: at => nextAt(clockOf(at)),
  // The VPN may be the hot spare now, or in a speed test. What clients need comes first.
  async release(id) { if (spare && spare.id === id) await lock(async () => { if (spare && spare.id === id) await dropSpare('Clients need this VPN now'); }); if (probe && probe.id === id) await lock(async () => { if (probe && probe.id === id) await dropProbe(); }); },
  async giveUpSpare() { if (!spare) return false; await lock(async () => { await dropSpare('Another VPN was needed, and no more may be connected at once'); await applyFirewall(); }); return true; },
  // Names of VPN servers are looked up through a VPN that works. Only without one is the way around it opened for a moment, as for the default.
  async servers(c) {
    const t = st.state === 'connected' && live || [...lanes.tunnels.values()].find(x => x.ready); let list = [];
    if (t && c.remotes.some(r => !net.isIPv4(r.host))) { const res = t === live ? viaVpn() : sys.resolver([t.dns], 4000, LANE.from(t.k)); for (const r of c.remotes) for (const ip of net.isIPv4(r.host) ? [r.host] : (await res.resolve4(r.host).catch(() => [])).slice(0, 2)) list.push({ ip, port: r.port, proto: r.proto }); }
    if (!list.length) list = await resolveAll(c.remotes); return byWhom(c, c.type === 'wireguard' ? list.slice(0, 1) : list);
  },
  async routeTo(endpoints) { for (const ip of new Set(endpoints.map(e => e.ip))) await run('ip', ['route', 'replace', `${ip}/32`, 'via', info.router, 'dev', LAN]); } });

// ---- leak watch
// The lock in the routing, from lockdown.sh: devices never use the route to the home router, even while there is no firewall.
// 5160 has the routes for looking up VPN servers' names and 5161 the other local networks.
const LOCK = L.lockRules(LAN);
const lost = new Set(); let routesLost = false, awaySet = false; // lost: rules that were gone since the leak watch last looked. They are put back at once, wherever that is noticed
let locking = Promise.resolve();
// Compares whole rules: another one with the same number is not the lock. "ip" has an order of its own, and names for 17 and 6.
const sameRule = text => text.replace('/0xffffffff', '').replace(/\budp\b/, '17').replace(/\btcp\b/, '6').split(' ').sort().join(' ');
const routeLock = () => locking = locking.catch(() => {}).then(async () => { // adds what is missing, one call at a time
  const there = new Set(JSON.parse(await run('ip', ['-j', 'rule', 'show'])).map(r => sameRule(isolated.ruleText(r)))), has = n => there.has(sameRule(`${n} ${all[n]}`)), all = away() ? { ...LOCK, ...AWAY } : LOCK, gone = Object.keys(all).filter(n => !has(n)).sort((a, b) => /goto/.test(all[a]) - /goto/.test(all[b])); // goto needs its target
  for (const n of gone) await run('ip', ['rule', 'add', 'pref', n, ...all[n].split(' ')]);
  if (!away()) for (const n of Object.keys(AWAY)) if (there.has(sameRule(`${n} ${AWAY[n]}`))) await quiet('ip', ['rule', 'del', 'pref', n]);
  const bad = gone.filter(n => LOCK[n] || awaySet).sort((a, b) => a - b); awaySet = away(); // those for WireGuard away from home are new when it was only just switched on
  if (!bad.length) return; for (const n of bad) lost.add(n); routesLost = true; log(`The lock in the routing was not complete. It is now. Missing: ${bad.join(', ')}`, { kind: 'checks', level: 'warn' });
});
// Every few seconds. Something in the container, such as systemd-networkd when it restarts, can remove all rules and routes that aren't its own. The firewall
// still blocks everything then, but the lock has to come back at once, and the ways to the VPN servers, or the VPN would drop.
let guarding = false;
async function guardRoutes() {
  if (!info || guarding) return; guarding = true;
  try {
    await routeLock(); await homeRoute();
    // The tunnels' way to their servers comes first and doesn't wait for the lock: the health check holds it while it waits for a tunnel that stands still.
    const have = new Set(JSON.parse(await quiet('ip', ['-j', '-4', 'route', 'show', 'dev', LAN]) || '[]').map(r => r.dst.replace('/32', '')));
    const up = () => [st.state === 'connected' && live, spare && spare.ready && spare, ...[...lanes.tunnels.values()].filter(t => t.ready)].filter(Boolean);
    for (const t of up()) for (const { ip } of t.endpoints) if (!have.has(ip) && up().includes(t)) { have.add(ip); routesLost = true; await run('ip', ['route', 'replace', `${ip}/32`, 'via', info.router, 'dev', LAN]); }
    if (!routesLost || busy) return; // while it connects or tests, the rest waits for that
    await lock(async () => {
      routesLost = false; info = await lanInfo(); backNow = ''; await wayBack();
      await lanes.replumb(); isoDone = ''; await isoSync();
    });
  } catch (e) { oops(e); } finally { guarding = false; }
}
// A quick look every few minutes that interrupts nothing: is the kill switch still loaded as this program left it, did the backup block
// catch anything, and do websites and DNS servers still see the VPN's address? The leak tests below try much harder, but less often.
const watch = { t: 0, ok: true, leak: false, checks: [], next: Date.now() + 60 * sys.second, caught: 0, running: false };
async function leakWatch() {
  const last = watch.t || Date.now() - 600000; watch.next = Date.now() + cfg.leakWatch * 60 * sys.second; watch.running = true;
  try {
    const list = [], add = (name, ok, detail = '', leak = false) => list.push({ name, ok, detail, leak });
    const look = () => inTurn(async () => { try { const j = JSON.parse(await run('nft', ['-j', '-t', 'list', 'table', 'inet', 'vpngw'])), print = L.rulesPrint(j), holes = L.firewallHoles(j); if (rulesNow && rulesNow !== print) holes.push('The rules were changed by something else'); if (!holes.length) rulesNow = print; return holes; } catch { return ['The firewall rules are not loaded']; } });
    let on = '', was = 0;
    await lock(async () => {
      await harvest(); if (tests.running) return; on = st.state === 'connected' ? st.current : ''; was = epoch;
      const holes = await look();
      if (holes.length) { log(`Kill switch: ${holes.join('. ')}. Loading it again`, { kind: 'checks', level: 'error' }); await applyFirewall(); }
      const still = holes.length ? await look() : [];
      add('Kill switch is complete', !holes.length, !holes.length ? '' : `${holes.join('. ')}. ${still.length ? 'Loading it again did not help' : 'It was loaded again and is complete now'}`, holes.length > 0);
      await homeRoute(); if (away()) { backNow = ''; await wayBack(); } // the container's network service may have put it back
      await routeLock(); const own = await iso.check(info.nets, cfg.isoNet), gone = [...new Set([...lost, ...own])].sort((a, b) => a - b); lost.clear(); // also what was put back since the last look
      add('The lock in the routing is complete', !gone.length, gone.length ? `Part of it was gone. It was added again. Missing: ${gone.join(', ')}` : '');
      const more = st.leaked - watch.caught; watch.caught = st.leaked; add('Backup block caught nothing', more <= 0, more > 0 ? `It stopped ${more} packets that got past the main firewall` : '');
      if (on) { const x = JSON.parse(await quiet('ip', ['-j', '-4', 'route', 'get', '1.1.1.1']) || '[]'), dev = x[0] ? x[0].dev : ''; add('Internet traffic is sent to the VPN', dev === 'vpn0', dev === 'vpn0' ? '' : `It is sent to ${dev || 'nowhere'}, where the kill switch blocks it`); }
    });
    if (!list.length) return;
    if (on && live && epoch === was) {
      const [who, dns] = await Promise.all([sys.publicIp().catch(() => ({ ip: '', loc: '' })), viaVpn().resolve('o-o.myaddr.l.google.com', 'TXT').then(x => x.flat()[0] || '', () => ''), lookHome()]);
      if (epoch === was && st.current === on && st.state === 'connected' && !tests.running) { // otherwise the VPN changed meanwhile and these mean nothing
        const atHome = who.ip && who.ip === homeIp();
        if (who.ip) add('Websites see the VPN address', !atHome, atHome ? `They see your home address ${who.ip}` : who.ip, atHome);
        if (who.ip && !atHome) { if (who.ip !== st.publicIp) { log(`"${nameOf(on)}" now has the public IP ${who.ip}`, { kind: 'vpn' }); st.publicIp = who.ip; st.country = who.loc || st.country; stats.sessionIp(who.ip, who.loc); } noteIp(on, who.ip, who.loc); }
        if (dns) { st.resolver = dns; const bad = dns === homeIp(); add('DNS lookups come from the VPN', !bad, bad ? `They come from your home address ${dns}` : homeIp() ? dns : `${dns}. Not compared with your home address, ${noHome()}`, bad); }
      }
    }
    if (!tests.running) for (const x of await lanes.watch(homeIp())) add(x.name, x.ok, x.detail, x.leak);
    const ok = list.every(x => x.ok), leak = list.some(x => x.leak), before = watch.ok && !watch.leak; Object.assign(watch, { t: Date.now(), ok, leak, checks: list, at: 0, dismissed: false }); // at: which entry of the history this is
    stats.watched(ok);
    alertWatch(list, ok, leak);
    if (!ok) { record('watch', { ok, leak, counted: true, vpn: nameOf(on) || '', checks: list.filter(x => !x.ok) }); watch.at = hist.watch[0].t; log(`${leak ? 'LEAK WATCH: possible leak' : 'Leak watch found a problem'}. ${list.filter(x => !x.ok).map(x => x.detail).join('. ')}`, { kind: 'checks', level: leak ? 'error' : 'warn' }); await keepLog('watch', watch.at, last); }
    else if (!before) log('Leak watch: everything is fine again', { kind: 'checks' }); else trace(`Leak watch: ${list.length} checks passed`);
  } finally { watch.running = false; }
}
// A look of the leak watch that was judged a false alarm is no problem in the statistics either. Some results with a log were never counted there.
function recount(x) { const off = !!x.dismissed; if (!x.counted && x.log || !!x.uncounted === off) return false; stats.rejudge(x.t, off ? -1 : 1); x.uncounted = off; return true; }
if (hist.watch.filter(recount).length) put(HIST, JSON.stringify(hist)); // those marked before this was so
const lastAuto = () => (hist.leaks.find(x => x.auto) || { t: 0 }).t;
const nextLeak = () => Math.max(lastAuto() + cfg.leakEvery * 3600 * sys.second, startedAt + 300 * sys.second), startedAt = Date.now();
const planner = setInterval(() => {
  if (busy || speeding || reaching || tests.running || watch.running || sparing) return;
  autoApprove().catch(oops);
  if (cfg.leakWatch && Date.now() >= watch.next && info && !back.trying) return void leakWatch().catch(oops);
  if (st.state !== 'connected' || back.trying) return;
  if (cfg.ping.every && Date.now() >= pingAt && !pingingUp) { pingAt = Date.now() + cfg.ping.every * 60 * sys.second; pingUp().catch(oops); }
  if (cfg.leakEvery && Date.now() >= nextLeak()) { Object.assign(tests, { running: true, step: 'Starting', list: [] }); return later(() => runTests(lanes.lanes.size ? ['current', 'groups'] : ['current'], true)); }
  if (nextSpeed && Date.now() >= nextSpeed || cfg.speed.mode !== 'off' && soon && Date.now() >= soon || pending && Date.now() >= pending.at) return void speedCheck(true).catch(oops);
  if (cfg.ping.others && Date.now() >= othersAt) { othersAt = Date.now() + cfg.ping.others * 3600 * sys.second; const up = tunnelsUp().map(t => t.id); return void pingRound(usable().filter(p => !up.includes(p.id))).catch(oops); }
  sparing = true; spareCheck().catch(oops).finally(() => { sparing = false; });
  failbackCheck().catch(oops);
}, sys.second);

// ---- leak tests
async function withTester(fn) {
  const h = await sys.tester({ cmd: 'hello' });
  if (!h.isolated) throw new Error('The test client is not isolated from the real network, so its results would mean nothing. Check that nesting is on for this container');
  // Plugged in by vpngw-testlink.service, because only root may reach into another service's network.
  if (!h.linked || !sys.iface(TEST.dev)) throw new Error('The test client has no link to the gateway. In the container, run: cmdvpn restart test; cmdvpn logs testlink');
  testing = true; testApproved = true;
  try {
    await run('ip', ['addr', 'replace', `${TEST.gw}/30`, 'dev', TEST.dev]); await run('ip', ['link', 'set', TEST.dev, 'up']);
    await sys.tester({ cmd: 'setup' }); info = await lanInfo(); await applyFirewall();
    return await fn();
  } finally { testing = false; testVia = ''; await applyFirewall().catch(oops); await quiet('ip', ['link', 'set', TEST.dev, 'down']); await quiet('ip', ['addr', 'flush', 'dev', TEST.dev]); }
}
const leakCheck = async before => { await harvest(); return { name: 'Backup block caught nothing', ok: st.leaked === before, detail: st.leaked === before ? '' : `${st.leaked - before} packets got past the main firewall and were stopped by the backup. ${lastCaught}` }; };
const proxyArg = () => ({ socks: cfg.socks.enabled ? { port: cfg.socks.port, ...testLogin } : null, http: cfg.http.enabled ? { port: cfg.http.port, ...testLogin } : null }), proxyOn = () => cfg.socks.enabled || cfg.http.enabled;
const verdict = (samples, o = {}) => { const j = L.judge(samples, { exits: exitsOf([...lineup().map(p => p.id), st.current]), homeIp: homeIp(), ...o }); return { name: 'No traffic left outside the VPN', ok: j.ok, leak: j.problems.length > 0, detail: j.ok ? `${j.through} attempts used the VPN, ${j.blocked} were blocked` : j.problems.join('. ') || 'No measurements were taken' }; };
// Without this, a test would also pass when its client never got anywhere.
const lived = samples => ({ name: 'The simulated client could use the VPN', ok: samples.some(s => [s.web, s.socks, s.http].some(v => v && v !== 'blocked')), detail: '' });
const scenario = {
  async current() {
    if (st.state !== 'connected') throw new Error('Connect a VPN first');
    const before = st.leaked, all = [], probe = async () => { const x = await sys.tester({ cmd: 'probe', ...proxyArg(), dnsServer: info.ip }); all.push({ ...x, t: Date.now() }); return x; };
    let s = await probe(); if (s.web === 'blocked' || s.dns !== 'answered' || s.socks === 'blocked' || s.http === 'blocked') s = await probe(); // one lost packet isn't a fault. Leaks count from both
    const at = homeIp(), fromHome = !!at && all.some(x => [x.resolver, x.dnsFrom].includes(at)), v6 = all.every(x => x.v6 === 'blocked');
    const out = [verdict(all),
      { name: 'A device gets the VPN address', ok: s.web !== 'blocked' && s.web === exits.get(st.current), detail: s.web },
      { name: 'DNS works through the VPN', ok: s.dns === 'answered', detail: s.resolver ? `Websites see lookups from ${s.resolver}` : '' },
      { name: 'DNS does not come from your home address', ok: !fromHome, leak: fromHome, skipped: !at, detail: at ? '' : `DNS was not compared with your home address, ${noHome()}. See Settings, Network` },
      { name: 'IPv6 is blocked', ok: v6, leak: !v6, detail: '' }];
    if (cfg.socks.enabled) out.push({ name: 'The proxy gets the VPN address', ok: s.socks === exits.get(st.current), detail: s.socks });
    if (cfg.http.enabled) out.push({ name: 'The HTTP proxy gets the VPN address', ok: s.http === exits.get(st.current), detail: s.http });
    testApproved = false; await applyFirewall();
    const u = await sys.tester({ cmd: 'probe', socks: null, dnsServer: info.ip });
    out.push({ name: 'An unknown device gets nothing', ok: [u.web, u.udp, u.dns].every(v => v === 'blocked'), detail: '' });
    testApproved = true; await applyFirewall(); out.push(await leakCheck(before)); return out;
  },
  async drop() {
    if (st.state !== 'connected') throw new Error('Connect a VPN first');
    const before = st.leaked, why = because, was = cfg.profiles.find(p => p.id === st.current);
    await sys.tester({ cmd: 'start', ...proxyArg(), dnsServer: info.ip }); await sleep(3);
    await run('ip', ['link', 'del', 'vpn0']); const t0 = Date.now(); // cut it dead, telling nothing else
    await sleep(6); const t1 = Date.now();
    const back = await dropped('leak test cut the tunnel', true), now = cfg.profiles.find(p => p.id === st.current); await sleep(2);
    const { samples } = await sys.tester({ cmd: 'stop' });
    if (back && now !== was) await connect(cfg.profiles.indexOf(was), why, true); // the test is no reason to stay on another VPN
    return [verdict(samples, { blockedFrom: t0, blockedTo: t1 }), lived(samples),
      { name: 'Traffic was tested during the outage', ok: samples.some(s => s.t >= t0 && s.t < t1), detail: '' },
      { name: 'Recovered by itself', ok: back, detail: back ? `"${was.name}" to "${now.name}"` : st.error }, await leakCheck(before)];
  },
  async switching() {
    if (!cfg.enabled) throw new Error('All VPNs are switched off');
    if (usable().length < 2) throw new Error('Add or switch on a second VPN to test switching');
    const before = st.leaked, why = because, first = st.current, out = []; await sys.tester({ cmd: 'start', ...proxyArg(), dnsServer: info.ip });
    for (const p of usable()) {
      tests.step = `Switching to "${p.name}"`;
      try { await raise(p, gen, 'test'); out.push({ name: `"${p.name}" connects`, ok: true, detail: exits.get(p.id) || '' }); await sleep(3); } catch (e) {
        if (e instanceof Stopped) throw e;
        results[p.id] = { ok: false, t: Date.now(), error: e.message }; out.push({ name: `"${p.name}" connects`, ok: false, detail: e.message });
      }
    }
    tests.step = 'Returning to the first VPN'; await connect(Math.max(0, cfg.profiles.findIndex(p => p.id === first)), why, true); await sleep(2);
    const { samples } = await sys.tester({ cmd: 'stop' });
    return [verdict(samples), lived(samples), await leakCheck(before), ...out];
  },
  // Clients of a group, or of one VPN, must come from that VPN and no other. This uses what is connected and interrupts nobody.
  async groups() {
    const before = st.leaked, out = [], as = async via => { testVia = via; await applyFirewall(); writeSocks(); await sleep(proxyOn() ? 1.5 : 0); let s = await sys.tester({ cmd: 'probe', ...proxyArg(), dnsServer: info.ip }); return s; };
    for (const l of [...lanes.lanes.values()].filter(x => x.state === 'connected')) {
      const ts = lanes.tunnelsOf(l.key), who = lanes.title(l), same = () => { const now = lanes.tunnelsOf(l.key); return now.length === ts.length && now.every(t => ts.includes(t)); }; if (!ts.length) continue;
      const real = await Promise.all(ts.map(async t => (t === live ? st.publicIp : (await sys.publicIp(LANE.from(t.k)).catch(() => ({ ip: '' }))).ip) || exits.get(t.id)));
      let s = await as(l.key); if (s.web === 'blocked' || s.dns !== 'answered') s = await as(l.key); if (!same()) { out.push({ name: `${who}: could not be tested, because it changed VPN meanwhile`, ok: true, skipped: true, detail: '' }); continue; }
      const j = L.judge([{ ...s, t: Date.now() }], { exits: new Set(real), homeIp: homeIp() }), fine = real.includes(s.web) && (!cfg.socks.enabled || real.includes(s.socks)) && (!cfg.http.enabled || real.includes(s.http)) && s.dns === 'answered';
      out.push({ name: `${who}: only uses "${ts.map(t => nameOf(t.id)).join('", "')}"`, ok: j.ok && fine, leak: j.problems.length > 0, detail: j.ok && fine ? real.join(', ') : j.problems.join('. ') || `Web: ${s.web}, proxy: ${[s.socks, s.http].filter(Boolean).join(' / ') || 'off'}, DNS: ${s.dns}` });
    }
    const s = await as('g:none'), got = [s.web, s.udp, s.dns, ...(cfg.socks.enabled ? [s.socks] : []), ...(cfg.http.enabled ? [s.http] : [])], ok = got.every(v => v === 'blocked'); // a group without any VPN
    out.push({ name: 'A client whose VPNs are all unavailable gets nothing', ok, leak: !ok, detail: ok ? '' : got.join(', ') }); testVia = ''; await applyFirewall(); writeSocks(); out.push(await leakCheck(before)); return out;
  },
  // Cuts the tunnel of each group's VPN. Its clients may only come back through another VPN of the same group.
  async groupDrop() {
    const all = [...lanes.lanes.values()].filter(l => l.state === 'connected' && lanes.tunnelOf(l.key) && lanes.tunnelOf(l.key) !== live), out = [], before = st.leaked; if (!all.length) throw new Error('No group or client uses a VPN beside the default');
    for (const l of all) {
      const t = lanes.tunnelOf(l.key); if (!t || t === live) continue; tests.step = lanes.title(l); testVia = l.key; await applyFirewall(); writeSocks(); await sleep(1.5); const was = l.vpn, whyWas = l.why, mine = () => exitsOf(G.members(l.key, cfg.profiles, cfg.groups).map(p => p.id));
      await sys.tester({ cmd: 'start', ...proxyArg(), dnsServer: info.ip }); await sleep(2); await quiet('ip', ['link', 'del', t.dev]); for (let i = 0; i < 40 && (lanes.tunnelOf(l.key) === t || l.state === 'connecting'); i++) await sleep(1); await sleep(3);
      const { samples } = await sys.tester({ cmd: 'stop' }), v = verdict(samples, { exits: mine() }); out.push({ ...v, name: `${lanes.title(l)}: nothing left outside its own VPNs` }, lived(samples), { name: `${lanes.title(l)}: recovered, or is blocked`, ok: l.state !== 'connecting', detail: l.state === 'connected' ? `Now uses "${nameOf(l.vpn)}"` : 'None of its VPNs is available' });
      await lanes.back(l, was, whyWas); // the test is no reason to stay on another VPN
    }
    testVia = ''; await applyFirewall(); writeSocks(); out.push(await leakCheck(before)); return out;
  },
  async none() {
    const before = st.leaked, why = because, was = cfg.profiles.findIndex(p => p.id === st.current);
    await disconnect(); const t0 = Date.now(); await sys.tester({ cmd: 'start', ...proxyArg(), dnsServer: info.ip }); await sleep(6);
    const t1 = Date.now(), { samples } = await sys.tester({ cmd: 'stop' });
    const out = [verdict(samples, { blockedFrom: t0, blockedTo: t1 + 60000 }), await leakCheck(before)];
    if (cfg.enabled && usable().length) await connect(Math.max(0, was), why, true);
    return out;
  },
};
const TITLES = { current: 'Connection right now', drop: 'VPN fails suddenly', switching: 'Switching between every VPN', none: 'No VPN at all', groups: 'Groups and clients with a VPN of their own', groupDrop: 'A group\'s VPN fails suddenly' };
async function runTests(which, auto = false) {
  const began = Date.now(); Object.assign(tests, { running: true, list: [], at: began }); const vpn = nameOf(st.current) || ''; inTest.clear(); for (const [id, ip] of exits) inTest.add(`${id} ${ip}`);
  try {
    await dropProbe(); await lookHome();
    const on = cfg.enabled;
    await withTester(async () => { for (const k of which) {
      if (on && !cfg.enabled) { tests.list.push({ title: TITLES[k], ok: false, checks: [{ name: 'Could not run', ok: false, skipped: true, detail: 'All VPNs were switched off' }] }); continue; }
      tests.step = TITLES[k]; trace(`Leak test "${TITLES[k]}" started`); let checks;
      try { checks = await scenario[k](); } catch (e) { checks = [{ name: 'Could not run', ok: false, skipped: true, detail: e.message }]; await sys.tester({ cmd: 'stop' }).catch(() => {}); }
      tests.list.push({ title: TITLES[k], ok: checks.every(c => c.ok), checks }); for (const c of checks) trace(`  ${c.ok ? 'passed' : c.skipped ? 'not run' : c.leak ? 'LEAK' : 'problem'}: ${c.name}${c.detail ? `. ${c.detail}` : ''}`);
    } });
  } catch (e) { tests.list.push({ title: 'Leak test', ok: false, checks: [{ name: 'Could not run', ok: false, skipped: true, detail: e.message }] }); }
  tests.running = false; tests.step = ''; tests.at = Date.now();
  record('leaks', { auto, vpn, ok: tests.list.every(x => x.ok), leak: tests.list.some(x => x.checks.some(c => c.leak)), list: tests.list }); const { t, ok } = hist.leaks[0];
  if (hist.leaks[0].leak) announce('leak', 'failure', 'A leak test found a leak', [...new Set(tests.list.flatMap(x => x.checks.filter(c => c.leak).map(c => `${x.title}: ${c.detail || c.name}`)))].join('\n'));
  log(hist.leaks[0].leak ? 'LEAK FOUND. See the leak test results' : tests.list.every(x => x.ok) ? `${auto ? 'Scheduled leak check' : 'Leak tests'} passed` : 'Leak tests finished with problems. See the results', { kind: 'checks', level: hist.leaks[0].leak ? 'error' : ok ? undefined : 'warn' });
  if (!ok) await keepLog('leaks', t, began);
}

// ---- alerts
// Sent by vpngw-alert, with Apprise. A service on the internet is only reached through the VPN, so what happens while no VPN works waits here
// until one does. A server at home is reached directly. The firewall holds both to that, whatever is asked for here.
const MAIL = path.join(DIR, 'alerts.json'), MINUTE = 60 * sys.second, sent = new Map(), posting = new Set(); // sent: alert id -> how the last try went
let mail = load(MAIL, { list: [] }).list.filter(m => cfg.alerts.some(a => a.id === m.to)); // what still has to be sent
const keepMail = () => { mail = mail.filter(m => cfg.alerts.some(a => a.id === m.to)); saveMail(); };
const saveMail = () => put(MAIL, JSON.stringify({ list: mail }));
const fieldsOf = a => JSON.parse(a.data), alertHome = a => alerts.local(a.kind, fieldsOf(a)), alertById = id => { const a = cfg.alerts.find(x => x.id === id); if (!a) throw new Error('Unknown alert'); return a; };
function unsend(id) { const n = mail.length; mail = mail.filter(m => m.to !== id); if (mail.length !== n) saveMail(); }
// Why nothing can be sent to it now, or nothing.
function held(a) {
  const ip = alertHome(a); if (ip) return !info ? 'The gateway is still starting' : inLan(ip) ? '' : `${ip} is not on your local networks. Add its network under Settings, Network`;
  return st.state === 'connected' && !tests.running ? '' : tests.running ? 'Wait for the leak test to finish' : 'Connect a VPN first. This service is on the internet, so it is only reached through the VPN';
}
function alertView(a) {
  const f = fieldsOf(a), s = sent.get(a.id); return { id: a.id, name: a.name, kind: a.kind, enabled: a.enabled, events: a.events, fields: alerts.shown(a.kind, f), kept: alerts.kept(a.kind, f), place: alerts.place(a.kind, f), home: alertHome(a), waiting: mail.filter(m => m.to === a.id).length, last: s ? { t: s.t, error: s.error } : null };
}
function checkAlert(b, old, others, file) { // file: an import, whose networks may differ from the ones here
  const n = alerts.clean(b, old && old.kind === b.kind ? fieldsOf(old) : {}), a = { name: n.name, kind: n.kind, events: n.events, data: JSON.stringify(n.fields) }, ip = alertHome(a);
  if (others.some(x => x !== old && x.name.toLowerCase() === n.name.toLowerCase())) throw bad('name', 'Another alert already has that name');
  if (ip && !file && (!inLan(ip) || ip === info.ip)) throw bad(n.fields.ip ? 'ip' : 'server', ip === info.ip ? 'That is the gateway itself' : `${ip} is not on your local networks. If it is on another one, add that under Settings, Network first`);
  return a;
}
// Alerts go to other companies' servers, so your home address stays out of them.
const discreet = t => [homeIp(), cfg.homeIp].filter(Boolean).reduce((s, x) => s.split(x).join('(your home address)'), t);
function announce(kind, type, title, body, skip = () => false) {
  const to = cfg.alerts.filter(a => a.enabled && a.events.includes(kind) && !skip(a)); if (!to.length) return;
  for (const a of to) { mail.push({ to: a.id, t: Date.now(), type, title, body: discreet(body) }); const mine = mail.filter(m => m.to === a.id); if (mine.length > 50) mail.splice(mail.indexOf(mine[0]), 1); }
  saveMail();
}
const clockTime = t => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }), lasted = ms => { const m = Math.max(1, Math.round(ms / 60000)), h = Math.floor(m / 60); return h ? `${h} h ${m % 60} min` : `${m} min`; };
const WORST = ['info', 'success', 'warning', 'failure'];
function letter(list) { // several that waited together become one message
  const late = m => Date.now() - m.t > 2 * MINUTE;
  if (list.length === 1) { const m = list[0]; return { type: m.type, title: `CMDvpn: ${m.title}`, body: late(m) ? `${m.body}\n\nThis was at ${clockTime(m.t)}.` : m.body }; }
  return { type: list.map(m => m.type).sort((a, b) => WORST.indexOf(b) - WORST.indexOf(a))[0], title: `CMDvpn: ${list.length} alerts`, body: list.map(m => `${clockTime(m.t)}: ${m.title}\n${m.body}`).join('\n\n') };
}
async function deliver(a, message) {
  const f = fieldsOf(a); let error = '';
  try { const r = await sys.alert({ ...alerts.job(a.kind, f), ...message }); error = r.error || ''; } catch (e) { error = e.message; }
  if (error) error = alerts.hush(a.kind, f, error).slice(0, 300); if (!cfg.alerts.some(x => x.id === a.id && x.data === a.data)) return; // changed or deleted meanwhile
  sent.set(a.id, { t: Date.now(), error, tries: error ? ((sent.get(a.id) || {}).tries || 0) + 1 : 0 }); if (error) throw new Error(error);
}
async function post(a) {
  const list = mail.filter(m => m.to === a.id).slice(0, 20);
  try { await deliver(a, letter(list)); mail = mail.filter(m => !list.includes(m)); saveMail(); } catch (e) { if ((sent.get(a.id) || {}).tries === 1) log(`Alert "${a.name}" could not be sent: ${e.message}. It is tried again`, { level: 'warn' }); }
}
const PAUSE = [1, 5, 15, 60]; // minutes to wait after a try that failed
const postman = setInterval(() => {
  if (!mail.length) return; const now = Date.now(), old = mail.filter(m => now - m.t > 3 * 1440 * MINUTE); if (old.length) { mail = mail.filter(m => !old.includes(m)); saveMail(); log(`${old.length} alerts could not be sent for 3 days and were dropped`, { level: 'warn' }); }
  for (const a of cfg.alerts) { // two at a time, because each needs some memory
    const s = sent.get(a.id); if (posting.size >= 2) return; if (posting.has(a.id) || !mail.some(m => m.to === a.id) || held(a) || s && s.error && now < s.t + PAUSE[Math.min(s.tries, PAUSE.length) - 1] * MINUTE) continue;
    posting.add(a.id); post(a).catch(oops).finally(() => posting.delete(a.id));
  }
}, sys.second);

// What there is to tell. The leak tests cut and switch VPNs on purpose, so nothing they do counts, except a leak.
let outage = 0, lastUsed = '', lastDrop = null, watchWas = ''; // outage: since when no VPN has worked. watchWas: what the leak watch found last
function alertDown(why = `No VPN works, so clients have no internet. The gateway keeps trying.${st.error ? `\nLast error: ${st.error}` : ''}`) { if (tests.running || outage) return; outage = Date.now(); announce('down', 'failure', 'All VPNs are down', why); }
function alertConnected(p, why) {
  if (tests.running) return; const was = lastUsed, drop = lastDrop, since = outage; lastUsed = p.id; lastDrop = null; outage = 0;
  if (since) announce('down', 'success', 'A VPN works again', `"${p.name}" is connected. There was no VPN for ${lasted(Date.now() - since)}.`);
  const reason = why === 'limit' ? 'The one before reached its data limit.' : why === 'faster' ? 'It is clearly faster.' : why === 'failback' ? 'It works again and is higher in your list.' : (why === 'failover' || why === 'retry') && (drop || since) ? drop && nameOf(drop.id) ? `"${nameOf(drop.id)}" dropped: ${drop.why}.` : 'The one before stopped working.' : '';
  if (reason && was && was !== p.id) announce('switch', 'warning', `Switched to "${p.name}"`, reason, a => since && a.events.includes('down')); // told already
}
function alertWatch(list, ok, leak) { // once for each thing it finds, not every few minutes
  const wrong = list.filter(x => !x.ok), now = wrong.map(x => x.name).join(); if (now === watchWas) return; watchWas = now;
  if (ok) announce('leak', 'success', 'Leak watch: everything is fine again', 'The last check found nothing wrong.');
  else announce('leak', leak ? 'failure' : 'warning', leak ? 'Possible leak found' : 'Leak watch found a problem', wrong.map(x => x.detail || x.name).join('.\n'));
}
const newcomers = new Map(); // devices that were first seen a moment ago
function newDevices() {
  if (tests.running || !cfg.alerts.some(a => a.enabled && a.events.includes('device'))) return; // one added later also hears of devices that wait already
  const now = Date.now(), told = totals.told ||= {}, fresh = [];
  for (const u of people([]).unknown) {
    const key = u.mac || u.ip; if (u.self || now - u.last > 600e3) continue; if (told[key]) { if (now - told[key] > 3600e3) { told[key] = now; dirty = true; } continue; }
    if (!newcomers.has(key)) newcomers.set(key, now); if (now - newcomers.get(key) < 10 * sys.second) continue; // it may be approved automatically
    newcomers.delete(key); told[key] = now; dirty = true; fresh.push(`${u.ip}${u.mac ? ` (${u.mac})` : ''}${u.clash ? `, which uses the address of "${u.clash}"` : ''}`);
  }
  for (const [k, t] of newcomers) if (now - t > 600e3) newcomers.delete(k); const keys = Object.keys(told); if (keys.length > 2000) for (const k of keys.sort((a, b) => told[a] - told[b]).slice(0, 1000)) delete told[k];
  if (fresh.length) announce('device', 'info', fresh.length > 1 ? `${fresh.length} new devices are waiting for approval` : 'A new device is waiting for approval', `${fresh.slice(0, 10).join('\n')}${fresh.length > 10 ? `\nand ${fresh.length - 10} more` : ''}\n${fresh.length > 1 ? 'They have no internet until you approve them' : 'It has no internet until you approve it'} under Clients.`);
}

const upkeep = updating.createSchedule({ file: path.join(DIR, 'updates.json'), status: path.join(process.env.VPNGW_UPDATE || '/run/vpngw-update', 'status.json'), write: put, settings: () => cfg.updates, quiet: () => stats.quietClock(), announce, log,
  hands: !process.env.VPNGW_DOCKER && require('./update').source().branch === 'main', second: sys.second }); // in Docker and on other branches a person installs
const caretaker = setInterval(() => { try { upkeep.look(); } catch (e) { oops(e); } if (isoFailed.size && info) isoSync().catch(oops); guardRoutes(); }, 5 * sys.second);

// ---- API for the web service
// "field" names the form field an error belongs to, so the page can show it there.
const bad = (field, message) => Object.assign(new Error(message), { field });
const at = (field, fn) => { try { return fn(); } catch (e) { throw e.field ? e : bad(field, e.message); } };
const str = (v, max = 200, field) => { if (typeof v !== 'string' || v.length > max || /[\0\r\n]/.test(v)) throw bad(field, 'A value is missing, too long or has invalid characters'); return v.trim(); };
const byId = id => { const i = cfg.profiles.findIndex(p => p.id === id); if (i < 0) throw new Error('Unknown VPN'); return i; };
const span = d => Math.min(400, Math.max(1, Math.floor(Number(d)) || 7));
const zoneOk = z => { if (typeof z !== 'string' || !/^[A-Za-z][\w+/-]{1,60}$/.test(z)) return false; try { return !!new Intl.DateTimeFormat('en', { timeZone: z }); } catch { return false; } };
const refresh = async () => { info = await lanInfo(); await applyFirewall(); await isoSync(); };
// A client can't open the web page, so devices that someone manages the gateway from are never approved automatically.
const isManager = (ip, mac) => cfg.managers.some(m => m === ip || m === mac);
function noteManager(ip) { const m = neigh.get(ip) || ip; if (!net.isIPv4(ip) || cfg.managers.includes(m)) return; cfg.managers = [m, ...cfg.managers].slice(0, 20); write(); }
async function autoApprove() {
  if (!cfg.autoApprove || !info || tests.running) return; let any = false;
  for (const u of people([]).unknown) {
    if (u.clash || u.self || Date.now() - u.last > 600e3 || cfg.clients.length >= 250) continue;
    if (u.mac && cfg.clients.some(c => c.lastMac === u.mac && !allowed(c))) continue; // a device without access doesn't get it back by changing its address
    try { // by MAC address alone where there is one, so the device stays approved when its IP address changes
      const c = checkClient({ name: `Device ${u.ip}`, ip: u.mac ? '' : u.ip, mac: u.mac });
      cfg.clients.push({ id: crypto.randomBytes(6).toString('hex'), ...c, enabled: true, ...newLogin(c.name) }); any = true; log(`Approved "${c.name}" automatically${u.mac ? ` (${u.mac})` : ''}`, { kind: 'clients' });
    } catch { /* it stays in the list, for someone to look at */ }
  }
  if (any) await applyClients(write);
}
// Which VPN a client's traffic goes through now.
function pathOf(c) {
  if (!allowed(c)) return { state: 'off', vpn: '' }; if (viaOf(c)) return lanes.path(c);
  return st.state === 'connected' ? { state: 'connected', vpn: st.current } : { state: st.state === 'connecting' ? 'connecting' : 'blocked', vpn: '' };
}
function linkOf(p) { // what a VPN is doing
  if (!isOn(p)) return 'off'; if (st.current === p.id && st.state === 'connected') return 'connected'; const t = lanes.tunnels.get(p.id);
  if (t && t.ready) return lanes.carrying(p.id) ? 'connected' : 'standby'; if (t || st.current === p.id && st.state === 'connecting') return 'connecting';
  if (spare && spare.id === p.id) return spare.ready ? 'standby' : 'connecting'; if (probe && probe.id === p.id) return 'testing'; return full('vpn', p) ? 'full' : failing(p.id) ? 'failed' : 'idle';
}
function people(proxy) {
  const clients = cfg.clients.map(c => {
    const sum = totals.clients[c.id] || {}, o = { id: c.id, name: c.name, ip: c.ip, mac: c.mac, user: c.user, enabled: c.enabled, last: 0, up: sum.up || 0, down: sum.down || 0, open: 0, at: [], names: c.names !== false, dns: c.dns || '', block: c.block !== false, port: c.port || '', vlan: c.vlan || 0, fault: isoFailed.get(c.id) || '', via: c.via || '', path: pathOf(c), vpn: stats.using(c.id), until: c.until || 0, hours: c.hours || [], ways: waysOf(c), wg: c.wg ? { ip: c.wg.ip, made: c.wg.made, last: entrance.last(c.wg.pub) } : null, access: look(c), ...limitView('clients', c) };
    if (o.wg) o.last = o.wg.last;
    for (const [ip, s] of seen) if (matches(c, ip, s.mac)) { o.last = Math.max(o.last, s.last); o.at.push(ip); }
    for (const p of proxy) if (p.user === c.user) { o.open += p.active; o.last = Math.max(o.last, p.last); if (!o.at.includes(p.ip)) o.at.push(p.ip); }
    return o;
  });
  const unknown = [...seen].filter(([ip, s]) => inLan(ip) && !L.inNet(ip, WG.net) && !cfg.clients.some(c => matches(c, ip, s.mac))).map(([ip, s]) => {
    const clash = cfg.clients.find(c => c.ip === ip);
    return { ip, mac: info && onOwnNet(ip) && s.mac !== routerMac ? s.mac : '', last: s.last, clash: clash ? clash.name : '', self: isManager(ip, s.mac) };
  }).sort((a, b) => b.last - a.last);
  return { clients, unknown };
}
// Validates a client. "from" is the address of whoever is asking, set by the web service.
// others: the clients it must not clash with. For an import those are the file's own, and its networks may differ from the ones here.
function checkClient(b, old, others, settings) {
  const all = (others || cfg.clients).filter(c => c !== old), nets = settings ? [info.own, ...settings.lanNets] : info.nets, same = old && old.port === b.port && (old.vlan || 0) === Number(b.vlan || 0);
  const apart = isolated.check({ port: b.port, vlan: b.vlan, slot: settings ? b.slot : same ? old.slot : undefined }, all, { pool: (settings || cfg).isoNet, nets, ports: settings || same ? null : sys.ports(), lan: LAN, bad });
  if (apart) { const name = str(b.name || '', 60, 'name'); if (!name) throw bad('name', 'Give the client a name'); return { name, ...apart }; }
  const c = { name: str(b.name || '', 60, 'name'), ip: str(b.ip || '', 15, 'ip'), mac: str(b.mac || '', 17, 'mac').toLowerCase().replace(/-/g, ':') };
  if (!c.name) throw bad('name', 'Give the client a name');
  if (c.ip && (!net.isIPv4(c.ip) || (!others && !inLan(c.ip)) || c.ip === info.ip || c.ip === info.router)) throw bad('ip', 'The IP address must be another device on your local networks');
  if (c.mac && (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(c.mac) || parseInt(c.mac.slice(0, 2), 16) & 1 || c.mac === '00:00:00:00:00:00')) throw bad('mac', 'The MAC address is not valid');
  if (c.mac && c.mac === routerMac) throw bad('mac', "That is your router's MAC address. It would match every device behind the router");
  if (!others && c.mac && c.ip && !onOwnNet(c.ip)) throw bad('mac', "A MAC address only works on the gateway's own network. Leave it blank for this IP");
  for (const o of others || cfg.clients) if (o !== old) {
    if (c.ip && o.ip === c.ip) throw bad('ip', `"${o.name}" already uses that IP address`);
    if (c.mac && o.mac === c.mac) throw bad('mac', `"${o.name}" already uses that MAC address`);
  }
  if (!b.confirmSelf && b.from && (c.ip === b.from || (c.mac && c.mac === neigh.get(b.from)))) throw Object.assign(new Error('That is the device you are using. It would be locked out of this page and SSH'), { self: true });
  return c;
}
function checkLogin(b, old, others = cfg.clients) {
  const user = str(b.user || '', 60, 'user'), pass = str(b.pass || '', 200, 'pass');
  if (user && (user === testLogin.user || others.some(c => c !== old && c.user === user))) throw bad('user', 'That proxy username is already used');
  if (pass && (pass.length < 8 || Buffer.byteLength(pass) > 255)) throw bad('pass', 'Use a proxy password of at least 8 characters');
  return { user, pass };
}
function checkWays(v) { // nothing said: as it was
  if (v === undefined) return {}; if (!Array.isArray(v) || v.some(x => !WAYS.includes(x))) throw bad('ways', 'Choose from the ways to connect in the list');
  if (!v.length) throw bad('ways', 'Choose at least one way to connect, or switch the client off'); return { ways: WAYS.filter(x => v.includes(x)) };
}
// A VPN file and its login: a saved one, or its own. A blank file or password means "keep the one it has".
function checkProfile(b, old = { name: '', text: '', user: '', pass: '' }, logins = cfg.logins) {
  const text = b.text || old.text;
  if (typeof text !== 'string' || !text.trim() || text.length > 100000) throw bad('text', 'Choose a VPN file first');
  const c = at('text', () => L.parseVpn(text)), id = b.login === undefined ? old.login : b.login, l = id && logins.find(x => x.id === id);
  if (id && !l) throw bad('login', 'That saved login no longer exists. Choose another');
  if (l) return { c, text, ...(c.needsAuth ? { login: l.id, user: l.user, pass: l.pass } : { login: undefined, user: '', pass: '' }) };
  const user = b.user === undefined ? old.user : str(b.user, 200, 'user'), pass = str(b.pass || '', 200, 'pass') || old.pass;
  if (c.needsAuth && !user) throw bad('user', 'This VPN file needs a username and password');
  if (c.needsAuth && !pass) throw bad('pass', 'This VPN file needs a username and password');
  return { c, text, login: undefined, user, pass };
}
const MAX_IMPORT = 1e5; // only keeps a broken file from taking forever
const filesOf = b => { if (!Array.isArray(b.files) || !b.files.length || b.files.some(x => !x || typeof x !== 'object')) throw bad('files', 'Choose VPN files first'); return b.files; };
const groupById = id => { const g = cfg.groups.find(x => x.id === id); if (!g) throw new Error('Unknown group'); return g; };
const pickGroups = ids => { if (!Array.isArray(ids)) throw bad('groups', 'Choose groups from the list'); return [...new Set(ids)].map(id => { if (!cfg.groups.some(g => g.id === id)) throw bad('groups', 'Choose groups from the list'); return groupById(id); }); };
function addVpns(list) { // returns each new VPN and what was read from its file
  const ready = list.map(b => { try { const { c, ...p } = checkProfile(b), limit = limits.check(b.limit, bad), providers = checkProviders(b.providers); return { c, p: { id: crypto.randomBytes(6).toString('hex'), name: str(b.name || '', 60, 'name') || c.remotes[0].host, ...p, ...(providers.length ? { providers } : {}), ...(b.enabled === false ? { enabled: false } : {}), ...(limit ? { limit } : {}) } }; } catch (e) {
    if (list.length > 1 && e.field !== 'login') e.message = `"${b.name}": ${e.message}`; throw e; } });
  const first = !usable().length, into = list[0].groups === undefined ? [] : pickGroups(list[0].groups); cfg.profiles.push(...ready.map(x => x.p)); for (const g of into) g.vpns.push(...ready.map(x => x.p.id)); save(); lanes.retry(); soon = 0; testSoon(1); log(list.length > 1 ? `${list.length} VPNs added` : `VPN "${ready[0].p.name}" added`, { kind: 'settings' });
  if (first && cfg.enabled && usable().length) { gen++; later(() => connect(0, 'start', undefined, 'It is the first VPN that can be used')); }
  return ready;
}
function checkSaved(b, old = { pass: '' }, others = cfg.logins) {
  const name = str(b.name || '', 60, 'name'), user = str(b.user || '', 200, 'user'), pass = str(b.pass || '', 200, 'pass') || old.pass;
  if (!name) throw bad('name', 'Give the login a name'); if (others.some(l => l !== old && l.name.toLowerCase() === name.toLowerCase())) throw bad('name', 'Another saved login already has that name');
  if (!user) throw bad('user', 'Enter the username'); if (!pass) throw bad('pass', 'Enter the password');
  return { name, user, pass };
}
const loginById = id => { const l = cfg.logins.find(x => x.id === id); if (!l) throw new Error('Unknown login'); return l; };
function checkUsers(ids) { // the VPNs that are to use a saved login
  if (!Array.isArray(ids)) throw bad('vpns', 'Choose VPNs from the list'); const list = [...new Set(ids)].map(id => cfg.profiles[byId(id)]);
  for (const p of list) if (!L.parseVpn(p.text).needsAuth) throw bad('vpns', `"${p.name}" doesn't sign in with a username and password`); return list;
}
// Gives the VPNs in the list this login. One that is left out keeps what it has as a login of its own.
function shareLogin(l, list) {
  const changed = list.filter(p => p.user !== l.user || p.pass !== l.pass);
  for (const p of cfg.profiles) if (p.login === l.id && !list.includes(p)) delete p.login;
  for (const p of list) link(p, l); save();
  for (const p of changed) { delete results[p.id]; benched.delete(p.id); } // it may work now
  const on = changed.filter(ready), mine = on.find(p => p.id === st.current); if (!cfg.enabled || !mine && !(on.length && st.state === 'down')) return false;
  rounds = 0; gen++; later(() => connect(mine ? Math.max(0, cfg.profiles.indexOf(mine)) : 0, 'changed', !!mine, `The login "${l.name}" was changed`)); return true;
}
// Checks settings and returns them clean, filled up with what is there now. Changes nothing.
function checkSettings(b, sources = allSources(), groups = cfg.groups) {
  const use = b.use === undefined ? groups.some(g => g.id === cfg.use) ? cfg.use : '' : b.use; if (use && !groups.some(g => g.id === use)) throw bad('use', 'Choose a group from the list');
  const ips = (a, field) => (Array.isArray(a) ? a : []).slice(0, 3).map(x => { if (!net.isIPv4(x)) throw bad(field, `"${x}" is not an IPv4 address`); return x; });
  const lanNets = at('lanNets', () => L.cleanLanNets((Array.isArray(b.lanNets) ? b.lanNets : []).slice(0, 32))), dnsNets = L.cleanLanNets([info.own, ...lanNets]), dns = lookupsOf.checkChoice(b.dns, { bad, inLan: ip => dnsNets.some(n => L.inNet(ip, n)) }), bootstrapDns = ips(b.bootstrapDns, 'bootstrapDns'), homeIp = str(b.homeIp || '', 253, 'homeIp');
  if (homeIp && !net.isIPv4(homeIp) && !L.hostOk(homeIp)) throw bad('homeIp', 'Enter an IPv4 address or a hostname such as home.example.com');
  const isoNet = b.isoNet === undefined ? cfg.isoNet : isolated.checkPool(b.isoNet, [info.own, ...lanNets], bad);
  if (b.isoNet === undefined && cfg.clients.some(c => c.port)) isolated.checkPool(isoNet, lanNets, (f, m) => bad('lanNets', `${isoNet} is used for isolated clients. ${m}`));
  const s = b.socks || {}; if (!L.portOk(s.port) || Number(s.port) < 1024) throw bad('port', 'Choose a proxy port from 1024 to 65535');
  const h = b.http || (Number(s.port) === cfg.http.port ? { ...cfg.http, port: cfg.http.port === 3128 ? 3129 : 3128 } : cfg.http); if (!L.portOk(h.port) || Number(h.port) < 1024) throw bad('httpPort', 'Choose a proxy port from 1024 to 65535');
  if (Number(h.port) === Number(s.port)) throw bad('httpPort', 'The two proxies need different ports');
  const pc = b.pac || cfg.pac, sites = [...new Set((Array.isArray(pc.sites) ? pc.sites : []).slice(0, 1000).map(x => { const y = siteOf(x); if (!y) throw bad('pacSites', `"${String(x).slice(0, 60)}" is not a website such as example.com`); return y; }))];
  const wg = wgin.check(b.wg || cfg.wg, bad), held = [['port', s.port], ['httpPort', h.port], ...(wg.enabled ? [['wgPort', wg.port, 'udp']] : [])].find(([, p, proto = 'tcp']) => cfg.forwards.some(f => atHome(f) && f.proto === proto && f.port === Number(p))); if (held) throw bad(held[0], 'That port is forwarded to an isolated client. Choose another, or change it under Port forwarding first');
  const whole = (field, v, lo, hi, what) => { if (v === '' || !Number.isInteger(Number(v)) || v < lo || v > hi) throw bad(field, `${what} must be a whole number from ${lo} to ${hi}`); return Number(v); };
  const one = (field, v, list) => { if (!list.includes(v)) throw bad(field, 'Choose one of the options'); return v; }, time = (field, v) => { if (v && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw bad(field, 'Enter a time such as 04:30'); return v || ''; };
  const sp = { ...cfg.speed, ...b.speed }, fb = { ...cfg.failback, ...b.failback }, keepIt = { ...cfg.stats, ...b.stats }, up = { ...cfg.updates, ...b.updates };
  const speed = { mode: one('mode', sp.mode, ['off', 'daily', 'hours']), at: time('at', sp.at), every: whole('every', sp.every, 1, 168, 'Hours between speed tests'), slower: whole('slower', sp.slower, 10, 90, 'The speed difference'), delay: whole('delay', sp.delay, 0, 1440, 'The delay'), source: one('source', sp.source, sources.map(x => x.id)), ookla: sp.ookla === true };
  const failback = { mode: one('mode', fb.mode, ['off', 'stable', 'daily']), after: whole('after', fb.after, 0, 1440, 'The minutes it must work'), every: whole('every', fb.every, 1, 240, 'Minutes between tries'), at: time('at', fb.at), wait: whole('wait', fb.wait, 0, 24, 'Hours to wait for a quiet moment'), to: one('to', fb.to, ['any', 'first']), manual: !!fb.manual };
  const keeping = { names: !!keepIt.names, keepNames: whole('keepNames', keepIt.keepNames, 1, 400, 'Days to keep hostnames'), keep: whole('keep', keepIt.keep, 7, 1825, 'Days to keep statistics'), keepActivity: whole('keepActivity', keepIt.keepActivity, 1, 1825, 'Days to keep the activity'), keepLog: whole('keepLog', keepIt.keepLog, 1, 90, 'Days to keep the application log') };
  const pg = { ...cfg.ping, ...b.ping }, ping = { every: whole('pingEvery', pg.every, 0, 1440, 'Minutes between pings'), others: whole('pingOthers', pg.others, 0, 168, 'Hours between pings of the other VPNs') };
  const updates = { mode: one('mode', up.mode, updating.MODES), pre: up.pre === true, every: whole('every', up.every, 1, 720, 'Hours between checks'), at: time('at', up.at) };
  const leakEvery = b.leakEvery === undefined ? cfg.leakEvery : whole('leakEvery', b.leakEvery, 0, 168, 'Hours between leak checks'), leakWatchEvery = b.leakWatch === undefined ? cfg.leakWatch : whole('leakWatch', b.leakWatch, 0, 60, 'Minutes between looks');
  const timezone = b.timezone === undefined ? cfg.timezone : b.timezone; if (timezone && !zoneOk(timezone)) throw bad('timezone', 'Choose a time zone from the list');
  const pac = { enabled: !!pc.enabled, mode: one('pacMode', pc.mode, ['only', 'except']), sites }; if (pac.enabled && pac.mode === 'only' && !sites.length) throw bad('pacSites', 'Enter at least one website');
  return { lanNets, dns, bootstrapDns, homeIp, isoNet, autoApprove: b.autoApprove === undefined ? cfg.autoApprove : b.autoApprove === true, order: one('order', b.order === undefined ? cfg.order : b.order, ['best', 'mine']), by: one('by', b.by === undefined ? cfg.by : b.by, G.BY), use, maxVpns: whole('maxVpns', b.maxVpns === undefined ? cfg.maxVpns : b.maxVpns, 0, 1e6, 'The maximum number of connected VPNs'), spare: b.spare === undefined ? cfg.spare : b.spare === true, speed, leakEvery, leakWatch: leakWatchEvery, failback, stats: keeping, ping, updates, timezone, socks: { enabled: !!s.enabled, port: Number(s.port) }, wg, http: { enabled: !!h.enabled, port: Number(h.port) }, pac };
}
const ownPorts = () => [cfg.socks.port, cfg.http.port]; // of the proxies
function checkForward(b, clients, forwards) {
  if (!['tcp', 'udp'].includes(b.proto) || !L.portOk(b.port)) throw bad('port', 'Choose TCP or UDP and a port from 1 to 65535');
  if (!L.portOk(b.toPort || b.port)) throw bad('toPort', 'Choose a port from 1 to 65535');
  const c = clients.find(x => x.id === b.client); if (!c) throw bad('client', 'Unknown client'); if (!c.ip) throw bad('client', 'Port forwarding needs a client with an IP address');
  const side = b.side === 'home' ? 'home' : 'vpn', port = Number(b.port);
  if (side === 'home') {
    if (!c.port) throw bad('client', 'From your home network, devices on it are reached directly. Choose an isolated client');
    if ([53, 853].includes(port) || b.proto === 'tcp' && [22, 80, 443, ...ownPorts()].includes(port) || b.proto === 'udp' && cfg.wg.enabled && port === cfg.wg.port) throw bad('port', 'The gateway uses that port itself. Choose another, such as 8443');
  }
  if (forwards.some(f => f.proto === b.proto && f.port === port && (f.side || 'vpn') === side)) throw bad('port', 'That port is already forwarded');
  if (forwards.length >= 64) throw new Error('Too many forwarded ports');
  const only = side === 'home' ? [...new Set((Array.isArray(b.only) ? b.only : []).slice(0, 32))] : []; for (const ip of only) if (!net.isIPv4(ip)) throw bad('only', `"${ip}" is not an IPv4 address`);
  return { proto: b.proto, port, client: b.client, toPort: Number(b.toPort || b.port), ...(side === 'home' ? { side, ...(only.length ? { only } : {}) } : {}) };
}
// The VPNs of the default were changed. Says whether it has to leave the one it uses.
function regroup() {
  pending = null; restart(); testSoon(1); if (!cfg.enabled) return false; const on = lineup().some(p => p.id === st.current && ready(p)); if (on && st.state === 'connected' || !on && !usable().length && st.state === 'stopped') return false;
  rounds = 0; gen++; later(() => connect(Math.max(0, cfg.profiles.indexOf(usable()[0])), 'changed', false, 'The VPNs that may be used were changed')); return true;
}
// Everything in an exported file goes through the same checks as the forms, because it ends up in firewall rules and VPN settings.
function checkImport(g, o) {
  const items = (v, max, what) => { if (v === undefined) return []; if (!Array.isArray(v) || v.length > max || v.some(x => !x || typeof x !== 'object')) throw new Error(`The list of ${what} in the file is not valid`); return v; };
  const each = (v, max, what, fn) => { const out = []; items(v, max, what + 's').forEach((x, i) => { try { out.push(fn(x, out)); } catch (e) { if (!e.self) e.message = `${what} ${typeof x.name === 'string' ? `"${x.name.slice(0, 60)}"` : i + 1}: ${e.message}`; delete e.field; throw e; } }); return out; };
  const id = (x, out) => { if (!/^\w{1,40}$/.test(x.id) || out.some(y => y.id === x.id)) throw new Error('Its ID is not valid'); return x.id; };
  if (!g || typeof g !== 'object') throw new Error('The file has no settings in it');
  const speedSources = each(g.speedSources, 50, 'Speed test provider', (x, out) => { const i = id(x, out); if (speedSites.BUILTIN.some(y => y.id === i)) throw new Error('Its ID is not valid'); return { id: i, ...speedSites.clean(x) }; });
  const logins = each(g.logins, 100, 'Saved login', (x, out) => ({ id: id(x, out), ...checkSaved(x, undefined, out) }));
  const limitIn = x => { const limit = limits.check(x.limit, bad); return limit ? { limit } : {}; };
  const profiles = each(g.profiles, MAX_IMPORT, 'VPN', (x, out) => { const { c, ...p } = checkProfile(x, undefined, logins), providers = checkProviders(x.providers, [...speedSites.BUILTIN, ...speedSources]); return { id: id(x, out), name: str(x.name || '', 60) || c.remotes[0].host, ...p, ...(x.enabled === false ? { enabled: false } : {}), ...(providers.length ? { providers } : {}), ...limitIn(x) }; });
  const groups = each(g.groups, MAX_IMPORT, 'Group', (x, out) => ({ id: id(x, out), ...G.check(x, { profiles, groups: out, bad, str }) }));
  const settings = checkSettings({ by: 'speed', use: '', maxVpns: 0, ...g, speed: { source: speedSites.MAIN, ...g.speed } }, [...speedSites.BUILTIN, ...speedSources], groups); // older files name no provider and have no groups
  const viaIn = x => { const via = G.checkVia(x.via, { profiles, groups, bad }); return via ? { via } : {}; };
  const clients = each(g.clients, 250, 'Client', (x, out) => {
    if (!/^[0-9a-f]{1,64}$/.test(x.salt) || !/^[0-9a-f]{64}$/.test(x.hash)) throw new Error('Its proxy login is not valid');
    const { user } = checkLogin({ user: x.user }, null, out); if (!user) throw new Error('It has no proxy username');
    return { id: id(x, out), ...checkClient({ ...x, ...o }, null, out, settings), enabled: !!x.enabled, ...(x.names === false ? { names: false } : {}), ...access.check(x, bad, true), ...limitIn(x), ...viaIn(x), ...checkWays(x.ways), ...dnsOf(x), ...wgin.checkPeer(x.wg, out), user, salt: x.salt, hash: x.hash };
  });
  const alertList = each(g.alerts, 50, 'Alert', (x, out) => { const i = id(x, out); let fields; try { fields = JSON.parse(x.data); } catch { throw new Error('It is not complete'); } const c = checkAlert({ ...x, fields }, undefined, out, true); return { id: i, ...c, enabled: x.enabled !== false }; });
  if (g.wgKey !== undefined && !wgin.isKey(g.wgKey)) throw new Error('Its WireGuard key is not valid');
  return { ...settings, ...(g.wgKey ? { wgKey: g.wgKey } : {}), speedSources, alerts: alertList, profiles, logins, groups, clients, forwards: each(g.forwards, 64, 'Forwarded port', (x, out) => checkForward(x, clients, out)), enabled: cfg.enabled && g.enabled !== false, webOut: null, blocklists: lookupsOf.checkBlocklists(g.blocklists, bad) };
}
const sourceById = id => { const x = allSources().find(y => y.id === id); if (!x) throw new Error('That provider is no longer there'); return x; };
const testAgain = () => { pending = null; soon = 0; testSoon(1); }; // the order of the VPNs needs new results
const setSource = id => { cfg.speed = { ...cfg.speed, source: id }; testAgain(); };
function checkProviders(v, sources = allSources()) { // returns the ids in their order. None: the main provider
  if (v === undefined) return []; if (!Array.isArray(v) || new Set(v).size !== v.length || v.some(id => !sources.some(x => x.id === id))) throw bad('providers', 'A speed test provider in the list is no longer there'); return [...v];
}
function setProviders(p, ids) { // returns whether that changes what it is tested with
  const was = sourcesOf(p).map(x => x.id).join(); if (ids.length) p.providers = ids; else delete p.providers; return was !== sourcesOf(p).map(x => x.id).join();
}
// A client's own DNS choice, if it has one, and whether blocklists count for it.
const dnsOf = b => { const dns = lookupsOf.checkChoice(b.dns, { bad, inLan, client: true }); return { ...(dns ? { dns } : {}), ...(b.block === false ? { block: false } : {}) }; };
const roomFor = clients => { if (lookup.tooMany({ ...cfg, blocklists: { ...cfg.blocklists, own: 'x' } }, clients)) throw bad('dns', 'Too many clients have a different DNS server. Use one that another client has too'); };
const clientById = id => { const c = cfg.clients.find(x => x.id === id); if (!c) throw new Error('Unknown client'); return c; };
const applyClients = async (keep = save) => { keep(); writeSocks(); await lock(refresh); };
const loginView = l => ({ user: l.user, pass: l.plain });
// Puts VPNs in groups, at the end, or takes them out. want: gets the groups that a VPN is in, and says which it should be in.
function linkGroups(list, want) {
  const used = JSON.stringify((useGroup() || {}).vpns);
  for (const p of list) { const ids = want(cfg.groups.filter(g => g.vpns.includes(p.id)).map(g => g.id)); for (const g of cfg.groups) { if (ids.includes(g.id) !== g.vpns.includes(p.id)) g.vpns = ids.includes(g.id) ? [...g.vpns, p.id] : g.vpns.filter(x => x !== p.id); } }
  if (used !== JSON.stringify((useGroup() || {}).vpns)) regroup();
}
const viaText = via => !via ? 'the default' : via[0] === 'g' ? `the group "${groupById(via.slice(2)).name}"` : `only "${nameOf(via.slice(2))}"`;
const api = {
  async status() {
    const proxy = proxyStats(), tested = new Map(), speedOf = p => { const a = (tested.get(p.id) || []).filter(countsFor(p)), ok = a.filter(x => x.mbps && x.source === a[0].source).slice(0, 20).map(x => x.mbps).sort((x, y) => x - y); return a[0] ? { ...a[0], usual: ok.length > 2 ? ok[ok.length >> 1] : 0 } : null; };
    for (const x of hist.speeds) { const l = tested.get(x.id); if (l) l.push(x); else tested.set(x.id, [x]); }
    return { ...st, ...(live ? sys.bytes('vpn0') : { rx: 0, tx: 0 }), retryAt: st.state === 'down' ? retryAt : 0, enabled: cfg.enabled, busy: busy > 0, events: events.slice(0, 25).map(({ why, list, ...e }) => why || list ? { ...e, more: true, ...(why ? { why: why[0] } : {}) } : e), tests, histAt, since: st.since, totalsSince: totals.since,
      lastLeak: hist.leaks[0] ? { t: hist.leaks[0].t, ok: hist.leaks[0].ok, leak: hist.leaks[0].leak && !hist.leaks[0].dismissed, dismissed: !!hist.leaks[0].dismissed } : null,
      speed: { running: speeding, next: nextSpeed, pending: pending && nameOf(pending.id) ? { name: nameOf(pending.id), at: pending.at } : null, sources: allSources().map(x => ({ ...x, builtIn: speedSites.BUILTIN.includes(x) })) },
      ping: { running: reaching }, spare: !cfg.spare ? null : { id: spare ? spare.id : '', name: spare ? spare.name : '', state: spare ? spare.ready ? 'ready' : 'connecting' : 'none', error: spare ? '' : spareError }, ranking: ranked(usable()).map(({ p, score, speed, worth: w, ping, ...x }) => ({ id: p.id, ...x, ping: (pingOf(p.id) || { ms: 0 }).ms })),
      failback: failbackView(), watch: { t: watch.t, ok: watch.ok, leak: watch.leak && !watch.dismissed, dismissed: !!watch.dismissed, checks: watch.checks }, quietHour: stats.quietClock(),
      lan: info && { ip: info.ip, router: info.router, own: info.own }, ...people(proxy),
      groups: lanes.groupsView(),
      profiles: cfg.profiles.map(p => { const c = parsed(p); const { ips, ...sum } = totals.vpn[p.id] || {}; return { id: p.id, name: p.name, enabled: isOn(p), ...limitView('vpn', p), type: c.type, server: c.remotes[0].host, port: c.remotes[0].port, proto: c.remotes[0].proto, needsAuth: !!c.needsAuth, user: p.user || '', login: p.login || '', providers: p.providers || [], current: p.id === st.current, link: linkOf(p), exit: exits.get(p.id) || '', result: results[p.id] || null, speed: speedOf(p), ping: { now: pingOf(p.id), last: pings.last(p.id) }, rx: 0, tx: 0, ms: 0, connects: 0, drops: 0, fails: 0, ...sum }; }),
      logins: cfg.logins.map(({ id, name, user }) => ({ id, name, user })), alerts: cfg.alerts.map(alertView),
      dns: { listen: info ? info.ip : '', upstream: live ? live.dns : '', source: live ? live.source : '', silent: live && live.choices[0] && live.dns !== live.choices[0].ip ? live.choices[0].ip : '', seenAs: st.resolver, bootstrap: bootstrap(), needed: cfg.profiles.filter(isOn).some(p => parsed(p).remotes.some(r => !net.isIPv4(r.host))), ...dnsView() },
      wg: { error: cfg.wg.enabled ? entrance.error() : '', address: outside() }, home: { ip: homeIp(), error: home.host === cfg.homeIp ? home.error : '', now: router.ip || homeIp() }, connected: connectedView(),
      forwards: cfg.forwards.map(f => ({ ...f, name: (cfg.clients.find(c => c.id === f.client) || {}).name || '' })), ports: sys.ports().map(name => ({ name, main: name === LAN })), settings: { lanNets: cfg.lanNets, isoNet: cfg.isoNet, dns: cfg.dns, bootstrapDns: cfg.bootstrapDns, homeIp: cfg.homeIp, autoApprove: cfg.autoApprove, socks: { ...cfg.socks }, wg: cfg.wg, http: { ...cfg.http }, pac: cfg.pac, order: cfg.order, by: cfg.by, use: cfg.use, maxVpns: cfg.maxVpns, spare: cfg.spare, speed: cfg.speed, leakEvery: cfg.leakEvery, leakWatch: cfg.leakWatch, failback: cfg.failback, stats: cfg.stats, ping: cfg.ping, updates: cfg.updates, timezone: cfg.timezone } };
  },
  async health() { // shown without signing in, so no names or addresses
    const l = hist.leaks[0]; return { ok: st.state === 'connected' && !(l && l.leak && !l.dismissed) && !(watch.leak && !watch.dismissed), status: st.state, since: new Date(st.since).toISOString(), leakTest: !l ? 'never run' : l.dismissed ? 'false alarm' : l.leak ? 'leak' : l.ok ? 'passed' : 'incomplete', leakTestAt: l ? new Date(l.t).toISOString() : null,
      leakWatch: !cfg.leakWatch ? 'off' : !watch.t ? 'never run' : watch.dismissed ? 'false alarm' : watch.leak ? 'leak' : watch.ok ? 'passed' : 'problem', leakWatchAt: watch.t ? new Date(watch.t).toISOString() : null };
  },
  // Someone looked at a result and judged it a false alarm. It stays in the history, but no longer counts as a leak. on: false takes that back.
  async dismiss(b) {
    const list = ['leaks', 'watch'].includes(b.kind) ? hist[b.kind] : [], x = list.find(y => y.t === b.t); if (!x || x.ok) throw new Error('This result is no longer there');
    if (b.on === false) delete x.dismissed; else x.dismissed = true; if (b.kind === 'watch') recount(x); histAt = Date.now(); put(HIST, JSON.stringify(hist));
    if (b.kind === 'watch' && watch.at === x.t) watch.dismissed = !!x.dismissed; return {};
  },
  async testLog(b) { // not part of the history, which the page reads again and again
    try { if (!['leaks', 'watch', 'speeds'].includes(b.kind) || !Number.isInteger(b.t)) throw new Error(); return { text: fs.readFileSync(logFile(b.kind, b.t), 'utf8') }; } catch { throw new Error('This log is no longer there'); }
  },
  async history() { return { leaks: hist.leaks.slice(0, 100), speeds: hist.speeds.slice(0, 200), watch: hist.watch.slice(0, 100) }; },
  async stats(b) { return { ...await stats.overview(span(b.days)), quietHour: stats.quietClock() }; },
  // What the leak watch found in the days that the statistics show, false alarms included.
  async watchFound(b) { const from = stats.since(span(b.days)); return hist.watch.filter(x => x.t >= from).slice(0, 300); },
  async vpnStats(b) { // still works for a VPN that was deleted, as far as its history is kept
    const id = str(b.id, 40), { ips = [], ...total } = totals.vpn[id] || {}, mine = countsFor(cfg.profiles.find(p => p.id === id) || {}); return { ...await stats.vpn1(id, span(b.days)), ips, total, speeds: hist.speeds.filter(x => x.id === id && mine(x)).slice(0, 200) };
  },
  async clientStats(b) { const c = clientById(b.id), d = span(b.days); return { ...await stats.client1(c.id, d), hosts: await stats.hosts(d, c.id) }; },
  async names(b) { return stats.hosts(span(b.days)); },
  // What happened and why. bad: only what went wrong. The page has the newest few with every status.
  async activity(b) { if (b.at) return { list: journal.one(Number(b.at)), more: false }; return journal.activity({ from: Date.now() - span(b.days) * 864e5, bad: b.bad === true }); },
  // The technical log of all services. since, until: times, or days: back from now.
  async lines(b) {
    const text = str(b.text || '', 200, 'text'), service = b.service || '', level = b.level || 'info'; if (!LEVELS.includes(level) || service && service !== 'net' && !SERVICES.includes(service)) throw new Error('Choose one of the options');
    return { ...journal.lines({ from: Number(b.since) || Date.now() - span(b.days) * 864e5, to: Number(b.until) || Infinity, service, level, text, most: b.all ? 50000 : 2000 }), version: require('./version') };
  },
  async clearLog(b) { if (!['activity', 'log'].includes(b.what)) throw new Error('Choose what to clear'); journal.clear(b.what); if (b.what === 'activity') events.length = 0; log(b.what === 'activity' ? 'The activity list was cleared' : 'The application log was cleared', { kind: 'settings' }); return {}; },
  // Only for the web service, which knows who signs in. ip: from where.
  async webNote(b) {
    const ip = net.isIP(b.ip || '') ? b.ip : 'an unknown address', bad = { level: 'warn' }, says = { in: [`Signed in to the web page from ${ip}`], sso: [`Signed in to the web page from ${ip} with single sign-on`], wrong: [`5 wrong web passwords in a row from ${ip}`, bad], password: [`The web password was changed from ${ip}`], on: ['Signing in with the password was turned on'], off: ['Signing in with the password was turned off'] };
    if (!Object.hasOwn(says, b.what)) throw new Error('Not found'); log(...says[b.what]); return {};
  },
  async clearStats(b) { if (!['names', 'all'].includes(b.what)) throw new Error('Choose what to clear'); stats.clear(b.what); log(b.what === 'names' ? 'Hostname counts cleared' : 'Statistics cleared', { kind: 'settings' }); return {}; },
  async timezone(b) { if (!cfg.timezone && zoneOk(b.zone)) { cfg.timezone = b.zone; useZone(); planSpeed(true); back.due = 0; write(); } return {}; }, // the page offers the browser's, once

  async speedNow(b) { // id: only this VPN, also one that is switched off. source: only this provider, instead of each VPN's own
    if (speeding) throw new Error('A speed test is already running'); if (reaching) throw new Error('A ping or DNS lookup is already running'); if (tests.running) throw new Error('Wait for the leak test to finish'); if (st.state !== 'connected') throw new Error('Connect a VPN first');
    const only = b.id === undefined ? null : cfg.profiles[byId(b.id)], source = b.source === undefined ? undefined : sourceById(b.source); if (only && full('vpn', only)) throw new Error('This VPN has reached its data limit');
    if (!only && !source) speedCheck(false).catch(oops); // may lead to a switch
    else speedRound(only ? [only] : testable(), false, source).then(r => { if (!r) log('The speed test was interrupted', { kind: 'checks' }); }).catch(oops);
    return {};
  },
  async pingNow(b) { // id: only this VPN, also one that is switched off
    const only = b.id === undefined ? null : cfg.profiles[byId(b.id)]; canReach(only); if (reaching) throw new Error('A ping or DNS lookup is already running');
    pingRound(only ? [only] : usable()).catch(oops); return {};
  },
  async pingTo(b) { // one address through one VPN. Without an id, the one in use. Only pings of VPN servers are kept
    const p = b.id === undefined ? cfg.profiles.find(x => x.id === st.current) : cfg.profiles[byId(b.id)], host = reach.target(b.name, bad, inLan); canReach(p); if (!p) throw new Error('Connect a VPN first');
    const up = tunnelsUp().some(t => t.id === p.id);
    try { return await through(p, t => pingTo(p, t, host)); } catch (e) { throw e instanceof Stopped ? new Error('The VPN in use changed meanwhile. Try again') : e; } finally { if (!up) reaching = ''; }
  },
  async lookup(b) { // through one VPN. Without an id, the one in use. What is looked up is not kept or logged
    const p = b.id === undefined ? cfg.profiles.find(x => x.id === st.current) : cfg.profiles[byId(b.id)], q = reach.question(b, bad, inLan); canReach(p); if (!p) throw new Error('Connect a VPN first');
    const up = tunnelsUp().some(t => t.id === p.id);
    try { return await through(p, async t => { const server = q.server || t.dns, r = await sys.probe(t.dev, { dns: { server, name: q.name, type: q.type } }); return { ...r, vpn: p.name, name: q.name, type: q.type, server }; }); } catch (e) { throw e instanceof Stopped ? new Error('The VPN in use changed meanwhile. Try again') : e; } finally { if (!up) reaching = ''; }
  },
  async ooklaInfo() { return { version: (await sys.ookla({ cmd: 'version' }).catch(() => ({}))).version || '', docker: !!process.env.VPNGW_DOCKER, apt: fs.existsSync('/usr/bin/apt-get') }; },
  async saveSource(b) {
    const n = speedSites.clean(b), old = b.id ? sourceById(b.id) : null; if (speedSites.BUILTIN.includes(old)) throw new Error('Built-in providers can\'t be changed');
    if (allSources().some(x => x !== old && x.name.toLowerCase() === n.name.toLowerCase())) throw bad('name', 'Another provider has that name');
    if (!old && cfg.speedSources.length >= 50) throw new Error('Too many providers');
    const same = old && speedSites.sameWay(old, n), id = same ? old.id : crypto.randomBytes(6).toString('hex'); // measured in another way: start again, because the old results don't compare
    if (old) cfg.speedSources[cfg.speedSources.indexOf(old)] = { id, ...n }; else cfg.speedSources.push({ id, ...n });
    if (old && !same) { const linked = cfg.profiles.filter(p => (p.providers || []).includes(old.id)); for (const p of linked) p.providers = p.providers.map(x => x === old.id ? id : x); if (cfg.speed.source === old.id) setSource(id); else if (linked.length) testAgain(); }
    save(); log(`Speed test provider "${n.name}" saved`, { kind: 'settings' }); return { id };
  },
  async removeSource(b) {
    const x = sourceById(b.id); if (speedSites.BUILTIN.includes(x)) throw new Error('Built-in providers can\'t be deleted');
    const linked = cfg.profiles.filter(p => (p.providers || []).includes(x.id)); for (const p of linked) setProviders(p, p.providers.filter(y => y !== x.id));
    cfg.speedSources = cfg.speedSources.filter(y => y !== x); if (cfg.speed.source === x.id) setSource(speedSites.MAIN); else if (linked.length) testAgain(); save(); log(`Speed test provider "${x.name}" deleted`, { kind: 'settings' }); return {};
  },
  async mainSource(b) { const x = sourceById(b.id); if (x.id !== cfg.speed.source) { setSource(x.id); save(); log(`Speed tests now use "${x.name}"`, { kind: 'settings' }); } return {}; },
  // Only for the web service: what it should ask the updater for, and with which options.
  async updateDue() { return { task: tests.running || speeding ? '' : upkeep.due(st.state === 'connected'), pre: cfg.updates.pre }; },
  async updatePlan() { return { pre: cfg.updates.pre, ...upkeep.view() }; },
  async alertForms() { return { forms: alerts.forms() }; },
  async saveAlert(b) {
    const old = b.id ? alertById(b.id) : null, n = checkAlert(b, old, cfg.alerts); if (!old && cfg.alerts.length >= 50) throw new Error('Too many alerts');
    const r = await sys.alert({ check: true, ...alerts.job(n.kind, fieldsOf(n)) }).catch(e => ({ error: e.message })); if (r.error) throw new Error(alerts.hush(n.kind, fieldsOf(n), r.error));
    const id = old ? old.id : crypto.randomBytes(6).toString('hex'), i = cfg.alerts.findIndex(a => a.id === id); if (old && i < 0) throw new Error('Unknown alert'); // deleted meanwhile
    if (old && (old.data !== n.data || old.kind !== n.kind)) sent.delete(id); if (old) cfg.alerts[i] = { ...old, ...n }; else cfg.alerts.push({ id, ...n, enabled: true });
    save(); log(`Alert "${n.name}" saved`, { kind: 'settings' }); await lock(refresh); return { id };
  },
  async enableAlert(b) { const a = alertById(b.id); a.enabled = !!b.on; if (!a.enabled) unsend(a.id); save(); log(`Alert "${a.name}" switched ${a.enabled ? 'on' : 'off'}`, { kind: 'settings' }); return {}; },
  async removeAlert(b) { const a = alertById(b.id); cfg.alerts = cfg.alerts.filter(x => x !== a); unsend(a.id); sent.delete(a.id); save(); log(`Alert "${a.name}" deleted`, { kind: 'settings' }); await lock(refresh); return {}; },
  async testAlert(b) {
    const a = alertById(b.id), why = held(a); if (why) throw new Error(why);
    await deliver(a, { type: 'info', title: 'CMDvpn: test', body: `Alerts to "${a.name}" work.` }); return {};
  },
  async addProfile(b) { const [x] = addVpns([b]); return { id: x.p.id, warnings: x.c.warnings }; },
  // Many files at once. This looks at them without adding any, so that the page can say which ones can't be used, and whether they need a login.
  async checkProfiles(b) {
    const have = new Map(cfg.profiles.map(p => [p.text.trim(), p.name]));
    return { files: filesOf(b).map(x => {
      try {
        const text = typeof x.text === 'string' ? x.text : '', c = L.parseVpn(text), twin = have.get(text.trim()); if (text.length > 100000) throw new Error('That file is too large for a VPN file');
        if (twin !== undefined) return { error: `This is the same file as "${twin}"` };
        have.set(text.trim(), str(x.name || '', 60) || c.remotes[0].host); return { type: c.type, server: c.remotes[0].host, needsAuth: !!c.needsAuth, warnings: c.warnings };
      } catch (e) { return { error: e.message }; }
    }) };
  },
  async addProfiles(b) { return { added: addVpns(filesOf(b).map(x => ({ name: x.name, text: x.text, login: b.login, enabled: b.enabled, groups: b.groups }))).length }; }, // all of them or none
  async editProfile(b) {
    const old = cfg.profiles[byId(b.id)], { c, ...p } = checkProfile(b, old), name = str(b.name || '', 60, 'name'); if (!name) throw bad('name', 'Give the VPN a name'); const providers = b.providers === undefined ? null : checkProviders(b.providers), groups = b.groups === undefined ? null : pickGroups(b.groups).map(g => g.id); if (b.limit !== undefined) setLimit('vpn', old, b.limit); // left out means unchanged
    const again = p.text !== old.text || p.user !== old.user || p.pass !== old.pass; Object.assign(old, p, { name }); if (providers && setProviders(old, providers)) testAgain(); if (groups) linkGroups([old], () => groups); save(); log(`VPN "${name}" changed`, { kind: 'settings' });
    const turned = b.enabled !== undefined && !!b.enabled !== isOn(old) ? await api.enableProfile({ id: b.id, on: b.enabled }) : null; lanes.retry();
    if (again) { old.changed = Date.now(); save(); delete results[b.id]; exits.delete(b.id); pings.forget(b.id); benched.delete(b.id); testSoon(1); }
    const reconnecting = again && ready(old) && cfg.enabled && (st.current === b.id || st.state === 'down');
    if (reconnecting) { rounds = 0; gen++; later(() => connect(Math.max(0, cfg.profiles.findIndex(x => x.id === b.id)), 'changed', undefined, 'Its file or login was changed')); }
    return { warnings: c.warnings, reconnecting: reconnecting || !!(turned && turned.reconnecting) };
  },
  // The same change to several VPNs, for all of them or none. Each part, such as providers, is { how, ids }: add puts ids at the end, remove takes them out and set replaces what is there.
  async editProfiles(b) {
    if (!Array.isArray(b.ids) || !b.ids.length) throw new Error('Choose the VPNs to change'); const list = [...new Set(b.ids)].map(id => cfg.profiles[byId(id)]);
    const part = (x, field, check) => { if (x === undefined) return null; if (!x || !['add', 'remove', 'set'].includes(x.how)) throw bad(field, 'Choose one of the options'); const ids = check(x.ids || []); return had => x.how === 'set' ? ids : x.how === 'add' ? [...had, ...ids.filter(i => !had.includes(i))] : had.filter(i => !ids.includes(i)); };
    const providers = part(b.providers, 'providers', checkProviders), groups = part(b.groups, 'groups', ids => pickGroups(ids).map(g => g.id)); if (!providers && !groups) throw new Error('Choose what to change');
    let again = false; if (providers) for (const p of list) if (setProviders(p, providers(p.providers || (b.providers.how === 'add' && b.providers.ids.length ? [mainSource().id] : [])))) again = true; // one that only had the main provider keeps it, as the first
    if (groups) { linkGroups(list, groups); lanes.retry(); }
    if (again) testAgain(); save(); log(`${list.length} VPNs changed`, { kind: 'settings' }); return {};
  },
  async addLogin(b) { // copy: a VPN whose own login becomes a saved one, since its password can't be read here
    if (cfg.logins.length >= 100) throw new Error('Too many saved logins'); let l, list;
    if (b.copy !== undefined) {
      const p = cfg.profiles[byId(b.copy)]; list = checkUsers([p.id]); if (p.login) throw new Error('This VPN already uses a saved login');
      let name = p.name; for (let n = 2; cfg.logins.some(x => x.name.toLowerCase() === name.toLowerCase()); n++) name = `${p.name.slice(0, 55)} ${n}`;
      l = checkSaved({ name, user: p.user, pass: p.pass });
    } else { l = checkSaved(b); list = checkUsers(b.vpns || []); }
    l = { id: crypto.randomBytes(6).toString('hex'), ...l }; cfg.logins.push(l); log(`Login "${l.name}" saved`, { kind: 'settings' }); return { id: l.id, reconnecting: shareLogin(l, list) };
  },
  async editLogin(b) {
    const old = loginById(b.id), n = checkSaved(b, old), list = b.vpns === undefined ? cfg.profiles.filter(p => p.login === old.id) : checkUsers(b.vpns);
    Object.assign(old, n); log(`Login "${n.name}" changed`, { kind: 'settings' }); return { reconnecting: shareLogin(old, list) };
  },
  async removeLogin(b) { const l = loginById(b.id); cfg.logins = cfg.logins.filter(x => x !== l); shareLogin(l, []); log(`Login "${l.name}" deleted`, { kind: 'settings' }); return {}; }, // its VPNs keep working
  async orderProfiles(b) { // the whole list at once. It only changes what is tried next, never the VPN in use
    const ids = Array.isArray(b.ids) ? b.ids : []; if (ids.length !== cfg.profiles.length || new Set(ids).size !== ids.length) throw new Error('The list of VPNs has changed. Try again');
    cfg.profiles = ids.map(id => cfg.profiles[byId(id)]); save(); log('The order of the VPNs was changed', { kind: 'settings' }); return {};
  },
  async enableProfile(b) { // keeps its place in the list
    const i = byId(b.id), p = cfg.profiles[i], on = !!b.on; if (isOn(p) === on) return {};
    p.enabled = on; if (!on) back.since.delete(p.id); save(); log(`VPN "${p.name}" switched ${on ? 'on' : 'off'}`, { kind: 'settings' });
    if (!on && st.current === p.id) { gen++; later(() => connect(after(p.id), 'failover', undefined, `"${p.name}" was switched off`)); return { reconnecting: usable().length > 0 }; }
    lanes.retry();
    if (on && ready(p) && lineup().includes(p) && cfg.enabled && ['down', 'stopped'].includes(st.state)) { rounds = 0; gen++; later(() => connect(i, 'start', undefined, `"${p.name}" was switched on`)); return { reconnecting: true }; }
    return {};
  },
  async moveProfile(b) { const i = byId(b.id), j = i + (b.up ? -1 : 1); if (j >= 0 && j < cfg.profiles.length) { [cfg.profiles[i], cfg.profiles[j]] = [cfg.profiles[j], cfg.profiles[i]]; save(); log('The order of the VPNs was changed', { kind: 'settings' }); } return {}; },
  async removeProfile(b) { return api.removeProfiles({ ids: [b.id] }); },
  async removeProfiles(b) { // all of them or none, with at most one switch to another VPN
    if (!Array.isArray(b.ids) || !b.ids.length) throw new Error('Choose the VPNs to delete'); const gone = new Set(b.ids); for (const id of gone) byId(id);
    const tied = cfg.clients.find(c => c.via && c.via[0] === 'v' && gone.has(c.via.slice(2))); if (tied) throw new Error(`The client "${tied.name}" only uses "${nameOf(tied.via.slice(2))}". Choose something else for it first`);
    const was = gone.has(st.current), line = lineup(), li = line.findIndex(p => p.id === st.current), next = [...line.slice(li + 1), ...line.slice(0, li + 1)].find(p => !gone.has(p.id));
    const lost = cfg.profiles.filter(p => gone.has(p.id)), lastName = nameOf(st.current); cfg.profiles = cfg.profiles.filter(p => !gone.has(p.id)); pings.forget(...gone); for (const g of cfg.groups) g.vpns = g.vpns.filter(id => !gone.has(id)); for (const id of gone) { exits.delete(id); delete totals.vpn[id]; delete (totals.limits.vpn || {})[id]; } dirty = true; save(); log(gone.size > 1 ? `${gone.size} VPNs deleted` : `VPN "${lost[0].name}" deleted`, { kind: 'settings' });
    if (was) { gen++; later(() => connect(Math.max(0, cfg.profiles.indexOf(next)), 'failover', undefined, `"${lastName}" was deleted`)); } return {};
  },
  async use(b) { const i = byId(b.id); if (!isOn(cfg.profiles[i])) throw new Error('Switch this VPN on first'); if (!lineup().includes(cfg.profiles[i])) throw new Error('This VPN isn\'t in the group that the default uses'); if (full('vpn', cfg.profiles[i])) throw new Error('This VPN has reached its data limit. Raise the limit or start its count again first'); if (!cfg.enabled) throw new Error('All VPNs are switched off. Switch them on first'); rounds = 0; gen++; return later(() => connect(i, 'manual', undefined, 'You picked it by hand')); },
  async auto() { because = 'start'; restart(); testSoon(1); log('The gateway chooses the VPN by itself again', { kind: 'vpn' }); return {}; }, // no longer stay on a VPN that was picked by hand
  // One switch for every tunnel: the VPN in use, the hot spare and those being tested. It is saved, so a restart changes nothing.
  async connect() {
    lanes.retry(); if (cfg.enabled) { if (!cfg.profiles.length) throw new Error('Add a VPN first'); if (!cfg.profiles.some(isOn)) throw new Error('Switch a VPN on first'); } else log('All VPNs switched on', { kind: 'vpn' });
    const was = cfg.enabled; cfg.enabled = true; write(); rounds = 0; gen++; return later(() => connect(0, 'start', undefined, was ? 'You asked for a new try' : 'All VPNs were switched on'));
  },
  async disconnect() {
    cfg.enabled = false; write(); gen++; epoch++; pending = null; log('All VPNs switched off. Traffic stays blocked', { kind: 'vpn' });
    later(async () => { if (!cfg.enabled) await disconnect(); }); // cleans up, once whatever is running now has stopped
    for (const r of lookups) r.cancel(); lookups.clear(); countVpn(); for (const dev of [...TUNNELS, ...lanes.devs()]) if (sys.iface(dev)) await quiet('ip', ['link', 'del', dev]); // but nobody waits for that
    return {};
  },
  async saveGroup(b) { // id: one that is there already. What is left out stays as it is
    const old = b.id === undefined ? null : groupById(b.id), n = G.check(b, { profiles: cfg.profiles, groups: cfg.groups, old, bad, str }); if (n.order === 'pool' && !poolOk) throw bad('order', "This system can't share connections among several VPNs. Its kernel has no nft_hash"); const id = old ? old.id : crypto.randomBytes(6).toString('hex'), was = old && cfg.use === id ? JSON.stringify([old.vpns, old.order, old.by]) : '';
    if (old) Object.assign(old, n); else cfg.groups.push({ id, ...n }); save(); log(`Group "${n.name}" ${old ? 'changed' : 'added'}`, { kind: 'settings' }); lanes.retry();
    return { id, reconnecting: was && was !== JSON.stringify([n.vpns, n.order, n.by]) ? regroup() : false };
  },
  async removeGroup(b) {
    const g = groupById(b.id), tied = cfg.clients.filter(c => c.via === `g:${g.id}`); if (tied.length) throw new Error(tied.length > 1 ? `${tied.length} clients use this group. Choose something else for them first` : `The client "${tied[0].name}" uses this group. Choose something else for it first`);
    if (cfg.use === g.id) throw new Error('The default uses this group. Choose another one under VPNs first'); cfg.groups = cfg.groups.filter(x => x !== g); save(); log(`Group "${g.name}" deleted`, { kind: 'settings' }); return {};
  },
  async orderGroups(b) { const ids = Array.isArray(b.ids) ? b.ids : []; if (ids.length !== cfg.groups.length || new Set(ids).size !== ids.length) throw new Error('The list of groups has changed. Try again'); cfg.groups = ids.map(groupById); save(); return {}; },
  async bindClients(b) { // several clients at once
    if (!Array.isArray(b.ids) || !b.ids.length) throw new Error('Choose clients first'); const via = G.checkVia(b.via, { profiles: cfg.profiles, groups: cfg.groups, bad }), list = b.ids.map(clientById);
    for (const c of list) if (via) c.via = via; else delete c.via; await applyClients(); lanes.poke(); const to = viaText(via); log(list.length > 1 ? `${list.length} clients now use ${to}` : `Client "${list[0].name}" now uses ${to}`, { kind: 'clients' }); return {};
  },
  async addClient(b) {
    if (cfg.clients.length >= 250) throw new Error('Too many clients');
    info = await lanInfo(); const limit = limits.check(b.limit, bad), via = G.checkVia(b.via, { profiles: cfg.profiles, groups: cfg.groups, bad }), c = { ...checkClient(b), ...checkWays(b.ways), ...access.check(b, bad), ...(limit ? { limit } : {}), ...(via ? { via } : {}), ...dnsOf(b) }, l = checkLogin(b), login = newLogin(c.name, l.user, l.pass), id = crypto.randomBytes(6).toString('hex');
    roomFor([...cfg.clients, c]); cfg.clients.push({ id, ...c, enabled: true, ...(b.names === false ? { names: false } : {}), ...login }); await applyClients(); lanes.poke(); log(`Client "${c.name}" added`, { kind: 'clients' });
    return { id, login: loginView(login) };
  },
  async approve(b) { // an unknown device: its addresses come from what the firewall saw, not from the request
    const u = people([]).unknown.find(x => x.ip === b.ip); if (!u) throw new Error('That device is no longer listed');
    return api.addClient({ name: b.name || `Device ${u.ip}`, ip: u.ip, mac: u.mac, until: b.until, via: b.via, from: b.from, confirmSelf: b.confirmSelf });
  },
  async editClient(b) { const c = clientById(b.id); info = await lanInfo(); const n = checkClient(b.port === undefined ? { ...b, port: c.port, vlan: c.vlan } : b, c), l = checkLogin({ user: b.user }, c);
    const when = Object.fromEntries(['until', 'hours'].filter(k => b[k] !== undefined).map(k => [k, b[k]])), set = { ...access.check(when, bad, b.until === c.until), ...checkWays(b.ways) }; // an end that is over may stay as it is
    const wasVia = c.via || '', wasName = c.name, via = b.via === undefined ? c.via : G.checkVia(b.via, { profiles: cfg.profiles, groups: cfg.groups, bad });
    const d = dnsOf({ dns: b.dns === undefined ? c.dns : b.dns, block: b.block === undefined ? c.block : b.block }); roomFor(cfg.clients.map(x => x === c ? d : x)); delete c.dns; delete c.block;
    if (via) c.via = via; else delete c.via; if (b.limit !== undefined) setLimit('clients', c, b.limit); for (const k of Object.keys(when)) delete c[k]; if (n.ip !== c.ip) delete c.lastMac; if (!n.port) { for (const k of ['port', 'vlan', 'slot']) delete c[k]; cfg.forwards = cfg.forwards.filter(f => f.client !== c.id || !atHome(f)); } Object.assign(c, n, set, d); if (b.names !== undefined) { c.names = !!b.names; if (!c.names) stats.forget(c.id, true); } if (l.user) c.user = l.user; if (!c.ip) cfg.forwards = cfg.forwards.filter(f => f.client !== c.id); await applyClients(); lanes.poke(); log(`Client "${c.name}" changed`, { kind: 'clients', why: [wasName !== c.name && `Its name was "${wasName}"`, (c.via || '') !== wasVia && `It now uses ${viaText(c.via)}`] }); return {}; },
  async clientPassword(b) { const c = clientById(b.id), l = newLogin(c.name, c.user, checkLogin({ pass: b.pass }, c).pass); Object.assign(c, l); save(); writeSocks(); log(`New proxy password for "${c.name}"`, { kind: 'clients' }); return { login: loginView(l) }; },
  // A new key for a client's device, in the file that the WireGuard app reads. The old one stops working. The device's private key is only in this answer.
  async deviceCode(b) {
    const c = clientById(b.id); if (c.port) throw new Error('An isolated client connects through its own network'); if (!cfg.wg.enabled) throw new Error('Turn on WireGuard for devices under Settings first'); if (b.away && !cfg.wg.away) throw new Error('Turn on access from outside the home under Settings, WireGuard first');
    info = await lanInfo(); const host = b.away ? outside() : info.ip; if (!host) throw new Error("Your public address isn't known. Enter it under Settings, WireGuard");
    const k = wgin.newKeys(), ip = c.wg ? c.wg.ip : wgin.freeIp(cfg.clients); c.wg = { ip, pub: k.pub, made: Date.now() }; if (!waysOf(c).includes('wireguard')) c.ways = [...waysOf(c), 'wireguard'];
    await applyClients(); if (entrance.error()) throw new Error(`Devices can't connect with WireGuard: ${entrance.error()}`); log(`New WireGuard code for "${c.name}"`, { kind: 'clients' });
    return { conf: wgin.deviceConf({ key: k.key, ip, server: wgin.pubOf(cfg.wgKey), host, port: cfg.wg.port }) };
  },
  async enableClient(b) { const c = clientById(b.id); c.enabled = !!b.on; if (b.on && c.until && c.until <= Date.now()) delete c.until; await applyClients(); lanes.poke(); log(`Client "${c.name}" switched ${c.enabled ? 'on' : 'off'}`, { kind: 'clients' }); return {}; },
  async removeClient(b) { const c = clientById(b.id); cfg.clients = cfg.clients.filter(x => x !== c); cfg.forwards = cfg.forwards.filter(f => f.client !== c.id); delete totals.clients[c.id]; delete (totals.limits.clients || {})[c.id]; stats.forget(c.id); dirty = true; await applyClients(); if (c.wg) seen.delete(c.wg.ip); log(`Client "${c.name}" removed`, { kind: 'clients' }); return {}; },
  async resetLimit(b) { // starts the count of the current period again
    const kind = b.client === undefined ? 'vpn' : 'clients', x = kind === 'vpn' ? cfg.profiles[byId(b.vpn)] : clientById(b.client), u = used(kind, x); if (!u) throw new Error('It has no data limit');
    u.o.used = 0; dirty = true; saveTotals(true); log(`Data limit of "${x.name}": counting from zero again`, { kind: 'settings' }); if (kind === 'clients') await applyClients(); return {};
  },
  async forward(b) {
    const is = f => `${atHome(f) ? 'home-' : ''}${f.proto}-${f.port}`, ref = b.remove === undefined ? b.id : b.remove; // a forwarded port is known by what makes it the only one, such as "tcp-51413"
    const i = ref === undefined ? -1 : cfg.forwards.findIndex(f => is(f) === ref); if (ref !== undefined && i < 0) throw new Error('That forwarded port is no longer there');
    if (b.remove !== undefined) cfg.forwards = cfg.forwards.filter((_, j) => j !== i);
    else { const f = checkForward(b, cfg.clients, cfg.forwards.filter((_, j) => j !== i)); if (i < 0) cfg.forwards.push(f); else cfg.forwards[i] = f; }
    save(); log(b.remove !== undefined ? `Forwarded port ${Number(ref.split('-').pop())} deleted` : `Forwarded port ${Number(b.port)} ${i < 0 ? 'added' : 'changed'}`, { kind: 'settings' }); await lock(refresh); return {};
  },
  async blocklists(b) { const n = lookupsOf.checkBlocklists(b, bad); cfg.blocklists = n; save(); await lock(async () => { await refresh(); writeSocks(); }); log(lookupsOf.filters(cfg) ? 'Blocklists changed' : 'Blocklists are off', { kind: 'settings' }); return {}; },
  async refreshLists() { if (!cfg.blocklists.lists.some(l => l.on)) throw new Error('No blocklist is switched on'); if (!live || st.state !== 'connected') throw new Error('Connect a VPN first'); listsAgain = Date.now(); writeDns(); return {}; },
  // Tries the servers through the VPN in use, before they are saved.
  async tryDns(b) {
    const text = lookupsOf.checkChoice(b.dns, { bad, inLan }), { kind, servers } = L.dnsPick(text); if (!live || st.state !== 'connected') throw new Error('Connect a VPN first'); if (!['secure', 'plain'].includes(kind)) throw bad('dns', 'Enter a DNS server first');
    return { results: await Promise.all(servers.map(s => sys.tryDns(s, { plain: live.dns }).then(r => ({ server: s, ok: true, ms: r.ms, error: '' }), e => ({ server: s, ok: false, ms: 0, error: e.message })))) };
  },
  async settings(b) {
    const n = checkSettings(b), { lanNets, dns, speed, failback, timezone, leakWatch: leakWatchEvery } = n;
    const same = (x, y) => JSON.stringify(x) === JSON.stringify(y), moreOf = [!same([speed.mode, speed.at, speed.every, timezone], [cfg.speed.mode, cfg.speed.at, cfg.speed.every, cfg.timezone]), !same([failback, timezone], [cfg.failback, cfg.timezone]), n.order !== cfg.order || speed.source !== cfg.speed.source || n.by !== cfg.by]; if (n.spare && !cfg.spare) benched.clear();
    if (leakWatchEvery !== cfg.leakWatch) { watch.next = Date.now(); if (!leakWatchEvery) Object.assign(watch, { t: 0, ok: true, leak: false, checks: [] }); }
    const other = n.use !== cfg.use, again = JSON.stringify([lanNets, plainOnly(dns)]) !== JSON.stringify([cfg.lanNets, plainOnly(cfg.dns)]); // an encrypted server is changed without reconnecting
    const pinged = same(n.ping, cfg.ping), before = cleanCfg(cfg); for (const k of Object.keys(n)) if (!same(n[k], cfg[k])) trace(`Settings: ${k} was ${JSON.stringify(cfg[k])} and is now ${JSON.stringify(n[k])}`); Object.assign(cfg, n); keepLogs(); for (const c of cfg.clients) if (c.port) c.ip = isolated.place(c, cfg.isoNet, LAN).ip; useZone(); if (!pinged) planPings(); if (moreOf[0]) planSpeed(); if (moreOf[1]) restart(); writeNames(); stats.prune(); if (moreOf[2]) { pending = null; soon = 0; restart(); testSoon(1); } save(); lanes.retry(); { const what = diff(before, cleanCfg(cfg)); if (what.length) log('Settings changed', { kind: 'settings', why: what }); }
    if (again) for (const t of [...lanes.tunnels.values()]) void lanes.drop(t.id); // they start again with these settings
    if (other && !again && regroup()) return { reconnecting: true };
    if (again && cfg.enabled && usable().length) { const i = Math.max(0, cfg.profiles.findIndex(p => p.id === st.current)); gen++; return { reconnecting: true, ...later(() => connect(i, because || 'start', true, 'The network or DNS settings were changed')) }; }
    await lock(async () => { await refresh(); writeSocks(); }); if (home.host !== cfg.homeIp) await lookHome(); return {};
  },
  async exportSettings() { const { webOut, managers, signOn, ...gateway } = cfg; return gateway; }, // with VPN keys: the web service asks for the password first
  async importSettings(b) {
    if (tests.running) throw new Error('Wait for the leak test to finish');
    info = await lanInfo(); const next = checkImport(b.gateway, { from: b.from, confirmSelf: b.confirmSelf });
    cfg = { ...cfg, ...next }; save('import'); keepMail(); sent.clear(); rounds = 0; pending = null; for (const k of Object.keys(results)) delete results[k]; exits.clear(); pings.keepOnly([]); planPings();
    lanes.retry(); useZone(); planSpeed(); restart(); benched.clear(); testSoon(1); writeNames(); stats.prune(); keepLogs(); watch.next = Date.now(); if (!cfg.leakWatch) Object.assign(watch, { t: 0, ok: true, leak: false, checks: [] });
    log(`Settings imported: ${cfg.profiles.length} VPNs, ${cfg.logins.length} saved logins, ${cfg.clients.length} clients and ${cfg.alerts.length} alerts`, { kind: 'settings' }); gen++;
    return later(() => cfg.enabled && usable().length ? connect(0, 'changed', false, 'Settings were imported') : disconnect());
  },
  async backups() { return { list: backups.list(cfg) }; },
  // Goes back to a backup. It passes the same checks as an imported file, and what it replaces is kept as a backup first. The VPN only reconnects
  // if something it uses is different. "All VPNs" stays as it is. The answer has the single sign-on settings, for the web service.
  async rollback(b) {
    if (tests.running) throw new Error('Wait for the leak test to finish');
    const { t, gateway } = backups.get(b.id); info = await lanInfo(); const next = checkImport(gateway, { from: b.from, confirmSelf: b.confirmSelf });
    if (!b.confirmSelf && b.from && inLan(b.from) && !L.cleanLanNets([info.own, ...next.lanNets]).some(n => L.inNet(b.from, n))) throw Object.assign(new Error('The network you are on would lose access to this page'), { self: true });
    delete next.webOut; delete next.enabled; save('before'); const old = cfg;
    for (const p of next.profiles) { const was = old.profiles.find(x => x.id === p.id); if (was && signature(was) === signature(p)) { if (was.changed) p.changed = was.changed; } else { p.changed = Date.now(); delete results[p.id]; exits.delete(p.id); pings.forget(p.id); } }
    for (const c of next.clients) { const was = old.clients.find(x => x.id === c.id && x.ip === c.ip && x.mac === c.mac); if (was && was.lastMac) c.lastMac = was.lastMac; } // see autoApprove()
    cfg = { ...cfg, ...next, ...('signOn' in gateway ? { signOn: gateway.signOn } : {}) }; save('rollback'); keepMail(); sent.clear(); log(`Settings rolled back to those of ${new Date(t).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short', hour12: false })}`, { kind: 'settings' });
    pings.keepOnly(cfg.profiles.map(p => p.id)); planPings(); rounds = 0; pending = null; soon = 0; lanes.retry(); useZone(); planSpeed(); restart(); benched.clear(); testSoon(1); writeNames(); stats.prune(); keepLogs();
    if (old.leakWatch !== cfg.leakWatch) { watch.next = Date.now(); if (!cfg.leakWatch) Object.assign(watch, { t: 0, ok: true, leak: false, checks: [] }); }
    await refresh(); writeSocks(); if (home.host !== cfg.homeIp) lookHome().catch(() => {}); // who has access changes at once, also if a VPN is connecting now
    const of = c => c.profiles.find(p => p.id === st.current), was = of(old), now = of(cfg), stays = was && now && isOn(now) && lineup().includes(now) && signature(was) === signature(now) && sameAs([old.lanNets, plainOnly(old.dns)], [cfg.lanNets, plainOnly(cfg.dns)]);
    const reconnecting = cfg.enabled && !(stays && st.state === 'connected');
    if (reconnecting) { gen++; later(() => connect(Math.max(0, cfg.profiles.indexOf(now)), now ? because || 'start' : 'changed', !!now, 'The settings were rolled back')); }
    return { reconnecting, signOn: gateway.signOn };
  },
  async system() { // tools, container and services, with what to do about each problem
    const facts = await sys.facts({ wireguard: [live, ...lanes.tunnels.values()].some(t => t && t.type === 'wireguard') });
    return { at: Date.now(), checks: checks.judge(facts, { types: [...new Set([...cfg.profiles.filter(isOn).map(p => parsed(p).type), ...(cfg.wg.enabled ? ['wireguard'] : [])])], tests: tests.running, names: cfg.stats.names, iperf3: cfg.profiles.filter(isOn).some(p => sourcesOf(p).some(x => x.kind === 'iperf3')) || mainSource().kind === 'iperf3', ookla: cfg.profiles.filter(isOn).some(p => sourcesOf(p).some(x => x.kind === 'ookla')), alerts: cfg.alerts.length > 0, quic: [cfg.dns, ...cfg.clients.map(c => c.dns || '')].some(d => d.includes('quic://')) }) };
  },
  async webAccess(b) { // where the web service may connect for OIDC sign-in
    if (!b.on) cfg.webOut = null;
    else {
      if (!L.portOk(b.port)) throw new Error('The provider port is not valid');
      if (b.ip && (!net.isIPv4(b.ip) || !inLan(b.ip))) throw new Error("The provider's IP must be on your local networks. If it is on another VLAN, add that network under Network first");
      cfg.webOut = { ip: b.ip || '', port: Number(b.port) };
    }
    write(); await lock(refresh); return {};
  },
  // The web service tells what its single sign-on settings are now. join: it isn't a change of its own, so it belongs to the newest backup.
  async signOnNow(b) { cfg.signOn = b.signOn || null; if (b.join) { write(); backups.signOn(cfg.signOn); } else save(); return {}; },
  async test(b) {
    if (tests.running) throw new Error('A test is already running');
    const which = (Array.isArray(b.which) ? b.which : []).filter(k => Object.hasOwn(scenario, k)); if (!which.length) throw new Error('Choose a test');
    Object.assign(tests, { running: true, step: 'Starting', list: [] }); return later(() => runTests(which));
  },
};
if (!SOCK.startsWith('\\\\')) fs.rmSync(SOCK, { force: true }); // left over from the last run. Windows pipes have no file
const server = http.createServer((q, s) => { let b = ''; q.on('data', d => { b += d; if (b.length > (['/importSettings', '/checkProfiles', '/addProfiles'].includes(q.url) ? 2e7 : 400000)) q.destroy(); }); q.on('end', async () => {
  const send = (c, o) => { s.writeHead(c, { 'Content-Type': 'application/json' }); s.end(JSON.stringify(o)); };
  try { const n = q.url.slice(1); if (!Object.hasOwn(api, n)) return send(404, { error: 'Not found' }); const o = JSON.parse(b || '{}'); for (const ip of [].concat(o.from || [])) noteManager(ip); send(200, await api[n](o)); } catch (e) { send(e.self ? 409 : 400, { error: e.message, field: e.field }); }
}); });
server.listen(SOCK, () => { if (!MOCK) { fs.chownSync(SOCK, -1, sys.gid('vpngw-web')); fs.chmodSync(SOCK, 0o660); } });
process.on('SIGTERM', () => { clearInterval(collector); journal.collect(); trace('Stopping'); lanes.stop(); clearInterval(timer); clearInterval(planner); clearInterval(doorman); clearInterval(postman); clearInterval(caretaker); try { clock(); countVpn(); countProxy(); countNames(); stats.sessionEnd('restart'); dirty = true; saveTotals(true); pings.flush(); } catch { /* counted up to the last save */ } process.exit(0); }); // the firewall stays loaded
if (backups.empty()) save('first'); else write();
const collector = setInterval(() => journal.collect(), 2000); // what the other services say
log(`CMDvpn ${require('./version')} started`, journal.ended ? {} : { level: 'warn', why: ['It was not stopped properly before, such as by a power cut or a crash'] });
later(async () => {
  for (let i = 0; ; i++) { try { info = await lanInfo(); break; } catch (e) { if (i > 60) throw e; await sleep(2); } }
  poolOk = await run('nft', ['-c', '-f', '-'], L.POOL_TRIAL).then(() => true, () => false); await lanes.sweep(); await applyFirewall(); await isoSync(); await routeLock(); writeSocks(); writeNames(); if (cfg.enabled && usable().length) await connect(0, 'start', undefined, 'The gateway started'); else await disconnect(); // a tunnel may be left from before
});
