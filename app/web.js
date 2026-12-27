'use strict';
// HTTPS page and sign-in. Runs as vpngw-web, which cannot touch the network settings or read VPN keys;
// it can only pass signed-in requests to the controller's socket.
const http = require('http'), https = require('https'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const DIR = process.env.WEB_DIR || '/etc/vpngw-web', SOCK = process.env.VPNGW_SOCK || '/run/vpngw/control.sock';
const PORT = Number(process.env.WEB_PORT || 443), HTTP = Number(process.env.WEB_HTTP_PORT || 80), HOST = process.env.WEB_HOST || '0.0.0.0';
const AUTH = path.join(DIR, 'auth.json'), OIDC = path.join(DIR, 'oidc.json'), oidc = require('./oidc');
const oidcCfg = () => { try { return JSON.parse(fs.readFileSync(OIDC, 'utf8')); } catch { return null; } };
const print = c => crypto.createHash('sha256').update(JSON.stringify(c)).digest('hex'); // OIDC sessions end when its settings change
const flows = new Map();
const hashPw = (pw, salt = crypto.randomBytes(16).toString('hex')) => `${salt}:${crypto.scryptSync(pw, salt, 32).toString('hex')}`;
const checkPw = (pw, h) => crypto.timingSafeEqual(Buffer.from(hashPw(pw, h.split(':')[0])), Buffer.from(h));
const current = () => JSON.parse(fs.readFileSync(AUTH, 'utf8')).password; // read each time, so "vpngw-password" takes effect at once
const sessions = new Map(), tries = new Map();
const cookie = q => (/(?:^|;\s*)vpngw=([a-f0-9]{64})/.exec(q.headers.cookie || '') || [])[1];
const authed = q => { const t = cookie(q), s = t && sessions.get(t); if (!s || s.exp < Date.now() || s.pw !== current() || (s.oidc && s.oidc !== print(oidcCfg()))) { if (t) sessions.delete(t); return false; } return true; };
const ask = (name, body) => new Promise((ok, no) => {
  const r = http.request({ socketPath: SOCK, path: '/' + name, method: 'POST', timeout: 90000 }, s => { let b = ''; s.on('data', d => { b += d; }); s.on('end', () => { try { ok({ code: s.statusCode, body: JSON.parse(b) }); } catch (e) { no(e); } }); });
  r.on('timeout', () => r.destroy()); r.on('error', () => no(new Error('The gateway controller is not responding. Traffic stays blocked or on the current VPN'))); r.end(body);
});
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
    const who = await oidc.finish(c, flow, u.searchParams.get('code') || ''); console.log(`Signed in with OIDC: ${JSON.stringify(who)}`);
    go(s, '/', [newSession({ oidc: print(c) }), drop]);
  } catch (e) {
    console.log(`OIDC sign-in failed: ${JSON.stringify(e.message)}`);
    s.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Set-Cookie': drop, 'Content-Security-Policy': "default-src 'none'" });
    s.end(`<!doctype html><title>Sign-in failed</title><h1>Sign-in failed</h1><p>${esc(e.message)}</p><p><a href="/">Back to the gateway</a></p>`);
  }
}
async function saveOidc(b) {
  const old = oidcCfg() || {}, t = (v, n = 500) => { if (v !== undefined && (typeof v !== 'string' || v.length > n)) throw new Error('A value is too long'); return (v || '').trim(); }, list = a => (Array.isArray(a) ? a : []).slice(0, 100).map(x => t(x, 200)).filter(Boolean);
  if (!b.enabled) { if (old.issuer) fs.writeFileSync(OIDC, JSON.stringify({ ...old, enabled: false }), { mode: 0o600 }); await tell({ on: false }); return {}; }
  const c = { enabled: true, issuer: t(b.issuer), clientId: t(b.clientId), secret: t(b.secret) || old.secret || '', ip: t(b.ip), ca: t(b.ca, 20000), baseUrl: t(b.baseUrl).replace(/\/+$/, ''), users: list(b.users), groups: list(b.groups) };
  let iss; try { iss = new URL(c.issuer); const base = new URL(c.baseUrl); if (iss.protocol !== 'https:' || base.protocol !== 'https:' || base.pathname !== '/') throw 0; } catch { throw new Error('The issuer and this page\'s address must both start with https://'); }
  if (!c.clientId || !c.secret) throw new Error('Enter the client ID and secret');
  if (!c.users.length && !c.groups.length) throw new Error('List at least one user or group. Otherwise anyone with an account at the provider could sign in');
  await tell({ on: true, ip: c.ip, port: Number(iss.port || 443) });
  try { await oidc.discover(c); } catch (e) { await tell(old.enabled ? { on: true, ip: old.ip, port: Number(new URL(old.issuer).port || 443) } : { on: false }); throw e; }
  fs.writeFileSync(OIDC, JSON.stringify(c), { mode: 0o600 }); return {};
}
const tell = async o => { const r = await ask('webAccess', JSON.stringify(o)); if (r.code !== 200) throw new Error(r.body.error); };
const page = fs.readFileSync(path.join(__dirname, 'index.html'));
const from = q => (q.socket.remoteAddress || '').replace(/^::ffff:/, '');
// For uptime monitors: 200 when the VPN is up and the last leak test found no leak, otherwise 503. Needs no sign-in.
async function health(s) {
  const r = await ask('health', '{}').catch(() => null), o = r && r.code === 200 ? r.body : { ok: false, status: 'not responding' };
  s.writeHead(o.ok ? 200 : 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); s.end(JSON.stringify(o));
}
function handle(q, s) {
  const send = (c, o, h = {}) => { s.writeHead(c, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...h }); s.end(JSON.stringify(o)); };
  for (const [k, v] of [['X-Content-Type-Options', 'nosniff'], ['X-Frame-Options', 'DENY'], ['Referrer-Policy', 'no-referrer']]) s.setHeader(k, v);
  if (q.method === 'GET' && q.url === '/') { s.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'" }); return s.end(page); }
  if (q.method === 'GET' && q.url === '/health') return health(s);
  if (q.method === 'GET' && /^\/oidc\/(start|callback)(\?|$)/.test(q.url)) return oidcPage(q, s);
  const m = /^\/api\/(\w+)$/.exec(q.url);
  // Requiring JSON means another website cannot submit a form here.
  if (!m || q.method !== 'POST' || !/^application\/json/.test(q.headers['content-type'] || '')) return send(404, { error: 'Not found' });
  let body = '', size = 0;
  q.on('data', d => { size += d.length; if (size > 300000) return q.destroy(); body += d; });
  q.on('end', async () => {
    try {
      const b = JSON.parse(body || '{}'), ip = from(q);
      if (m[1] === 'login') {
        const t = tries.get(ip) || { n: 0, until: 0 };
        if (t.until > Date.now()) return send(429, { error: 'Too many attempts. Try again in a minute' });
        const pw = current();
        if (!checkPw(String(b.password || '').slice(0, 200), pw)) { if (++t.n >= 5) { t.n = 0; t.until = Date.now() + 60000; } if (tries.size > 5000) tries.clear(); tries.set(ip, t); return send(401, { error: 'Wrong password' }); }
        tries.delete(ip); return send(200, {}, { 'Set-Cookie': newSession() });
      }
      if (m[1] === 'methods') { const c = oidcCfg(); return send(200, { oidc: !!(c && c.enabled) }); }
      if (!authed(q)) return send(401, { error: 'Sign in first' });
      if (m[1] === 'logout') { sessions.delete(cookie(q)); return send(200, {}); }
      if (m[1] === 'password') {
        if (!checkPw(String(b.current || '').slice(0, 200), current())) throw new Error('Current password is wrong');
        if (typeof b.next !== 'string' || b.next.length < 10 || b.next.length > 200) throw new Error('Use at least 10 characters');
        fs.writeFileSync(AUTH, JSON.stringify({ password: hashPw(b.next) })); sessions.clear(); return send(200, {});
      }
      if (m[1] === 'oidc') { const { secret, ...c } = oidcCfg() || {}; return send(200, { ...c, hasSecret: !!secret }); }
      if (m[1] === 'oidcSave') return send(200, await saveOidc(b));
      if (m[1] === 'webAccess') return send(404, { error: 'Not found' });
      b.from = ip; // lets the controller warn before someone locks out their own device
      const r = await ask(m[1], JSON.stringify(b)); send(r.code, r.body);
    } catch (e) { send(400, { error: e.message }); }
  });
}
module.exports = { hashPw };
if (require.main === module) {
  const web = https.createServer({ key: fs.readFileSync(path.join(DIR, 'key.pem')), cert: fs.readFileSync(path.join(DIR, 'cert.pem')), minVersion: 'TLSv1.2' }, handle);
  web.requestTimeout = 100000; web.listen(PORT, HOST, () => console.log(`Web page on port ${PORT}`));
  http.createServer((q, s) => { if (q.method === 'GET' && q.url === '/health') return health(s); const h = /^[A-Za-z0-9.-]+(:\d+)?$/.exec(q.headers.host || ''); s.writeHead(h ? 302 : 400, h ? { Location: `https://${h[0].split(':')[0]}${PORT === 443 ? '' : ':' + PORT}/` } : {}); s.end(); }).listen(HTTP, HOST);
}
