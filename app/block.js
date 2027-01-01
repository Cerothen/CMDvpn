'use strict';
// Blocklists for lookups. A list may hold IP addresses, networks and ranges, which block any answer that leads there, and names, which block
// the question. Most formats in use are understood: one entry a line, hosts files, and the name rules of ad blockers.
const fs = require('fs'), path = require('path'), net = require('net'), https = require('https'), crypto = require('crypto');
const MAX = 64 * 2 ** 20, MOST = 3e6, DAY = 864e5, tick = () => new Promise(r => setImmediate(r)); // bytes in a list, entries in all of them

const four = s => s.split('.').reduce((n, o) => n * 256 + Number(o), 0);
function six(s) { // an IPv6 address as a number
  const v4 = /:(\d+\.\d+\.\d+\.\d+)$/.exec(s); if (v4) { const n = four(v4[1]); s = s.slice(0, -v4[1].length) + (Math.floor(n / 65536)).toString(16) + ':' + (n % 65536).toString(16); }
  const [a, b] = s.split('::'), l = a ? a.split(':') : [], r = b ? b.split(':') : []; return [...l, ...Array(b === undefined ? 0 : 8 - l.length - r.length).fill('0'), ...r].reduce((n, x) => n << 16n | BigInt(parseInt(x, 16)), 0n);
}
const NAME = /^(?=.{1,253}$)[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?)+$/, LOCAL = /^(localhost|broadcasthost|local|ip6-.*|.*\.(localdomain|local))$/;

// One line: { ip, bits } | { from, to } | { name } | { allow } | null for a comment or anything else.
function entry(line) {
  let s = line.replace(/(^|\s)[#;].*$|^!.*$/, '').trim(); if (!s || s.length > 500) return null;
  const rule = /^(@@)?\|\|([^/^$|*]+)\^(\$important)?$/.exec(s); if (rule) { const n = rule[2].toLowerCase(); return NAME.test(n) && !net.isIPv4(n) ? rule[1] ? { allow: n } : { name: n } : net.isIPv4(n) ? { ip: n, bits: 32 } : null; }
  const range = /(?:^|:)\s*(\d+\.\d+\.\d+\.\d+)\s*-\s*(\d+\.\d+\.\d+\.\d+)$/.exec(s); if (range && net.isIPv4(range[1]) && net.isIPv4(range[2]) && four(range[1]) <= four(range[2])) return { from: four(range[1]), to: four(range[2]) };
  const w = s.split(/[\s,]+/); if (w.length > 1 && /^(0\.0\.0\.0|127\.0\.0\.1|::1?)$/.test(w[0])) s = w[1]; else s = w[0]; // a hosts file, or a list that says more about each entry
  const m = /^([0-9a-fA-F.:]+)(?:\/(\d{1,3}))?$/.exec(s), v = m ? net.isIP(m[1]) : 0; if (v) { const bits = m[2] === undefined ? v === 4 ? 32 : 128 : Number(m[2]); return bits >= (v === 4 ? 8 : 16) && bits <= (v === 4 ? 32 : 128) ? { ip: m[1], bits } : null; } // wider ones are mistakes: 0.0.0.0/0 would block everything
  s = s.toLowerCase().replace(/^\*\./, '').replace(/\.$/, ''); return NAME.test(s) && !LOCAL.test(s) && !/^[\d.]+$/.test(s) ? { name: s } : null;
}
// All entries together. Each remembers which list it came from, by number.
function createSet() {
  const nets = { 4: new Map(), 6: new Map() }, names = new Map(), free = new Map(); let n = 0;
  const addNet = (v, bits, base, list) => { let m = nets[v].get(bits); if (!m) nets[v].set(bits, m = new Map()); if (!m.has(base)) { m.set(base, list); n++; } };
  const under = (map, name) => { for (let s = name; ;) { const l = map.get(s); if (l !== undefined) return l; const i = s.indexOf('.'); if (i < 0) return undefined; s = s.slice(i + 1); } };
  const hit = ip => { const v = net.isIP(ip); if (!v) return undefined; const x = v === 4 ? four(ip) : six(ip); for (const [bits, m] of nets[v]) { const l = m.get(v === 4 ? Math.floor(x / 2 ** (32 - bits)) : x >> BigInt(128 - bits)); if (l !== undefined) return l; } return undefined; };
  return {
    get size() { return n; },
    add(e, list) {
      if (!e || n >= MOST) return false; if (e.allow) { free.set(e.allow, list); return true; } if (e.name) { if (!names.has(e.name)) { names.set(e.name, list); n++; } return true; }
      if (e.ip) { const v = net.isIP(e.ip); addNet(v, e.bits, v === 4 ? Math.floor(four(e.ip) / 2 ** (32 - e.bits)) : six(e.ip) >> BigInt(128 - e.bits), list); return true; }
      for (let a = e.from; a <= e.to;) { let bits = 32; while (bits > 8 && a % 2 ** (33 - bits) === 0 && a + 2 ** (33 - bits) - 1 <= e.to) bits--; addNet(4, bits, Math.floor(a / 2 ** (32 - bits)), list); a += 2 ** (32 - bits); } return true;
    },
    name(name) { const l = under(names, name); return l === undefined || under(free, name) !== undefined ? undefined : l; }, // and everything under it
    ip: hit, allows: name => under(free, name) !== undefined,
  };
}

// Addresses that an answer leads to, also those that HTTPS records only hint at, because browsers use them.
function skip(b, i) { for (;;) { const n = b[i]; if (n === undefined) throw new Error('cut'); if (n >= 192) return i + 2; i += n + 1; if (!n) return i; } }
const v4 = b => [...b].join('.'), v6 = b => Array.from({ length: 8 }, (_, i) => b.readUInt16BE(i * 2).toString(16)).join(':');
function addresses(a) {
  const out = []; let i = 12;
  try {
    for (let q = a.readUInt16BE(4); q > 0; q--) i = skip(a, i) + 4;
    for (let r = a.readUInt16BE(6) + a.readUInt16BE(8) + a.readUInt16BE(10); r > 0; r--) {
      i = skip(a, i); const type = a.readUInt16BE(i), len = a.readUInt16BE(i + 8), d = a.subarray(i + 10, i + 10 + len); i += 10 + len;
      if (type === 1 && len === 4) out.push(v4(d)); else if (type === 28 && len === 16) out.push(v6(d));
      else if (type === 64 || type === 65) for (let j = skip(d, 2); j + 4 <= d.length;) { const k = d.readUInt16BE(j), n = d.readUInt16BE(j + 2), v = d.subarray(j + 4, j + 4 + n); j += 4 + n; for (let x = 0, w = k === 4 ? 4 : 16; (k === 4 || k === 6) && x + w <= v.length; x += w) out.push(k === 4 ? v4(v.subarray(x, x + w)) : v6(v.subarray(x, x + w))); }
    }
  } catch { /* what could be read counts */ }
  return out;
}

// Gets a list. find(name) gives its server's address, looked up like any other name.
function download(url, { find, from = '', ca, hops = 5 }) {
  return new Promise((ok, no) => {
    const u = new URL(url); if (u.protocol !== 'https:') return no(new Error('Its address must start with https://'));
    (net.isIPv4(u.hostname) ? Promise.resolve(u.hostname) : find(u.hostname)).then(ip => {
      if (!ip) throw new Error(`${u.hostname} could not be looked up`); let size = 0; const out = [];
      const r = https.get(u, { agent: false, ca, localAddress: from || undefined, lookup: (_, o, cb) => o.all ? cb(null, [{ address: ip, family: 4 }]) : cb(null, ip, 4), headers: { 'User-Agent': 'curl/8', Accept: '*/*' } }, s => {
        if ([301, 302, 303, 307, 308].includes(s.statusCode) && s.headers.location && hops) { s.resume(); return download(new URL(s.headers.location, u).href, { find, from, ca, hops: hops - 1 }).then(ok, no); }
        if (s.statusCode !== 200) { s.resume(); return no(new Error(`The server answered with the HTTP error ${s.statusCode}`)); }
        s.on('data', d => { size += d.length; if (size > MAX) { no(new Error('It is larger than 64 MB')); r.destroy(); } else out.push(d); }); s.on('end', () => s.complete ? ok(Buffer.concat(out).toString('utf8')) : no(new Error('The download was cut off'))); s.on('error', () => no(new Error('The download was cut off')));
      }); r.setTimeout(30000, () => r.destroy(new Error('The server did not answer'))); const t = setTimeout(() => r.destroy(new Error('The server did not answer')), 300000); t.unref(); r.on('close', () => clearTimeout(t)); r.on('error', e => no(new Error(/^The /.test(e.message) ? e.message : /CERT|SIGNATURE|ISSUER/.test(e.code) ? 'The server\'s certificate is not valid' : 'The list could not be downloaded')));
    }).catch(no);
  });
}

// Keeps the lists: conf { lists: [{ id, url }], own, allow, again }. dir holds the last copy of each, which counts until there is a newer one.
function createBlocker(dir, { find, from, ca, every = DAY, said = () => {} }) {
  let conf = null, set = null, state = {}, making = Promise.resolve(), stopped = false, asked = 0, count = 0; const next = new Map(), recent = [], by = {};
  const file = url => path.join(dir, crypto.createHash('sha256').update(url).digest('hex').slice(0, 32) + '.txt'), getting = new Set();
  const build = () => (making = making.catch(() => {}).then(async () => {
    const c = conf; if (!c) { set = null; state = {}; return; } const s = createSet(), now = {};
    const read = async (text, id) => { const t = text.split(/\r?\n/); let n = 0; for (let i = 0; i < t.length; i++) { if (s.add(entry(t[i]), id)) n++; if (i % 20000 === 19999) await tick(); } return n; };
    for (const line of c.allow.split(/\r?\n/)) { const e = entry(line); if (e && e.name) s.add({ allow: e.name }, ''); }
    await read(c.own, 'own');
    for (const l of c.lists) { const was = state[l.id] || {}; let n = 0, t = 0; try { t = fs.statSync(file(l.url)).mtimeMs; n = await read(fs.readFileSync(file(l.url), 'utf8'), l.id); } catch { /* not here yet */ } now[l.id] = { n, t, error: was.url === l.url ? was.error || '' : '', url: l.url }; }
    if (conf === c) { set = s; state = now; said(); }
  }));
  async function refresh(l) {
    if (getting.has(l.url)) return; getting.add(l.url);
    try {
      const text = await download(l.url, { find, from: from(), ca }); if (stopped) return; let n = 0; for (const line of text.split(/\r?\n/, 50000)) if (entry(line) && ++n) break; if (!n) throw new Error('There is nothing to block in it');
      fs.writeFileSync(file(l.url) + '.tmp', text, { mode: 0o600 }); fs.renameSync(file(l.url) + '.tmp', file(l.url)); next.set(l.url, Date.now() + every); if (state[l.id]) state[l.id].error = ''; await build();
    } catch (e) { next.set(l.url, Date.now() + Math.min(every, 600000)); await making; if (state[l.id]) state[l.id].error = e.message; said(); } finally { getting.delete(l.url); }
  }
  const clock = setInterval(() => {
    if (!conf || !set || from() === null) return; // no VPN: nothing to get them through
    for (const l of conf.lists) { if (!next.has(l.url)) { let t = 0; try { t = fs.statSync(file(l.url)).mtimeMs; } catch { /* none yet */ } next.set(l.url, t + every); } if (Date.now() >= next.get(l.url)) void refresh(l); }
  }, Math.min(1000, every)); clock.unref();
  return {
    set(c) { // null: off
      const was = JSON.stringify(conf && { ...conf, again: 0 }); conf = c; if (c && c.again && c.again !== asked) { if (asked || Date.now() - c.again < 60000) for (const l of c.lists) next.set(l.url, 0); asked = c.again; }
      if (JSON.stringify(c && { ...c, again: 0 }) === was) return making; const keep = new Set((c ? c.lists : []).map(l => file(l.url))); for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) if (!keep.has(path.join(dir, f))) fs.rmSync(path.join(dir, f), { force: true });
      for (const u of next.keys()) if (!c || !c.lists.some(l => l.url === u)) next.delete(u); return build();
    },
    // Why a question or an answer is blocked: { list, ip } or null.
    asked(name) { const list = set ? set.name(name) : undefined; return list === undefined ? null : { list, ip: '' }; },
    answered(name, a) { if (!set || set.allows(name)) return null; for (const ip of addresses(a)) { const list = set.ip(ip); if (list !== undefined) return { list, ip }; } return null; },
    note(who, name, { list, ip }) { count++; by[list] = (by[list] || 0) + 1; const l = recent[0]; if (!(l && l.name === name && l.who === who && Date.now() - l.t < 10000)) { recent.unshift({ t: Date.now(), who, name, list, ip }); recent.length = Math.min(recent.length, 100); } said(); },
    view: () => ({ on: !!conf, entries: set ? set.size : 0, lists: state, count, by, recent }),
    stop() { stopped = true; clearInterval(clock); },
  };
}
module.exports = { entry, createSet, addresses, download, createBlocker };
