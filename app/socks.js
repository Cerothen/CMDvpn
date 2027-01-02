'use strict';
// The proxies: SOCKS5 (TCP CONNECT) and, in http.js, HTTP. Each has a port of its own. Runs as its own user; the firewall only lets that user out through vpn0.
const path = require('path'), net = require('net'), fs = require('fs'), dns = require('dns'), crypto = require('crypto');
const { isPublic } = require('./lib'), { createRing } = require('./names'), { pick, siteOf } = require('./groups'), { createHttp } = require('./http');

// What both proxies share: who is signed in, how much they use, and the only way out.
function createCore(cfg, opts = {}) {
  const allowed = opts.allowed || isPublic, clients = new Map(), MAX = 1024;
  const resolver = new dns.Resolver({ timeout: 4000, tries: 2 });
  if (cfg.dns) resolver.setServers([cfg.dns]);
  // A client that is bound to a group or a VPN has "via": its lookups and connections leave from the address of that tunnel. A blank one means it has none.
  // With "pool" in it, { pool: [{ id, w, from, dns }], sites }, each connection goes one of those ways: with sites, always the same for the same website.
  // One with only "dns" goes the same way as everyone, but looks names up there. The DNS service on this machine (127.0.0.1) is asked without an address of a tunnel: each of its ports belongs to one.
  const others = new Map(), resolverOf = w => { const v = w && (w.via || (w.dns ? { from: '', dns: w.dns } : null)); if (!v) return resolver; const k = `${v.from} ${v.dns}`; let r = others.get(k); if (!r) { r = new dns.Resolver({ timeout: 4000, tries: 2 }); r.setServers([v.dns]); if (v.from && !v.dns.startsWith('127.')) r.setLocalAddress(v.from); if (others.size > 200) others.clear(); others.set(k, r); } return r; };
  const lookup = opts.lookup || ((h, w) => new Promise((ok, no) => resolverOf(w).resolve4(h, (e, a) => e ? no(e) : ok(a[0]))));
  // users: [{user, salt, hash, ip?, via?, dns?, socks?, http?}]. A login with an ip only works from that address, and not for a kind of proxy that is false.
  let users = cfg.users || []; const live = new Set(), fail = why => Object.assign(new Error(why), { why });
  const way = u => u.via && u.via.pool ? 'pool' : JSON.stringify(u.via), same = (a, b) => a.user === b.user && a.hash === b.hash && a.ip === b.ip && a.dns === b.dns && way(a) === way(b);
  // A connection through a pool goes on for as long as its own VPN is in there.
  const now = m => users.find(u => same(u, m.who) && u[m.kind] !== false && (!m.from || u.via.pool.some(x => x.from === m.from))), still = m => !!now(m);
  const choose = (me, host) => { const via = me.who && me.who.via; if (!via || !via.pool) return via; const x = pick(via.pool, via.sites ? `${me.who.user} ${siteOf(host)}` : crypto.randomUUID()); me.from = x ? x.from : ''; return x ? { from: x.from, dns: x.dns } : { from: '', dns: '' }; };
  const core = {
    needAuth: !cfg.open, // open is only for tests
    enter(sock, kind) { // a new connection from a device. Returns null if there are too many
      if (live.size >= MAX) { sock.destroy(); return null; }
      const me = { sock, kind, ip: (sock.remoteAddress || '').replace(/^::ffff:/, ''), who: null, c: null, out: null, from: '' }; live.add(me);
      sock.on('close', () => { live.delete(me); if (me.c) { me.c.active--; me.c.last = Date.now(); } if (me.out) me.out.destroy(); });
      sock.on('error', () => {}); return me;
    },
    login(me, name, pass) {
      const u = users.find(x => x.user === name && x[me.kind] !== false && (!x.ip || x.ip === me.ip)), h = hashLogin(pass, u ? u.salt : 'none');
      if (!crypto.timingSafeEqual(Buffer.from(h), Buffer.from(u ? u.hash : '0'.repeat(64))) || me.who && !same(me.who, u)) return false; // one login for each connection
      if (!me.who) { me.who = u; core.start(me, name); } me.who = u; return true;
    },
    start(me, user) { const k = me.ip + '|' + user, c = clients.get(k) || { ip: me.ip, user, active: 0, total: 0, up: 0, down: 0, last: 0 }; clients.set(k, c); c.active++; c.total++; c.last = Date.now(); me.c = c; },
    count(me, up, down) { me.c.up += up; me.c.down += down; me.c.last = Date.now(); },
    // Connects to the internet for someone who is signed in. Fails with why: none (it has no VPN now), dns, private or connect.
    async open(me, host, port) {
      const via = choose(me, host); if (via && !via.from) throw fail('none');
      let addr = host; if (!net.isIPv4(host)) try { addr = await lookup(host, me.who && me.who.via ? { ...me.who, via } : me.who); } catch { throw fail('dns'); }
      if (me.who && !still(me)) me.sock.destroy(); // changed during the lookup
      if (me.sock.destroyed) throw fail('connect'); if (!allowed(addr)) throw fail('private');
      if (me.who && opts.seen && addr !== host) opts.seen(me.ip, me.who.user, host);
      return new Promise((ok, no) => {
        const out = net.connect({ host: addr, port, family: 4, ...(via ? { localAddress: via.from } : {}) }), gone = () => out.destroy(); me.sock.once('close', gone);
        out.setTimeout(20000, () => out.destroy()); out.on('error', () => {}); out.on('close', () => { me.sock.off('close', gone); no(fail('connect')); });
        out.on('connect', () => { out.setTimeout(0); out.setKeepAlive(true, 60000); me.sock.setKeepAlive(true, 60000); ok(out); });
      });
    },
    // Ties both ends together. head: what the device sent already.
    join(me, out, head) {
      const { sock } = me; me.out = out; out.on('close', () => sock.destroy()); if (out.destroyed) return sock.destroy();
      sock.on('data', d => core.count(me, d.length, 0)); out.on('data', d => core.count(me, 0, d.length));
      if (head.length) { core.count(me, head.length, 0); out.write(head); }
      sock.pipe(out); out.pipe(sock);
    },
    // Swaps the login list. Connections whose login was removed or changed are closed; the rest carry on.
    setUsers(list) { users = list; for (const m of live) { const u = m.who && now(m); if (u) m.who = u; else if (m.who || core.needAuth) m.sock.destroy(); } },
    stats() { for (const [k, c] of clients) if (!c.active && Date.now() - c.last > 24 * 3600e3) clients.delete(k); return [...clients.values()]; },
  };
  return core;
}
function createSocks(cfg, opts = {}, core = createCore(cfg, opts)) {
  const server = net.createServer({ noDelay: true }, sock => {
    const me = core.enter(sock, 'socks'); if (!me) return;
    let buf = Buffer.alloc(0), stage = core.needAuth ? 'hello-auth' : 'hello', busy = false;
    sock.setTimeout(15000, () => sock.destroy());
    const fail = code => sock.end(Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0]));
    const onData = d => { buf = Buffer.concat([buf, d]); if (buf.length > 1024) return sock.destroy(); step(); };
    sock.on('data', onData);
    function step() {
      if (busy) return;
      if (stage.startsWith('hello')) {
        if (buf.length < 2 || buf.length < 2 + buf[1]) return;
        if (buf[0] !== 5) return sock.destroy();
        const want = stage === 'hello-auth' ? 2 : 0, ok = buf.subarray(2, 2 + buf[1]).includes(want);
        buf = buf.subarray(2 + buf[1]);
        if (!ok) return sock.end(Buffer.from([5, 0xff]));
        sock.write(Buffer.from([5, want])); if (!want) core.start(me, ''); stage = want ? 'auth' : 'request'; return step();
      }
      if (stage === 'auth') {
        if (buf.length < 2 || buf.length < 3 + buf[1] || buf.length < 3 + buf[1] + buf[2 + buf[1]]) return;
        const ul = buf[1], pl = buf[2 + ul], u = buf.toString('utf8', 2, 2 + ul), p = buf.toString('utf8', 3 + ul, 3 + ul + pl);
        buf = buf.subarray(3 + ul + pl);
        if (!core.login(me, u, p)) return sock.end(Buffer.from([1, 1]));
        sock.write(Buffer.from([1, 0])); stage = 'request'; return step();
      }
      if (buf.length < 5) return;
      const type = buf[3], len = type === 1 ? 4 : type === 3 ? 1 + buf[4] : type === 4 ? 16 : 0;
      if (buf[0] !== 5 || !len) return fail(8);
      if (buf.length < 6 + len) return;
      if (buf[1] !== 1) return fail(7);
      if (type === 4) return fail(8);
      const host = type === 1 ? [...buf.subarray(4, 8)].join('.') : buf.toString('latin1', 5, 5 + buf[4]);
      const port = buf.readUInt16BE(4 + len); buf = buf.subarray(6 + len); busy = true; sock.setTimeout(30000);
      core.open(me, host, port).then(out => {
        if (sock.destroyed) return out.destroy();
        sock.setTimeout(0); sock.off('data', onData); sock.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0])); core.join(me, out, buf);
      }, e => fail({ none: 1, private: 2, connect: 5 }[e.why] || 4));
    }
  });
  server.setUsers = core.setUsers; server.stats = core.stats; return server;
}
const hashLogin = (pass, salt) => crypto.createHmac('sha256', salt).update(pass).digest('hex');
module.exports = { createCore, createSocks, hashLogin };

// The settings file: { port, http: { port, pac }, dns, users, names, epoch }. A port that is 0 or missing switches that proxy off.
function runner(file, statsFile, namesFile = path.join(path.dirname(statsFile), 'names.json')) {
  const names = createRing(namesFile); let counting = false; // hostnames, for the statistics
  let last = '', core = null, web = null, servers = [], socks = new Set();
  const stop = async () => { const all = servers; servers = []; core = web = null; const shut = all.map(s => new Promise(r => s.close(() => r()))); for (const s of socks) s.destroy(); socks = new Set(); await Promise.all(shut); };
  const open = (srv, port, host, what) => {
    servers.push(srv);
    srv.on('connection', s => { socks.add(s); s.on('close', () => socks.delete(s)); });
    const listen = () => { if (servers.includes(srv)) srv.listen(port, host || '0.0.0.0'); };
    srv.on('listening', () => console.log(`${what} listening on ${port}`)); srv.on('error', e => { console.error(e.message); setTimeout(listen, 2000).unref(); }); listen(); // the other proxy carries on
  };
  const check = async () => {
    let text = ''; try { text = fs.readFileSync(file, 'utf8'); } catch { /* proxies off */ }
    if (text !== last) {
      const cfg = text ? JSON.parse(text) : null, key = c => c && JSON.stringify({ ...c, users: 0, names: 0, http: c.http && c.http.port }); counting = !!(cfg && cfg.names); if (!counting) names.clear();
      if (core && cfg && key(cfg) === key(last && JSON.parse(last))) { last = text; core.setUsers(cfg.users); }
      else { last = text; await stop(); if (cfg) {
        core = createCore(cfg, { seen: (...a) => { if (counting) names.add(...a); } });
        if (cfg.port) open(createSocks(cfg, {}, core), cfg.port, cfg.host, 'SOCKS5');
        if (cfg.http && cfg.http.port) open(web = createHttp(core), cfg.http.port, cfg.host, 'HTTP proxy');
      } }
      if (web) web.setPac(cfg.http.pac);
    }
    names.flush();
    try { fs.writeFileSync(statsFile + '.tmp', JSON.stringify(core ? core.stats() : [])); fs.renameSync(statsFile + '.tmp', statsFile); } catch (e) { console.error(e.message); }
  };
  let on = true; (async () => { while (on) { await check().catch(e => console.error(e.message)); await new Promise(r => setTimeout(r, 1000)); } })();
  return () => { on = false; return stop(); };
}
module.exports.runner = runner;
if (require.main === module) { require('./say')('socks'); runner(process.env.SOCKS_CONFIG || '/run/vpngw/socks.json', process.env.SOCKS_STATS || '/run/vpngw-socks/stats.json'); }
