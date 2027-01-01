'use strict';
// SOCKS5 proxy (TCP CONNECT). Runs as its own user; the firewall only lets that user out through vpn0.
const path = require('path'), net = require('net'), fs = require('fs'), dns = require('dns'), crypto = require('crypto');
const { isPublic } = require('./lib'), { createRing } = require('./names');

function createSocks(cfg, opts = {}) {
  const allowed = opts.allowed || isPublic, clients = new Map(), MAX = 1024;
  let open = 0;
  const resolver = new dns.Resolver({ timeout: 4000, tries: 2 });
  if (cfg.dns) resolver.setServers([cfg.dns]);
  // A client that is bound to a group or a VPN has "via": its lookups and connections leave from the address of that tunnel. A blank one means it has none.
  const others = new Map(), resolverOf = v => { if (!v) return resolver; const k = `${v.from} ${v.dns}`; let r = others.get(k); if (!r) { r = new dns.Resolver({ timeout: 4000, tries: 2 }); r.setServers([v.dns]); r.setLocalAddress(v.from); if (others.size > 200) others.clear(); others.set(k, r); } return r; };
  const lookup = opts.lookup || ((h, v) => new Promise((ok, no) => resolverOf(v).resolve4(h, (e, a) => e ? no(e) : ok(a[0]))));
  // users: [{user, salt, hash, ip?}]. A login with an ip only works from that address.
  let users = cfg.users || []; const live = new Set();
  const needAuth = () => !cfg.open; // open is only for tests
  const check = (name, pass, ip) => {
    const u = users.find(x => x.user === name && (!x.ip || x.ip === ip)), h = hashLogin(pass, u ? u.salt : 'none');
    return crypto.timingSafeEqual(Buffer.from(h), Buffer.from(u ? u.hash : '0'.repeat(64))) ? u : null;
  };
  const server = net.createServer({ noDelay: true }, sock => {
    if (open >= MAX) return sock.destroy();
    const ip = (sock.remoteAddress || '').replace(/^::ffff:/, '');
    let c = null, who = null; open++;
    const count = user => { const k = ip + '|' + user; c = clients.get(k) || { ip, user, active: 0, total: 0, up: 0, down: 0, last: 0 }; clients.set(k, c); c.active++; c.total++; c.last = Date.now(); };
    let out = null, buf = Buffer.alloc(0), stage = needAuth() ? 'hello-auth' : 'hello', busy = false;
    sock.setTimeout(15000, () => sock.destroy());
    const me = { sock, get who() { return who; } }; live.add(me);
    sock.on('close', () => { open--; live.delete(me); if (c) { c.active--; c.last = Date.now(); } if (out) out.destroy(); });
    sock.on('error', () => {});
    const fail = code => sock.end(Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0]));
    const onData = d => { buf = Buffer.concat([buf, d]); if (buf.length > 1024 && stage !== 'open') return sock.destroy(); step(); };
    sock.on('data', onData);
    function step() {
      if (busy) return;
      if (stage.startsWith('hello')) {
        if (buf.length < 2 || buf.length < 2 + buf[1]) return;
        if (buf[0] !== 5) return sock.destroy();
        const want = stage === 'hello-auth' ? 2 : 0, ok = buf.subarray(2, 2 + buf[1]).includes(want);
        buf = buf.subarray(2 + buf[1]);
        if (!ok) return sock.end(Buffer.from([5, 0xff]));
        sock.write(Buffer.from([5, want])); if (!want) count(''); stage = want ? 'auth' : 'request'; return step();
      }
      if (stage === 'auth') {
        if (buf.length < 2 || buf.length < 3 + buf[1] || buf.length < 3 + buf[1] + buf[2 + buf[1]]) return;
        const ul = buf[1], pl = buf[2 + ul], u = buf.toString('utf8', 2, 2 + ul), p = buf.toString('utf8', 3 + ul, 3 + ul + pl);
        buf = buf.subarray(3 + ul + pl);
        who = check(u, p, ip);
        if (!who) return sock.end(Buffer.from([1, 1]));
        count(u); sock.write(Buffer.from([1, 0])); stage = 'request'; return step();
      }
      if (stage !== 'request' || buf.length < 5) return;
      const type = buf[3], len = type === 1 ? 4 : type === 3 ? 1 + buf[4] : type === 4 ? 16 : 0;
      if (buf[0] !== 5 || !len) return fail(8);
      if (buf.length < 6 + len) return;
      if (buf[1] !== 1) return fail(7);
      if (type === 4) return fail(8);
      const host = type === 1 ? [...buf.subarray(4, 8)].join('.') : buf.toString('latin1', 5, 5 + buf[4]);
      const port = buf.readUInt16BE(4 + len); buf = buf.subarray(6 + len); busy = true;
      const via = who && who.via; if (via && !via.from) return fail(1);
      (net.isIPv4(host) ? Promise.resolve(host) : lookup(host, via)).then(addr => {
        if (sock.destroyed) return;
        if (!allowed(addr)) return fail(2);
        if (who && opts.seen && !net.isIPv4(host)) opts.seen(ip, who.user, host);
        if (who && !users.includes(who) && !users.some(u => sameUser(u, who))) return sock.destroy(); // changed during the lookup
        out = net.connect({ host: addr, port, family: 4, ...(via ? { localAddress: via.from } : {}) });
        out.setTimeout(20000, () => { out.destroy(); if (stage !== 'open') fail(4); });
        out.on('error', () => { stage === 'open' ? sock.destroy() : fail(5); });
        out.on('close', () => { if (stage === 'open') sock.destroy(); });
        out.on('connect', () => {
          if (sock.destroyed) return out.destroy();
          stage = 'open'; out.setTimeout(0); sock.setTimeout(0); out.setKeepAlive(true, 60000); sock.setKeepAlive(true, 60000);
          sock.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0])); sock.off('data', onData);
          sock.on('data', d => { c.up += d.length; c.last = Date.now(); });
          out.on('data', d => { c.down += d.length; c.last = Date.now(); });
          if (buf.length) { c.up += buf.length; out.write(buf); }
          sock.pipe(out); out.pipe(sock);
        });
      }).catch(() => fail(4));
    }
  });
  const sameUser = (u, w) => u.user === w.user && u.hash === w.hash && u.ip === w.ip && JSON.stringify(u.via) === JSON.stringify(w.via);
  // Swaps the login list. Connections whose login was removed or changed are closed; the rest carry on.
  server.setUsers = list => {
    users = list; const must = needAuth();
    for (const m of live) if (m.who ? !users.some(u => sameUser(u, m.who)) : must) m.sock.destroy();
  };
  server.stats = () => {
    for (const [k, c] of clients) if (!c.active && Date.now() - c.last > 24 * 3600e3) clients.delete(k);
    return [...clients.values()];
  };
  return server;
}
const hashLogin = (pass, salt) => crypto.createHmac('sha256', salt).update(pass).digest('hex');
module.exports = { createSocks, hashLogin };

function runner(file, statsFile, namesFile = path.join(path.dirname(statsFile), 'names.json')) {
  const names = createRing(namesFile); let counting = false; // hostnames, for the statistics
  let last = '', srv = null, socks = new Set();
  const stop = () => new Promise(r => { for (const s of socks) s.destroy(); socks = new Set(); if (!srv) return r(); srv.close(() => r()); srv = null; });
  const check = async () => {
    let text = ''; try { text = fs.readFileSync(file, 'utf8'); } catch { /* proxy off */ }
    if (text !== last) {
      const cfg = text ? JSON.parse(text) : null, key = c => c && JSON.stringify({ ...c, users: 0, names: 0 }); counting = !!(cfg && cfg.names); if (!counting) names.clear();
      if (srv && cfg && key(cfg) === key(last && JSON.parse(last))) { last = text; srv.setUsers(cfg.users); }
      else { last = text; await stop(); if (cfg) {
        srv = createSocks(cfg, { seen: (...a) => { if (counting) names.add(...a); } });
        srv.on('connection', s => { socks.add(s); s.on('close', () => socks.delete(s)); });
        srv.on('error', e => { console.error(e.message); last = ''; srv = null; });
        srv.listen(cfg.port, cfg.host || '0.0.0.0', () => console.log(`SOCKS5 listening on ${cfg.port}`));
      } }
    }
    names.flush();
    try { fs.writeFileSync(statsFile + '.tmp', JSON.stringify(srv ? srv.stats() : [])); fs.renameSync(statsFile + '.tmp', statsFile); } catch (e) { console.error(e.message); }
  };
  let on = true; (async () => { while (on) { await check().catch(e => console.error(e.message)); await new Promise(r => setTimeout(r, 1000)); } })();
  return () => { on = false; return stop(); };
}
module.exports.runner = runner;
if (require.main === module) runner(process.env.SOCKS_CONFIG || '/run/vpngw/socks.json', process.env.SOCKS_STATS || '/run/vpngw-socks/stats.json');
