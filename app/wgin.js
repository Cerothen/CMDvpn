'use strict';
// Devices that connect to the gateway with WireGuard, at home or from outside. They come in through a device of their own (wgin0, see WG in lib.js),
// are clients like any other, and leave through the same VPNs. What they may reach is up to the firewall. This makes the keys, the file a
// device needs and the tunnel, and knows nothing else about the gateway.
const crypto = require('crypto'), { WG, isPublic, hostOk, portOk } = require('./lib'), net = require('net');
const PORT = 51820, KEY = /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/, MTU = 1280; // 1280 fits through mobile networks and a second tunnel
const b64 = s => Buffer.from(s, 'base64url').toString('base64');
function newKeys() { const { d, x } = crypto.generateKeyPairSync('x25519').privateKey.export({ format: 'jwk' }); return { key: b64(d), pub: b64(x) }; }
function pubOf(key) { // the public half of a private key
  const der = Buffer.concat([Buffer.from('302e020100300506032b656e04220420', 'hex'), Buffer.from(key, 'base64')]);
  return b64(crypto.createPublicKey(crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' })).export({ format: 'jwk' }).x);
}
// The first address that no client has. WG.net holds 253 devices, and there can be 250 clients.
function freeIp(clients) { const used = new Set(clients.map(c => c.wg && c.wg.ip)), base = WG.net.replace(/\d+\/\d+$/, ''); for (let i = 2; i < 255; i++) if (!used.has(base + i)) return base + i; throw new Error('Too many devices use WireGuard'); }

// What the settings say. host: what devices outside the home connect to, or blank for the address the gateway knows.
const START = { enabled: false, port: PORT, away: false, host: '' };
function check(b, bad) {
  const port = Number(b.port), host = typeof b.host === 'string' ? b.host.trim() : '';
  if (!portOk(b.port) || port < 1024) throw bad('wgPort', 'Choose a WireGuard port from 1024 to 65535');
  if (host && !(net.isIPv4(host) ? isPublic(host) : hostOk(host))) throw bad('wgHost', 'Enter your public IPv4 address or a hostname such as home.example.com');
  return { enabled: b.enabled === true, port, away: b.away === true, host };
}
// What is saved with a client, in an import or a backup. others: the clients before it.
function checkPeer(w, others) {
  if (w === undefined || w === null) return {};
  if (typeof w !== 'object' || !KEY.test(w.pub)) throw new Error('Its WireGuard key is not valid');
  const last = net.isIPv4(w.ip) && w.ip.startsWith(WG.net.replace(/\d+\/\d+$/, '')) ? Number(w.ip.split('.')[3]) : 0;
  if (last < 2 || last > 254 || others.some(c => c.wg && (c.wg.ip === w.ip || c.wg.pub === w.pub))) throw new Error('Its WireGuard address is not valid');
  return { wg: { ip: w.ip, pub: w.pub, made: Number.isInteger(w.made) ? w.made : 0 } };
}

// The file for a device. All of its traffic goes in, IPv6 too: the gateway drops that, so nothing goes around the tunnel.
const deviceConf = ({ key, ip, server, host, port }) => ['[Interface]', `PrivateKey = ${key}`, `Address = ${ip}/32`, `DNS = ${WG.ip}`, `MTU = ${MTU}`, '', '[Peer]', `PublicKey = ${server}`,
  'AllowedIPs = 0.0.0.0/0, ::/0', `Endpoint = ${host}:${port}`, 'PersistentKeepalive = 25', ''].join('\n');
// The gateway's side. A device can only use its own address, and the gateway never writes first: it has no Endpoint for anyone.
const serverConf = ({ key, port }, peers) => ['[Interface]', `PrivateKey = ${key}`, `ListenPort = ${port}`, `FwMark = ${WG.mark}`, ...peers.flatMap(p => ['[Peer]', `PublicKey = ${p.pub}`, `AllowedIPs = ${p.ip}/32`]), ''].join('\n');
// "wg show wgin0 latest-handshakes": when each key last proved itself, in milliseconds.
const handshakes = text => new Map(text.split('\n').map(l => l.split('\t')).filter(l => l.length === 2 && Number(l[1])).map(([pub, t]) => [pub, Number(t) * 1000]));

// Keeps the tunnel as the settings want it. x: run, quiet, put (writes a file), rm, iface (is there such a device), log, file, opened (after it was made).
function createEntrance(x) {
  let now = '', error = '', seen = new Map(), askedAt = 0;
  async function build(conf) {
    if (!x.iface(WG.dev)) { await x.run('ip', ['link', 'add', WG.dev, 'type', 'wireguard']); now = ''; }
    x.put(x.file, conf); try { await x.run('wg', ['syncconf', WG.dev, x.file]); } finally { x.rm(x.file); } // leaves the connections of the others alone
    await x.run('ip', ['-4', 'addr', 'replace', `${WG.ip}/24`, 'dev', WG.dev]); await x.run('ip', ['link', 'set', WG.dev, 'mtu', String(MTU), 'up']); await x.opened();
  }
  return {
    // wg: the settings with the key. peers: [{ ip, pub }], the devices that have access now. Never throws: without it, everything else still works.
    async set(wg, peers) {
      const conf = wg.enabled && wg.key ? serverConf(wg, peers) : '';
      if (conf === now && x.iface(WG.dev) === !!conf) return;
      try {
        if (conf) await build(conf); else { if (x.iface(WG.dev)) await x.run('ip', ['link', 'del', WG.dev]); seen = new Map(); }
        now = conf; error = '';
      } catch (e) { if (error !== e.message) x.log(`Devices can't connect with WireGuard: ${e.message}`); error = e.message; now = 'failed'; }
    },
    async look() { if (!now || now === 'failed' || Date.now() - askedAt < 5000) return; askedAt = Date.now(); seen = handshakes(await x.quiet('wg', ['show', WG.dev, 'latest-handshakes'])); },
    last: pub => seen.get(pub) || 0, error: () => error,
  };
}
module.exports = { isKey: k => KEY.test(k), START, PORT, newKeys, pubOf, freeIp, check, checkPeer, deviceConf, serverConf, handshakes, createEntrance };
