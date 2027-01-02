'use strict';
// Where speed tests download from. No side effects: real.js runs the tests.
// kind download: a file over HTTP(S), of which up to "size" MB are fetched. kind iperf3: a server that sends for "secs" seconds, on "port" or
// any port up to "portTo", because one port only serves one visitor at a time. kind fast: fast.com, which names Netflix's servers near the VPN. Only as a built-in one. kind ookla: Ookla's own tool, which finds the nearest server itself. Only as a built-in one.
const net = require('net'), L = require('./lib');
const MAIN = 'cloudflare';
// whole: the address itself says how much to send, so no part of a file is asked for.
const BUILTIN = [
  { id: MAIN, name: 'Cloudflare', kind: 'download', url: 'https://speed.cloudflare.com/__down?bytes=50000000', size: 50, whole: true },
  { id: 'hetzner-us', name: 'Hetzner, Virginia', kind: 'download', url: 'https://ash-speed.hetzner.com/100MB.bin', size: 50 },
  { id: 'hetzner-de', name: 'Hetzner, Germany', kind: 'download', url: 'https://fsn1-speed.hetzner.com/100MB.bin', size: 50 },
  { id: 'leaseweb-ca', name: 'Leaseweb, Montreal', kind: 'iperf3', host: 'speedtest.mtl2.ca.leaseweb.net', port: 5201, portTo: 5210, secs: 5 },
  { id: 'leaseweb-nl', name: 'Leaseweb, Amsterdam', kind: 'iperf3', host: 'speedtest.ams1.nl.leaseweb.net', port: 5201, portTo: 5210, secs: 5 },
  { id: 'fast', name: 'fast.com', kind: 'fast', url: 'https://fast.com/', size: 50 },
  { id: 'ookla', name: 'Ookla Speedtest', kind: 'ookla' }, // not part of CMDvpn: see ookla.py
];
const bad = (field, m) => Object.assign(new Error(m), { field });
// The test runs inside a VPN, where a server at home can't be reached.
function hostOf(h, field) {
  if (net.isIPv4(h) ? !L.isPublic(h) : !L.hostOk(h)) throw bad(field, net.isIPv4(h) ? 'That address is on a private network, which can\'t be reached through a VPN' : 'Enter a public hostname or IPv4 address');
  return h;
}
function webAddress(v, field = 'url') { // also used for every address a site sends the test on to
  let u; try { u = new URL(String(v).trim()); } catch { throw bad(field, 'Enter a full address that starts with https:// or http://'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw bad(field, 'Enter a full address that starts with https:// or http://');
  if (u.username || u.password) throw bad(field, 'Leave the username and password out of the address');
  hostOf(u.hostname, field); u.hash = ''; return u;
}
// Checks what was entered and returns only what belongs to its kind.
function clean(b) {
  const name = typeof b.name === 'string' ? b.name.trim() : ''; if (!name || name.length > 60 || /[\x00-\x1f]/.test(name)) throw bad('name', 'Give the provider a name of up to 60 characters');
  const whole = (field, lo, hi, what, or) => { const v = b[field] === undefined || b[field] === '' ? or : Number(b[field]); if (!Number.isInteger(v) || v < lo || v > hi) throw bad(field, `${what} must be a whole number from ${lo} to ${hi}`); return v; };
  if (b.kind === 'download') { if (typeof b.url !== 'string' || b.url.length > 1000) throw bad('url', 'Enter an address of up to 1000 characters'); return { name, kind: 'download', url: webAddress(b.url).href, size: whole('size', 5, 1000, 'The data for each VPN', 50) }; }
  if (b.kind !== 'iperf3') throw bad('kind', 'Choose one of the options');
  const host = hostOf(String(b.host || '').trim(), 'host'), port = whole('port', 1, 65535, 'The port', 5201), portTo = whole('portTo', 1, 65535, 'The last port', port);
  if (portTo < port) throw bad('portTo', 'The last port can\'t be lower than the first');
  return { name, kind: 'iperf3', host, port, portTo, secs: whole('secs', 1, 30, 'The seconds for each VPN', 5) };
}
// Results are only comparable if they were measured the same way. The name doesn't matter for that.
const sameWay = (a, b) => ['kind', 'url', 'size', 'host', 'port', 'portTo', 'secs'].every(k => a[k] === b[k]);

// ---- fast.com
// It has no official way in for other programs, so this does what its page does: the page names a script, the script has a token that is the same for
// everyone, and with that its API names servers near whoever asks. Nothing of it is kept, as all of it may change at any time.
const FAST_SERVERS = 4, changed = () => new Error('fast.com named no servers to test with. It may have changed');
const fast = {
  script(html) { const m = /<script[^>]*\ssrc=["']?([^"'\s>]*app[^"'\s>]*\.js)/i.exec(html); if (!m) throw changed(); return webAddress(new URL(m[1], 'https://fast.com/')).href; },
  api(js) { const m = /\btoken:\s*["']([\w+/=-]{8,200})["']/.exec(js); if (!m) throw changed(); return `https://api.fast.com/netflix/speedtest/v2?https=true&token=${encodeURIComponent(m[1])}&urlCount=${FAST_SERVERS}`; },
  // The addresses to download from, "size" MB in all. A server sends 25 MB at most.
  files(json, size) {
    let l; try { l = JSON.parse(json).targets.slice(0, FAST_SERVERS).map(x => webAddress(x.url)); } catch { throw changed(); }
    l = l.filter(u => u.protocol === 'https:' && /\/speedtest$/.test(u.pathname)); if (!l.length) throw changed();
    const each = Math.min(25e6, Math.floor(size * 1e6 / l.length)); for (const u of l) u.pathname += `/range/0-${each - 1}`; return l;
  },
};
// The speed of downloads that ran side by side, in bits per second. list: [{ size, first, end }], in bytes and seconds since they all began. Measured up
// to the moment when one of them was done, whichever gives the most: a slow server that is still sending on its own says little about the VPN.
function together(list) {
  const from = Math.min(...list.map(x => x.first)), by = t => list.reduce((n, x) => n + x.size * Math.min(1, Math.max(0, (t - x.first) / (x.end - x.first))), 0);
  return Math.max(...list.map(x => by(x.end) * 8 / (x.end - from)));
}

// ---- comparing VPNs
// A VPN can be tested with other providers than the next one, and a provider can be nearer or faster than another. So results are only compared
// directly if they come from the same provider. Others are brought onto one scale with the VPNs that were tested with both.
const middle = l => l.length ? [...l].sort((a, b) => a - b)[l.length >> 1] : 0;
// tests: all results, newest first. since(id): results of that VPN count from then on, or Infinity for a VPN that is gone.
function results(tests, since, main = MAIN) {
  const by = new Map(); // VPN id -> provider id -> its newest speeds, and whether the last try failed
  for (const x of tests) {
    if (!(x.t > since(x.id)) || x.link) continue; // link: the VPN itself didn't connect, which says nothing about the provider
    let of = by.get(x.id); if (!of) by.set(x.id, of = new Map()); const s = x.source || main; let r = of.get(s); if (!r) of.set(s, r = { l: [], failed: !x.mbps });
    if (x.mbps && r.l.length < 5) r.l.push(x.mbps);
  }
  const usual = (id, s) => { const r = (by.get(id) || new Map()).get(s); return r ? middle(r.l) : 0; };
  const works = (id, s) => { const r = (by.get(id) || new Map()).get(s); return !!r && !r.failed; };
  return {
    // What a VPN can be judged by, in its own order. Providers that failed the last time only count if there is nothing else.
    pool(id, sources) { const l = sources.map(s => ({ source: s, mbps: usual(id, s) })).filter(x => x.mbps), good = l.filter(x => works(id, x.source)); return good.length ? good : l; },
    works,
    // How much faster b is than a, by the VPNs that were tested with both. 0: not known.
    ratio: (a, b) => middle([...by.keys()].filter(id => works(id, a) && works(id, b)).map(id => usual(id, b) / usual(id, a))),
  };
}
// list: [{ id, pool }]. Returns for each id { mbps, source, as, comparable }: what was measured and with what, and what that is on the scale of the
// provider that most of the list was tested with. An estimate never makes a VPN look faster than the fastest one that was really measured.
function compare(list, r, main) {
  const n = new Map(); for (const x of list) for (const y of x.pool) n.set(y.source, (n.get(y.source) || 0) + 1);
  const scale = [...n.keys()].sort((a, b) => n.get(b) - n.get(a) || (b === main) - (a === main) || (a < b ? -1 : 1))[0] || '', on = x => x.pool.find(y => y.source === scale);
  const top = Math.max(0, ...list.map(x => (on(x) || { mbps: 0 }).mbps));
  return { scale, of: new Map(list.map(x => {
    const y = on(x) || x.pool[0]; if (!y) return [x.id, { mbps: 0, source: '', as: 0, comparable: false }];
    const by = y.source === scale ? 1 : r.ratio(y.source, scale), as = by > 1 ? Math.min(y.mbps * by, Math.max(y.mbps, top)) : y.mbps * by;
    return [x.id, { ...y, as: Math.round(as * 10) / 10, comparable: by > 0 }];
  })) };
}
module.exports = { MAIN, BUILTIN, clean, webAddress, sameWay, fast, together, results, compare };
