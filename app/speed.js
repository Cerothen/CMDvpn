'use strict';
// Where speed tests download from. No side effects: real.js runs the tests.
// kind download: a file over HTTP(S), of which up to "size" MB are fetched. kind iperf3: a server that sends for "secs" seconds, on "port" or
// any port up to "portTo", because one port only serves one visitor at a time.
const net = require('net'), L = require('./lib');
const MAIN = 'cloudflare';
// whole: the address itself says how much to send, so no part of a file is asked for.
const BUILTIN = [
  { id: MAIN, name: 'Cloudflare', kind: 'download', url: 'https://speed.cloudflare.com/__down?bytes=50000000', size: 50, whole: true },
  { id: 'hetzner-us', name: 'Hetzner, Virginia', kind: 'download', url: 'https://ash-speed.hetzner.com/100MB.bin', size: 50 },
  { id: 'hetzner-de', name: 'Hetzner, Germany', kind: 'download', url: 'https://fsn1-speed.hetzner.com/100MB.bin', size: 50 },
  { id: 'leaseweb-ca', name: 'Leaseweb, Montreal', kind: 'iperf3', host: 'speedtest.mtl2.ca.leaseweb.net', port: 5201, portTo: 5210, secs: 5 },
  { id: 'leaseweb-nl', name: 'Leaseweb, Amsterdam', kind: 'iperf3', host: 'speedtest.ams1.nl.leaseweb.net', port: 5201, portTo: 5210, secs: 5 },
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
module.exports = { MAIN, BUILTIN, clean, webAddress, sameWay };
