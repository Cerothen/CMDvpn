'use strict';
// OpenID Connect sign-in: authorization code flow with PKCE. No side effects beyond requests to the provider.
const https = require('https'), crypto = require('crypto'), net = require('net');
const b64 = b => Buffer.from(b).toString('base64url'), rnd = () => b64(crypto.randomBytes(32));

// With cfg.ip set, every request goes to that address and must be for the issuer's own host.
function call(cfg, url, { form, bearer } = {}) {
  const u = new URL(url), iss = new URL(cfg.issuer);
  if (u.protocol !== 'https:') throw new Error('The provider must use HTTPS');
  if (cfg.ip && u.host !== iss.host) throw new Error(`The provider uses a second address (${u.host}), which cannot be reached at its local IP`);
  const body = form && new URLSearchParams(form).toString(), headers = { Host: u.host, Accept: 'application/json' };
  if (body) { headers['Content-Type'] = 'application/x-www-form-urlencoded'; headers['Content-Length'] = Buffer.byteLength(body); }
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  return new Promise((ok, no) => {
    const r = https.request({ host: cfg.ip || u.hostname, servername: net.isIP(u.hostname) ? '' : u.hostname, port: u.port || 443, path: u.pathname + u.search, method: body ? 'POST' : 'GET', headers, family: 4, timeout: 10000, agent: false,
      ...(net.isIP(u.hostname) || !cfg.ip ? {} : { checkServerIdentity: (_, c) => require('tls').checkServerIdentity(u.hostname, c) }), ...(cfg.ca ? { ca: cfg.ca } : {}) }, s => {
      let b = ''; s.on('data', d => { b += d; if (b.length > 1e6) r.destroy(new Error('The provider sent too much data')); });
      s.on('end', () => { let j; try { j = JSON.parse(b); } catch { return no(new Error(`The provider answered ${s.statusCode} without valid data`)); } s.statusCode === 200 ? ok(j) : no(new Error(`The provider refused: ${String(j.error_description || j.error || s.statusCode).slice(0, 200)}`)); });
    });
    r.on('timeout', () => r.destroy(new Error('The provider did not answer'))); r.on('error', e => no(new Error(`Could not reach the provider: ${e.message}`))); r.end(body);
  });
}
async function discover(cfg) {
  const d = await call(cfg, cfg.issuer.replace(/\/$/, '') + '/.well-known/openid-configuration');
  if (d.issuer !== cfg.issuer) throw new Error(`The provider calls itself "${d.issuer}". Enter exactly that as the issuer`);
  for (const k of ['authorization_endpoint', 'token_endpoint', 'jwks_uri']) if (!/^https:\/\//.test(d[k] || '')) throw new Error(`The provider has no secure ${k}`);
  return d;
}
const ALGS = { RS256: ['RSA', 'sha256'], RS384: ['RSA', 'sha384'], RS512: ['RSA', 'sha512'], ES256: ['EC', 'sha256'], EdDSA: ['OKP', null] };
function verify(token, jwks, { issuer, clientId, nonce, now = Date.now() / 1000 }) {
  const p = String(token).split('.'); if (p.length !== 3) throw new Error('The sign-in token is not valid');
  const part = i => JSON.parse(Buffer.from(p[i], 'base64url')), h = part(0), a = Object.hasOwn(ALGS, h.alg) && ALGS[h.alg];
  if (!a) throw new Error('The sign-in token uses an unsupported signature'); // includes "none" and shared-secret types
  const keys = (jwks.keys || []).filter(k => k.kty === a[0] && (!k.use || k.use === 'sig') && (!h.kid || k.kid === h.kid) && (!k.alg || k.alg === h.alg));
  const good = keys.some(k => { try { return crypto.verify(a[1], Buffer.from(`${p[0]}.${p[1]}`), { key: crypto.createPublicKey({ key: k, format: 'jwk' }), ...(h.alg === 'ES256' ? { dsaEncoding: 'ieee-p1363' } : {}) }, Buffer.from(p[2], 'base64url')); } catch { return false; } });
  if (!good) throw new Error('The sign-in token has a bad signature');
  const c = part(1), aud = [].concat(c.aud);
  if (c.iss !== issuer || !aud.includes(clientId) || (aud.length > 1 && c.azp !== clientId)) throw new Error('The sign-in token is for a different app');
  if (!(c.exp > now - 60) || (c.nbf && c.nbf > now + 60)) throw new Error('The sign-in token has expired. Check the clocks on both servers');
  if (!c.sub || c.nonce !== nonce) throw new Error('The sign-in token does not match this request');
  return c;
}
function allowed(cfg, c) {
  const has = (list, v) => typeof v === 'string' && list.some(x => x.toLowerCase() === v.toLowerCase());
  return has(cfg.users, c.preferred_username) || cfg.users.includes(c.sub) || (c.email_verified === true && has(cfg.users, c.email)) || [].concat(c.groups || []).some(g => cfg.groups.includes(g));
}
async function begin(cfg) {
  const d = await discover(cfg), flow = { state: rnd(), nonce: rnd(), verifier: rnd(), exp: Date.now() + 600000 }, u = new URL(d.authorization_endpoint);
  const q = { response_type: 'code', client_id: cfg.clientId, redirect_uri: cfg.baseUrl + '/oidc/callback', scope: cfg.scope || 'openid profile email groups', state: flow.state, nonce: flow.nonce, code_challenge: b64(crypto.createHash('sha256').update(flow.verifier).digest()), code_challenge_method: 'S256' };
  for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
  return { flow, url: u.href };
}
async function finish(cfg, flow, code) {
  const d = await discover(cfg);
  const t = await call(cfg, d.token_endpoint, { form: { grant_type: 'authorization_code', code, redirect_uri: cfg.baseUrl + '/oidc/callback', client_id: cfg.clientId, client_secret: cfg.secret, code_verifier: flow.verifier } });
  let c = verify(t.id_token, await call(cfg, d.jwks_uri), { issuer: cfg.issuer, clientId: cfg.clientId, nonce: flow.nonce });
  if (!allowed(cfg, c) && d.userinfo_endpoint && t.access_token) { // some providers only list groups and names here
    const i = await call(cfg, d.userinfo_endpoint, { bearer: t.access_token }); if (i.sub === c.sub) c = { ...c, ...i };
  }
  const who = c.preferred_username || c.email || c.sub;
  if (!allowed(cfg, c)) throw new Error(`"${who}" is not on the list of people allowed to sign in`);
  return who;
}
module.exports = { discover, verify, allowed, begin, finish };
