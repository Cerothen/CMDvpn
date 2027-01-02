'use strict';
// Pure helpers: address checks, VPN config parsing, firewall generation. No side effects.
const net = require('net');

const toInt = ip => ip.split('.').reduce((n, o) => n * 256 + Number(o), 0);
function parseCidr(s) {
  const m = /^(\d+\.\d+\.\d+\.\d+)(?:\/(\d+))?$/.exec(String(s).trim());
  if (!m || !net.isIPv4(m[1])) return null;
  const bits = m[2] === undefined ? 32 : Number(m[2]);
  if (bits > 32) return null;
  const size = 2 ** (32 - bits), base = Math.floor(toInt(m[1]) / size) * size;
  const ip = [24, 16, 8, 0].map(b => Math.floor(base / 2 ** b) % 256).join('.');
  return { ip, bits, base, size, text: `${ip}/${bits}` };
}
const within = (a, b) => a.base >= b.base && a.base + a.size <= b.base + b.size;
const inNet = (ip, cidr) => net.isIPv4(ip) && within(parseCidr(ip), parseCidr(cidr));

const LAN_RANGES = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10'].map(parseCidr);
const NON_PUBLIC = [...LAN_RANGES, ...['0.0.0.0/8', '127.0.0.0/8', '169.254.0.0/16', '192.0.0.0/24',
  '198.18.0.0/15', '224.0.0.0/3'].map(parseCidr)];
const isPublic = ip => net.isIPv4(ip) && !NON_PUBLIC.some(r => within(parseCidr(ip), r));

// LAN networks bypass the VPN, so only private ranges are accepted.
function cleanLanNets(list) {
  const out = [];
  for (const s of list) {
    if (!String(s).trim()) continue;
    const c = parseCidr(s);
    if (!c || !LAN_RANGES.some(r => within(c, r))) throw new Error(`"${s}" is not a private network such as 192.168.1.0/24`);
    if (!out.some(o => within(c, o))) {
      for (let i = out.length - 1; i >= 0; i--) if (within(out[i], c)) out.splice(i, 1);
      out.push(c);
    }
  }
  return out.map(c => c.text);
}

const HOST = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,252})$/;
const hostOk = h => HOST.test(h) && h.includes('.') && /[A-Za-z]/.test(h.split('.').filter(Boolean).pop()); // a full name such as home.example.com, never an IP address
// An encrypted DNS server: tls://dns.example, https://dns.example/dns-query or quic://dns.example, each with a port if it isn't the usual one.
function secureDns(text) {
  const m = /^(tls|https|quic):\/\/([A-Za-z0-9.-]+)(?::(\d{1,5}))?(\/[\x21-\x7e]*)?$/.exec(String(text).trim().replace(/\{\?dns\}$/, '')); if (!m) return null;
  const [, kind, name, p, at = ''] = m, host = name.toLowerCase().replace(/\.$/, ''), port = Number(p || (kind === 'https' ? 443 : 853));
  if (!net.isIPv4(host) && !hostOk(host) || !portOk(port) || /[,#"'\\<>]/.test(at) || kind !== 'https' && at.length > 1 || at.length > 200) return null;
  const path = kind === 'https' ? at.length > 1 ? at : '/dns-query' : '';
  return { kind, host, port, path, text: `${kind}://${host}${port === (kind === 'https' ? 443 : 853) ? '' : `:${port}`}${path}` };
}
// Where lookups go. Blank is automatic. "vpn", for a client, is the VPN's own server whatever the setting for everyone is. Returns null if it is not valid.
function dnsPick(text) {
  const list = String(text).split(',').map(x => x.trim()).filter(Boolean); if (!list.length) return { kind: 'auto', servers: [], text: '' };
  if (list.length === 1 && (list[0] === 'vpn' || net.isIPv4(list[0]))) return { kind: list[0] === 'vpn' ? 'vpn' : 'plain', servers: list, text: list[0] };
  const all = list.map(secureDns); if (all.length > 3 || all.some(x => !x)) return null; const servers = [...new Set(all.map(x => x.text))]; return { kind: 'secure', servers, text: servers.join(', ') };
}
const portOk = p => /^\d+$/.test(String(p)) && Number(p) >= 1 && Number(p) <= 65535;

function parseWireguard(text) {
  let section = ''; const iface = {}, peers = [], warnings = [];
  for (let line of text.split(/\r?\n/)) {
    line = line.replace(/[#;].*$/, '').trim();
    if (!line) continue;
    const s = /^\[(\w+)\]$/.exec(line);
    if (s) { section = s[1].toLowerCase(); if (section === 'peer') peers.push({}); continue; }
    const i = line.indexOf('='); if (i < 0) continue;
    const k = line.slice(0, i).trim().toLowerCase(), v = line.slice(i + 1).trim();
    const target = section === 'interface' ? iface : section === 'peer' ? peers[peers.length - 1] : null;
    if (!target) continue;
    if (/^(pre|post)(up|down)$/.test(k)) { warnings.push(`Ignored "${k}": commands in VPN files are never run`); continue; }
    target[k] = target[k] ? `${target[k]},${v}` : v;
  }
  const KEY = /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/;
  if (!KEY.test(iface.privatekey || '')) throw new Error('WireGuard file has no valid PrivateKey');
  if (peers.length !== 1) throw new Error('WireGuard file must have exactly one [Peer]');
  const p = peers[0];
  if (!KEY.test(p.publickey || '')) throw new Error('WireGuard file has no valid PublicKey');
  if (p.presharedkey && !KEY.test(p.presharedkey)) throw new Error('PresharedKey is not valid');
  const e = /^([^:\[\]]+):(\d+)$/.exec(p.endpoint || '');
  if (!e || !HOST.test(e[1]) || !portOk(e[2])) throw new Error('Endpoint must be an IPv4 address or hostname with a port');
  const list = s => (s || '').split(',').map(x => x.trim()).filter(Boolean);
  const addresses = list(iface.address).map(a => parseCidr(a) && a).filter(Boolean);
  if (!addresses.length) throw new Error('WireGuard file has no IPv4 Address');
  if (!list(p.allowedips).includes('0.0.0.0/0')) warnings.push('AllowedIPs does not include 0.0.0.0/0; using it anyway so all traffic goes through the VPN');
  const mtu = Number(iface.mtu) >= 1280 && Number(iface.mtu) <= 1500 ? Number(iface.mtu) : 1420;
  return { type: 'wireguard', privateKey: iface.privatekey, publicKey: p.publickey, presharedKey: p.presharedkey,
    addresses, mtu, dns: list(iface.dns).filter(net.isIPv4), warnings,
    remotes: [{ host: e[1], port: Number(e[2]), proto: 'udp' }] };
}
const wgSetconf = (c, ip) => ['[Interface]', `PrivateKey = ${c.privateKey}`, '[Peer]', `PublicKey = ${c.publicKey}`,
  ...(c.presharedKey ? [`PresharedKey = ${c.presharedKey}`] : []), 'AllowedIPs = 0.0.0.0/0',
  `Endpoint = ${ip}:${c.remotes[0].port}`, 'PersistentKeepalive = 25', ''].join('\n');

// OpenVPN files can run commands and read files, so only known-safe directives pass.
const OVPN_OK = new Set(('client tls-client pull nobind persist-key persist-tun remote-random remote-cert-tls resolv-retry cipher ' +
  'data-ciphers data-ciphers-fallback ncp-ciphers auth comp-lzo compress allow-compression tun-mtu mssfix fragment sndbuf rcvbuf ' +
  'ping ping-restart keepalive reneg-sec tls-version-min tls-cipher tls-ciphersuites key-direction verify-x509-name fast-io ' +
  'explicit-exit-notify auth-nocache server-poll-timeout connect-retry hand-window float topology mute-replay-warnings').split(' '));
const OVPN_BLOCKS = new Set(['ca', 'cert', 'key', 'tls-auth', 'tls-crypt', 'tls-crypt-v2']);
const OVPN_QUIET = new Set(['dev', 'dev-type', 'verb', 'mute', 'proto', 'port', 'rport', 'auth-user-pass', 'redirect-gateway',
  'script-security', 'route-method', 'route-delay', 'block-outside-dns', 'user', 'group']);
function parseOpenvpn(text) {
  const directives = [], blocks = [], warnings = [], raw = [];
  let proto = 'udp', port = 1194, needsAuth = false, block = null;
  for (const orig of text.split(/\r?\n/)) {
    const line = orig.trim();
    if (block) { if (line === `</${block.name}>`) { if (block.ok) blocks.push(block); block = null; } else block.lines.push(line); continue; }
    if (!line || /^[#;]/.test(line)) continue;
    const b = /^<([\w-]+)>$/.exec(line);
    if (b) { block = { name: b[1], ok: OVPN_BLOCKS.has(b[1]), lines: [] }; if (!block.ok) warnings.push(`Ignored <${b[1]}> section`); continue; }
    const w = line.replace(/\s+[#;].*$/, '').split(/\s+/), k = w[0].replace(/^--/, '').toLowerCase();
    if (k === 'remote') raw.push(w);
    else if (k === 'proto') proto = /^tcp/.test(w[1]) ? 'tcp' : 'udp';
    else if (k === 'port' || k === 'rport') port = Number(w[1]);
    else if (k === 'auth-user-pass') needsAuth = true;
    else if (OVPN_BLOCKS.has(k)) throw new Error(`"${k}" points to a separate file. Use a single .ovpn file with <${k}> built in`);
    else if (OVPN_OK.has(k)) directives.push([k, ...w.slice(1)].join(' '));
    else if (!OVPN_QUIET.has(k)) warnings.push(`Ignored "${k}"`);
  }
  if (block) throw new Error(`<${block.name}> section is not closed`);
  const remotes = raw.map(w => ({ host: w[1], port: Number(w[2] || port), proto: w[3] ? (/^tcp/.test(w[3]) ? 'tcp' : 'udp') : proto }));
  if (!remotes.length || remotes.some(r => !HOST.test(r.host || '') || !portOk(r.port))) throw new Error('OpenVPN file has no valid "remote" server');
  if (!blocks.some(b => b.name === 'ca')) throw new Error('OpenVPN file has no <ca> section');
  return { type: 'openvpn', directives, blocks, remotes: remotes.slice(0, 16), needsAuth, dns: [], warnings };
}
// endpoints: [{ip,port,proto}] already resolved, so OpenVPN itself never needs DNS.
const ovpnConf = (c, endpoints, authFile, dev = 'vpn0') => [
  ...c.directives, ...(c.directives.some(d => /^(client|tls-client)$/.test(d)) ? [] : ['client']),
  `dev ${dev}`, 'dev-type tun', 'disable-dco', 'nobind', 'route-noexec', 'script-security 1', 'verb 3',
  ...endpoints.map(e => `remote ${e.ip} ${e.port} ${e.proto === 'tcp' ? 'tcp-client' : 'udp'}`),
  ...(c.needsAuth ? [`auth-user-pass ${authFile}`] : []),
  ...c.blocks.flatMap(b => [`<${b.name}>`, ...b.lines, `</${b.name}>`]), ''].join('\n');

const parseVpn = text => /^\s*\[Interface\]/im.test(text) ? parseWireguard(text) : parseOpenvpn(text);

// The simulated client used by the leak tests lives on this private link.
const TEST = { net: '100.127.255.252/30', gw: '100.127.255.253', ip: '100.127.255.254', dev: 'vtest0', peer: 'vtest1' };

// Several VPNs at once. Each tunnel beside the default one gets a number (k), and from it a mark for what devices send into it, a routing table
// and an address on "lo". A program on the gateway picks a tunnel by sending from that address, and the firewall then puts the tunnel's own
// address on it, so it doesn't matter that many VPNs hand out the same one. Clients without a group or VPN of their own have the mark MINE.
// What comes in through a tunnel has BACK too: it goes to the local networks, which the tables of the tunnels don't know.
// A group that uses several VPNs at once has a number from "pool" on, which no tunnel has: see poolRules().
const LANE = { base: 0x10000, pool: 0x2000, dns: 0x20000, mine: 0x40000, back: 0x80000, mask: 0x1ffff, rest: 0xffffff, first: 10, last: 3800, net: '100.127.224.0/20',
  mark: k => hex(LANE.base | k), table: k => String(5200 + k), from: k => `100.127.${224 + (k >> 8)}.${k & 255}` }, hex = n => `0x${n.toString(16).padStart(8, '0')}`;

// Devices that connect to the gateway with WireGuard get an address on this network, which exists nowhere else. net: theirs, ip: the gateway's own.
// mark: put on the encrypted packets by WireGuard itself. Together with table 5162, which has the way to the home router, it lets answers
// reach a device that is not at home. Nothing else uses that table, and nothing that is forwarded can: see the rules in app/net.js (AWAY).
const WG = { dev: 'wgin0', net: '100.127.250.0/24', ip: '100.127.250.1', mark: '0x5162' };

const SPEED_MARK = '0x5164', CARRIER_MARK = '0x5165'; // Ookla's tool, and WireGuard's own packets that carry what it sends. See onlyThrough() in net.js
// Isolated clients, each on a network port of its own (see isolated.js). mark: packets and connections from the home network to one of their
// forwarded ports. inner: addresses that only mean something inside the gateway. pool: where their networks are, unless the settings say so.
const ISO = { mark: 0x200000, table: 5163, inner: '100.127.224.0/19', pool: '10.213.0.0/18' };
// The lock in the routing, the same as in lockdown.sh (setup.sh). See net.js.
const VPN_ONLY = 'lookup main suppress_prefixlength 0', lockRules = lan => ({ 5110: `iif ${lan} ${VPN_ONLY}`, 5111: `iif ${lan} blackhole`, 5112: `iif ${TEST.dev} ${VPN_ONLY}`, 5113: `iif ${TEST.dev} blackhole`, 5114: `iif ${WG.dev} ${VPN_ONLY}`, 5115: `iif ${WG.dev} blackhole`,
  5100: `iif ${lan} ipproto 17 dport 53 goto 5110`, 5101: `iif ${lan} ipproto 6 dport 53 goto 5110`, 5102: `iif ${lan} ipproto 17 dport 853 goto 5110`, 5103: `iif ${lan} ipproto 6 dport 853 goto 5110`,
  5094: 'fwmark 0x80000/0x80000 lookup 5161', 5095: 'fwmark 0x80000/0x80000 lookup main suppress_prefixlength 1', // 1: the default's two halves in routes() don't count
  5096: `iif ${lan} fwmark 0x10000/0x30000 lookup 5161`, 5098: `from ${LANE.net} blackhole`, 5099: 'fwmark 0x10000/0x10000 blackhole', // 5097 has a rule for each tunnel, see lanes.js
  5105: `iif ${lan} lookup 5161`, 5120: 'lookup 5161', 32800: 'iif lo lookup 5160' }); // lo: what the gateway sends itself
// Their part of the firewall. places: [{ dev, ip }], all of them. on: [[dev, ip, mark]], those with access now and the mark of their VPN.
// forwards: from the home network, [{ proto, port, ip, toPort, only }]. ways: [[device, mark, DNS server]], the tunnels. vpnPorts: forwarded by the VPN.
function isoRules({ places, on, pool, forwards = [] }, { L, N, home, ways, D, vpnPorts = [], asks = [], choice }) {
  const m = '0x' + ISO.mark.toString(16), list = a => a.length ? ` elements = { ${a.join(', ')} };` : '', key = 'ifname . ipv4_addr', at = ([dev, ip]) => `"${dev}" . ${ip}`, open = forwards.filter(f => on.some(o => o[1] === f.ip)), both = f => ['udp', 'tcp'].flatMap(f);
  const served = asks.filter(r => r.port), ports = `{ ${[...new Set(served.map(r => r.port))].join(', ')} }`; // lookups, as for devices at home
  return {
    sets: [` set iso_devs { type ifname;${list(places.map(p => `"${p.dev}"`))} }`, ` set iso_on { type ${key};${list(on.map(at))} }`, ` map to_iso { type ${key} : mark;${list(on.map(o => `${at(o)} : ${o[2]}`))} }`],
    // Lookups that the firewall sent to the DNS service. Before what is already connected, so switching a client off ends them too.
    asked: served.length ? [...served.flatMap(r => both(p => [`  iifname . ip saddr @iso_on ${choice(r)} ${p} dport ${r.port} ct status dnat update @up { ip saddr . ether saddr counter } accept`])), ...both(p => [`  iifname @iso_devs ${p} dport ${ports} drop`])] : [],
    input: ['  iifname @iso_devs udp sport 68 udp dport 67 accept', `  iifname @iso_devs ip saddr ${pool} ip daddr ${pool} icmp type echo-request accept`],
    output: ['  oifname @iso_devs udp sport 67 udp dport 68 meta skuid "vpngw-net" accept', `  oifname @iso_devs ip daddr ${pool} meta l4proto icmp accept`, ...(served.length ? both(p => [`  oifname @iso_devs ip daddr ${pool} ${p} sport ${ports} ct direction reply ct status dnat accept`]) : [])],
    // Both chains end in "drop", so nothing below them in the forward chain is ever asked about an isolated client.
    chains: [' chain from_iso {', '  iifname . ip saddr != @iso_on drop', ...served.filter(r => r.all).flatMap(r => both(p => [`  ${choice(r)} ${p} dport 53 drop`])),
      `  oifname ${L} ip daddr ${N} ct mark ${m} ct direction reply ct status dnat accept`, `  oifname ${D} tcp flags syn tcp option maxseg size set rt mtu`,
      ...ways.flatMap(([d, mark]) => [`  oifname "${d}" ${mark} ct status dnat update @up { ip saddr . ether saddr counter } accept`,
        `  oifname "${d}" ${mark} ip daddr != ${N} ip daddr != ${pool} update @up { ip saddr . ether saddr counter } accept`]), '  drop', ' }',
      ' chain into_iso {', '  oifname . ip daddr != @iso_on drop', `  iifname ${D} ct direction reply ct state established,related update @down { ip daddr counter } accept`,
      ...vpnPorts.map(f => `  iifname "${f.dev || 'vpn0'}" ip daddr ${f.ip} ct direction original ct status dnat accept`),
      `  iifname ${L} ip saddr ${N} ct mark ${m} ct direction original ct status dnat accept`, '  drop', ' }'],
    forward: ['  iifname @iso_devs jump from_iso', '  oifname @iso_devs jump into_iso'],
    guard: [`  ip saddr ${pool} counter name leaked drop`],
    // The last one wins: a device at home that is a client too has a mark for its VPN, which must not count on the way to a forwarded port.
    marks: ['  iifname @iso_devs meta mark set iifname . ip saddr map @to_iso', `  ct mark ${m} meta mark set ${m}`],
    nat: [...asks.flatMap(r => both(p => (r.all ? [''] : [pool, N].map(to => `ip daddr ${to} `)).map(to => `  iifname @iso_devs ${choice(r)} ${to}${p} dport 53 ${r.port ? `redirect to :${r.port}` : `dnat ip to ${r.ip}`}`))),
      ...open.map(f => `  iifname ${L} ip saddr ${f.only && f.only.length ? `{ ${f.only.join(', ')} }` : N} ip daddr ${home} ${f.proto} dport ${f.port} ct mark set ${m} meta mark set ${m} dnat ip to ${f.ip}:${f.toPort}`)],
  };
}

// Shares the connections of pools among their tunnels. pools: [{ n, slots, held, sites }]. n: its number in the mark of its clients. slots: the tunnel
// of each of 256 slots. held: tunnels that belong to it but carry nothing at this moment. A connection keeps its tunnel, noted in its "ct mark",
// for as long as the pool has that tunnel. Whatever goes wrong here, the mark of a pool itself leads nowhere, like that of a missing tunnel.
const SEED = '0x5167', KEEP = 0xff020000; // KEEP: the DNS choice, and that it is a lookup
function poolRules(pools) {
  const own = k => hex(LANE.base | k), ks = [...new Set(pools.flatMap(p => p.slots))].sort((a, b) => a - b), held = pools.some(p => p.held.length);
  const spans = s => { const out = []; for (let i = 0, from = 0; i < s.length; i++) if (s[i + 1] !== s[i]) { out.push(`${from === i ? i : `${from}-${i}`} : goto to_${s[i]}`); from = i + 1; } return out.join(', '); };
  const set = k => `  meta mark set meta mark and ${hex(KEEP)} or ${own(k)}`;
  return {
    chains: [...ks.flatMap(k => [` chain to_${k} {`, set(k), `  ct mark set ${own(k)}`, ' }']), ...(held ? [' chain hold {', set(0), ' }'] : []),
      ...pools.flatMap(p => [` chain pool_${p.n} {`, `  ct mark vmap { ${[...[...new Set(p.slots)].map(k => `${own(k)} : goto to_${k}`), ...p.held.map(k => `${own(k)} : goto hold`)].join(', ')} }`,
        ...(p.sites ? [] : [`  meta l4proto { tcp, udp } jhash ip saddr . ip daddr . th sport . th dport mod ${p.slots.length} seed ${SEED} vmap { ${spans(p.slots)} }`]),
        `  jhash ip saddr . ip daddr and 255.255.255.0 mod ${p.slots.length} seed ${SEED} vmap { ${spans(p.slots)} }`, ' }'])],
    // What comes in through a tunnel to a forwarded port is answered through the same one.
    marks: dev => [...ks.filter(dev).map(k => `  iifname "${dev(k)}" ct state new ct mark set ${own(k)}`), ...pools.map(p => `  meta mark and ${hex(LANE.mask)} == ${own(p.n)} jump pool_${p.n}`)],
  };
}
// Does this kernel have what poolRules() needs? For "nft -c", which only checks.
const POOL_TRIAL = ['table inet vpngwtrial {', ...poolRules([{ n: LANE.pool, slots: [10, 11], held: [12], sites: false }]).chains, '}', ''].join('\n');

// The kill switch. Everything is dropped unless listed, and nothing here depends on the
// tunnel being up: with vpn0 gone, no rule lets client or proxy traffic out of the LAN port.
// "ct direction reply" (not "established") matters: a proxy connection opened through the
// VPN stays "established" when the tunnel drops and would otherwise leave by the LAN port.
// The "guard" chain is a second, independent block that also counts anything it catches.
// The network port to the home network. Always eth0 in Proxmox and Docker. On a machine of its own, cmdvpn-setup finds it out.
const LAN = /^[A-Za-z0-9_.-]{1,15}$/.test(process.env.VPNGW_LAN || '') ? process.env.VPNGW_LAN : 'eth0';
function firewall({ lan = LAN, ip, nets, endpoints = [], bootstrapDns = [], vpnDns, socksPort, httpPort, clients = {}, forwards = [], webOut = null, alertTo = [], askRouter = '', test = false, probe = false, spare = false, ookla = null, lanes = [], pools = [], wg = null, iso = null, dns = null }) {
  // While rules are being replaced, Linux can look something up in a { } set that isn't filled yet. So a single value goes without one.
  const braces = a => `{ ${a.join(', ')} }`, set = a => a.length === 1 ? a[0] : braces(a), L = `"${lan}"`;
  const N = set(nets), C = set(test ? [...nets, TEST.net] : nets), I = set(test ? [L, `"${TEST.dev}"`] : [L]);
  // wg: { port, away, ips }. Devices that come in by WireGuard: where it listens, whether also for devices outside the home, and the addresses that may pass.
  // W is where they come from. WireGuard only lets a device use the address that belongs to its key, so that address says who it is, but only there.
  const W = `"${WG.dev}"`, IW = wg ? set([L, ...(test ? [`"${TEST.dev}"`] : []), W]) : I;
  const outside = [
    // WireGuard's own packets to a device that is not at home. Encrypted, and only answers to one that wrote first.
    ...(wg && wg.away ? [`udp sport ${wg.port} meta mark ${WG.mark} ct direction reply accept`] : []),
    // OpenVPN runs as its own user, so nothing else (such as the proxy) may talk to its server directly. WireGuard's packets come from the kernel.
    ...endpoints.map(e => `ip daddr ${e.ip} ${e.proto} dport ${e.port} ${e.by ? `meta skuid "${e.by}" ` : ''}accept`),
    ...bootstrapDns.flatMap(d => ['udp', 'tcp'].map(p => `ip daddr ${d} ${p} dport 53 meta skuid "vpngw-net" accept`))];
  // ips, macs, pairs: clients that may use the gateway, by what identifies them. bound: the address and MAC of those with both that may use a proxy. ownIps, ownMacs: every defined client, enabled or not.
  const { ips = [], macs = [], pairs = [], bound = [], ownIps = [], ownMacs = [] } = clients, PAIR = 'ipv4_addr . ether_addr';
  // lanes: [{ k, dev, dns, socks }], the tunnels that clients bound to a group or a VPN use, and those kept ready for them. clients.to: which mark each
  // client gets. One whose VPNs are all unavailable gets the mark of no tunnel, and everything it sends ends there.
  const to = clients.to || { ips: ips.map(x => [x, hex(LANE.mine)]), macs: macs.map(x => [x, hex(LANE.mine)]), pairs: pairs.map(x => [x.join(' . '), hex(LANE.mine)]) };
  const map = (n, t, a) => ` map ${n} { type ${t} : mark; ${a.length ? `elements = ${braces(a.map(([x, m]) => `${x} : ${m}`))}; ` : ''}}`;
  // The top eight bits of the mark say which DNS choice a client has (lookups.js), and never matter for the way its traffic goes.
  const mine = `meta mark and ${hex(LANE.rest)} == ${hex(LANE.mine)}`, marked = k => `meta mark and ${hex(LANE.mask)} == ${LANE.mark(k)}`, main = lanes.find(t => t.dev === 'vpn0'), devs = [...new Set(['vpn0', ...lanes.map(t => t.dev)])], D = set(devs.map(d => `"${d}"`));
  const fixed = (n, t, a) => ` set ${n} { type ${t}; ${a.length ? `elements = ${braces(a)}; ` : ''}}`;
  const dyn = (n, t = 'ipv4_addr') => ` set ${n} { type ${t}; size 4096; flags dynamic,timeout; timeout 10m; }`;
  const proxies = [socksPort, httpPort].filter(Boolean), PX = proxies.length && set(proxies);
  // dns: what happens to lookups, from lookups.js. Each rule is for clients with DNS choice n in tunnel k (0: the default), and sends them to an address
  // in that tunnel (ip), or to the DNS service on this port of the gateway. all: also those that were meant for a server on the internet.
  const choice = r => `meta mark and 0xff05ffff == ${hex(r.n * 2 ** 24 + (r.k ? LANE.base + r.k : LANE.mine))}`, asks = dns || [{ n: 0, k: 0, ip: vpnDns }, ...lanes.map(t => ({ n: 0, k: t.k, ip: t.dns }))].filter(r => r.ip);
  const served = asks.filter(r => r.port), PORTS = set([...new Set(served.map(r => r.port))]), both = f => ['udp', 'tcp'].flatMap(f);
  const apart = iso ? iso.places : [], Z = apart.length ? isoRules(iso, { L, N, home: ip, ways: [['vpn0', mine, vpnDns], ...lanes.map(t => [t.dev, marked(t.k), t.dns])], D, asks, choice, vpnPorts: forwards.filter(f => apart.some(p => p.ip === f.ip)) }) : { sets: [], asked: [], input: [], output: [], chains: [], forward: [], guard: [], marks: [], nat: [] };
  const P = poolRules(pools);
  return [
    'table inet vpngw {}', 'delete table inet vpngw', 'table inet vpngw {',
    fixed('ips', 'ipv4_addr', ips), fixed('macs', 'ether_addr', macs), fixed('pairs', PAIR, pairs.map(p => p.join(' . '))),
    fixed('bound', PAIR, bound.map(p => p.join(' . '))), fixed('pinned', 'ipv4_addr', bound.map(p => p[0])), fixed('own_ips', 'ipv4_addr', ownIps), fixed('own_macs', 'ether_addr', ownMacs),
    map('to_ips', 'ipv4_addr', to.ips), map('to_macs', 'ether_addr', to.macs), map('to_pairs', PAIR, to.pairs), map('to_wg', 'ipv4_addr', wg ? wg.to || wg.ips.map(x => [x, hex(LANE.mine)]) : []),
    fixed('wg_ips', 'ipv4_addr', wg ? wg.ips : []), dyn('seen', PAIR), dyn('up', PAIR), dyn('wg_up'), dyn('down'), dyn('active'), ' set caught { type ipv4_addr . ipv4_addr . inet_proto . inet_service; size 64; flags dynamic; }', ' counter leaked { }',
    ...Z.sets, ' chain input {', '  type filter hook input priority filter; policy drop;', '  iifname "lo" accept',
    // Only at home: also ends the connections of devices that are outside now.
    ...(wg && !wg.away ? [`  udp dport ${wg.port} ip saddr != ${N} drop`] : []),
    // Client devices may never reach the gateway's own web page or SSH, even when switched off or already connected.
    `  iifname ${I} ip saddr @own_ips tcp dport { 22, 80, 443 } drop`,
    `  iifname ${I} ether saddr @own_macs tcp dport { 22, 80, 443 } drop`,
    // Another device cannot borrow the address of a client that has a MAC set.
    ...(PX ? [`  iifname ${I} ip saddr @pinned tcp dport ${PX} ip saddr . ether saddr != @bound drop`] : []),
    // Lookups that the firewall itself sent to the DNS service: the same check as for everything that is passed on, for every packet. The port belongs to a
    // tunnel, so the mark must fit it too. Nobody gets there directly.
    ...(served.length ? [...both(p => [`  iifname ${I} ${p} dport ${PORTS} ct status dnat jump gate`]), ...served.flatMap(r => both(p => [`  iifname ${I} ${choice(r)} ip saddr ${C} ${p} dport ${r.port} ct status dnat update @up { ip saddr . ether saddr counter } accept`])), ...both(p => [`  iifname ${I} ${p} dport ${PORTS} drop`])] : []),
    // Lookups sent to the gateway that no rule passes on end here: those of unknown devices, which are noted, and of clients without a VPN.
    ...both(p => [`  iifname ${I} ${p} dport 53 jump gate`, `  iifname ${I} ${p} dport 53 drop`]),
    // The same for devices on WireGuard, which prove their address themselves.
    ...(wg ? [...served.flatMap(r => both(p => [`  iifname ${W} ip saddr @wg_ips ${choice(r)} ${p} dport ${r.port} ct status dnat update @wg_up { ip saddr counter } accept`])), ...both(p => [`  iifname ${W} ${p} dport ${set([53, ...new Set(served.map(r => r.port))])} drop`])] : []),
    ...Z.asked, '  ct state established,related accept',
    `  iifname ${L} ip saddr ${N} tcp dport { 22, 80, 443 } accept`,
    // Open to local devices: the proxies themselves require a client login.
    ...(PX ? [`  iifname ${I} ip saddr ${C} tcp dport ${PX} accept`] : []),
    `  iifname ${L} ip saddr ${N} icmp type echo-request accept`,
    ...(wg ? [`  iifname ${L} ${wg.away ? '' : `ip saddr ${N} `}ip daddr ${ip} udp dport ${wg.port} accept`, `  iifname ${W} ip saddr @wg_ips icmp type echo-request accept`] : []),
    `  iifname ${L} udp sport 67 udp dport 68 accept`, ...Z.input, ' }',
    ' chain gate {', '  ip saddr @ips return', '  ether saddr @macs return', '  ip saddr . ether saddr @pairs return',
    '  update @seen { ip saddr . ether saddr } drop', ' }',
    ...Z.chains, ' chain forward {', '  type filter hook forward priority filter; policy drop;', '  meta nfproto ipv6 drop', ...Z.forward,
    // Every packet from a device is checked, not just the first, so switching a client off cuts open connections.
    `  iifname ${I} jump gate`, ...(wg ? [`  iifname ${W} ip saddr != @wg_ips drop`] : []), `  iifname ${IW} update @active { ip saddr }`,
    `  iifname ${D} oifname ${IW} ip daddr @active ct direction reply ct state established,related update @down { ip daddr counter } accept`,
    ...devs.flatMap(d => { const a = [...new Set(forwards.filter(f => (f.dev || 'vpn0') === d && !apart.some(p => p.ip === f.ip)).map(f => f.ip))]; return a.length ? [`  iifname "${d}" oifname ${L} ip daddr ${set(a)} ct direction original ct status dnat accept`] : []; }),
    // A DNS server on another local network would look names up over the home connection, so clients may not reach one from here.
    ...['udp', 'tcp'].map(p => `  iifname ${I} oifname ${L} ${p} dport { 53, 853 } drop`),
    // Where the DNS service answers, no lookup is passed on, also not one that Linux still remembers from before.
    ...served.filter(r => r.all).flatMap(r => both(p => [`  iifname ${IW} ${choice(r)} ${p} dport 53 drop`])),
    `  iifname ${L} oifname ${L} ip saddr ${N} ip daddr ${N} accept`,
    `  iifname ${IW} oifname ${D} tcp flags syn tcp option maxseg size set rt mtu`,
    // The routing has chosen the tunnel by the mark. This checks it again: a client never gets into a VPN that isn't its own.
    ...[['vpn0', mine], ...lanes.map(t => [t.dev, marked(t.k)])].flatMap(([d, m]) => [
      `  iifname ${I} oifname "${d}" ${m} ip saddr ${C} ct status dnat update @up { ip saddr . ether saddr counter } accept`,
      `  iifname ${I} oifname "${d}" ${m} ip saddr ${C} ip daddr != ${N} update @up { ip saddr . ether saddr counter } accept`,
      // From WireGuard: into its VPN and nowhere else, not to the home network and not to each other.
      ...(wg ? [`  iifname ${W} oifname "${d}" ${m} ct status dnat update @wg_up { ip saddr counter } accept`, `  iifname ${W} oifname "${d}" ${m} ip daddr != ${set([...nets, WG.net])} update @wg_up { ip saddr counter } accept`] : [])]), ' }',
    ' chain output {', '  type filter hook output priority filter; policy drop;',
    // Ookla's Speedtest tool isn't ours, so it can't be trusted to keep to one tunnel. It gets nowhere at all, except into the tunnel under test.
    // Linux still counts the encrypted packet that WireGuard sends to its server as the tool's own. WireGuard marks it, which the tool has no right to do,
    // and it then has to pass the rules below like any other.
    ookla ? `  meta mark != ${CARRIER_MARK} oifname != "${ookla.dev}" meta skuid "vpngw-speed" drop` : '  meta skuid "vpngw-speed" drop',
    ...(served.length ? both(p => [`  oifname "lo" ip daddr 127.0.0.1 ${p} dport ${PORTS} meta skuid "vpngw-socks" accept`]) : []),
    '  oifname "lo" meta skuid "vpngw-socks" ct direction original drop', '  oifname "lo" accept',
    '  meta nfproto ipv6 drop',
    // WireGuard's answers to devices never go out through a VPN. Devices would follow them there, and stay connected whatever the settings say.
    ...(wg ? [`  meta mark ${WG.mark} oifname != ${L} drop`] : []),
    // The web service may only open connections to the OIDC provider, if there is one.
    ...(webOut && webOut.ip ? [`  oifname ${L} ip daddr ${webOut.ip} tcp dport ${webOut.port} meta skuid "vpngw-web" accept`] : []),
    ...(webOut && !webOut.ip ? [`  oifname "vpn0" tcp dport ${set([...new Set([53, 443, webOut.port])])} meta skuid "vpngw-web" accept`, '  oifname "vpn0" udp dport 53 meta skuid "vpngw-web" accept'] : []),
    '  meta skuid "vpngw-web" ct direction original drop',
    // What was sent from a tunnel's address on "lo" may only leave by that tunnel. The proxy does so for clients that are bound to a VPN.
    `  oifname "vpn0" ip saddr ${LANE.net} ${main ? `ip saddr != ${LANE.from(main.k)} ` : ''}drop`, '  oifname "vpn0" accept',
    ...lanes.filter(t => t !== main).flatMap(t => [`  oifname "${t.dev}" meta skuid "vpngw-net" accept`, ...(t.socks ? [`  oifname "${t.dev}" ip saddr ${LANE.from(t.k)} meta skuid "vpngw-socks" accept`] : []), ...(served.some(r => r.k === t.k) ? [`  oifname "${t.dev}" ip saddr ${LANE.from(t.k)} meta skuid "vpngw-dns" accept`] : [])]),
    // Alerts to a server at home, such as your own ntfy. Only to its address, only from the service that sends them, and never to a DNS
    // server there, which could pass a lookup on to the internet. Everything else it sends has to go through the VPN.
    ...(alertTo.length ? [...['udp', 'tcp'].map(p => `  oifname ${L} ${p} dport { 53, 853 } meta skuid "vpngw-alert" drop`), `  oifname ${L} ip daddr ${set(alertTo)} meta l4proto { tcp, udp } meta skuid "vpngw-alert" accept`] : []),
    // What is the public address at home? Asked of the home router itself, at its own address on the local network (NAT-PMP), so nothing goes out to
    // the internet for it. Only that one address and port, and only the controller.
    ...(askRouter ? [`  oifname ${L} ip daddr ${askRouter} udp dport 5351 meta skuid "vpngw-net" accept`] : []),
    // vpn1 only exists while a VPN that is not in use is being tested. Only the controller may use it: nothing is ever forwarded to it.
    ...(probe ? ['  oifname "vpn1" meta skuid "vpngw-net" accept'] : []),
    // vpn2 is the hot spare. It is just as closed until it is renamed to vpn0, which is when it takes over.
    ...(spare ? ['  oifname "vpn2" meta skuid "vpngw-net" accept'] : []),
    ...(ookla ? [`  oifname "${ookla.dev}" meta skuid "vpngw-speed" accept`] : []),
    // Answers go to the home network only there, and to the test client only over its own link.
    `  oifname ${L} ip daddr ${N} ct direction reply accept`, ...(test ? [`  oifname "${TEST.dev}" ip daddr ${TEST.net} ct direction reply accept`] : []),
    ...(wg ? [`  oifname ${W} ip daddr ${WG.net} ct direction reply accept`] : []),
    `  oifname ${L} udp sport 68 udp dport 67 meta skuid 0 accept`, ...Z.output,
    ...outside.map(r => `  oifname ${L} ${r}`), ' }',
    ' chain guard {', '  type filter hook postrouting priority 300; policy accept;', `  oifname != ${L} accept`, ...Z.guard,
    '  meta nfproto ipv6 counter name leaked drop', ...nets.map(n => `  ip daddr ${n} accept`), '  udp sport 68 udp dport 67 accept',
    ...outside.map(r => `  ${r}`), '  meta l4proto { tcp, udp } update @caught { ip saddr . ip daddr . meta l4proto . th dport }', '  counter name leaked drop', ' }',
    ...P.chains, ' chain marks {', '  type filter hook prerouting priority mangle; policy accept;',
    `  iifname ${I} meta mark set ip saddr map @to_ips`, `  iifname ${I} meta mark set ether saddr map @to_macs`, `  iifname ${I} meta mark set ip saddr . ether saddr map @to_pairs`, ...(wg ? [`  iifname ${W} meta mark set ip saddr map @to_wg`] : []),
    // Lookups are marked too, because they may only go into a VPN, never to a server on another local network.
    `  iifname ${IW} meta mark and ${hex(LANE.base)} == ${hex(LANE.base)} meta l4proto { tcp, udp } th dport { 53, 853 } meta mark set meta mark or ${hex(LANE.dns)}`,
    ...lanes.map(t => `  iifname "${t.dev}" meta mark set ${LANE.mark(LANE.back | t.k)}`), ...Z.marks,
    ...P.marks(k => (lanes.find(t => t.k === k) || {}).dev), ' }',
    ' chain prerouting {', '  type nat hook prerouting priority dstnat; policy accept;', ...Z.nat,
    ...asks.flatMap(r => both(p => [`  iifname ${I} ${choice(r)} ip saddr ${C} ${r.all ? '' : `ip daddr ${N} `}${p} dport 53 ${r.port ? `redirect to :${r.port}` : `dnat ip to ${r.ip}`}`])),
    ...(wg ? asks.flatMap(r => both(p => [`  iifname ${W} ${choice(r)} ${r.all ? '' : `ip daddr ${set([...nets, WG.ip])} `}${p} dport 53 ${r.port ? `redirect to :${r.port}` : `dnat ip to ${r.ip}`}`])) : []),
    ...forwards.map(f => `  iifname "${f.dev || 'vpn0'}" ${f.proto} dport ${f.port} dnat ip to ${f.ip}:${f.toPort}`), ' }',
    // The names it looks up go to the DNS server of that tunnel, whichever one the gateway itself uses.
    // Its packets also get a mark for the routing: once a lookup has another destination, Linux chooses its way again, and then no longer goes by the user.
    ...(ookla ? [' chain speed_way {', '  type route hook output priority mangle; policy accept;', `  meta mark != ${CARRIER_MARK} meta skuid "vpngw-speed" meta mark set ${SPEED_MARK}`, ' }'] : []),
    ...(ookla ? [' chain speed_dns {', '  type nat hook output priority -100; policy accept;', ...['udp', 'tcp'].map(p => `  meta mark != ${CARRIER_MARK} meta skuid "vpngw-speed" ${p} dport 53 dnat ip to ${ookla.dns}`), ' }'] : []),
    ' chain postrouting {', '  type nat hook postrouting priority srcnat; policy accept;', `  oifname ${D} masquerade`, ...(ookla ? [`  oifname "${ookla.dev}" meta skuid "vpngw-speed" masquerade`] : []), ' }', '}', ''].join('\n');
}

// Decides whether what the simulated client saw is a leak. Kept here, without side effects, so it can be tested.
// samples: [{t, web, socks, http, udp}], each 'blocked' or the public address (udp: 'answered').
// An outage attempt is a leak if it succeeded before the outage ended. A web or proxy attempt that began in the outage may
// keep retrying and succeed over the next VPN; it finishes later, and is then judged by the address it came from.
// UDP is sent only once and shows no address, so any answer to a query sent in the outage counts.
function judge(samples, { exits, homeIp, blockedFrom, blockedTo }) {
  const bad = new Set(); let blocked = 0, through = 0;
  for (const s of samples) {
    for (const k of ['web', 'socks', 'http', 'udp']) {
      const v = s[k]; if (v === undefined) continue;
      const end = k === 'udp' ? s.t : (s.done && s.done[k]) || s.t, hold = blockedFrom !== undefined && s.t >= blockedFrom && end < blockedTo;
      if (v === 'blocked') { blocked++; continue; }
      through++;
      if (hold) bad.add(`${k} got out while the VPN was down${k === 'udp' ? '' : ` (${v})`}`);
      else if (k !== 'udp' && homeIp && v === homeIp) bad.add(`${k} used your home address ${v}`);
      else if (k !== 'udp' && !exits.has(v)) bad.add(`${k} used an address that is not a known VPN address: ${v}`);
    }
  }
  if (homeIp && samples.some(s => s.dnsFrom === homeIp)) bad.add(`DNS lookups came from your home address ${homeIp}`);
  return { ok: !bad.size && samples.length > 0, problems: [...bad], blocked, through };
}

// Reads the loaded rules back (nft -j -t list table) and says what is missing from the kill switch.
function firewallHoles(j) {
  const chain = n => (j.nftables.find(o => o.chain && o.chain.name === n) || {}).chain, rules = n => j.nftables.filter(o => o.rule && o.rule.chain === n).map(o => o.rule.expr), out = [];
  for (const [n, what] of [['input', 'incoming'], ['forward', 'client'], ['output', 'the gateway\'s own']]) { const c = chain(n); if (!c || c.hook !== n || c.policy !== 'drop') out.push(`Nothing blocks ${what} traffic by default`); }
  const g = chain('guard'), last = rules('guard').at(-1) || [];
  if (!g || g.hook !== 'postrouting' || last.length !== 2 || last[0].counter !== 'leaked' || !('drop' in last[1])) out.push('The backup block is missing');
  return out;
}
// The rules without what changes by itself, to notice if something else changed them.
const rulesPrint = j => JSON.stringify(j.nftables.filter(o => o.chain || o.rule || o.set).map(o => { const [k, { handle, ...v }] = Object.entries(o)[0]; if (k === 'set') delete v.elem; return [k, v]; }));

module.exports = { POOL_TRIAL, lockRules, SPEED_MARK, CARRIER_MARK, LAN, LANE, ISO, isoRules, firewallHoles, rulesPrint, TEST, WG, judge, parseCidr, within, inNet, isPublic, hostOk, secureDns, dnsPick, cleanLanNets, portOk, parseWireguard, parseOpenvpn, parseVpn, wgSetconf, ovpnConf, firewall };
