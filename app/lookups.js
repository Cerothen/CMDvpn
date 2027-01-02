'use strict';
// Who looks names up where: the DNS choice for everyone, those of single clients, and blocklists. Works out what the firewall does with lookups
// and what the DNS service (dns.js) gets to do. It changes nothing itself.
// A choice, as text: blank (the setting for everyone, or automatic), "vpn" (the VPN's own server), an IPv4 address (plain DNS) or up to three encrypted servers.
const net = require('net'), crypto = require('crypto'), L = require('./lib'), { entry } = require('./block');
const PORTS = [20000, 24999], MOST = 255; // local ports of the DNS service, and choices of clients that differ

const filters = cfg => { const b = cfg.blocklists; return b.lists.some(l => l.on) || !!b.own.trim(); };
function createLookups() {
  const numbers = new Map(), ports = new Map(); let next = PORTS[0]; // numbers: a client's choice -> its number in the packet mark. ports: a way of looking up -> its local port
  const choiceOf = (c, cfg) => { const dns = c.dns || '', open = filters(cfg) && c.block === false; return dns || open ? `${dns}|${open ? 'open' : ''}` : ''; };
  function number(key, used) { // 0 is the setting for everyone
    if (!key) return 0; if (numbers.has(key)) return numbers.get(key); const taken = new Set(numbers.values()); let n = 1; while (n <= MOST && taken.has(n)) n++;
    if (n > MOST) { for (const [k, v] of numbers) if (!used.has(k)) { numbers.delete(k); n = v; break; } } numbers.set(key, n); return n;
  }
  function port(key, avoid) {
    if (ports.has(key) && !avoid.includes(ports.get(key))) return ports.get(key); const taken = new Set([...ports.values(), ...avoid]); for (let i = 0; i <= PORTS[1] - PORTS[0]; i++) { const p = next; next = next === PORTS[1] ? PORTS[0] : next + 1; if (!taken.has(p)) { ports.set(key, p); return p; } } throw new Error('No port is free for DNS');
  }
  const keys = (cfg, more = []) => new Set([...cfg.clients, ...more].map(c => choiceOf(c, cfg)).filter(Boolean));
  return {
    choiceOf,
    tooMany: (cfg, clients = cfg.clients) => new Set(clients.map(c => choiceOf(c, cfg)).filter(Boolean)).size > MOST,
    // The bits of the packet mark that say which choice a client has.
    bits: (c, cfg) => number(choiceOf(c, cfg), keys(cfg)) * 2 ** 24,
    // tunnels: [{ k, from, dns, own, epoch }], the default (k 0, from blank) first. dns: the server it uses by itself. own: the one its provider gave.
    // kOf: the tunnel of a client, or a list for one that uses several, null for none. also: more tunnels that are used with the setting for everyone. Only what is in use gets a rule.
    // Returns rules for the firewall, ways for the DNS service, and where(c, k): where a program on the gateway looks names up for that client.
    plan(cfg, tunnels, { avoid = [], also = [], kOf = () => 0 } = {}) {
      const all = keys(cfg), rules = [], ways = [], filter = filters(cfg), live = new Set(); for (const k of numbers.keys()) if (!all.has(k)) numbers.delete(k);
      const target = (key, t) => {
        const [dns, open] = key ? key.split('|') : ['', ''], mine = L.dnsPick(dns), pick = mine.kind === 'auto' ? L.dnsPick(cfg.dns) : mine, block = filter && !open;
        // A plain server for everyone is only tried first (net.js), so there t.dns already is the one to use.
        const ip = mine.kind === 'plain' ? mine.servers[0] : mine.kind === 'vpn' ? t.own || t.dns : t.dns; if (pick.kind !== 'secure' && !block) return { ip, all: mine.kind === 'plain' };
        const servers = pick.kind === 'secure' ? pick.servers : ['vpn'], id = `${servers.join()}|${t.k}|${block ? 1 : 0}|${pick.kind === 'secure' ? '' : mine.kind}|${mine.kind === 'plain' ? ip : ''}`; live.add(id); const p = port(id, avoid);
        if (!ways.some(w => w.port === p)) ways.push({ port: p, servers, from: t.from, plain: ip, block, epoch: t.epoch }); return { port: p, all: true };
      };
      const used = new Map([0, ...also].map(k => [k, new Set([''])])); for (const c of cfg.clients) for (const k of [kOf(c)].flat()) { if (k === null) continue; if (!used.has(k)) used.set(k, new Set()); used.get(k).add(choiceOf(c, cfg)); }
      for (const t of tunnels) for (const key of used.get(t.k) || []) rules.push({ n: key ? number(key, all) : 0, k: t.k, ...target(key, t) });
      for (const k of ports.keys()) if (!live.has(k)) ports.delete(k);
      return { rules, ways, main: (rules.find(r => r.port && !r.k && !r.n) || rules.find(r => r.port && !r.k) || {}).port || null, where: (c, k) => { const t = tunnels.find(x => x.k === k); if (!t) return ''; const r = target(c ? choiceOf(c, cfg) : '', t); return r.port ? `127.0.0.1:${r.port}` : r.ip; } };
    },
  };
}

// ---- what is typed in
const bytes = s => Buffer.byteLength(s);
function checkChoice(v, { bad, inLan, client = false }) { // returns it the way it is kept
  const text = typeof v === 'string' ? v.trim() : ''; if (text.length > 700) throw bad('dns', 'Use up to three DNS servers'); const p = L.dnsPick(text);
  if (!p && !text.includes('://') && !text.includes(',')) throw bad('dns', `"${text.slice(0, 60)}" is not an IPv4 address`);
  if (!p) { const list = text.split(',').map(x => x.trim()).filter(Boolean), no = list.find(x => !L.secureDns(x)); throw bad('dns', no ? `"${no.slice(0, 60)}" is not an encrypted DNS server. Write it like tls://dns.example.com, https://dns.example.com/dns-query or quic://dns.example.com` : 'Use up to three DNS servers'); }
  if (p.kind === 'vpn' && !client) return ''; for (const s of p.servers) { const host = p.kind === 'plain' ? s : p.kind === 'secure' ? L.secureDns(s).host : ''; if (net.isIPv4(host) && inLan(host)) throw bad('dns', 'That DNS server is on your local network, so it would look names up outside the VPN. Use one on the internet, or leave it blank'); }
  return p.text;
}
const words = (text, field, bad) => { // entries of one's own, one a line
  const t = typeof text === 'string' ? text.replace(/\r/g, '').trim() : ''; if (bytes(t) > 200000) throw bad(field, 'That is too long. Put it in a list of its own on a web server'); const out = [];
  for (const line of t.split('\n')) { const l = line.trim(); if (!l) continue; if (!/^[#;!]/.test(l)) { const e = entry(l); if (!e || field === 'allow' && !e.name) throw bad(field, field === 'allow' ? `"${l.slice(0, 60)}" is not a hostname` : `"${l.slice(0, 60)}" is not an IP address, network or hostname`); } out.push(l); } return out.join('\n');
};
function checkBlocklists(b, bad) {
  const v = b && typeof b === 'object' ? b : {}, lists = Array.isArray(v.lists) ? v.lists : [], out = []; if (lists.length > 50) throw bad('lists', 'Use up to 50 blocklists');
  for (const l of lists) {
    let u; try { u = new URL(String(l.url).trim()); } catch { u = null; } if (!u || u.protocol !== 'https:' || u.username || u.password || u.href.length > 500 || !(L.hostOk(u.hostname) || L.isPublic(u.hostname))) throw bad('lists', 'Enter the address of a list, starting with https://');
    if (out.some(x => x.url === u.href)) throw bad('lists', 'That list is already there'); const name = typeof l.name === 'string' && l.name.trim() ? l.name.trim().slice(0, 60) : u.hostname;
    out.push({ id: crypto.createHash('sha256').update(u.href).digest('hex').slice(0, 12), name, url: u.href, on: l.on !== false });
  }
  return { lists: out, own: words(v.own, 'own', bad), allow: words(v.allow, 'allow', bad) };
}
const NONE = { lists: [], own: '', allow: '' };
module.exports = { createLookups, checkChoice, checkBlocklists, filters, NONE, PORTS };
