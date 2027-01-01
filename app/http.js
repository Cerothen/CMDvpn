'use strict';
// The HTTP proxy. Shares logins, limits and the way out with the SOCKS5 proxy, see socks.js.
// It carries any TCP connection by CONNECT, which is what https uses, and plain http requests.
const http = require('http'), { pacFile } = require('./pac');
// These belong to the connection between two machines, so they aren't passed on. Nothing is added that tells a website about the proxy.
const HOP = new Set(['connection', 'proxy-connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'expect']);
const HOST = /^[a-z0-9_]([a-z0-9._-]{0,251}[a-z0-9_])?\.?$/i;
const STATUS = { none: 503, private: 403, dns: 502, connect: 502 };
const TEXT = { 400: 'This is an HTTP proxy. Enter its address in the proxy settings of an app or device', 403: 'The proxy only connects to addresses on the internet', 404: 'Nothing is here', 407: 'Enter the proxy username and password of a client', 502: 'The proxy could not reach that address through the VPN', 503: 'None of the VPNs of this client is available now' };
const ASK = ['Proxy-Authenticate', 'Basic realm="CMDvpn proxy", charset="UTF-8"'];

function passOn(raw) { // pairs of name and value, without what belongs to this connection only
  const named = new Set(HOP), out = [];
  for (let i = 0; i < raw.length; i += 2) if (/^(proxy-)?connection$/i.test(raw[i])) for (const n of raw[i + 1].split(',')) named.add(n.trim().toLowerCase());
  for (const n of ['host', 'content-length']) named.delete(n); // naming these there would change what the message means
  for (let i = 0; i < raw.length; i += 2) if (!named.has(raw[i].toLowerCase())) out.push(raw[i], raw[i + 1]);
  return out;
}
// core: enter(sock) keeps track of a connection, login(me, user, pass) signs it in, open(me, host, port) connects through the VPN.
function createHttp(core) {
  const socks = new WeakMap(); let pac = null;
  const signIn = (me, req) => {
    const m = /^basic +([a-z0-9+/=]+)$/i.exec(req.headers['proxy-authorization'] || ''), s = m ? Buffer.from(m[1], 'base64').toString() : '', i = s.indexOf(':');
    return i > 0 && core.login(me, s.slice(0, i), s.slice(i + 1));
  };
  const page = (res, code, head = []) => { if (res.headersSent) return res.destroy(); const b = `${TEXT[code]}\n`; res.writeHead(code, ['Content-Type', 'text/plain', 'Content-Length', String(b.length), ...head]); res.end(b); };
  function plain(req, res) {
    const me = socks.get(req.socket); res.sendDate = false; res.on('error', () => {}); if (!me) return res.destroy();
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(req.url)) {
      if (!['/proxy.pac', '/wpad.dat'].includes(req.url.split('?')[0])) return page(res, 400);
      if (!pac || !['GET', 'HEAD'].includes(req.method)) return page(res, 404);
      const text = pacFile(pac, `${req.socket.localAddress.replace(/^::ffff:/, '')}:${req.socket.localPort}`); // the address it was asked at works for this device
      res.writeHead(200, { 'Content-Type': 'application/x-ns-proxy-autoconfig', 'Content-Length': Buffer.byteLength(text), 'Cache-Control': 'no-cache' }); return res.end(text);
    }
    if (!signIn(me, req)) return page(res, 407, ASK);
    let u; try { u = new URL(req.url); } catch { return page(res, 400); }
    if (u.protocol !== 'http:' || !HOST.test(u.hostname)) return page(res, 400);
    core.open(me, u.hostname, Number(u.port || 80)).then(out => {
      if (res.destroyed) return out.destroy();
      const path = req.url.replace(/^[^:]+:\/\/[^/?#]*/, '').replace(/#.*$/, ''), head = passOn(req.rawHeaders), h = [];
      for (let i = 0; i < head.length; i += 2) if (head[i].toLowerCase() !== 'host') h.push(head[i], head[i + 1]);
      const chunked = 'transfer-encoding' in req.headers, body = chunked || Number(req.headers['content-length']) > 0;
      if (chunked) h.push('Transfer-Encoding', 'chunked'); else if (!('content-length' in req.headers) && !['GET', 'HEAD', 'DELETE', 'OPTIONS', 'TRACE'].includes(req.method)) h.push('Content-Length', '0');
      let up = 0, down = 0; const count = () => { core.count(me, out.bytesWritten - up, out.bytesRead - down); up = out.bytesWritten; down = out.bytesRead; };
      const ask = http.request({ createConnection: () => out, method: req.method, path: path.startsWith('/') ? path : `/${path}`, headers: ['Host', u.host, ...h, 'Connection', 'close'] });
      out.on('close', () => { count(); ask.destroy(); }); res.on('close', () => out.destroy());
      ask.on('error', () => page(res, 502));
      ask.on('response', r => {
        r.on('data', count); r.on('error', () => res.destroy()); r.on('aborted', () => res.destroy());
        try { res.writeHead(r.statusCode, r.statusMessage, passOn(r.rawHeaders)); } catch { return res.destroy(); }
        r.pipe(res);
      });
      res.on('finish', () => { if (!req.complete) { req.unpipe(ask); req.resume(); } }); // the answer came before all of the question did
      if (body) { req.on('data', count); req.pipe(ask); } else ask.end();
    }, e => page(res, STATUS[e.why] || 502));
  }
  const server = http.createServer({ noDelay: true, keepAliveTimeout: 60000, headersTimeout: 15000, requestTimeout: 0, maxHeaderSize: 65536 }, plain);
  server.on('connection', sock => { const me = core.enter(sock, 'http'); if (me) socks.set(sock, me); });
  server.on('clientError', (e, sock) => sock.destroy());
  server.on('connect', (req, sock, head) => {
    const me = socks.get(sock); if (!me) return sock.destroy(); sock.allowHalfOpen = false; sock.setTimeout(30000, () => sock.destroy());
    const say = (code, more = []) => { const b = `${TEXT[code]}\n`, h = [`HTTP/1.1 ${code} ${http.STATUS_CODES[code]}`, 'Content-Type: text/plain', `Content-Length: ${b.length}`, 'Connection: close', ...more]; sock.end(`${h.join('\r\n')}\r\n\r\n${b}`); };
    if (!signIn(me, req)) return say(407, [ASK.join(': ')]);
    const m = /^([^:]+):(\d{1,5})$/.exec(req.url), port = m && Number(m[2]);
    if (!m || !HOST.test(m[1]) || port < 1 || port > 65535) return say(/^\[/.test(req.url) ? 403 : 400);
    core.open(me, m[1], port).then(out => { if (sock.destroyed) return out.destroy(); sock.setTimeout(0); sock.write('HTTP/1.1 200 Connection established\r\n\r\n'); core.join(me, out, head); }, e => say(STATUS[e.why] || 502));
  });
  server.setPac = x => { pac = x || null; };
  return server;
}
module.exports = { createHttp, passOn };
