'use strict';
// HTTPS page and sign-in. Runs as vpngw-web, which cannot touch the network settings or read VPN keys;
// it can only pass signed-in requests to the controller's socket.
const http = require('http'), https = require('https'), fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
if (require.main === module) require('./say')('web');
const DIR = process.env.WEB_DIR || '/etc/vpngw-web', SOCK = process.env.VPNGW_SOCK || '/run/vpngw/control.sock';
const PORT = Number(process.env.WEB_PORT || 443), HTTP = Number(process.env.WEB_HTTP_PORT || 80), HOST = process.env.WEB_HOST || '0.0.0.0';
const AUTH = path.join(DIR, 'auth.json'), OIDC = path.join(DIR, 'oidc.json'), oidc = require('./oidc');
const safe = require('./vault').vault(), putOidc = c => { fs.writeFileSync(OIDC, JSON.stringify({ ...c, secret: safe.hide(c.secret) }), { mode: 0o600 }); if (!passwordOff()) passwordOn(); };
const oidcCfg = () => {
  let c; try { c = JSON.parse(fs.readFileSync(OIDC, 'utf8')); } catch { return null; }
  try { return { ...c, secret: safe.show(c.secret) }; } catch { return { ...c, secret: '', enabled: false }; } // the key file was replaced: sign in with the password and enter the secret again
};
const print = c => crypto.createHash('sha256').update(JSON.stringify(c)).digest('hex'); // OIDC sessions end when its settings change
// Turns password sign-in off. It holds the print of the OIDC settings that were proven to work, so with any others, or without OIDC, passwords
// work again by themselves. "cmdvpn password-on" deletes it. Read each time, so that takes effect at once.
const PWOFF = path.join(DIR, 'password-off'), passwordOn = () => fs.rmSync(PWOFF, { force: true });
const passwordOff = () => { const c = oidcCfg(); if (!c || !c.enabled) return false; try { return fs.readFileSync(PWOFF, 'utf8') === print(c); } catch { return false; } };
const dropOidc = () => { fs.rmSync(OIDC, { force: true }); passwordOn(); };
const flows = new Map();
const hashPw = (pw, salt = crypto.randomBytes(16).toString('hex')) => `${salt}:${crypto.scryptSync(pw, salt, 32).toString('hex')}`;
const checkPw = (pw, h) => crypto.timingSafeEqual(Buffer.from(hashPw(pw, h.split(':')[0])), Buffer.from(h));
const current = () => JSON.parse(fs.readFileSync(AUTH, 'utf8')).password; // read each time, so "cmdvpn password" takes effect at once
const sessions = new Map(), tries = new Map();
const cookie = q => (/(?:^|;\s*)vpngw=([a-f0-9]{64})/.exec(q.headers.cookie || '') || [])[1];
const authed = q => { const t = cookie(q), s = t && sessions.get(t); if (!s || s.exp < Date.now() || s.pw !== current() || (s.oidc ? s.oidc !== print(oidcCfg()) : passwordOff())) { if (t) sessions.delete(t); return false; } return true; };
const ask = (name, body) => new Promise((ok, no) => {
  const r = http.request({ socketPath: SOCK, path: '/' + name, method: 'POST', timeout: 90000 }, s => { let b = ''; s.on('data', d => { b += d; }); s.on('end', () => { try { ok({ code: s.statusCode, body: JSON.parse(b) }); } catch (e) { no(e); } }); });
  r.on('timeout', () => r.destroy()); r.on('error', () => no(new Error('The gateway controller is not responding. Traffic stays blocked or on the current VPN'))); r.end(body);
});
const from = q => (q.socket.remoteAddress || '').replace(/^::ffff:/, ''), tellOf = (what, q) => void ask('webNote', JSON.stringify({ what, ip: q && from(q) })).catch(() => {}); // for the activity page
const newSession = extra => { const tok = crypto.randomBytes(32).toString('hex'); sessions.set(tok, { exp: Date.now() + 7 * 864e5, pw: current(), ...extra }); return `vpngw=${tok}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=604800`; };
const esc = t => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const go = (s, url, cookies) => { s.writeHead(302, { Location: url, 'Cache-Control': 'no-store', 'Set-Cookie': cookies }); s.end(); };
async function oidcPage(q, s) {
  const u = new URL(q.url, 'https://x'), c = oidcCfg(), drop = 'vpngw_flow=; HttpOnly; Secure; SameSite=Lax; Path=/oidc; Max-Age=0';
  try {
    if (!c || !c.enabled) throw new Error('Single sign-on is turned off');
    if (u.pathname === '/oidc/start') {
      for (const [k, f] of flows) if (f.exp < Date.now()) flows.delete(k);
      if (flows.size > 200) throw new Error('Too many sign-ins in progress. Try again in a few minutes');
      const { flow, url } = await oidc.begin(c); flows.set(flow.state, flow);
      return go(s, url, [`vpngw_flow=${flow.state}; HttpOnly; Secure; SameSite=Lax; Path=/oidc; Max-Age=600`]);
    }
    const state = u.searchParams.get('state') || '', mine = (/(?:^|;\s*)vpngw_flow=([\w-]+)/.exec(q.headers.cookie || '') || [])[1], flow = flows.get(state);
    if (!flow || state !== mine || flow.exp < Date.now()) throw new Error('This sign-in has expired. Start again');
    flows.delete(state); // one use only
    if (u.searchParams.get('error')) throw new Error(`The provider said: ${(u.searchParams.get('error_description') || u.searchParams.get('error')).slice(0, 200)}`);
    const who = await oidc.finish(c, flow, u.searchParams.get('code') || ''); console.log(`Signed in with OIDC: ${JSON.stringify(who)}`); tellOf('sso', q);
    go(s, '/', [newSession({ oidc: print(c) }), drop]);
  } catch (e) {
    console.log(`OIDC sign-in failed: ${JSON.stringify(e.message)}`);
    s.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Set-Cookie': drop, 'Content-Security-Policy': "default-src 'none'" });
    s.end(`<!doctype html><title>Sign-in failed</title><h1>Sign-in failed</h1><p>${esc(e.message)}</p><p><a href="/">Back to the gateway</a></p>`);
  }
}
const bad = (field, message) => Object.assign(new Error(message), { field }); // field: where the page shows it
function checkOidc(b, old = {}) {
  const t = (v, field, n = 500) => { if (v !== undefined && (typeof v !== 'string' || v.length > n)) throw bad(field, 'A value is too long'); return (v || '').trim(); }, list = a => (Array.isArray(a) ? a : []).slice(0, 100).map(x => t(x, 'users', 200)).filter(Boolean);
  const c = { enabled: true, issuer: t(b.issuer, 'issuer'), clientId: t(b.clientId, 'clientId'), secret: t(b.secret, 'secret') || old.secret || '', ip: t(b.ip, 'ip'), ca: t(b.ca, 'ca', 20000), baseUrl: t(b.baseUrl, 'baseUrl').replace(/\/+$/, ''), users: list(b.users), groups: list(b.groups) };
  let iss; try { iss = new URL(c.issuer); if (iss.protocol !== 'https:') throw 0; } catch { throw bad('issuer', 'The issuer must start with https://'); }
  try { const base = new URL(c.baseUrl); if (base.protocol !== 'https:' || base.pathname !== '/') throw 0; } catch { throw bad('baseUrl', 'This page\'s address must start with https:// and have nothing after the name'); }
  if (!c.clientId) throw bad('clientId', 'Enter the client ID');
  if (!c.secret) throw bad('secret', 'Enter the client secret');
  if (!c.users.length && !c.groups.length) throw bad('users', 'List at least one user or group. Otherwise anyone with an account at the provider could sign in');
  return c;
}
async function saveOidc(b) {
  const old = oidcCfg() || {}, off = passwordOff();
  if (!b.enabled) { if (old.issuer) putOidc({ ...old, enabled: false }); await tell({ on: false }); await report(); return {}; }
  const c = checkOidc(b, old);
  await tell({ on: true, ip: c.ip, port: Number(new URL(c.issuer).port || 443) });
  try { await oidc.discover(c); } catch (e) { await tell(old.enabled ? { on: true, ip: old.ip, port: Number(new URL(old.issuer).port || 443) } : { on: false }); throw e; }
  putOidc(c); await report(); return { passwordsBack: off && !passwordOff() };
}
// Off only from a session that came through OIDC with the present settings, and only while the provider answers.
async function setPasswords(on, session) {
  if (typeof on !== 'boolean') throw new Error('Say whether to turn it on or off');
  if (!on) {
    if (!session.oidc) throw new Error('First sign in with single sign-on. That proves that it works');
    await oidc.discover(oidcCfg()); if (session.oidc !== print(oidcCfg())) throw new Error('The single sign-on settings have just changed. Sign in again');
    fs.writeFileSync(PWOFF, session.oidc, { mode: 0o600 });
  } else passwordOn();
  console.log(`Password sign-in turned ${on ? 'on' : 'off'}`); tellOf(on ? 'on' : 'off'); return {};
}
// The controller keeps the settings backups, so it has to know the single sign-on settings too. join: this belongs to what was just saved there.
const report = async join => { const c = oidcCfg(); if (c && c.issuer && !c.secret) return true; const r = await ask('signOnNow', JSON.stringify({ signOn: c, join })).catch(() => null); return !!r && r.code === 200; }; // without its secret (the key file was replaced) it isn't worth keeping
// Puts back the single sign-on settings of a backup. If that fails, the present ones stay.
async function restoreOidc(c) {
  const now = oidcCfg(); if (c === undefined || (c && now ? print(c) === print(now) : !c && !now)) return '';
  try {
    const ok = c && { ...checkOidc(c), enabled: c.enabled === true };
    await tell(ok && ok.enabled ? { on: true, ip: ok.ip, port: Number(new URL(ok.issuer).port || 443) } : { on: false }); if (ok) putOidc(ok); else dropOidc(); return '';
  } catch (e) { await report(true); return `Everything but single sign-on was rolled back: ${e.message}`; }
}
const tell = async o => { const r = await ask('webAccess', JSON.stringify(o)); if (r.code !== 200) throw bad('ip', r.body.error); };
// The built interface (source in web/): read once at start and sent from memory, so a request can never name a file.
const UI = process.env.WEB_UI || path.join(__dirname, 'ui'), TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.webp': 'image/webp' };
const ui = new Map(fs.readdirSync(UI, { recursive: true }).map(f => [f, TYPES[path.extname(f)]]).filter(x => x[1]).map(([f, type]) => {
  const raw = fs.readFileSync(path.join(UI, f)); return ['/' + f.split(path.sep).join('/'), { raw, type, zip: /^(text|image\/svg)/.test(type) ? zlib.gzipSync(raw) : null }]; }));
function show(q, s) {
  const url = q.url.split('?')[0], own = /^\/(api|oidc)(\/|$)/.test(url), f = ui.get(url) || (!own && /^(\/[a-z-]+){0,2}\/?$/.test(url) ? ui.get('/index.html') : null); if (!f) return false;
  const zip = f.zip && /\bgzip\b/.test(q.headers['accept-encoding'] || '');
  // Names under /assets/ contain a hash of their contents, so they never change.
  s.writeHead(200, { 'Content-Type': f.type, 'Cache-Control': url.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-store', Vary: 'Accept-Encoding', ...(zip ? { 'Content-Encoding': 'gzip' } : {}),
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'" });
  s.end(zip ? f.zip : f.raw); return true;
}
// Live updates. One look at the controller a second serves every open page, and only changes are sent.
const watchers = new Set(); let looking = false;
function watch(q, s) {
  if (watchers.size >= 50) { s.writeHead(503); return s.end(); }
  s.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' }); s.write('retry: 3000\n\n');
  const w = { q, s, last: null, quiet: 0 }; watchers.add(w); s.on('close', () => watchers.delete(w)); if (!looking) look();
}
async function look() {
  looking = true;
  while (watchers.size) {
    const r = await ask('status', JSON.stringify({ from: [...watchers].map(w => from(w.q)) })).catch(() => null), data = r && r.code === 200 ? `event: status\ndata: ${JSON.stringify(r.body)}\n\n` : 'event: offline\ndata: {}\n\n';
    for (const w of watchers) {
      let ok = false; try { ok = authed(w.q); } catch { /* no password file: nobody is signed in */ }
      if (!ok) { w.s.end('event: signedout\ndata: {}\n\n'); watchers.delete(w); continue; }
      if (w.last !== data) { w.last = data; w.quiet = 0; w.s.write(data); } else if (++w.quiet >= 20) { w.quiet = 0; w.s.write(': still here\n\n'); }
    }
    await new Promise(r => setTimeout(r, 1000));
  }
  looking = false;
}
// Updates: this service can only ask. vpngw-updater, which runs as root, looks for the newest release itself and reports back.
const UPD = process.env.VPNGW_UPDATE || '/run/vpngw-update', VERSION = require('./version'), BRANCH = require('./update').source().branch;
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const plan = async () => { const r = await ask('updatePlan', '{}'); if (r.code !== 200) throw new Error(r.body.error); return r.body; };
let asked = 0;
function requestUpdate(what, { pre, auto } = {}) { // pre: also pre-releases, which only the branch main has. auto: nobody pressed Install
  const s = readJson(path.join(UPD, 'status.json')); if (s && s.running && Date.now() - s.started < 30 * 60000) throw new Error('An update or check is already running');
  try { fs.writeFileSync(path.join(UPD, 'ask/request'), what + (pre && BRANCH === 'main' ? ' pre' : '') + (auto ? ' auto' : ''), { mode: 0o600 }); } catch { throw new Error('The updater is not set up. In the container, run: update'); }
  asked = Date.now();
}
// The controller knows when something is due. It can't reach the updater itself.
async function updateTurn() { const r = await ask('updateDue', '{}'); if (r.code === 200 && r.body.task) requestUpdate(r.body.task, { pre: r.body.pre, auto: true }); }
async function updates() {
  const s = readJson(path.join(UPD, 'status.json')), waiting = asked && (!s || s.started < asked), late = waiting && Date.now() - asked > 90000;
  const p = await plan().catch(() => ({ pre: false, clock: '', next: 0, waiting: '', failed: '' })); // an update also restarts the controller, and the page keeps showing how far it is
  return { version: VERSION, branch: BRANCH, docker: !!process.env.VPNGW_DOCKER, pre: BRANCH === 'main' && p.pre, clock: p.clock, next: p.next, waiting: p.waiting, failed: p.failed, running: !!(s && s.running || waiting && !late), step: s ? s.step : '', at: s && s.at || 0, lines: s && s.lines || [], installed: !!(s && s.installed), found: s && s.found || null, recent: s && s.recent || [],
    error: late ? 'The updater did not start. In the container, run: update' : waiting ? '' : s && s.error || '' };
}
// For uptime monitors: 200 when the VPN is up and the last leak test found no leak, otherwise 503. Needs no sign-in.
async function health(s) {
  const r = await ask('health', '{}').catch(() => null), o = r && r.code === 200 ? r.body : { ok: false, status: 'not responding' };
  s.writeHead(o.ok ? 200 : 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); s.end(JSON.stringify(o));
}
function handle(q, s) {
  const send = (c, o, h = {}) => { s.writeHead(c, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...h }); s.end(JSON.stringify(o)); };
  for (const [k, v] of [['X-Content-Type-Options', 'nosniff'], ['X-Frame-Options', 'DENY'], ['Referrer-Policy', 'no-referrer']]) s.setHeader(k, v);
  if (q.method === 'GET' && q.url === '/health') return health(s);
  if (q.method === 'GET' && q.url === '/api/events') return authed(q) ? watch(q, s) : send(401, { error: 'Sign in first' });
  if (q.method === 'GET' && show(q, s)) return;
  if (q.method === 'GET' && /^\/oidc\/(start|callback)(\?|$)/.test(q.url)) return oidcPage(q, s);
  const m = /^\/api\/(\w+)$/.exec(q.url);
  // Requiring JSON means another website cannot submit a form here.
  if (!m || q.method !== 'POST' || !/^application\/json/.test(q.headers['content-type'] || '')) return send(404, { error: 'Not found' });
  let body = '', size = 0;
  q.on('data', d => { size += d.length; if (size > (['import', 'checkProfiles', 'addProfiles'].includes(m[1]) && authed(q) ? 2e7 : 300000)) return q.destroy(); body += d; });
  q.on('end', async () => {
    try {
      const b = JSON.parse(body || '{}'), ip = from(q);
      if (m[1] === 'login') {
        const t = tries.get(ip) || { n: 0, until: 0 };
        if (t.until > Date.now()) return send(429, { error: 'Too many attempts. Try again in a minute' });
        if (passwordOff()) return send(403, { error: 'Password sign-in is turned off. Use single sign-on' });
        const pw = current();
        if (!checkPw(String(b.password || '').slice(0, 200), pw)) { if (++t.n >= 5) { t.n = 0; t.until = Date.now() + 60000; tellOf('wrong', q); } if (tries.size > 5000) tries.clear(); tries.set(ip, t); return send(401, { error: 'Wrong password' }); }
        tries.delete(ip); tellOf('in', q); return send(200, {}, { 'Set-Cookie': newSession() });
      }
      if (m[1] === 'methods') { const c = oidcCfg(); return send(200, { oidc: !!(c && c.enabled), password: !passwordOff() }); }
      if (!authed(q)) return send(401, { error: 'Sign in first' });
      if (m[1] === 'logout') { sessions.delete(cookie(q)); return send(200, {}); }
      if (m[1] === 'password') {
        if (!checkPw(String(b.current || '').slice(0, 200), current())) throw bad('current', 'Current password is wrong');
        if (typeof b.next !== 'string' || b.next.length < 10 || b.next.length > 200) throw bad('next', 'Use at least 10 characters');
        fs.writeFileSync(AUTH, JSON.stringify({ password: hashPw(b.next) })); sessions.clear(); tellOf('password', q); return send(200, {});
      }
      if (m[1] === 'oidc') { const { secret, ...c } = oidcCfg() || {}; return send(200, { ...c, hasSecret: !!secret, passwords: !passwordOff(), viaSso: !!sessions.get(cookie(q)).oidc }); }
      if (m[1] === 'oidcSave') return send(200, await saveOidc(b));
      if (m[1] === 'passwordSignIn') return send(200, await setPasswords(b.on, sessions.get(cookie(q))));
      if (m[1] === 'updates') return send(200, await updates());
      if (m[1] === 'updateCheck') { requestUpdate('check', await plan()); return send(200, await updates()); }
      if (m[1] === 'updateInstall') { if (process.env.VPNGW_DOCKER) throw new Error('In Docker, a new version comes as a new image'); requestUpdate('install', await plan()); return send(200, await updates()); }
      if (m[1] === 'export') {
        if (!checkPw(String(b.password || '').slice(0, 200), current())) throw bad('password', 'Wrong password');
        const r = await ask('exportSettings', '{}'); if (r.code !== 200) return send(r.code, r.body);
        return send(200, { format: 'cmdvpn-settings', version: 1, from: VERSION, at: Date.now(), gateway: r.body, signOn: oidcCfg() });
      }
      if (m[1] === 'import') {
        const f = b.data; if (!f || f.format !== 'cmdvpn-settings') throw new Error('That is not a settings file from this gateway');
        if (f.version !== 1) throw new Error('This file is from a newer version. Update the gateway first');
        const sso = f.signOn && f.signOn.enabled ? checkOidc(f.signOn) : null, r = await ask('importSettings', JSON.stringify({ gateway: f.gateway, from: ip, confirmSelf: b.confirmSelf === true })); if (r.code !== 200) return send(r.code, r.body);
        if (!sso) { dropOidc(); await report(true); return send(200, {}); }
        // The provider isn't asked now, because the VPN is only just reconnecting. A mistake there still leaves the web password.
        try { await tell({ on: true, ip: sso.ip, port: Number(new URL(sso.issuer).port || 443) }); putOidc(sso); await report(true); return send(200, {}); } catch (e) { dropOidc(); await report(true); return send(200, { warning: `Everything but single sign-on was imported: ${e.message}` }); }
      }
      if (m[1] === 'rollback') { // the answer has the client secret in it, so it isn't passed on
        const r = await ask('rollback', JSON.stringify({ id: b.id, from: ip, confirmSelf: b.confirmSelf === true })); if (r.code !== 200) return send(r.code, r.body);
        return send(200, { reconnecting: r.body.reconnecting, warning: await restoreOidc(r.body.signOn) || undefined });
      }
      if (['webAccess', 'exportSettings', 'importSettings', 'signOnNow', 'updateDue', 'updatePlan', 'webNote'].includes(m[1])) return send(404, { error: 'Not found' });
      b.from = ip; // lets the controller warn before someone locks out their own device
      const r = await ask(m[1], JSON.stringify(b)); send(r.code, r.body);
    } catch (e) { send(400, { error: e.message, field: e.field }); }
  });
}
module.exports = { hashPw };
if (require.main === module) {
  const web = https.createServer({ key: fs.readFileSync(path.join(DIR, 'key.pem')), cert: fs.readFileSync(path.join(DIR, 'cert.pem')), minVersion: 'TLSv1.2' }, handle);
  (async () => { while (!await report(true)) await new Promise(r => setTimeout(r, 2000)); })(); // the controller may still be starting
  setInterval(() => updateTurn().catch(() => {}), process.env.VPNGW_MOCK ? 200 : 60000);
  web.requestTimeout = 100000; web.listen(PORT, HOST, () => console.log(`Web page on port ${PORT}`));
  http.createServer((q, s) => { if (q.method === 'GET' && q.url === '/health') return health(s); const h = /^[A-Za-z0-9.-]+(:\d+)?$/.exec(q.headers.host || ''); s.writeHead(h ? 302 : 400, h ? { Location: `https://${h[0].split(':')[0]}${PORT === 443 ? '' : ':' + PORT}/` } : {}); s.end(); }).listen(HTTP, HOST);
}
