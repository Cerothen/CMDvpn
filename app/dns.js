'use strict';
// Encrypted DNS and blocklists: takes the lookups that the firewall sends here and passes them on over TLS, HTTPS or QUIC, or to the VPN's own
// server, through the VPN of whoever asked. Runs as its own user, which the firewall only lets out through VPNs. Each "way" is a local port with
// its own servers and tunnel. The firewall picks the port for a client, so nothing here has to know who is asking. It never falls back from
// encrypted to plain DNS, and keeps no answers. Without encryption or blocklists it isn't used: lookups then go straight to the VPN's server.
const net = require('net'), tls = require('tls'), http2 = require('http2'), dns = require('dns'), dgram = require('dgram'), fs = require('fs'), path = require('path'), crypto = require('crypto'), { spawn } = require('child_process');
const { secureDns } = require('./lib'), { createBlocker, addresses } = require('./block');
const WAIT = 3000, FIRST = 5000, IDLE = 30000, REST = 30000, MANY = 2000; // ms for an answer, ms when it has to connect first, ms until an unused connection closes, ms until a failed server is tried again, lookups at once
class Gone extends Error {} // the tunnel changed: whoever asked gets no answer, and asks again

// ---- DNS messages. Only the question is read, answers are passed on as they are.
function question(q) { // { name, type, end } or null
  if (q.length < 17 || q[2] & 0x80 || q.readUInt16BE(4) !== 1) return null; const labels = []; let i = 12;
  while (q[i]) { if (q[i] > 63 || i + q[i] + 1 >= q.length) return null; labels.push(q.toString('latin1', i + 1, i + 1 + q[i])); i += q[i] + 1; }
  return i + 5 > q.length ? null : { name: labels.join('.').toLowerCase(), type: q.readUInt16BE(i + 1), end: i + 5 };
}
function reply(q, end, code, cut = false) { // an answer without records
  const a = Buffer.from(q.subarray(0, end)); a[2] = 0x80 | q[2] & 0x79 | (cut ? 2 : 0); a[3] = 0x80 | code; a.fill(0, 6, 12); return a;
}
// How much fits in one UDP answer: what the device says, or 512 bytes.
const room = (q, end) => q.readUInt16BE(10) && q.length >= end + 11 && !q[end] && q.readUInt16BE(end + 1) === 41 ? Math.min(4096, Math.max(512, q.readUInt16BE(end + 3))) : 512;
function encode(name, type = 1) { return Buffer.concat([Buffer.from([0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]), ...name.split('.').map(l => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])), Buffer.from([0, 0, type, 0, 1])]); }
const withId = (b, id) => { const c = Buffer.from(b); c.writeUInt16BE(id, 0); return c; };
// Splits a stream into messages, each with its length in front.
function framed(each) { let buf = Buffer.alloc(0); return d => { buf = buf.length ? Buffer.concat([buf, d]) : d; while (buf.length >= 2 && buf.length >= 2 + buf.readUInt16BE(0)) { const n = buf.readUInt16BE(0), m = buf.subarray(2, 2 + n); buf = buf.subarray(2 + n); each(m); } }; }
const frame = b => { const h = Buffer.alloc(2); h.writeUInt16BE(b.length); return Buffer.concat([h, b]); };

// ---- QUIC. Node.js has none that is ready for use, so a small Python program does it. Started on first use.
let quic = null, quicNext = 0;
function quicAsk(job) {
  return new Promise((ok, no) => {
    if (!quic) {
      const c = spawn(process.env.VPNGW_PYTHON || '/usr/bin/python3', [...(process.env.VPNGW_PYTHON_ARGS || '-I').split(' '), path.join(__dirname, 'doq.py')], { stdio: ['pipe', 'pipe', 'pipe'] }), me = quic = { c, jobs: new Map() }; let buf = '', note = '';
      c.stdout.setEncoding('utf8').on('data', d => { buf += d; const p = buf.split('\n'); buf = p.pop(); for (const l of p) { const r = JSON.parse(l), j = me.jobs.get(r.id); me.jobs.delete(r.id); if (j) r.a ? j.ok(Buffer.from(r.a, 'base64')) : j.no(new Error(r.e)); } });
      c.stderr.on('data', d => { note = (note + d).slice(-500); }); c.stdin.on('error', () => {});
      const over = e => { if (quic === me) quic = null; const why = new Error(/No module named '(aioquic)/.test(note) ? 'DNS over QUIC needs python3-aioquic, which is not installed' : e); for (const j of me.jobs.values()) j.no(why); me.jobs.clear(); if (note) console.error(note.trim().split('\n').pop()); };
      c.on('error', () => over('Python is not installed')); c.on('close', () => over('DNS over QUIC stopped'));
    }
    const id = ++quicNext; quic.jobs.set(id, { ok, no }); quic.c.stdin.write(JSON.stringify({ id, ...job }) + '\n');
  });
}
const quicReset = key => { if (quic) quic.c.stdin.write(JSON.stringify({ reset: key }) + '\n'); };
const quicStop = () => { if (quic) quic.c.kill(); };

const WHY = { ECONNREFUSED: 'It refused the connection', ECONNRESET: 'It closed the connection', ETIMEDOUT: 'It did not answer', CERT_HAS_EXPIRED: 'Its certificate has expired', ERR_TLS_CERT_ALTNAME_INVALID: 'Its certificate is for another name', DEPTH_ZERO_SELF_SIGNED_CERT: 'Its certificate is not trusted', SELF_SIGNED_CERT_IN_CHAIN: 'Its certificate is not trusted', UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'Its certificate is not trusted', UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'Its certificate is not trusted', EHOSTUNREACH: 'It can\'t be reached through this VPN', ENETUNREACH: 'It can\'t be reached through this VPN', EPERM: 'It can\'t be reached through this VPN' };
const plainly = e => WHY[e.code] || e.message;

// ---- One server, through one tunnel. from: the tunnel's address on "lo", blank for the default. plain: that VPN's own DNS server, which is
// only asked for the encrypted server's name.
let links = 0;
function createLink(server, { from = '', plain = '', ca } = {}) {
  const s = server === 'vpn' || net.isIPv4(server) ? { kind: 'plain', host: server === 'vpn' ? plain.split(':')[0] : server, port: Number(plain.split(':')[1]) || 53 } : secureDns(server), key = `${++links}`, lookup = new dns.promises.Resolver({ timeout: 1500, tries: 2 }); let ip = net.isIPv4(s.host) ? s.host : '', fresh = ip ? Infinity : 0, conn = null, closed = false;
  if (plain) lookup.setServers([plain]); if (from) lookup.setLocalAddress(from);
  const find = async () => {
    if (Date.now() < fresh) return ip;
    try { const a = (await lookup.resolve4(s.host, { ttl: true }))[0]; ip = a.address; fresh = Date.now() + Math.max(60, Math.min(a.ttl, 3600)) * 1000; } catch { if (!ip) throw new Error(`${s.host} could not be looked up`); }
    return ip;
  };
  const connect = async alpn => { const host = await find(); if (closed) throw new Gone(); return tls.connect({ host, port: s.port, ca, ...(net.isIPv4(s.host) ? {} : { servername: s.host }), ...(from ? { localAddress: from } : {}), ...(alpn ? { ALPNProtocols: [alpn] } : {}) }); };
  // Plain: each lookup has a socket of its own, so its port and number can't be guessed. An answer that doesn't fit is asked for again over TCP.
  const plainly1 = q => new Promise((ok, no) => {
    const id = crypto.randomInt(65536), u = dgram.createSocket('udp4'), over = (f, v) => { open1.delete(stop); try { u.close(); } catch { /* closed already */ } f(v); }, stop = e => over(no, e); open1.add(stop); u.on('error', stop);
    u.bind({ address: from || undefined, port: 0 }, () => { u.connect(s.port, s.host, e => { if (e) return stop(e); if (open1.has(stop)) u.send(withId(q, id)); }); });
    u.on('message', a => { if (a.length < 12 || a.readUInt16BE(0) !== id) return; if (!(a[2] & 2)) return over(ok, a); over(() => {}); plainTcp(q).then(ok, no); });
  }), plainTcp = q => new Promise((ok, no) => {
    const c = net.connect({ host: s.host, port: s.port, localAddress: from || undefined }, () => c.write(frame(q))), stop = e => { open1.delete(stop); c.destroy(); no(e); }; open1.add(stop);
    c.on('data', framed(a => { open1.delete(stop); c.destroy(); ok(Buffer.from(a)); })); c.on('error', stop); c.on('close', () => stop(new Error('It closed the connection'))); c.setTimeout(WAIT, () => stop(new Error('It did not answer')));
  }), open1 = new Set(), endAll = e => { for (const stop of [...open1]) stop(e); };
  // Opens a connection, or returns the one that is open. send(q) gives the answer.
  const openers = {
    async tls() {
      const sock = await connect(), jobs = new Map(); let next = crypto.randomInt(65536);
      const over = e => { for (const j of jobs.values()) j.no(e); jobs.clear(); };
      sock.on('data', framed(m => { const j = m.length >= 12 && jobs.get(m.readUInt16BE(0)); if (j) { jobs.delete(m.readUInt16BE(0)); j.ok(m); } }));
      sock.setNoDelay(true); sock.setTimeout(IDLE, () => sock.destroy());
      return { sock, over, ready: new Promise((ok, no) => { sock.once('secureConnect', ok); sock.once('error', no); sock.once('close', () => no(new Error('It closed the connection'))); }), end: () => sock.destroy(),
        send: q => new Promise((ok, no) => { do next = next + 1 & 0xffff; while (jobs.has(next)); jobs.set(next, { ok, no }); sock.write(frame(withId(q, next))); }) };
    },
    async https() {
      const sock = await connect('h2'); const reqs = new Set(); let h;
      const over = e => { for (const no of reqs) no(e); reqs.clear(); };
      return { sock, over, end: () => { if (h) h.destroy(); sock.destroy(); },
        ready: new Promise((ok, no) => { sock.once('secureConnect', () => { if (sock.alpnProtocol !== 'h2') return no(new Error('It doesn\'t offer HTTP/2')); h = http2.connect(`https://${s.host}:${s.port}`, { createConnection: () => sock }); h.on('error', () => {}); h.setTimeout(IDLE, () => h.destroy()); h.on('goaway', () => { if (conn && conn.sock === sock) conn = null; }); ok(); }); sock.once('error', no); sock.once('close', () => no(new Error('It closed the connection'))); }),
        send: q => new Promise((ok, no) => {
          const r = h.request({ ':method': 'POST', ':path': s.path, 'content-type': 'application/dns-message', accept: 'application/dns-message', 'content-length': q.length }), out = []; let size = 0, code = 0; reqs.add(no);
          const done = (f, v) => { reqs.delete(no); f(v); };
          r.on('response', x => { code = x[':status']; if (code === 200 && !/^application\/dns-message/.test(x['content-type'] || '')) code = -1; }); r.on('data', d => { size += d.length; if (size > 65535) r.close(); else out.push(d); });
          r.on('end', () => code === 200 && size >= 12 ? done(ok, Buffer.concat(out)) : done(no, new Error(code > 0 && code !== 200 ? `It answered with the HTTP error ${code}` : 'It is not a DNS server'))); r.on('error', e => done(no, e)); r.on('close', () => done(no, new Error('It closed the connection'))); r.end(withId(q, 0));
        }) };
    },
  };
  function open() {
    if (conn) return conn; const me = conn = { used: false, opening: openers[s.kind]() };
    me.opening = me.opening.then(async c => {
      Object.assign(me, c); const over = () => { if (conn === me) conn = null; c.over(new Error('It closed the connection')); }; c.sock.on('error', () => {}); c.sock.on('close', over); if (closed) { c.end(); throw new Gone(); } await c.ready; me.up = true; return c; });
    me.opening.catch(() => { if (conn === me) conn = null; if (me.end) me.end(); }); return me;
  }
  async function once(q) {
    if (s.kind === 'plain') return plainly1(q); if (s.kind === 'quic') return quicAsk({ key, name: s.host, ip: await find(), port: s.port, from, q: withId(q, 0).toString('base64') });
    const me = open(), old = me.used; try { const c = await me.opening; me.used = true; return await c.send(q); } catch (e) { if (old && !closed && !(e instanceof Gone)) { if (conn === me) conn = null; const again = open(); again.used = true; return (await again.opening).send(q); } throw e; } // it had closed meanwhile, as servers do
  }
  return {
    server, kind: s.kind,
    async ask(q) {
      if (closed) throw new Gone(); const me = conn; let timer;
      try { const a = await Promise.race([once(q), new Promise((_, no) => { timer = setTimeout(() => no(new Error('It did not answer')), s.kind === 'plain' || me && me.up ? WAIT : FIRST); })]); if (closed) throw new Gone(); return withId(a, q.readUInt16BE(0)); } catch (e) {
        if (closed || e instanceof Gone) throw new Gone(); if (e.message === 'It did not answer') { if (me && conn === me) { conn = null; if (me.end) me.end(); } if (s.kind === 'quic') quicReset(key); fresh = net.isIPv4(s.host) ? fresh : 0; } throw new Error(plainly(e)); // the connection may be dead without saying so
      } finally { clearTimeout(timer); }
    },
    close() { if (closed) return; closed = true; lookup.cancel(); endAll(new Gone()); const c = conn; conn = null; if (c) { if (c.over) c.over(new Gone()); if (c.end) c.end(); } if (s.kind === 'quic') quicReset(key); },
  };
}

// ---- A port with its servers, best first. A server that fails rests for a while, and the next one takes its place.
function createWay({ port, servers, from, plain, block = false, host = '0.0.0.0', ca }, said = () => {}, blocker = null) {
  let links = [], busy = 0, on = true, timer = null; const state = { server: '', ok: null, error: '', ms: 0, t: 0 }, conns = new Set();
  const note = o => { const was = `${state.ok} ${state.server} ${state.error}`; Object.assign(state, o, { t: Date.now() }); said(was !== `${state.ok} ${state.server} ${state.error}`); };
  const fresh = (f, p) => { links = servers.map(s => ({ link: createLink(s, { from: f, plain: p, ca }), rest: 0, trying: false, why: '' })); };
  async function use(l, q) { const t = Date.now(); try { const a = await l.link.ask(q); l.rest = 0; l.why = ''; l.ms = Date.now() - t; return a; } catch (e) { if (!(e instanceof Gone)) { l.rest = Date.now() + REST; l.why = e.message; } throw e; } }
  async function ask(q) {
    const mine = links; let last = null;
    for (const l of mine) if (l.rest && Date.now() >= l.rest && mine.some(x => !x.rest) && !l.trying) { l.trying = true; use(l, encode('example.com')).catch(() => {}).finally(() => { l.trying = false; }); } // is it back? Nobody waits for that
    for (const l of [...mine.filter(x => !x.rest), ...mine.filter(x => x.rest)]) {
      try { const a = await use(l, q); note({ ok: true, server: l.link.server, ms: l.ms, error: mine.filter(x => x.why).map(x => `${x.link.server}: ${x.why}`)[0] || '' }); return a; } catch (e) { if (e instanceof Gone || links !== mine) throw new Gone(); last = e; }
    }
        note({ ok: false, server: servers[0], error: mine.map(x => `${x.link.server}: ${x.why}`)[0], ms: 0 }); throw last;
  }
  const local = (q, w) => /(^|\.)resolver\.arpa$/.test(w.name) ? reply(q, w.end, 0) : null; // "does this server offer encryption?" The far server would answer for itself, and the device would then ask it directly
  const stops = (who, name, why) => { if (why) blocker.note(who, name, why); return !!why; }; let filter = block && blocker;
  async function serve(q, who, send, udp) {
    const w = question(q); if (!w || busy >= MANY) return; busy++; const mine = links; let a;
    try { a = local(q, w) || (filter && stops(who, w.name, blocker.asked(w.name)) ? reply(q, w.end, 3) : await ask(q)); if (filter && (a[3] & 15) === 0 && stops(who, w.name, blocker.answered(w.name, a))) a = reply(q, w.end, 3); } catch (e) { if (e instanceof Gone || links !== mine) return; a = reply(q, w.end, 2); } finally { busy--; }
    if (on && links === mine) send(udp && a.length > room(q, w.end) ? reply(q, w.end, a[3] & 15, true) : a);
  }
  const bare = x => String(x || '').replace(/^::ffff:/, '');
  const udp = dgram.createSocket('udp4'), tcp = net.createServer(c => {
    if (conns.size >= 256) return c.destroy(); conns.add(c); c.on('close', () => conns.delete(c)); c.on('error', () => {}); c.setTimeout(15000, () => c.destroy());
    c.on('data', framed(q => void serve(Buffer.from(q), bare(c.remoteAddress), a => { if (!c.destroyed) c.write(frame(a)); }, false)));
  });
  udp.on('message', (q, who) => void serve(q, who.address, a => udp.send(a, who.port, who.address, () => {}), true));
  // Connects ahead, so the first lookup is quick and a server that doesn't work is noticed. While none does, it keeps trying.
  const probe = () => { clearTimeout(timer); const mine = links; ask(encode('example.com')).catch(() => {}).finally(() => { if (on && links === mine && state.ok === false) { timer = setTimeout(probe, REST); timer.unref(); } }); };
  fresh(from, plain); const ready = Promise.all([new Promise((ok, no) => udp.once('error', no).bind(port, host, ok)), new Promise((ok, no) => tcp.once('error', no).listen(port, host, ok))]).then(() => { udp.on('error', e => console.error(e.message)); tcp.on('error', e => console.error(e.message)); });
  return {
    ready, state, probe, ask,
    move(f, p) { const old = links; fresh(f, p); for (const l of old) l.link.close(); for (const c of conns) c.destroy(); Object.assign(state, { ok: null, error: '', server: '' }); probe(); }, // another tunnel: what was asked through the last one is forgotten
    close() { on = false; clearTimeout(timer); for (const l of links) l.link.close(); for (const c of conns) c.destroy(); try { udp.close(); } catch { /* never opened */ } tcp.close(); },
  };
}

// Tries one server, for the settings page: does it answer, and how fast?
async function tryServer(server, how) {
  const l = createLink(server, how); try { await l.ask(encode('example.com')); const t = Date.now(), a = await l.ask(encode('example.com')); if ((a[3] & 15) !== 0) throw new Error('It refused the lookup'); return { ms: Date.now() - t }; } finally { l.close(); }
}

// file: { ways: [{ port, servers, from, plain, epoch, block }], main, block }, from the controller. Gone: no lookups. main: the port whose way the lists
// are downloaded through. block: see createBlocker().
function runner(file, stateFile, { dir = path.dirname(stateFile), ca, every } = {}) {
  const ways = new Map(); let last = null, dirty = true, wrote = 0, on = true, main = null;
  const find = async name => { const w = ways.get(main); return w ? addresses(await w.ask(encode(name))).find(net.isIPv4) : ''; };
  const blocker = createBlocker(dir, { find, ca, every, from: () => { const w = ways.get(main); return w ? w.conf.from : null; }, said: () => { dirty = true; } });
  const check = async () => {
    let text = ''; try { text = fs.readFileSync(file, 'utf8'); } catch { /* off */ }
    if (text !== last) {
      const conf = text ? JSON.parse(text) : { ways: [] }, want = conf.ways; last = text; main = conf.main || null; if (text) await blocker.set(conf.block || null); // filled before anyone is let in
      for (const [port, w] of ways) { const n = want.find(x => x.port === port); if (!n || n.servers.join() !== w.conf.servers.join() || !!n.block !== !!w.conf.block) { w.close(); ways.delete(port); } }
      for (const n of want) {
        const w = ways.get(n.port); if (w) { if (JSON.stringify(n) !== JSON.stringify(w.conf)) { w.conf = n; w.move(n.from, n.plain); } continue; }
        const made = createWay({ ...n, ca }, changed => { dirty ||= changed; }, blocker); made.conf = n; ways.set(n.port, made);
        try { await made.ready; made.probe(); } catch (e) { console.error(`Port ${n.port}: ${e.message}`); made.close(); ways.delete(n.port); last = null; }
      }
      dirty = true;
    }
    if (dirty && Date.now() - wrote > 900 || Date.now() - wrote > 10000) { dirty = false; wrote = Date.now(); fs.writeFileSync(stateFile + '.tmp', JSON.stringify({ ways: Object.fromEntries([...ways].map(([p, w]) => [p, w.state])), block: blocker.view() }), { mode: 0o640 }); fs.renameSync(stateFile + '.tmp', stateFile); }
  };
  (async () => { while (on) { await check().catch(e => console.error(e.message)); await new Promise(r => setTimeout(r, 200)); } })();
  return () => { on = false; blocker.stop(); for (const w of ways.values()) w.close(); ways.clear(); quicStop(); };
}
module.exports = { question, reply, room, encode, createLink, createWay, tryServer, runner, quicStop };
if (require.main === module) { require('./say')('dns'); const stop = runner(process.env.DNS_CONFIG || '/run/vpngw/dns.json', process.env.DNS_STATE || '/run/vpngw-dns/state.json', { dir: process.env.DNS_LISTS || '/var/lib/vpngw-dns' }); process.on('SIGTERM', () => { stop(); process.exit(0); }); }
