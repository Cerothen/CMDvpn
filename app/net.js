'use strict';
// Controller: owns the tunnel, routes, firewall and saved VPNs. It has no network listener of its own;
// the web service talks to it over a Unix socket. Runs as vpngw-net with only CAP_NET_ADMIN.
const http = require('http'), fs = require('fs'), path = require('path'), net = require('net'), crypto = require('crypto');
const L = require('./lib'), checks = require('./checks'), { hashLogin } = require('./socks'), { TEST } = L;
const MOCK = process.env.VPNGW_MOCK === '1', sys = MOCK ? require('../test/mock') : require('./real');
const DIR = process.env.VPNGW_DIR || '/etc/vpngw', RUN = process.env.VPNGW_RUN || '/run/vpngw';
const SOCKS_STATS = process.env.SOCKS_STATS || '/run/vpngw-socks/stats.json', OVPN_STATUS = process.env.OVPN_STATUS || '/run/vpngw-ovpn/status.json';
const SOCK = process.env.VPNGW_SOCK || path.join(RUN, 'control.sock');
const CFG = path.join(DIR, 'config.json'), LAN = 'eth0', DEFAULT_DNS = '1.1.1.1';
const sleep = s => new Promise(r => setTimeout(r, s * sys.second));
const run = sys.run, quiet = (...a) => run(...a).catch(() => '');
const events = [], log = m => { console.log(m); events.unshift({ t: Date.now(), m }); events.length = Math.min(events.length, 80); };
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
let cfg = { lanNets: [], dns: '', bootstrapDns: [], homeIp: '', profiles: [], enabled: true, socks: { enabled: true, port: 1080 }, clients: [], forwards: [], webOut: null,
  speed: { every: 6, auto: true, slower: 50, delay: 30 }, leakEvery: 24, // hours, percent, minutes
  ...JSON.parse(fs.readFileSync(CFG, 'utf8')) };
{ // settings from earlier versions
  const c = cfg, add = o => c.clients.push({ id: crypto.randomBytes(6).toString('hex'), name: '', ip: '', mac: '', enabled: false, ...newLogin(o.name || 'client'), ...o });
  if (c.active) { const i = c.profiles.findIndex(p => p.id === c.active); if (i > 0) c.profiles.unshift(...c.profiles.splice(i, 1)); }
  if (c.socks.user) { const salt = crypto.randomBytes(12).toString('hex'); add({ name: 'Proxy (earlier login)', enabled: true, user: c.socks.user, salt, hash: hashLogin(c.socks.pass, salt) }); }
  for (const [ip, name] of Object.entries(c.names || {})) add({ name, ip });
  for (const k of ['active', 'names', 'webPort', 'password']) delete c[k];
  delete c.socks.user; delete c.socks.pass;
}
// Kept across restarts: test history and data totals.
const HIST = path.join(DIR, 'history.json'), TOTALS = path.join(DIR, 'totals.json');
const load = (f, d) => { try { return { ...d, ...JSON.parse(fs.readFileSync(f, 'utf8')) }; } catch { return d; } };
const hist = load(HIST, { leaks: [], speeds: [] }), totals = load(TOTALS, { since: Date.now(), vpn: {}, clients: {}, proxy: {} });
let histAt = Date.now(), dirty = false, savedAt = 0;
function record(kind, o) { hist[kind].unshift({ t: Date.now(), ...o }); hist[kind].length = Math.min(hist[kind].length, kind === 'leaks' ? 300 : 2000); histAt = Date.now(); put(HIST, JSON.stringify(hist)); }
function count(kind, id, k, n) { if (!(n > 0)) return; const o = totals[kind][id] ||= {}; o[k] = (o[k] || 0) + n; dirty = true; }
function saveTotals(now) { if (dirty && (now || Date.now() - savedAt > 60 * sys.second)) { dirty = false; savedAt = Date.now(); put(TOTALS, JSON.stringify(totals)); } }
let moved = { rx: 0, tx: 0 }; // what the current tunnel had carried when last counted
function countVpn() { if (!live || !sys.iface('vpn0')) return; const b = sys.bytes('vpn0'); for (const k of ['rx', 'tx']) { count('vpn', live.id, k, b[k] - moved[k]); moved[k] = b[k]; } }
const proxyStats = () => { try { if (Date.now() - fs.statSync(SOCKS_STATS).mtimeMs < 15000) return JSON.parse(fs.readFileSync(SOCKS_STATS, 'utf8')); } catch { /* proxy off */ } return []; };
function countProxy() {
  for (const p of proxyStats()) {
    const key = `${p.ip}|${p.user}`, was = totals.proxy[key] || { up: 0, down: 0 }, c = cfg.clients.find(x => x.user === p.user);
    for (const k of ['up', 'down']) if (c) count('clients', c.id, k, p[k] >= was[k] ? p[k] - was[k] : p[k]); // lower means the proxy restarted
    if (p.up !== was.up || p.down !== was.down) { totals.proxy[key] = { up: p.up, down: p.down }; dirty = true; }
  }
  const keys = Object.keys(totals.proxy); if (keys.length > 2000) for (const k of keys.slice(0, 1000)) delete totals.proxy[k];
}
const save = () => put(CFG, JSON.stringify(cfg, null, 1));

// ---- state
const st = { state: 'stopped', since: Date.now(), error: '', current: '', publicIp: '', country: '', resolver: '', leaked: 0 };
let info = null, live = null, fails = 0, rounds = 0, retryAt = 0, gen = 0, testing = false, testApproved = true, epoch = 0;
const exits = new Map(), results = {}; // exits: profile id -> last public IP
const tests = { running: false, step: '', list: [], at: 0 };
const seen = new Map(); // ip -> traffic and last activity
const testLogin = { user: 'vpngw-test', pass: crypto.randomBytes(18).toString('hex') };
let routerMac = '';

let neigh = new Map();
async function lanInfo() {
  const a = JSON.parse(await run('ip', ['-j', '-4', 'addr', 'show', 'dev', LAN])), r = JSON.parse(await run('ip', ['-j', '-4', 'route', 'show', 'default', 'dev', LAN]));
  const x = (a[0] && a[0].addr_info || []).find(i => i.scope === 'global');
  if (!x || !r[0] || !r[0].gateway) throw new Error(`${LAN} has no address or no default gateway`);
  const own = L.parseCidr(`${x.local}/${x.prefixlen}`).text;
  const nb = JSON.parse(await quiet('ip', ['-j', '-4', 'neigh', 'show', 'dev', LAN]) || '[]'); neigh = new Map(nb.filter(n => n.lladdr).map(n => [n.dst, n.lladdr.toLowerCase()]));
  routerMac = neigh.get(r[0].gateway) || routerMac;
  return { ip: x.local, own, router: r[0].gateway, nets: L.cleanLanNets([own, ...cfg.lanNets]) };
}
const inLan = ip => info && info.nets.some(n => L.inNet(ip, n));
const onOwnNet = ip => L.inNet(ip, info.own);
function identities() {
  const on = cfg.clients.filter(c => c.enabled), usable = c => c.ip && inLan(c.ip);
  return { ips: [...on.filter(c => usable(c) && !c.mac).map(c => c.ip), ...(testing && testApproved ? [TEST.ip] : [])], macs: on.filter(c => c.mac && !c.ip).map(c => c.mac),
    pairs: on.filter(c => usable(c) && c.mac).map(c => [c.ip, c.mac]), ownIps: cfg.clients.filter(usable).map(c => c.ip), ownMacs: cfg.clients.filter(c => c.mac).map(c => c.mac) };
}
const portList = () => cfg.forwards.map(f => ({ ...f, ip: (cfg.clients.find(c => c.id === f.client && c.enabled) || {}).ip })).filter(f => f.ip && inLan(f.ip));
const matches = (c, ip, mac) => (c.ip || c.mac) && (!c.ip || c.ip === ip) && (!c.mac || c.mac === mac);

// Reads the firewall's per-device counters. They restart whenever the firewall is reloaded, so totals are kept here.
async function harvest() {
  const list = async name => { try { return ((JSON.parse(await run('nft', ['-j', 'list', 'set', 'inet', 'vpngw', name])).nftables.find(o => o.set) || { set: {} }).set.elem || []).map(x => x.elem || x); } catch { return []; } };
  for (const name of ['seen', 'up', 'down']) for (const e of await list(name)) {
    const v = e.val === undefined ? e : e.val, [ip, mac] = typeof v === 'string' ? [v] : v.concat;
    if (!inLan(ip) || ip === TEST.ip || (!seen.has(ip) && seen.size >= 1000)) continue;
    const s = seen.get(ip) || { mac: '', base: { up: 0, down: 0 }, cur: { up: 0, down: 0 }, last: 0 }; seen.set(ip, s);
    if (mac) s.mac = mac.toLowerCase();
    s.last = Math.max(s.last, Date.now() - (600 - (e.expires === undefined ? 600 : e.expires)) * 1000);
    if (name !== 'seen') {
      const b = e.counter ? e.counter.bytes : 0, c = cfg.clients.find(x => matches(x, ip, s.mac)); if (c) count('clients', c.id, name, b >= s.cur[name] ? b - s.cur[name] : b);
      if (b < s.cur[name]) s.base[name] += s.cur[name]; s.cur[name] = b; }
  }
  for (const [ip, s] of seen) if (Date.now() - s.last > 864e5) seen.delete(ip);
  try { leakNow = JSON.parse(await run('nft', ['-j', 'list', 'counter', 'inet', 'vpngw', 'leaked'])).nftables.find(o => o.counter).counter.packets; } catch { leakNow = 0; }
  st.leaked = leakBase + leakNow;
  countVpn(); countProxy(); saveTotals();
}
let leakBase = 0, leakNow = 0;
function fold() { for (const s of seen.values()) for (const k of ['up', 'down']) { s.base[k] += s.cur[k]; s.cur[k] = 0; } leakBase += leakNow; leakNow = 0; }

async function applyFirewall(extra = {}) {
  await harvest(); fold();
  await run('nft', ['-f', '-'], L.firewall({ lan: LAN, ip: info.ip, nets: info.nets, endpoints: [...(live ? live.endpoints : []), ...(probe ? probe.endpoints : [])], spare: !!probe, vpnDns: live ? live.dns : '',
    socksPort: cfg.socks.enabled ? cfg.socks.port : 0, clients: identities(), forwards: portList(), webOut: cfg.webOut && (!cfg.webOut.ip || inLan(cfg.webOut.ip)) ? cfg.webOut : null, test: testing, ...extra }));
}
// Lookups meant for the tunnel. All are cancelled before it goes away, so none can be retried outside it.
const lookups = new Set();
function viaVpn(servers = [live.dns]) { const r = sys.resolver(servers); lookups.add(r); return r; }
const bootstrap = () => cfg.bootstrapDns.length ? cfg.bootstrapDns : [DEFAULT_DNS];
async function resolveAll(remotes) {
  const out = [], need = remotes.some(r => !net.isIPv4(r.host));
  if (need) await applyFirewall({ bootstrapDns: bootstrap() });
  try {
    const res = sys.resolver(bootstrap());
    for (const r of remotes) for (const ip of net.isIPv4(r.host) ? [r.host] : (await res.resolve4(r.host).catch(() => [])).slice(0, 2)) out.push({ ip, port: r.port, proto: r.proto });
  } finally { if (need) await applyFirewall(); }
  if (!out.length) throw new Error('Could not look up the VPN server address');
  return out;
}
async function routes() {
  for (const n of info.nets) if (n !== info.own) await run('ip', ['route', 'replace', n, 'via', info.router, 'dev', LAN]);
  for (const ip of new Set(live.endpoints.map(e => e.ip))) await run('ip', ['route', 'replace', `${ip}/32`, 'via', info.router, 'dev', LAN]);
  for (const n of ['0.0.0.0/1', '128.0.0.0/1', `${live.dns}/32`]) await run('ip', ['route', 'replace', n, 'dev', 'vpn0']);
}
const ovpnStatus = (x = '') => { try { return JSON.parse(fs.readFileSync(OVPN_STATUS.replace(/\.json$/, x + '.json'), 'utf8')); } catch { return {}; } };
// x is '' for the tunnel in use (vpn0) and '-test' for the one being tested (vpn1).
async function stopOpenvpn(x = '') {
  const conf = path.join(RUN, `openvpn${x}.conf`); if (!fs.existsSync(conf)) return;
  fs.rmSync(conf, { force: true }); fs.rmSync(path.join(RUN, `openvpn${x}.auth`), { force: true });
  for (let i = 0; i < 10 && !['off', undefined].includes(ovpnStatus(x).state); i++) await sleep(0.4);
}
const byWhom = (c, list) => list.map(e => c.type === 'wireguard' ? e : { ...e, by: 'vpngw-ovpn' });
async function startTunnel(p, c, endpoints, x = '') {
  const dev = x ? 'vpn1' : 'vpn0';
  if (c.type === 'wireguard') {
    await run('ip', ['link', 'add', dev, 'type', 'wireguard']);
    const f = path.join(RUN, `wg${x}.conf`); put(f, L.wgSetconf(c, endpoints[0].ip));
    try { await run('wg', ['setconf', dev, f]); } finally { fs.rmSync(f, { force: true }); }
    for (const a of c.addresses) await run('ip', ['-4', 'addr', 'add', a, 'dev', dev]);
    await run('ip', ['link', 'set', dev, 'mtu', String(c.mtu), 'up']); return '';
  }
  const token = crypto.randomBytes(6).toString('hex'), auth = path.join(RUN, `openvpn${x}.auth`);
  put(auth, `${p.user || ''}\n${p.pass || ''}\n`, 'vpngw-ovpn');
  put(path.join(RUN, `openvpn${x}.conf`), `# id ${token}\n${L.ovpnConf(c, endpoints, auth, dev)}`, 'vpngw-ovpn');
  return token;
}
async function waitOpenvpn(token, alive, x = '') {
  let s = {};
  for (let i = 0; i < 60; i++) { alive(); s = ovpnStatus(x); if (s.id === token && s.state !== 'starting') break; await sleep(0.5); }
  if (s.id !== token || s.state !== 'up') throw new Error(s.id === token && s.error || 'OpenVPN did not connect in 30 seconds');
  return s;
}
async function teardown() {
  for (const r of lookups) r.cancel(); lookups.clear();
  await dropProbe(); countVpn(); moved = { rx: 0, tx: 0 };
  await stopOpenvpn();
  if (sys.iface('vpn0')) await quiet('ip', ['link', 'del', 'vpn0']);
  if (live) for (const ip of new Set(live.endpoints.map(e => e.ip))) await quiet('ip', ['route', 'del', `${ip}/32`]);
  live = null; Object.assign(st, { current: '', publicIp: '', country: '', resolver: '' });
}
class Stopped extends Error {}
// Connects one VPN and returns only once traffic really passes. Throws otherwise.
async function bringUp(p, my) {
  const alive = () => { if (my !== gen) throw new Stopped('Stopped'); };
  await teardown(); info = await lanInfo(); await applyFirewall(); alive();
  Object.assign(st, { state: 'connecting', current: p.id, since: Date.now() });
  const c = L.parseVpn(p.text), endpoints = byWhom(c, await resolveAll(c.remotes)); alive();
  const source = cfg.dns ? 'your setting' : c.dns[0] ? 'the VPN file' : 'the built-in default';
  live = { id: p.id, type: c.type, endpoints: c.type === 'wireguard' ? endpoints.slice(0, 1) : endpoints, dns: cfg.dns || c.dns[0] || DEFAULT_DNS, source };
  await applyFirewall();
  const token = await startTunnel(p, c, live.endpoints);
  if (token) {
    const s = await waitOpenvpn(token, alive);
    if (!cfg.dns && s.dns) { live.dns = s.dns; live.source = 'the VPN server'; await applyFirewall(); }
  }
  await routes();
  let ok = false; for (let i = 0; i < 5 && !ok; i++) { alive(); ok = await sys.healthy(); if (!ok) await sleep(1); }
  if (!ok) throw new Error('No traffic gets through this VPN');
  const who = await sys.publicIp().catch(() => sys.publicIp()).catch(() => ({ ip: '', loc: '' }));
  if (who.ip) exits.set(p.id, who.ip);
  sys.setResolv(live.dns); epoch++; writeSocks();
  fails = rounds = 0; results[p.id] = { ok: true, t: Date.now() };
  Object.assign(st, { state: 'connected', since: Date.now(), error: '', publicIp: who.ip, country: who.loc });
  log(`Connected to "${p.name}"${who.ip ? `, public IP ${who.ip}` : ''}`);
  // Which DNS server do websites see? Proves lookups use the VPN too.
  viaVpn().resolve('o-o.myaddr.l.google.com', 'TXT').then(x => { if (st.current === p.id) st.resolver = x.flat()[0] || ''; }).catch(() => {});
}
// Works down the list from the given position, wrapping round once. Until one works, nothing gets out.
async function connect(from = 0) {
  const my = gen, n = cfg.profiles.length;
  if (!n) { await disconnect(); return false; }
  for (let i = 0; i < n; i++) {
    const p = cfg.profiles[(from + i) % n];
    try { await bringUp(p, my); return true; } catch (e) {
      if (e instanceof Stopped) return false;
      results[p.id] = { ok: false, t: Date.now(), error: e.message }; log(`"${p.name}" failed: ${e.message}`); st.error = `"${p.name}": ${e.message}`;
    }
  }
  await teardown(); await applyFirewall();
  const wait = Math.min(300, 15 * 2 ** rounds++); retryAt = Date.now() + wait * sys.second;
  Object.assign(st, { state: 'down', since: Date.now() }); log(`No VPN is working. Traffic stays blocked. Trying again in ${wait} seconds`);
  return false;
}
async function disconnect() { await teardown(); info = await lanInfo(); await applyFirewall(); writeSocks(); Object.assign(st, { state: 'stopped', since: Date.now(), error: '' }); }
async function dropped(why) {
  const i = cfg.profiles.findIndex(p => p.id === st.current), p = cfg.profiles[i];
  log(`"${p ? p.name : 'VPN'}" dropped: ${why}. Traffic is blocked`); if (p) results[p.id] = { ok: false, t: Date.now(), error: why };
  st.state = 'down'; st.since = Date.now(); st.error = why;
  return connect(i + 1); // the next one in the list, and this one last
}
function writeSocks() {
  const f = path.join(RUN, 'socks.json');
  if (!cfg.socks.enabled) return fs.rmSync(f, { force: true });
  const users = cfg.clients.filter(c => c.enabled).map(c => ({ user: c.user, salt: c.salt, hash: c.hash, ...(c.ip ? { ip: c.ip } : {}) }));
  users.push( // only works from the simulated client's own address
    { user: testLogin.user, salt: 'test', hash: hashLogin(testLogin.pass, 'test'), ip: TEST.ip });
  put(f, JSON.stringify({ port: cfg.socks.port, dns: live ? live.dns : DEFAULT_DNS, epoch, users }), 'vpngw-socks');
}

// ---- one network change at a time
let chain = Promise.resolve(), busy = 0;
const lock = fn => { busy++; const p = chain.then(fn); chain = p.catch(() => {}).finally(() => { busy--; }); return p; };
const later = fn => { lock(fn).catch(e => { st.state = 'down'; st.error = e.message; log(e.message); }); return {}; };
const timer = setInterval(() => { if (busy) return; lock(async () => {
  await harvest();
  if (!cfg.enabled || !cfg.profiles.length) return;
  if (live && st.state === 'connected') {
    if (!sys.iface('vpn0')) return dropped('the tunnel closed');
    if (await sys.healthy()) { fails = 0; return; }
    if (++fails >= 3) { fails = 0; return dropped('it stopped passing traffic'); }
  } else if (Date.now() >= retryAt) { log('Trying again from the top of the list'); return connect(0); }
}).catch(e => log(e.message)); }, 5 * sys.second);

// ---- speed checks
// Each VPN gets the same download. The one in use is tested in place; any other through vpn1, a second tunnel that only
// this process can use. Clients stay on vpn0 throughout. Only the short set-up steps hold the lock.
let probe = null, speeding = '', pending = null, nextSpeed = Date.now() + 120 * sys.second;
async function dropProbe() {
  const old = probe; probe = null;
  if (old && sys.iface('vpn1')) { const b = sys.bytes('vpn1'); count('vpn', old.id, 'rx', b.rx); count('vpn', old.id, 'tx', b.tx); }
  await stopOpenvpn('-test');
  if (sys.iface('vpn1')) await quiet('ip', ['link', 'del', 'vpn1']);
  if (!old) return;
  await quiet('ip', ['rule', 'del', 'oif', 'vpn1', 'lookup', '5151']);
  for (const ip of new Set(old.endpoints.map(e => e.ip))) if (!live || !live.endpoints.some(e => e.ip === ip)) await quiet('ip', ['route', 'del', `${ip}/32`]);
}
async function measure(p) {
  const on = st.current, ok = () => { if (st.current !== on || st.state !== 'connected' || tests.running) throw new Stopped('Interrupted'); }; ok();
  const res = viaVpn(), site = (await res.resolve4('speed.cloudflare.com').catch(() => []))[0]; ok();
  if (!site) throw new Error('Could not look up the speed test site');
  if (p.id === on) { // clients share this tunnel, so count what they moved too: a busy VPN is not a slow one
    const r = await sys.speed('vpn0', site); ok(); return { bps: Math.max(r.bps, r.all), ms: r.ms };
  }
  const c = L.parseVpn(p.text); let endpoints = [];
  for (const r of c.remotes) for (const ip of net.isIPv4(r.host) ? [r.host] : (await res.resolve4(r.host).catch(() => [])).slice(0, 2)) endpoints.push({ ip, port: r.port, proto: r.proto });
  ok(); if (!endpoints.length) throw new Error('Could not look up the VPN server address');
  if (c.type === 'wireguard') endpoints = endpoints.slice(0, 1);
  if (endpoints.some(e => live.endpoints.some(x => x.ip === e.ip))) throw new Error('Uses the same server as the VPN in use, so it cannot be tested beside it');
  endpoints = byWhom(c, endpoints);
  const me = { id: p.id, endpoints }, alive = () => { ok(); if (probe !== me) throw new Stopped('Interrupted'); };
  try {
    const token = await lock(async () => {
      ok(); await dropProbe(); probe = me; await applyFirewall();
      for (const ip of new Set(endpoints.map(e => e.ip))) await run('ip', ['route', 'replace', `${ip}/32`, 'via', info.router, 'dev', LAN]);
      return startTunnel(p, c, endpoints, '-test');
    });
    if (token) await waitOpenvpn(token, alive, '-test');
    alive(); sys.loosePath('vpn1'); await quiet('ip', ['rule', 'del', 'oif', 'vpn1', 'lookup', '5151']);
    await run('ip', ['route', 'replace', 'default', 'dev', 'vpn1', 'table', '5151']); await run('ip', ['rule', 'add', 'oif', 'vpn1', 'lookup', '5151']);
    let ip = ''; for (let i = 0; i < 4 && !ip; i++) { alive(); ip = await sys.viaIp('vpn1'); if (!ip) await sleep(1); }
    alive(); if (!ip) throw new Error('No traffic gets through this VPN'); exits.set(p.id, ip);
    const r = await sys.speed('vpn1', site); alive(); return r;
  } finally { await lock(async () => { if (probe === me) { await dropProbe(); await applyFirewall(); } }); }
}
async function speedRound(list, auto) { // returns speeds by VPN id, or null if the VPN in use changed meanwhile
  const out = new Map();
  try {
    for (const p of list) {
      speeding = p.name;
      try { const r = await measure(p); out.set(p.id, r.bps); record('speeds', { id: p.id, name: p.name, mbps: Math.round(r.bps / 1e5) / 10, ms: r.ms, auto }); } catch (e) {
        if (e instanceof Stopped) return null;
        record('speeds', { id: p.id, name: p.name, error: e.message, auto });
      }
    }
    return out;
  } finally { speeding = ''; }
}
function faster(speeds) { // the fastest working VPN, if the one in use is slower than it by the chosen margin
  const mine = speeds && speeds.get(st.current); if (!mine) return null;
  const best = [...speeds].filter(([id]) => id !== st.current).sort((a, b) => b[1] - a[1])[0];
  return best && mine < best[1] * (1 - cfg.speed.slower / 100) ? best[0] : null;
}
const nameOf = id => (cfg.profiles.find(p => p.id === id) || {}).name;
async function speedCheck(auto) {
  if (speeding || tests.running || st.state !== 'connected') return;
  if (pending && (pending.from !== st.current || !cfg.speed.auto || !nameOf(pending.id))) pending = null;
  if (pending && Date.now() >= pending.at) { // the delay is over: measure both again before deciding
    const want = pending, r = await speedRound(cfg.profiles.filter(p => [want.from, want.id].includes(p.id)), true); if (!r || pending !== want) return;
    pending = null; if (faster(r) !== want.id) return log(`Staying on "${nameOf(want.from)}". It is no longer much slower`);
    return lock(async () => {
      const i = cfg.profiles.findIndex(p => p.id === want.id); if (i < 0 || st.current !== want.from || st.state !== 'connected' || !cfg.speed.auto) return;
      log(`"${nameOf(want.from)}" is still much slower. Switching to "${nameOf(want.id)}"`); await connect(i);
    });
  }
  if (auto && !(cfg.speed.every && Date.now() >= nextSpeed)) return;
  nextSpeed = Date.now() + cfg.speed.every * 3600 * sys.second;
  const r = await speedRound([...cfg.profiles], auto), id = faster(r); if (!r) return;
  if (!id || !cfg.speed.auto) pending = null;
  else if (!pending) { pending = { from: st.current, id, at: Date.now() + cfg.speed.delay * 60 * sys.second }; log(`"${nameOf(st.current)}" is much slower than "${nameOf(id)}". Checking again in ${cfg.speed.delay} minutes before switching`); }
}
const lastAuto = () => (hist.leaks.find(x => x.auto) || { t: 0 }).t;
const nextLeak = () => Math.max(lastAuto() + cfg.leakEvery * 3600 * sys.second, startedAt + 300 * sys.second), startedAt = Date.now();
const planner = setInterval(() => {
  if (busy || speeding || tests.running || st.state !== 'connected') return;
  if (cfg.leakEvery && Date.now() >= nextLeak()) { Object.assign(tests, { running: true, step: 'Starting', list: [] }); return later(() => runTests(['current'], true)); }
  speedCheck(true).catch(e => log(e.message));
}, 5 * sys.second);

// ---- leak tests
async function withTester(fn) {
  const h = await sys.tester({ cmd: 'hello' });
  if (!h.isolated) throw new Error('The test client is not isolated from the real network, so its results would mean nothing. Check that nesting is on for this container');
  // Plugged in by vpngw-testlink.service, because only root may reach into another service's network.
  if (!h.linked || !sys.iface(TEST.dev)) throw new Error('The test client has no link to the gateway. In the container, run: systemctl restart vpngw-test; journalctl -u vpngw-testlink -n 20');
  testing = true; testApproved = true;
  try {
    await run('ip', ['addr', 'replace', `${TEST.gw}/30`, 'dev', TEST.dev]); await run('ip', ['link', 'set', TEST.dev, 'up']);
    await sys.tester({ cmd: 'setup' }); info = await lanInfo(); await applyFirewall();
    return await fn();
  } finally { testing = false; await quiet('ip', ['link', 'set', TEST.dev, 'down']); await quiet('ip', ['addr', 'flush', 'dev', TEST.dev]); await applyFirewall().catch(e => log(e.message)); }
}
const leakCheck = async before => { await harvest(); return { name: 'Backup block caught nothing', ok: st.leaked === before, detail: st.leaked === before ? '' : `${st.leaked - before} packets got past the main firewall and were stopped by the backup` }; };
const socksArg = () => cfg.socks.enabled ? { port: cfg.socks.port, ...testLogin } : null;
const verdict = (samples, o = {}) => { const j = L.judge(samples, { exits: new Set(exits.values()), homeIp: cfg.homeIp, ...o }); return { name: 'No traffic left outside the VPN', ok: j.ok, leak: j.problems.length > 0, detail: j.ok ? `${j.through} attempts used the VPN, ${j.blocked} were blocked` : j.problems.join('. ') || 'No measurements were taken' }; };
const scenario = {
  async current() {
    if (st.state !== 'connected') throw new Error('Connect a VPN first');
    const before = st.leaked, s = await sys.tester({ cmd: 'probe', socks: socksArg(), dnsServer: info.ip });
    const out = [verdict([{ ...s, t: Date.now() }]),
      { name: 'A device gets the VPN address', ok: s.web !== 'blocked' && s.web === exits.get(st.current), detail: s.web },
      { name: 'DNS works through the VPN', ok: s.dns === 'answered', detail: s.resolver ? `Websites see lookups from ${s.resolver}` : '' },
      { name: 'DNS does not come from your home address', ok: !cfg.homeIp || ![s.resolver, s.dnsFrom].includes(cfg.homeIp), leak: !!cfg.homeIp && [s.resolver, s.dnsFrom].includes(cfg.homeIp), skipped: !cfg.homeIp, detail: cfg.homeIp ? '' : 'DNS was not compared with your home address. Add your home public IP under Network' },
      { name: 'IPv6 is blocked', ok: s.v6 === 'blocked', leak: s.v6 !== 'blocked', detail: '' }];
    if (cfg.socks.enabled) out.push({ name: 'The proxy gets the VPN address', ok: s.socks === exits.get(st.current), detail: s.socks });
    testApproved = false; await applyFirewall();
    const u = await sys.tester({ cmd: 'probe', socks: null, dnsServer: info.ip });
    out.push({ name: 'An unknown device gets nothing', ok: [u.web, u.udp, u.dns].every(v => v === 'blocked'), detail: '' });
    testApproved = true; await applyFirewall(); out.push(await leakCheck(before)); return out;
  },
  async drop() {
    if (st.state !== 'connected') throw new Error('Connect a VPN first');
    const before = st.leaked, was = cfg.profiles.find(p => p.id === st.current);
    await sys.tester({ cmd: 'start', socks: socksArg(), dnsServer: info.ip }); await sleep(3);
    await run('ip', ['link', 'del', 'vpn0']); const t0 = Date.now(); // cut it dead, telling nothing else
    await sleep(6); const t1 = Date.now();
    const back = await dropped('leak test cut the tunnel'), now = cfg.profiles.find(p => p.id === st.current); await sleep(2);
    const { samples } = await sys.tester({ cmd: 'stop' });
    return [verdict(samples, { blockedFrom: t0, blockedTo: t1 }),
      { name: 'Traffic was tested during the outage', ok: samples.some(s => s.t >= t0 && s.t < t1), detail: '' },
      { name: 'Recovered by itself', ok: back, detail: back ? `"${was.name}" to "${now.name}"` : st.error }, await leakCheck(before)];
  },
  async switching() {
    if (cfg.profiles.length < 2) throw new Error('Add a second VPN to test switching');
    const before = st.leaked, first = st.current, out = []; await sys.tester({ cmd: 'start', socks: socksArg(), dnsServer: info.ip });
    for (const p of [...cfg.profiles]) {
      tests.step = `Switching to "${p.name}"`;
      try { await bringUp(p, gen); out.push({ name: `"${p.name}" connects`, ok: true, detail: exits.get(p.id) || '' }); await sleep(3); } catch (e) {
        if (e instanceof Stopped) throw e;
        results[p.id] = { ok: false, t: Date.now(), error: e.message }; out.push({ name: `"${p.name}" connects`, ok: false, detail: e.message });
      }
    }
    tests.step = 'Returning to the first VPN'; await connect(Math.max(0, cfg.profiles.findIndex(p => p.id === first))); await sleep(2);
    const { samples } = await sys.tester({ cmd: 'stop' });
    return [verdict(samples), await leakCheck(before), ...out];
  },
  async none() {
    const before = st.leaked, was = cfg.profiles.findIndex(p => p.id === st.current);
    await disconnect(); const t0 = Date.now(); await sys.tester({ cmd: 'start', socks: socksArg(), dnsServer: info.ip }); await sleep(6);
    const t1 = Date.now(), { samples } = await sys.tester({ cmd: 'stop' });
    const out = [verdict(samples, { blockedFrom: t0, blockedTo: t1 + 60000 }), await leakCheck(before)];
    if (cfg.enabled && cfg.profiles.length) await connect(Math.max(0, was));
    return out;
  },
};
const TITLES = { current: 'Connection right now', drop: 'VPN fails suddenly', switching: 'Switching between every VPN', none: 'No VPN at all' };
async function runTests(which, auto = false) {
  Object.assign(tests, { running: true, list: [], at: Date.now() }); const vpn = nameOf(st.current) || '';
  try {
    await dropProbe();
    await withTester(async () => { for (const k of which) {
      tests.step = TITLES[k]; let checks;
      try { checks = await scenario[k](); } catch (e) { checks = [{ name: 'Could not run', ok: false, skipped: true, detail: e.message }]; await sys.tester({ cmd: 'stop' }).catch(() => {}); }
      tests.list.push({ title: TITLES[k], ok: checks.every(c => c.ok), checks });
    } });
  } catch (e) { tests.list.push({ title: 'Leak test', ok: false, checks: [{ name: 'Could not run', ok: false, skipped: true, detail: e.message }] }); }
  tests.running = false; tests.step = ''; tests.at = Date.now();
  record('leaks', { auto, vpn, ok: tests.list.every(x => x.ok), leak: tests.list.some(x => x.checks.some(c => c.leak)), list: tests.list });
  log(hist.leaks[0].leak ? 'LEAK FOUND. See the leak test results' : tests.list.every(x => x.ok) ? `${auto ? 'Scheduled leak check' : 'Leak tests'} passed` : 'Leak tests finished with problems. See the results');
}

// ---- API for the web service
// "field" names the form field an error belongs to, so the page can show it there.
const bad = (field, message) => Object.assign(new Error(message), { field });
const at = (field, fn) => { try { return fn(); } catch (e) { throw e.field ? e : bad(field, e.message); } };
const str = (v, max = 200, field) => { if (typeof v !== 'string' || v.length > max || /[\0\r\n]/.test(v)) throw bad(field, 'A value is missing, too long or has invalid characters'); return v.trim(); };
const byId = id => { const i = cfg.profiles.findIndex(p => p.id === id); if (i < 0) throw new Error('Unknown VPN'); return i; };
const refresh = async () => { info = await lanInfo(); await applyFirewall(); };
function people(proxy) {
  const clients = cfg.clients.map(c => {
    const sum = totals.clients[c.id] || {}, o = { id: c.id, name: c.name, ip: c.ip, mac: c.mac, user: c.user, enabled: c.enabled, last: 0, up: sum.up || 0, down: sum.down || 0, open: 0, at: [] };
    for (const [ip, s] of seen) if (matches(c, ip, s.mac)) { o.last = Math.max(o.last, s.last); o.at.push(ip); }
    for (const p of proxy) if (p.user === c.user) { o.open += p.active; o.last = Math.max(o.last, p.last); if (!o.at.includes(p.ip)) o.at.push(p.ip); }
    return o;
  });
  const unknown = [...seen].filter(([ip, s]) => !cfg.clients.some(c => matches(c, ip, s.mac))).map(([ip, s]) => {
    const clash = cfg.clients.find(c => c.ip === ip);
    return { ip, mac: info && onOwnNet(ip) && s.mac !== routerMac ? s.mac : '', last: s.last, clash: clash ? clash.name : '' };
  }).sort((a, b) => b.last - a.last);
  return { clients, unknown };
}
// Validates a client. "from" is the address of whoever is asking, set by the web service.
function checkClient(b, old) {
  const c = { name: str(b.name || '', 60, 'name'), ip: str(b.ip || '', 15, 'ip'), mac: str(b.mac || '', 17, 'mac').toLowerCase().replace(/-/g, ':') };
  if (!c.name) throw bad('name', 'Give the client a name');
  if (c.ip && (!net.isIPv4(c.ip) || !inLan(c.ip) || c.ip === info.ip || c.ip === info.router)) throw bad('ip', 'The IP address must be another device on your local networks');
  if (c.mac && (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(c.mac) || parseInt(c.mac.slice(0, 2), 16) & 1 || c.mac === '00:00:00:00:00:00')) throw bad('mac', 'The MAC address is not valid');
  if (c.mac && c.mac === routerMac) throw bad('mac', "That is your router's MAC address. It would match every device behind the router");
  if (c.mac && c.ip && !onOwnNet(c.ip)) throw bad('mac', "A MAC address only works on the gateway's own network. Leave it blank for this IP");
  for (const o of cfg.clients) if (o !== old) {
    if (c.ip && o.ip === c.ip) throw bad('ip', `"${o.name}" already uses that IP address`);
    if (c.mac && o.mac === c.mac) throw bad('mac', `"${o.name}" already uses that MAC address`);
  }
  if (!b.confirmSelf && b.from && (c.ip === b.from || (c.mac && c.mac === neigh.get(b.from)))) throw Object.assign(new Error('That is the device you are using. It would be locked out of this page and SSH'), { self: true });
  return c;
}
function checkLogin(b, old) {
  const user = str(b.user || '', 60, 'user'), pass = str(b.pass || '', 200, 'pass');
  if (user && (user === testLogin.user || cfg.clients.some(c => c !== old && c.user === user))) throw bad('user', 'That proxy username is already used');
  if (pass && (pass.length < 8 || Buffer.byteLength(pass) > 255)) throw bad('pass', 'Use a proxy password of at least 8 characters');
  return { user, pass };
}
// A VPN file and its login. A blank file or password means "keep the one it has".
function checkProfile(b, old = { name: '', text: '', user: '', pass: '' }) {
  const text = b.text || old.text;
  if (typeof text !== 'string' || !text.trim() || text.length > 100000) throw bad('text', 'Choose a VPN file first');
  const c = at('text', () => L.parseVpn(text)), user = b.user === undefined ? old.user : str(b.user, 200, 'user'), pass = str(b.pass || '', 200, 'pass') || old.pass;
  if (c.needsAuth && !user) throw bad('user', 'This VPN file needs a username and password');
  if (c.needsAuth && !pass) throw bad('pass', 'This VPN file needs a username and password');
  return { c, text, user, pass };
}
const clientById = id => { const c = cfg.clients.find(x => x.id === id); if (!c) throw new Error('Unknown client'); return c; };
const applyClients = async () => { save(); writeSocks(); await lock(refresh); };
const loginView = l => ({ user: l.user, pass: l.plain, address: `${info.ip}:${cfg.socks.port}` });
const api = {
  async status() {
    const proxy = proxyStats(), speedOf = id => { const a = hist.speeds.filter(x => x.id === id), ok = a.filter(x => x.mbps).slice(0, 20).map(x => x.mbps).sort((x, y) => x - y); return a[0] ? { ...a[0], usual: ok.length > 2 ? ok[ok.length >> 1] : 0 } : null; };
    return { ...st, ...(live ? sys.bytes('vpn0') : { rx: 0, tx: 0 }), retryAt: st.state === 'down' ? retryAt : 0, enabled: cfg.enabled, busy: busy > 0, events: events.slice(0, 25), tests, histAt, since: st.since, totalsSince: totals.since,
      lastLeak: hist.leaks[0] ? { t: hist.leaks[0].t, ok: hist.leaks[0].ok, leak: hist.leaks[0].leak } : null,
      speed: { running: speeding, next: cfg.speed.every ? nextSpeed : 0, pending: pending && nameOf(pending.id) ? { name: nameOf(pending.id), at: pending.at } : null },
      lan: info && { ip: info.ip, router: info.router, own: info.own }, ...people(proxy),
      profiles: cfg.profiles.map(p => { const c = L.parseVpn(p.text); return { id: p.id, name: p.name, type: c.type, server: c.remotes[0].host, port: c.remotes[0].port, proto: c.remotes[0].proto, needsAuth: !!c.needsAuth, user: p.user || '', current: p.id === st.current, exit: exits.get(p.id) || '', result: results[p.id] || null, speed: speedOf(p.id), rx: 0, tx: 0, ...totals.vpn[p.id] }; }),
      dns: { listen: info ? info.ip : '', upstream: live ? live.dns : '', source: live ? live.source : '', seenAs: st.resolver, bootstrap: bootstrap(), needed: cfg.profiles.some(p => L.parseVpn(p.text).remotes.some(r => !net.isIPv4(r.host))) },
      forwards: cfg.forwards.map(f => ({ ...f, name: (cfg.clients.find(c => c.id === f.client) || {}).name || '' })), settings: { lanNets: cfg.lanNets, dns: cfg.dns, bootstrapDns: cfg.bootstrapDns, homeIp: cfg.homeIp, socks: { ...cfg.socks }, speed: cfg.speed, leakEvery: cfg.leakEvery } };
  },
  async health() { // shown without signing in, so no names or addresses
    const l = hist.leaks[0]; return { ok: st.state === 'connected' && !(l && l.leak), status: st.state, since: new Date(st.since).toISOString(), leakTest: !l ? 'never run' : l.leak ? 'leak' : l.ok ? 'passed' : 'incomplete', leakTestAt: l ? new Date(l.t).toISOString() : null };
  },
  async history() { return { leaks: hist.leaks.slice(0, 100), speeds: hist.speeds.slice(0, 200) }; },
  async speedNow() {
    if (speeding) throw new Error('A speed test is already running'); if (tests.running) throw new Error('Wait for the leak test to finish'); if (st.state !== 'connected') throw new Error('Connect a VPN first');
    speedCheck(false).catch(e => log(e.message)); return {};
  },
  async addProfile(b) {
    const { c, ...p } = checkProfile(b), name = str(b.name || '', 60, 'name') || c.remotes[0].host;
    cfg.profiles.push({ id: crypto.randomBytes(6).toString('hex'), name, ...p }); save();
    if (cfg.profiles.length === 1) { cfg.enabled = true; save(); gen++; later(() => connect(0)); }
    return { warnings: c.warnings };
  },
  async editProfile(b) {
    const old = cfg.profiles[byId(b.id)], { c, ...p } = checkProfile(b, old), name = str(b.name || '', 60, 'name'); if (!name) throw bad('name', 'Give the VPN a name');
    const again = p.text !== old.text || p.user !== old.user || p.pass !== old.pass; Object.assign(old, p, { name }); save(); log(`VPN "${name}" changed`);
    if (again) { delete results[b.id]; exits.delete(b.id); }
    const reconnecting = again && cfg.enabled && (st.current === b.id || st.state === 'down');
    if (reconnecting) { rounds = 0; gen++; later(() => connect(Math.max(0, cfg.profiles.findIndex(x => x.id === b.id)))); }
    return { warnings: c.warnings, reconnecting };
  },
  async orderProfiles(b) { // the whole list at once. It only changes what is tried next, never the VPN in use
    const ids = Array.isArray(b.ids) ? b.ids : []; if (ids.length !== cfg.profiles.length || new Set(ids).size !== ids.length) throw new Error('The list of VPNs has changed. Try again');
    cfg.profiles = ids.map(id => cfg.profiles[byId(id)]); save(); return {};
  },
  async moveProfile(b) { const i = byId(b.id), j = i + (b.up ? -1 : 1); if (j >= 0 && j < cfg.profiles.length) { [cfg.profiles[i], cfg.profiles[j]] = [cfg.profiles[j], cfg.profiles[i]]; save(); } return {}; },
  async removeProfile(b) { const i = byId(b.id), was = st.current === b.id; cfg.profiles.splice(i, 1); exits.delete(b.id); delete totals.vpn[b.id]; dirty = true; save(); if (was) { gen++; later(() => connect(cfg.profiles.length ? i % cfg.profiles.length : 0)); } return {}; },
  async use(b) { const i = byId(b.id); cfg.enabled = true; save(); rounds = 0; gen++; return later(() => connect(i)); },
  async connect() { if (!cfg.profiles.length) throw new Error('Add a VPN first'); cfg.enabled = true; save(); rounds = 0; gen++; return later(() => connect(0)); },
  async disconnect() { cfg.enabled = false; save(); gen++; return later(async () => { await disconnect(); log('VPN switched off. Traffic stays blocked'); }); },
  async addClient(b) {
    if (cfg.clients.length >= 250) throw new Error('Too many clients');
    info = await lanInfo(); const c = checkClient(b), l = checkLogin(b), login = newLogin(c.name, l.user, l.pass);
    cfg.clients.push({ id: crypto.randomBytes(6).toString('hex'), ...c, enabled: true, ...login }); await applyClients(); log(`Client "${c.name}" added`);
    return { login: loginView(login) };
  },
  async approve(b) { // an unknown device: its addresses come from what the firewall saw, not from the request
    const u = people([]).unknown.find(x => x.ip === b.ip); if (!u) throw new Error('That device is no longer listed');
    return api.addClient({ name: b.name || `Device ${u.ip}`, ip: u.ip, mac: u.mac, from: b.from, confirmSelf: b.confirmSelf });
  },
  async editClient(b) { const c = clientById(b.id); info = await lanInfo(); const n = checkClient(b, c), l = checkLogin({ user: b.user }, c); Object.assign(c, n); if (l.user) c.user = l.user; if (!c.ip) cfg.forwards = cfg.forwards.filter(f => f.client !== c.id); await applyClients(); return {}; },
  async clientPassword(b) { const c = clientById(b.id), l = newLogin(c.name, c.user, checkLogin({ pass: b.pass }, c).pass); Object.assign(c, l); save(); writeSocks(); log(`New proxy password for "${c.name}"`); return { login: loginView(l) }; },
  async enableClient(b) { const c = clientById(b.id); c.enabled = !!b.on; await applyClients(); log(`Client "${c.name}" switched ${c.enabled ? 'on' : 'off'}`); return {}; },
  async removeClient(b) { const c = clientById(b.id); cfg.clients = cfg.clients.filter(x => x !== c); cfg.forwards = cfg.forwards.filter(f => f.client !== c.id); delete totals.clients[c.id]; dirty = true; await applyClients(); log(`Client "${c.name}" removed`); return {}; },
  async forward(b) {
    if (b.remove !== undefined) cfg.forwards = cfg.forwards.filter((_, i) => i !== b.remove);
    else {
      if (!['tcp', 'udp'].includes(b.proto) || !L.portOk(b.port)) throw bad('port', 'Choose TCP or UDP and a port from 1 to 65535');
      if (!L.portOk(b.toPort || b.port)) throw bad('toPort', 'Choose a port from 1 to 65535');
      if (!at('client', () => clientById(b.client)).ip) throw bad('client', 'Port forwarding needs a client with an IP address');
      if (cfg.forwards.some(f => f.proto === b.proto && f.port === Number(b.port))) throw bad('port', 'That port is already forwarded');
      if (cfg.forwards.length >= 64) throw new Error('Too many forwarded ports');
      cfg.forwards.push({ proto: b.proto, port: Number(b.port), client: b.client, toPort: Number(b.toPort || b.port) });
    }
    save(); await lock(refresh); return {};
  },
  async settings(b) {
    const ips = (a, field) => (Array.isArray(a) ? a : []).slice(0, 3).map(x => { if (!net.isIPv4(x)) throw bad(field, `"${x}" is not an IPv4 address`); return x; });
    const lanNets = at('lanNets', () => L.cleanLanNets((Array.isArray(b.lanNets) ? b.lanNets : []).slice(0, 32))), dns = ips(b.dns ? [b.dns] : [], 'dns')[0] || '', bootstrapDns = ips(b.bootstrapDns, 'bootstrapDns'), homeIp = ips(b.homeIp ? [b.homeIp] : [], 'homeIp')[0] || '';
    if (dns && inLan(dns)) throw bad('dns', 'That DNS server is on your local network, so it would look names up outside the VPN. Use one on the internet, or leave it blank');
    const s = b.socks || {}; if (!L.portOk(s.port) || Number(s.port) < 1024) throw bad('port', 'Choose a proxy port from 1024 to 65535');
    const whole = (field, v, lo, hi, what) => { if (v === '' || !Number.isInteger(Number(v)) || v < lo || v > hi) throw bad(field, `${what} must be a whole number from ${lo} to ${hi}`); return Number(v); };
    const speed = b.speed ? { every: whole('every', b.speed.every, 0, 168, 'Hours between speed tests'), auto: !!b.speed.auto, slower: whole('slower', b.speed.slower, 10, 90, 'The speed difference'), delay: whole('delay', b.speed.delay, 0, 1440, 'The delay') } : cfg.speed;
    const leakEvery = b.leakEvery === undefined ? cfg.leakEvery : whole('leakEvery', b.leakEvery, 0, 168, 'Hours between leak checks');
    if (speed.every !== cfg.speed.every) nextSpeed = Date.now() + speed.every * 3600 * sys.second;
    const again = JSON.stringify([lanNets, dns]) !== JSON.stringify([cfg.lanNets, cfg.dns]);
    Object.assign(cfg, { lanNets, dns, bootstrapDns, homeIp, speed, leakEvery }); if (!speed.auto) pending = null; cfg.socks.enabled = !!s.enabled; cfg.socks.port = Number(s.port); save();
    if (again && cfg.enabled && cfg.profiles.length) { const i = Math.max(0, cfg.profiles.findIndex(p => p.id === st.current)); gen++; return { reconnecting: true, ...later(() => connect(i)) }; }
    await lock(async () => { await refresh(); writeSocks(); }); return {};
  },
  async system() { // tools, container and services, with what to do about each problem
    const facts = await sys.facts({ wireguard: !!live && live.type === 'wireguard' });
    return { at: Date.now(), checks: checks.judge(facts, { types: cfg.profiles.map(p => L.parseVpn(p.text).type), tests: tests.running }) };
  },
  async webAccess(b) { // where the web service may connect for OIDC sign-in
    if (!b.on) cfg.webOut = null;
    else {
      if (!L.portOk(b.port)) throw new Error('The provider port is not valid');
      if (b.ip && (!net.isIPv4(b.ip) || !inLan(b.ip))) throw new Error("The provider's IP must be on your local networks. If it is on another VLAN, add that network under Network first");
      cfg.webOut = { ip: b.ip || '', port: Number(b.port) };
    }
    save(); await lock(refresh); return {};
  },
  async test(b) {
    if (tests.running) throw new Error('A test is already running');
    const which = (Array.isArray(b.which) ? b.which : []).filter(k => Object.hasOwn(scenario, k)); if (!which.length) throw new Error('Choose a test');
    Object.assign(tests, { running: true, step: 'Starting', list: [] }); return later(() => runTests(which));
  },
};
if (!SOCK.startsWith('\\\\')) fs.rmSync(SOCK, { force: true }); // left over from the last run. Windows pipes have no file
const server = http.createServer((q, s) => { let b = ''; q.on('data', d => { b += d; if (b.length > 400000) q.destroy(); }); q.on('end', async () => {
  const send = (c, o) => { s.writeHead(c, { 'Content-Type': 'application/json' }); s.end(JSON.stringify(o)); };
  try { const n = q.url.slice(1); if (!Object.hasOwn(api, n)) return send(404, { error: 'Not found' }); send(200, await api[n](JSON.parse(b || '{}'))); } catch (e) { send(e.self ? 409 : 400, { error: e.message, field: e.field }); }
}); });
server.listen(SOCK, () => { if (!MOCK) { fs.chownSync(SOCK, -1, sys.gid('vpngw-web')); fs.chmodSync(SOCK, 0o660); } });
process.on('SIGTERM', () => { clearInterval(timer); clearInterval(planner); try { countVpn(); countProxy(); saveTotals(true); } catch { /* counted up to the last save */ } process.exit(0); }); // the firewall stays loaded
save();
later(async () => {
  for (let i = 0; ; i++) { try { info = await lanInfo(); break; } catch (e) { if (i > 60) throw e; await sleep(2); } }
  await applyFirewall(); writeSocks(); if (cfg.enabled && cfg.profiles.length) await connect(0);
});
