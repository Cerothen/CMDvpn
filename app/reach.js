'use strict';
// Pings and DNS lookups through a tunnel: what is asked, what an answer means, and the results so far. It sends nothing itself: real.js does, with probe.py.
const fs = require('fs'), net = require('net'), L = require('./lib');
const KEEP = 30, INTERNET = ['1.1.1.1', '9.9.9.9'], TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SOA', 'SRV', 'CAA', 'PTR'];
const middle = l => { const s = [...l].sort((a, b) => a - b); return s.length ? s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2 : null; };
const tenth = n => Math.round(n * 10) / 10;

// Where the VPN server can be reached inside the tunnel, best first: its address there, a DNS server of its own, and its public address.
// gateway: what an OpenVPN server said its address is. dns: servers from it or from the VPN file.
function targets({ gateway = '', dns = [], endpoints = [] }) {
  const own = dns.filter(ip => net.isIPv4(ip) && !L.isPublic(ip));
  return [...new Set([gateway, ...own, ...endpoints.map(e => e.ip)].filter(ip => net.isIPv4(ip)))].slice(0, 6);
}
// pings: address -> times in ms, null for each that was not answered. Many VPN servers ignore pings. What counts then is the nearest big DNS
// server, which is usually in the same city as the VPN server.
function result(pings, servers) {
  const ok = ip => (pings[ip] || []).some(x => x !== null), ip = servers.find(ok) || INTERNET.filter(ok).sort((a, b) => middle(pings[a].filter(x => x !== null)) - middle(pings[b].filter(x => x !== null)))[0];
  if (!ip) return { ms: null, jitter: null, loss: 100, to: '', ip: '' };
  const all = pings[ip], got = all.filter(x => x !== null), steps = got.slice(1).map((x, i) => Math.abs(x - got[i]));
  return { ms: tenth(middle(got)), jitter: steps.length ? tenth(steps.reduce((a, b) => a + b, 0) / steps.length) : 0, loss: Math.round((1 - got.length / all.length) * 100), to: servers.includes(ip) ? 'server' : 'internet', ip };
}

const hostname = s => { let n = ''; try { n = s && !/[\s/:@?#%\\]/.test(s) ? /^[\x21-\x7e]+$/.test(s) ? s : new URL(`http://${s}`).hostname : ''; } catch { /* not a name */ } return n && n.length <= 253 && n.split('.').every(x => /^[A-Za-z0-9_*-]{1,63}$/.test(x)) ? n : ''; };
// What to ping: an address, a name, or blank.
function target(v, bad, inLan) {
  const s = typeof v === 'string' ? v.trim().replace(/\.$/, '') : ''; if (!s) return '';
  const h = hostname(s); if (!h || /^[\d.]+$/.test(h) && !net.isIPv4(h)) throw bad('name', 'Enter a hostname such as example.com, or an IPv4 address');
  if (net.isIPv4(h) && (/^(0|127|22[4-9]|2[3-5]\d)\./.test(h))) throw bad('name', 'Enter a hostname such as example.com, or an IPv4 address'); // this machine itself, or many at once
  if (inLan(h)) throw bad('name', 'That address is on your local network, which can\'t be reached through a VPN'); return h;
}
// Checks what was typed in. Returns { name, type, server }, with a blank server for the VPN's own.
function question(b, bad, inLan) {
  let name = typeof b.name === 'string' ? b.name.trim().replace(/\.$/, '') : ''; const server = typeof b.server === 'string' ? b.server.trim() : ''; let type = b.type === undefined ? 'A' : b.type;
  if (!TYPES.includes(type)) throw bad('type', 'Choose one of the options');
  if (net.isIPv4(name)) { name = `${name.split('.').reverse().join('.')}.in-addr.arpa`; type = 'PTR'; } // an address: which name does it have?
  else name = hostname(name);
  if (!name) throw bad('name', 'Enter a hostname such as example.com, or an IPv4 address');
  if (server && !net.isIPv4(server)) throw bad('server', `"${server.slice(0, 60)}" is not an IPv4 address`);
  if (server && inLan(server)) throw bad('server', 'That DNS server is on your local network, which can\'t be reached through a VPN');
  return { name, type, server };
}

// The last pings of each VPN, in a file of their own. Kept until the VPN is deleted or its file changes. An entry with "error" means that the VPN
// could not be connected for it, and with "skipped" that it could not even be tried.
function createPings(file, write, pause = 10000) {
  let all = {}, timer = null; try { all = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* none yet */ }
  const flush = () => { if (!timer) return; clearTimeout(timer); timer = null; write(file, JSON.stringify(all)); }, later = () => { timer ||= setTimeout(() => { try { flush(); } catch { /* the next one tries again */ } }, pause); timer.unref(); };
  return {
    flush,
    add(id, r, t = Date.now()) { const l = all[id] ||= []; l.unshift({ t, ...r }); l.length = Math.min(l.length, KEEP); later(); return l[0]; },
    forget(...ids) { for (const id of ids) if (all[id]) { delete all[id]; later(); } },
    keepOnly(ids) { this.forget(...Object.keys(all).filter(id => !ids.includes(id))); },
    last: id => (all[id] || [])[0] || null,
    // What to compare VPNs by: the middle of the last five within a week, so one bad moment changes nothing. Null if the last two were not answered.
    of(id) {
      const l = (all[id] || []).filter(x => !x.skipped && Date.now() - x.t < 7 * 864e5).slice(0, 5), ok = l.filter(x => x.ms !== null); if (!ok.length || l.indexOf(ok[0]) > 1) return null;
      return { ms: tenth(middle(ok.map(x => x.ms))), loss: Math.round(l.reduce((n, x) => n + x.loss, 0) / l.length), t: ok[0].t, to: ok[0].to };
    },
  };
}
const FAILED = { ms: null, jitter: null, loss: 100, to: '', ip: '' };
module.exports = { TYPES, INTERNET, FAILED, targets, result, question, target, createPings };
