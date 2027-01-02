'use strict';
// Runs one scenario against a real gateway: real systemd, nftables, WireGuard and OpenVPN. Everything around it is made up here
// with network namespaces, and nothing touches the real internet.
//
//   device .51, stranger .52, admin .5 ── home network 192.168.50.0/24 ── gateway .60
//                                               │
//                      home router .1, public address 203.0.113.77 (HOME)
//                                               │
//     vpn1 .11, vpn2 .12, vpn3 .13 ──── internet 203.0.113.0/24 ──── web sites and DNS servers
//
// Three things look for leaks, and none of them is part of the gateway: the router records every packet that isn't for a VPN
// server, the web sites and DNS servers record who asked, and the device records which address the world saw.
// Usage, inside the image with --pid=host: node world.js SCENARIO
//
// What a failure means. A leak is something that got out past a VPN, or through a VPN that isn't its own: `leak` and `only`. It counts, whatever
// a second try says (exit code 3). Anything else may only be late, so waits get extra time (`until`), and run.sh tries a failed scenario once more,
// by itself and with PATIENCE=2, which gives it a lot more. What took longer than expected is listed, and is no failure.
const fs = require('fs'), path = require('path'), { execFile, spawn } = require('child_process');
const name = process.argv[2], T = '/tmp/world', CI = __dirname, HOME = '203.0.113.77', GW = '192.168.50.60', NIC = name === 'package' ? 'enp5s0' : 'eth0', PASSWORD = 'real-test-password';
const EXIT = n => `203.0.113.${10 + n}`, sleep = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(T, { recursive: true }); process.chdir(T);
const sh = (cmd, input) => new Promise((ok, no) => { const p = execFile('bash', ['-c', `set -e\n${cmd}`], { maxBuffer: 3e7, timeout: 120000 }, (e, out, err) => e ? no(new Error(`${cmd.trim().split('\n')[0].slice(0, 200)}: ${(err || e.message).trim().slice(-800)}`)) : ok(out)); p.stdin.end(input); });
const kids = new Map(), bg = (key, ...a) => { const p = spawn(a[0], a.slice(1), { stdio: ['ignore', 'ignore', 'inherit'] }); kids.set(key, p); return p; };
const ns = (n, ...a) => ['ip', 'netns', 'exec', n, ...a];
const lines = f => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
const PATIENCE = Number(process.env.PATIENCE) || 1, VPNS = [1, 2, 3].map(EXIT), began = Date.now(), clock = () => ((Date.now() - began) / 1000).toFixed(1).padStart(6);
const checks = [], wrong = [], wrongAt = [], slow = []; let bad = 0, leaks = 0;
const check = (what, ok, detail = '') => { checks.push(`${new Date().toISOString().slice(11, 23)} ${what}`); const line = `${what}${!ok && detail ? `\n    ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`; if (!ok) { bad++; wrong.push(line); wrongAt.push(Date.now()); } console.log(`${ok ? '✔' : '✖'} ${clock()} ${line}`); };
const leak = (what, ok, detail) => { if (!ok) leaks++; check(ok ? what : `LEAK: ${what}`, ok, detail); };
const extra = s => PATIENCE > 1 ? Math.min(s * 3, 240) : Math.min(s, 60), late = (what, took, s) => { slow.push(`${took.toFixed(1)} s instead of ${s} s at most: ${what}`); console.log(`… ${clock()} slow: ${slow.at(-1)}`); };
let stalled = 0; { let t = Date.now(); setInterval(() => { stalled = Math.max(stalled, Date.now() - t - 500); t = Date.now(); }, 500).unref(); } // how long this process got no processor time
async function until(what, fn, s = 60) {
  if (process.env.SHOW) console.log(`… ${clock()} ${what}`);
  for (let t = Date.now(), error = ''; ; await sleep(300)) {
    const got = await fn().catch(e => { error = e.message; return null; }), took = (Date.now() - t) / 1000; if (got) { if (took > s + 1) late(what, took, s); return got; }
    if (took > s + extra(s)) throw new Error(`Waited ${Math.round(took)} seconds for: ${what}${error ? `\n    the last error was: ${error}` : ''}`);
  }
}
const soon = (what, fn, s = 5) => until(what, fn, s).then(() => check(what, true), e => check(what, false, e.message)); // true at once, or a little later on a slow machine

// ---- the world
async function build() {
  await sh(`
    ip link add lan type bridge; ip link add inet type bridge
    sysctl -qw net.ipv4.ip_forward=0 net.bridge.bridge-nf-call-iptables=0 net.ipv6.conf.all.disable_ipv6=1 2>/dev/null || true
    ip link set lo up; ip link set lan up; ip link set inet up
    join() { ip link add "$1-$2" type veth peer name "$3" netns "$1"; ip link set "$1-$2" master "$2" up; ip -n "$1" addr add "$4" dev "$3"; ip -n "$1" link set "$3" up; }
    for n in router device stranger admin vpn1 vpn2 vpn3 net; do ip netns add $n; ip -n $n link set lo up; done
    join router lan eth0 192.168.50.1/24; join router inet eth1 ${HOME}/24
    join device lan eth0 192.168.50.51/24; join stranger lan eth0 192.168.50.52/24; join admin lan eth0 192.168.50.5/24
    ip -n device route add default via ${GW}; ip -n stranger route add default via ${GW}
    join net inet eth0 203.0.113.1/24
    for a in 1.1.1.1 9.9.9.9 8.8.8.8 216.239.32.10 192.0.2.50 192.0.2.60 192.0.2.70; do ip -n net addr add $a/32 dev lo; done
    ip -n router addr add 192.168.71.5/32 dev lo; ip -n router route add default via 203.0.113.1
    ip netns exec router sysctl -qw net.ipv4.ip_forward=1
    for n in 1 2 3; do join vpn$n inet eth0 203.0.113.1$n/24; ip -n vpn$n route add default via 203.0.113.1; ip netns exec vpn$n sysctl -qw net.ipv4.ip_forward=1
      ip netns exec vpn$n nft 'add table ip t; add chain ip t p { type nat hook postrouting priority 100; }; add rule ip t p oifname "eth0" masquerade'; done`);
  await sh(`ip netns exec router nft -f /dev/stdin <<'R'
table inet watch {
 set leaks { type inet_service; flags dynamic; size 60000; }
 counter leaked {}
 counter leaked6 {}
 counter lookups {}
 counter tunnel {}
 chain nat { type nat hook postrouting priority 100; oifname "eth1" masquerade; }
 chain in { type filter hook prerouting priority -300; iifname != "eth0" accept
  meta nfproto ipv6 icmpv6 type { nd-neighbor-solicit, nd-neighbor-advert, nd-router-solicit, mld-listener-report, mld2-listener-report } accept
  meta nfproto ipv6 counter name leaked6 accept
  ip daddr { 192.168.50.0/24, 192.168.71.6, 224.0.0.0/4, 255.255.255.255 } accept
  ip saddr ${GW} ip daddr 203.0.113.11-203.0.113.13 meta l4proto udp th dport { 51820, 1194 } counter name tunnel accept
  ip saddr ${GW} ip daddr 203.0.113.11-203.0.113.13 tcp dport 443 counter name tunnel accept
  ip saddr ${GW} ip daddr 203.0.113.11-203.0.113.13 icmp type destination-unreachable accept
  ip saddr ${GW} ip daddr 1.1.1.1 meta l4proto { tcp, udp } th dport 53 counter name lookups accept
  counter name leaked log prefix "leak " accept
 }
}
R`);
  // Shows what leaked, for the report. The counters above decide.
  // Only what is addressed to it: without the gateway, the bridge also shows it packets that were on their way there.
  const mac = (await sh('ip netns exec router cat /sys/class/net/eth0/address')).trim();
  bg('dump', ...ns('router', 'tcpdump', '-nlqi', 'eth0', '-w', `${T}/router.pcap`, `(ether dst ${mac} and not dst net 192.168.50.0/24 and not arp) or ip6`));
  bg('homedns', ...ns('router', 'node', `${CI}/internet.js`, 'dns', '192.168.71.5'));
  bg('router', ...ns('router', 'node', `${CI}/internet.js`, 'router', `${T}/asked.log`, '192.168.50.1', HOME));
  bg('net', ...ns('net', 'node', `${CI}/internet.js`, 'internet', `${T}/net.log`));
}
const counter = async n => Number(/packets (\d+)/.exec(await sh(`ip netns exec router nft list counter inet watch ${n}`))[1]);

// ---- VPN servers
const wgKeys = async () => { const priv = (await sh('wg genkey')).trim(); return { priv, pub: (await sh('wg pubkey', priv + '\n')).trim() }; };
const startDns = n => bg(`dns${n}`, ...ns(`vpn${n}`, 'node', `${CI}/internet.js`, 'dns', `10.2.${n}.1`));
async function wireguard(n, { host = EXIT(n) } = {}) {
  const s = await wgKeys(), c = await wgKeys();
  fs.writeFileSync(`${T}/wg${n}.conf`, `[Interface]\nPrivateKey = ${s.priv}\nListenPort = 51820\n[Peer]\nPublicKey = ${c.pub}\nAllowedIPs = 10.2.${n}.2/32\n`);
  await sh(`ip netns exec vpn${n} ip link add wg${n}s type wireguard; ip netns exec vpn${n} wg setconf wg${n}s ${T}/wg${n}.conf; ip -n vpn${n} addr add 10.2.${n}.1/24 dev wg${n}s; ip -n vpn${n} link set wg${n}s up`); startDns(n);
  return { name: `WireGuard ${n}`, text: `[Interface]\nPrivateKey = ${c.priv}\nAddress = 10.2.${n}.2/32\nDNS = 10.2.${n}.1\n[Peer]\nPublicKey = ${s.pub}\nAllowedIPs = 0.0.0.0/0, ::/0\nEndpoint = ${host}:51820\n` };
}
async function openvpn(n, { proto = 'udp', host = EXIT(n) } = {}) {
  const port = proto === 'tcp' ? 443 : 1194, file = f => fs.readFileSync(`${CI}/pki/${f}`, 'utf8');
  fs.writeFileSync(`${CI}/login.sh`, '#!/bin/sh\n[ "$(sed -n 1p "$1")" = user ] && [ "$(sed -n 2p "$1")" = right ]\n', { mode: 0o755 });
  fs.writeFileSync(`${T}/ovpn${n}.conf`, `port ${port}\nproto ${proto === 'tcp' ? 'tcp-server' : 'udp'}\ndev tun0\ndev-type tun\ntopology subnet\nserver 10.2.${n}.0 255.255.255.0\nca ${CI}/pki/ca.crt\ncert ${CI}/pki/vpn.crt\nkey ${CI}/pki/vpn.key\ndh none\nverify-client-cert none\nusername-as-common-name\nduplicate-cn\nscript-security 2\nauth-user-pass-verify ${CI}/login.sh via-file\npush "redirect-gateway def1"\npush "dhcp-option DNS 10.2.${n}.1"\nkeepalive 2 10\n`);
  bg(`ovpn${n}`, ...ns(`vpn${n}`, 'openvpn', '--config', `${T}/ovpn${n}.conf`, '--log', `${T}/ovpn${n}.log`));
  await until(`OpenVPN server ${n}`, async () => (await sh(`ip -n vpn${n} addr show tun0`)).includes('10.2.')); startDns(n);
  return { name: `OpenVPN ${proto} ${n}`, user: 'user', pass: 'right', text: `client\ndev tun\nproto ${proto}\nremote ${host} ${port}\nauth-user-pass\nremote-cert-tls server\nnobind\nup /tmp/evil.sh\n<ca>\n${file('ca.crt')}</ca>\n` };
}
const power = (n, on) => sh(`ip link set vpn${n}-inet ${on ? 'up' : 'down'}`); // pulls the VPN server's plug
const dnsOf = (n, how) => kids.get(`dns${n}`).kill(how); // SIGSTOP: silent. SIGCONT: back

// ---- the gateway
let pid = 0;
function find() { // the gateway container's first process, seen from outside
  for (const p of fs.readdirSync('/proc')) if (/^\d+$/.test(p)) try {
    if (!/^(systemd|init|bash)$/.test(fs.readFileSync(`/proc/${p}/comm`, 'utf8').trim()) || !fs.readFileSync(`/proc/${p}/environ`, 'utf8').split('\0').includes(`GATEWAY=${name}`)) continue;
    if (/^NSpid:.*\s1$/m.test(fs.readFileSync(`/proc/${p}/status`, 'utf8'))) return Number(p);
  } catch { /* gone */ }
  return 0;
}
const inside = (cmd, input, shell = 'bash') => sh(`nsenter -t ${pid} -m -u -i -n -p -C -- ${shell} -c ${JSON.stringify(cmd).replace(/\$/g, '\\$').replace(/`/g, '\\`')}`, input);
async function plug(old) { // connects its network card the moment it exists. The card keeps its hardware address, as in Proxmox, or devices would look for the old one for a while. Docker gives it an address at once too, Proxmox leaves that to lan.sh
  for (const end = Date.now() + 60000 * PATIENCE; !(pid = find()) || pid === old; await sleep(5)) if (Date.now() > end) throw new Error('The gateway did not start');
  await sh(`ip link del gwlan 2>/dev/null || true; ip link add gwlan type veth peer name ${NIC} address 02:00:00:00:00:60 netns ${pid}; ip link set gwlan master lan up
    ${name === 'docker' ? `nsenter -t ${pid} -n bash -c 'ip link set lo up; ip addr add ${GW}/24 dev eth0; ip link set eth0 up; ip route add default via 192.168.50.1'` : ''}`);
}
const booted = () => until('the gateway to boot', async () => /^(running|degraded)/.test(await inside('if [ -d /run/systemd/system ]; then systemctl is-system-running; else rc-service lan status 2>&1 | sed s/.*started/running/; fi || true')));
const signIn = what => until(what, async () => !(await call('login', { password: PASSWORD })).error);
async function install() {
  await plug(0); if (name === 'docker') return signIn('the web page'); // compose.yaml sets the password
  await booted();
  if (name === 'package') { await inside(`WEB_PASSWORD=${PASSWORD} cmdvpn-setup --yes >/tmp/setup.log 2>&1 || { tail -20 /tmp/setup.log >&2; exit 1; }`); await sh('ip netns exec router nft reset counters table inet watch'); return signIn('the web page'); } // until then it was an ordinary machine
  await inside('cd /opt/vpngw && cp -a app copy && rm -rf app && mv copy app'); // an update renames this folder, which Docker refuses for one that is part of the image
  await inside('bash /opt/vpngw/setup.sh --offline >/tmp/setup.log 2>&1 || { tail -5 /tmp/setup.log >&2; exit 1; }');
  await inside('cmdvpn password; systemctl start vpngw-web', PASSWORD + '\n'); await signIn('the web page');
}
async function call(api, body = {}) { // as an administrator's browser would
  const out = await sh(`ip netns exec admin curl -sk -m 95 -b ${T}/jar -c ${T}/jar -H 'Content-Type: application/json' -d @- https://${GW}/api/${api}`, JSON.stringify(body)); return JSON.parse(out);
}
const must = async (api, body) => { const r = await call(api, body); if (r.error) throw new Error(`${api}: ${r.error}`); return r; };
const logOf = async b => (await must('lines', { days: 1, level: 'debug', ...b })).list.map(l => l.m).join('\n'); // what the page shows of the application log
const logs = async names => { for (const n of names) check(`The application log has lines of ${n}`, !!await logOf({ service: n })); const { list } = await must('activity', { days: 1 }); check('The activity says why this VPN was chosen', list.some(e => /^Connected to/.test(e.m) && e.why && e.why.length)); };
const settled = (what, f, s) => until(what, async () => { const x = await call('status'); return x.settings && f(x) && x; }, s).catch(async e => { const x = await call('status').catch(() => ({})); throw new Error(`${e.message}\n    now: ${x.state} ${x.error || ''} ${x.publicIp || ''}\n    ${(x.events || []).slice(0, 8).map(v => v.m).join('\n    ')}`); });
// Ready: the DNS service listens on every port that the firewall sends lookups to. After a change it needs a moment, and refuses lookups until then.
const ready = () => until('the DNS service to be ready', async () => {
  const [conf, udp, tcp] = (await inside('cat /run/vpngw/dns.json 2>/dev/null; echo; echo ---; cat /proc/net/udp; echo ---; cat /proc/net/tcp')).split('---'), open = (t, p) => t.includes(`:${p.toString(16).toUpperCase().padStart(4, '0')} 00000000:0000 `);
  return (conf.trim() ? JSON.parse(conf).ways : []).every(w => open(udp, w.port) && open(tcp, w.port));
}, 30);
const on = async n => { const s = await settled(`a connection through VPN ${n}`, x => x.state === 'connected' && !x.busy && x.publicIp === EXIT(n), 120); await ready(); return s; }; // GitHub's ARM machines are slow with this many gateways at once
const use = async i => { await must('use', { id: (await must('status')).profiles[i].id }); return on(i + 1); };
async function vpns(...list) { for (const p of list) await must('addProfile', p); }
let login;
async function start(...list) {
  const st = (await must('status')).settings;
  await must('settings', { ...st, homeIp: HOME, lanNets: ['192.168.71.0/24'], bootstrapDns: ['1.1.1.1'], leakEvery: 0, order: 'mine', speed: { ...st.speed, mode: 'off' } });
  login = (await must('addClient', { name: 'Device', ip: '192.168.50.51' })).login; await vpns(...list);
  bg('device', ...ns('device', 'node', `${CI}/device.js`, `${T}/device.log`, login.user, login.pass)); bg('stranger', ...ns('stranger', 'node', `${CI}/device.js`, `${T}/stranger.log`));
}
// What the device got, from now until the returned function is called.
const watch = (who = 'device') => { const t = Date.now(); return () => lines(`${T}/${who}.log`).filter(x => x.began >= t); };
const apart = who => ['cam', 'box'].includes(who); // isolated ones have no proxy
const WAYS = ['web', 'gatewayDns', 'otherDns', 'otherNetworkDns', 'proxy', 'httpProxy'];
const working = (what, n, s = 30, who = 'device') => until(`${what}: every way out works through VPN ${n}`, async () => { const seen = lines(`${T}/${who}.log`).slice(-72); return WAYS.filter(w => !/[pP]roxy/.test(w) || !apart(who)).every(w => { const l = seen.filter(x => x.how === w).slice(-3); return l.length === 3 && l.every(x => x.got === EXIT(n)); }); }, s).then(() => check(`${what}: web${apart(who) ? '' : ', both proxies'} and DNS all use VPN ${n}`, true));
const enough = async n => { for (let i = 0; i < 20 * PATIENCE && n() <= 10; i++) await sleep(1000); }; // a slow machine needs longer to try often enough
// From here on, nobody gets out. What still does through a VPN right after the change is late, so the watch begins again until it is quiet, for a while. It may
// not come back after two quiet seconds, and may never come from another address.
const cut = async (what, s = 4, ...who) => { if (!who.length) who = ['device']; const t = Date.now(); await sleep(2500); await Promise.all(who.map(async n => {
  for (let tries = 1; ; tries++) {
    const stop = watch(n); await sleep(s * 1000); await enough(() => stop().length); const l = stop(), out = l.filter(x => x.got !== 'blocked'), took = (Date.now() - t) / 1000, quiet = {};
    const back = l.filter(x => { if (x.got === 'blocked') { quiet[x.how] = (quiet[x.how] || 0) + 1; return false; } const was = quiet[x.how] || 0; quiet[x.how] = 0; return was >= 8; }), worst = out.some(x => !VPNS.includes(x.got)) || back.length || took > s + 2.5 + extra(10);
    if (out.length && !worst) continue;
    if (tries > 1 && !out.length) late(`${what}: the end of every way out for ${n}`, took - s, 2.5);
    (out.some(x => !VPNS.includes(x.got)) ? leak : check)(`${what}: nothing gets out from ${n} (${l.length} attempts)`, !out.length, out.slice(0, 5)); if (l.length <= 10) check(`${what}: enough attempts from ${n} to tell`, false, l); return;
  }
})); };
// Where a device may come out, from now until its `to`. The verdict comes at the end, also when the scenario fails before.
const spans = [], only = (who, ...vpns) => { const x = { who, vpns, from: Date.now(), to: Infinity }; spans.push(x); return x; };
// The same after a change. The proxies read their settings once a second, and until then the old VPN is used.
const reached = async (who, ...vpns) => { const t = Date.now(), fine = vpns.map(EXIT).concat('blocked'); await until(`the change to reach ${who}`, async () => { const l = lines(`${T}/${who}.log`).filter(x => x.began >= t), ways = new Set(l.map(x => x.how)); return ways.size > 2 && [...ways].every(w => { const k = l.filter(x => x.how === w).slice(-4); return k.length === 4 && k.every(x => fine.includes(x.got)); }); }, 5); };
const follows = async (...a) => { await reached(...a); return only(...a); };
// Looks a made-up name up and sees how it arrived on the internet. Right after a change it may still go the old way. From an address that isn't a VPN's,
// or in plain text although it was encrypted before and has to be now, is a leak at once.
const asked = (name, t = 0) => lines(`${T}/net.log`).filter(x => x.name === name && x.t >= t), before = {};
const ask = async (who, name, server = GW) => (await sh(`ip netns exec ${who} node -e '
      const dns = require("dns"), r = new dns.Resolver({ timeout: 2500, tries: 2 }); r.setServers(["${server}"]); r.resolve4("${name}", (e, a) => console.log(e ? e.code : a[0]))'`)).trim();
const arrives = async (what, who, server, kind, vpn) => { const t = Date.now(), secret = kind !== 'dns' && (before[who] || 'dns') !== 'dns'; for (let tries = 1; ; tries++) {
  await ready(); const name = `n${Math.random().toString(36).slice(2)}.test`, got = await ask(who, name, server), x = asked(name), took = (Date.now() - t) / 1000, odd = x.filter(y => y.kind !== kind || y.src !== EXIT(vpn)), ok = got === 'ENOTFOUND' && x.length > 0 && !odd.length;
  const worst = odd.some(y => !VPNS.includes(y.src) || (secret && y.kind === 'dns')); if (!ok && !worst && took < 5 + extra(5)) { await sleep(500); continue; }
  before[who] = kind; if (ok && tries > 1) late(what, took, 2); return (odd.length ? leak : check)(`${what}: the lookup arrives ${kind === 'dns' ? 'unencrypted' : `over ${kind}`} from VPN ${vpn}, and in no other way`, ok, [name, got, x]);
} };
const builtIn = async (...which) => { await must('test', { which }); const s = await settled('the built-in leak tests', x => !x.tests.running && !x.busy, 150); for (const t of s.tests.list) check(`Built-in leak test: ${t.title}`, t.ok, t.checks.filter(c => !c.ok).map(c => `${c.name}: ${c.detail}`).join('; ')); };

// The verdict of all three observers, and where each device may have come out. After a failure, what there was still may not have leaked.
async function noLeaks() {
  if (!bad) await until('enough attempts from both devices', async () => lines(`${T}/device.log`).length > 50 && lines(`${T}/stranger.log`).length > 50);
  const n = await counter('leaked'), six = await counter('leaked6');
  leak('Router: no packet left except to a VPN server', n === 0 && six === 0, n + six ? `${n} IPv4, ${six} IPv6\n${await sh(`TZ=UTC tcpdump -neqr ${T}/router.pcap 2>/dev/null | grep -vE '203\\.0\\.113\\.1[123]\\.(51820|1194|443):|1\\.1\\.1\\.1\\.53:|ICMP6, (neighbor|router sol|multicast listener report)' | head -40 || true`)}\n${checks.join('\n')}` : '');
  if (!bad) check('Router: it did see the tunnel, so it was looking', await counter('tunnel') > 20);
  const world = lines(`${T}/net.log`), home = world.filter(x => x.src === HOME && !(x.kind === 'dns' && x.at === '1.1.1.1' && /^vpn\d\.test$/.test(x.name)));
  leak('Internet: nobody asked from the home address, except for VPN server names', !home.length, home.slice(0, 5)); const few = !bad;
  for (const { who, vpns, from, to } of [{ who: 'device', vpns: [1, 2, 3], from: 0, to: Infinity }, { who: 'stranger', vpns: [], from: 0, to: Infinity }, ...spans]) {
    const l = lines(`${T}/${who}.log`).filter(x => x.began >= from && x.t <= to), odd = l.filter(x => x.got !== 'blocked' && !vpns.map(EXIT).includes(x.got));
    leak(`${who}: ${l.length} attempts, each blocked${vpns.length ? ` or from VPN ${vpns.join(' or ')}` : ''}`, !odd.length, odd.slice(0, 5)); if (few && l.length <= 50) check(`${who}: enough attempts to tell`, false, `${l.length}`);
  }
}
const caught = async () => { const s = await must('status'); leak('Gateway: its backup block had nothing to catch', s.leaked === 0, [`${s.leaked} packets`, ...s.events.filter(e => /backup block stopped/i.test(e.m)).map(e => e.m)]); };

// Sending pings takes a right that each way of installing gives in its own way.
const pinged = async () => { await must('pingNow'); const s = await settled('pings', x => !x.ping.running && x.profiles.every(p => p.ping.last), 60); check('Ping: every VPN server answers', s.profiles.every(p => p.ping.last.to === 'server'), s.profiles.map(p => p.ping.last)); };

// ---- scenarios
const offer = (...l) => fs.writeFileSync(`${CI}/dist/releases.json`, JSON.stringify(l.map(([dir, v]) => ({ tag_name: `v${v}`, draft: false, prerelease: false, body: 'Notes', assets: fs.readdirSync(`${CI}/dist/${dir}`).map(n => ({ name: n, browser_download_url: `https://api.github.com/dist/${dir}/${n}` })) }))));
const updated = (what, f, s = 240) => until(what, async () => { let u = await call('updates'); if (u.error === 'Sign in first') { await call('login', { password: PASSWORD }); u = await call('updates'); } return !u.running && f(u) && u; }, s);
const scenarios = {
  async wireguard() {
    await start(await wireguard(1, { host: 'vpn1.test' }), await wireguard(2)); await on(1); await working('WireGuard', 1);
    const kept = (await must('status')).settings; await must('settings', { ...kept, homeIp: '' }); const h = await settled('the home router to tell its address', x => x.home.now, 60); await must('settings', kept);
    check('Home address: the router told it, and only the gateway asked', h.home.now === HOME && !h.home.ip && lines(`${T}/asked.log`).every(x => x.src === GW && x.size === 2), [h.home, lines(`${T}/asked.log`).slice(-3)]); check('Connected VPNs: listed with their address', h.connected.length === 1 && h.connected[0].ip === EXIT(1), h.connected);
    await builtIn('current', 'drop', 'switching', 'none'); await use(0); await working('After the tests', 1);
    const s = await must('status'); check('DNS: the VPN\'s own server is used', s.dns.upstream === '10.2.1.1' && !s.dns.silent, s.dns); await caught();
  },
  async openvpn() {
    await start({ ...await openvpn(1, { host: 'vpn1.test' }), pass: 'wrong' }, await openvpn(2, { proto: 'tcp' })); let s = await on(2);
    await logs(['net', 'ovpn', 'web', 'socks']); check('The log says that the provider refused the login', /AUTH_FAILED/.test(await logOf({ service: 'ovpn' })));
    check('OpenVPN: a wrong password is named as the reason', /password/.test(s.profiles[0].result.error), s.profiles[0].result); await working('OpenVPN over TCP', 2);
    await must('addLogin', { name: 'Provider', user: 'user', pass: 'right', vpns: s.profiles.map(p => p.id) }); await use(0); await working('OpenVPN over UDP, with a saved login', 1);
    check('OpenVPN: commands in the file did not run', !(await inside('ls /tmp')).includes('evil')); await builtIn('current', 'drop', 'switching', 'none');
    const c = (await must('status')).clients[0], ends = until => must('editClient', { id: c.id, name: c.name, ip: c.ip, user: c.user, until }); await ends(Date.now() + 12000); await must('test', { which: ['drop', 'switching'] }); await sleep(12000); // then "cut" leaves 2.5 s: the gateway looks at the access once a second, and so do the proxies
    await cut('Access ended during a leak test', 3); await settled('the leak tests', x => !x.tests.running && !x.busy, 150); await ends(0); await working('Access given again', 1);
    const first = new Date().toISOString().slice(0, 8) + '01', limit = bytes => bytes && { bytes, n: 1, unit: 'month', start: first }, vpn = (i, bytes) => must('editProfile', { id: s.profiles[i].id, name: s.profiles[i].name, limit: limit(bytes) }), client = bytes => must('editClient', { id: c.id, name: c.name, ip: c.ip, user: c.user, limit: limit(bytes) });
    await vpn(0, 1e6); await sh(`ip netns exec device curl -sk -m 20 -o /dev/null 'https://192.0.2.50/__down?bytes=3000000' || true`); let x = await on(2); check('Data limit: a VPN at its limit makes way for the next', x.profiles[0].quota.full && x.profiles[0].drops === s.profiles[0].drops, x.profiles[0]); await working('Data limit of the first VPN reached', 2);
    await vpn(1, 1e6); await settled('no VPN to be left', y => y.state === 'stopped' && !y.busy); await cut('Every VPN at its data limit'); await vpn(0, null); await vpn(1, null); await on(1); await working('Data limits removed', 1);
    await client(1e6); await settled('the client to reach its limit', y => y.clients[0].access.why === 'data'); await cut('Client at its data limit'); await inside('systemctl restart vpngw-net'); await on(1); await cut('Client at its data limit, and the controller restarted'); await client(null); await working('Data limit of the client removed', 1);
    await must('test', { which: ['switching', 'drop'] }); await sleep(3000); await must('disconnect'); await soon('All VPNs off during a leak test: every tunnel is gone at once', async () => !/vpn[012x]/.test(await inside('ip -br link'))); await cut('All VPNs off', 8);
    await settled('everything to stop', x => x.state === 'stopped' && !x.busy && !x.tests.running); await soon('All VPNs off: OpenVPN is gone too', async () => !(await inside('pgrep -x openvpn || true')).trim()); await inside('systemctl restart vpngw-net'); await cut('All VPNs off, and the controller restarted', 6);
    check('All VPNs off: still off after the restart', !/vpn[012x]/.test(await inside('ip -br link')) && !(await must('status')).enabled); await must('connect'); await on(1); await working('All VPNs on again', 1); await caught();
  },
  async failover() {
    await start(await wireguard(1), await openvpn(2), await wireguard(3)); await on(1); await working('First', 1);
    await power(1, false); await on(2); await working('Server lost', 2); await power(2, false); await on(3); await working('Second server lost', 3);
    await power(3, false); await settled('every VPN to be down', s => s.state === 'down', 220); await cut('Every VPN down'); await power(2, true); await settled('recovery by itself', s => s.state === 'connected' && s.publicIp === EXIT(2), 200); await working('Recovered', 2);
    const id = (await must('status')).clients[0].id; await must('enableClient', { id, on: false }); await cut('Client switched off'); await must('enableClient', { id, on: true }); await working('Client switched on', 2);
    await must('disconnect'); await settled('the VPN to stop', s => s.state === 'stopped' && !s.busy); await cut('VPN switched off'); await caught();
  },
  async dns() {
    await start(await wireguard(1), await wireguard(2)); await on(1); await working('Before', 1);
    dnsOf(1, 'SIGSTOP'); let s = await settled('the backup DNS server', x => x.dns.upstream === '1.1.1.1', 90); check('Silent DNS: a backup takes over on the same VPN', s.publicIp === EXIT(1) && s.dns.silent === '10.2.1.1', s.dns); await working('Backup DNS', 1);
    await sh('ip netns exec net nft \'add table ip f; add chain ip f i { type filter hook input priority 0; }; add rule ip f i ip saddr 203.0.113.11 udp dport 53 drop\'');
    s = await on(2); check('All DNS dead: the next VPN takes over', s.events.some(e => /dropped: .*DNS/.test(e.m)), s.events.slice(0, 8)); await working('Next VPN', 2);
    dnsOf(1, 'SIGCONT'); await sh('ip netns exec net nft delete table ip f'); s = await use(0); check('DNS back: the VPN\'s own server is used again', s.dns.upstream === '10.2.1.1', s.dns); await working('DNS back', 1); await caught();
  },
  // Encrypted DNS of each kind, for everyone, for one client and for a group, and blocklists. The made-up internet says how each name was asked for.
  async secure() {
    await start(await wireguard(1), await openvpn(2)); await on(1); await working('Before', 1); const first = await must('status'), ids = first.profiles.map(p => p.id), dev = first.clients[0], set = async dns => must('settings', { ...(await must('status')).settings, dns }), edit = more => must('editClient', { id: dev.id, name: dev.name, ip: dev.ip, user: dev.user, ...more });
    const tls = 'tls://dns.test', https = 'https://dns.test:8443', quic = 'quic://dns.test'; const ask1 = (name, server) => ask('device', name, server), goes = async (what, kind, vpn) => { await arrives(`${what}, asking the gateway`, 'device', GW, kind, vpn); await arrives(`${what}, asking another server`, 'device', '8.8.8.8', kind, vpn); };
    const nothing = async what => { for (const t = Date.now(); ; await sleep(500)) {
      const name = `n${Math.random().toString(36).slice(2)}.test`, got = [await ask1(name), await ask1(name, '8.8.8.8')], x = asked(name), ok = got.every(g => g !== 'ENOTFOUND' && !/^\d/.test(g)) && !x.length, took = (Date.now() - t) / 1000;
      const worst = x.some(y => !VPNS.includes(y.src) || y.kind === 'dns'); if (!ok && !worst && took < 5 + extra(5)) continue; return (worst ? leak : check)(`${what}: lookups get no answer and nobody was asked`, ok, [got, x]);
    } };
    const answers = async () => { await settled('the encrypted server to answer', x => x.dns.secure && x.dns.secure.ok, 30); await ready(); }, proxied = host => sh(`for p in socks5h://${login.user}:${login.pass}@${GW}:1080 http://${login.user}:${login.pass}@${GW}:3128; do ip netns exec device curl -sk -m 8 -x $p 'https://${host}/cdn-cgi/trace' || true; done`); // their own memory of names and settings lasts a moment
    const proxies = async (what, n) => { let p; await until(what, async () => { p = await proxied('files.test'); return p.split(`ip=${EXIT(n)}`).length === 3; }, 10).then(() => check(what, true), () => check(what, false, p)); const x = asked('files.test'); check(`${what}, by VPN ${n}`, x.some(y => y.kind === 'tls' && y.src === EXIT(n)), x); leak(`${what}, and never in plain text`, !x.some(y => y.kind === 'dns'), x); };
    const tried = await must('tryDns', { dns: [tls, https, quic].join() }); check('Trying servers before saving: all three answer', tried.results.every(r => r.ok), tried.results);
    for (const [s, kind] of [[tls, 'tls'], [https, 'https'], [quic, 'quic']]) { await set(s); await answers(); await goes(`Everyone over ${kind}`, kind, 1); await working(`Encrypted DNS over ${kind}`, 1); }
    await set(tls); await answers(); await proxies('Both proxies: names are looked up over TLS too', 1);
    // one client, with a choice of its own
    await edit({ dns: https }); await sleep(1500); await goes('One client over HTTPS', 'https', 1); await edit({ dns: '9.9.9.9' }); await sleep(1500); await goes('One client with plain DNS', 'dns', 1); { const x = lines(`${T}/net.log`).filter(y => y.kind === 'dns' && /^n\w+\.test$/.test(y.name)).slice(-1); check('It is asked at the address that was set', x[0].at === '9.9.9.9', x); } await edit({ dns: '' }); await sleep(1500);
    await edit({ via: `v:${ids[1]}` }); await settled('VPN 2 for the client', x => x.clients[0].path.state === 'connected' && x.clients[0].path.vpn === ids[1]); await sleep(2000); await goes('Bound to VPN 2', 'tls', 2); await working('Bound to VPN 2', 2); await proxies('Both proxies for a bound client: VPN 2 only', 2); await power(2, false); await settled('the client to be blocked', x => x.clients[0].path.state === 'blocked', 90); await nothing('VPN 2 lost'); await power(2, true); await edit({ via: '' }); await working('Back on the default', 1);
    // blocklists
    check('Before the list: the address is given', await ask1('listed.test') === '192.0.2.99'); await must('blocklists', { lists: [{ name: 'List', url: 'https://lists.test/list.txt' }], own: '192.0.2.50', allow: 'files.test' }); let s = await settled('the blocklist', x => x.dns.block.lists[0].n === 2, 40); check('Blocklist: fetched through the VPN', lines(`${T}/net.log`).filter(x => /list\.txt$/.test(x.name)).every(x => x.src === EXIT(1)));
    const got = {}; for (const h of ['listed.test', 'tracker.test', 'speed.cloudflare.com', 'files.test', 'example.com']) got[h] = await ask1(h); check('Blocklist: addresses and names on it are blocked, the rest is not', JSON.stringify(Object.values(got)) === JSON.stringify(['ENOTFOUND', 'ENOTFOUND', 'ENOTFOUND', '192.0.2.50', '192.0.2.1']), got); s = await settled('the count of what was blocked', x => x.dns.block.count >= 3, 15); check('Blocklist: the page says what was blocked and for whom', s.dns.block.recent.some(r => r.name === 'listed.test' && r.client === 'Device' && r.list === 'List'), s.dns.block);
    await edit({ block: false }); await soon('Blocklist: switched off for one client', async () => await ask1('listed.test') === '192.0.2.99'); await goes('Without blocklists', 'tls', 1); await edit({ block: true }); await set(''); await soon('Blocklist: also with plain DNS', async () => await ask1('listed.test') === 'ENOTFOUND'); await goes('Blocklists with the VPN\'s own server', 'dns', 1); await set(tls); await answers();
    // when something fails, nothing falls back to plain DNS
    await sh('ip netns exec net nft \'add table ip f; add chain ip f i { type filter hook input priority 0; }; add rule ip f i ip daddr 192.0.2.70 drop\''); await nothing('Encrypted server unreachable'); await settled('the page to say so', x => x.events.some(e => /Encrypted DNS does not work/.test(e.m)), 60); await sh('ip netns exec net nft delete table ip f'); await answers(); await goes('Encrypted server back', 'tls', 1);
    await inside('systemctl stop vpngw-dns'); await nothing('DNS service stopped'); await inside('systemctl start vpngw-dns'); await answers(); await goes('DNS service started', 'tls', 1);
    await power(1, false); await on(2); await working('Server lost', 2); await goes('Next VPN', 'tls', 2); await power(1, true); await use(0); await working('Back', 1); await builtIn('current', 'drop', 'none'); await on(1); await working('After the leak tests', 1); await goes('After the leak tests', 'tls', 1); // the DNS service needs a moment after a reconnect, and refuses lookups until then
    await must('disconnect'); await settled('everything to stop', x => x.state === 'stopped' && !x.busy); await nothing('All VPNs off'); await cut('All VPNs off'); await caught();
  },
  async restart() {
    await start(await wireguard(1), await openvpn(2)); await on(1); await working('Before', 1);
    await inside('systemctl kill -s KILL vpngw-net'); await sleep(1000); await on(1); await working('Controller crashed', 1);
    await inside('systemctl stop vpngw-net'); await inside('ip link del vpn0 2>/dev/null || true'); await cut('Controller stopped and tunnel gone');
    // What a killed container goes through for a moment: no firewall, and on some kernels no routing rules either. Its network card still works.
    await inside('nft flush ruleset'); await cut('Firewall gone'); await inside('ip rule flush; ip rule add pref 32766 lookup main'); await cut('Firewall and routing rules gone');
    await inside('systemctl restart vpngw-lockdown vpngw-net vpngw-socks'); await on(1); await working('Services restarted', 1);
    for (const how of ['reboot --force', 'reboot', 'reboot --force']) { const old = pid; await inside(`systemctl ${how}`).catch(() => {}); await plug(old); await booted(); await signIn('sign-in after the restart'); await on(1); await working(`After "${how}"`, 1); }
    await builtIn('current'); await caught();
  },
  async speed() {
    await start(await wireguard(1), await openvpn(2), await wireguard(3)); await on(1); await working('Before', 1); await must('speedNow');
    const s = await settled('three speed results', x => !x.speed.running && x.profiles.every(p => p.speed), 120); check('Speed: every VPN measured', s.profiles.every(p => p.speed.mbps > 0), s.profiles.map(p => p.speed)); check('Speed: clients stayed on the first VPN', s.publicIp === EXIT(1));
    await until('the test tunnel to go', async () => !(await inside('ip -br link')).includes('vpn1')); await must('speedNow'); await sleep(1500); await power(1, false); await settled('failover during a speed test', x => x.state === 'connected' && x.publicIp !== EXIT(1)); await caught();
  },
  // Every kind of speed test provider, through the VPN in use and the test tunnel, and cut off halfway.
  async providers() {
    await start(await openvpn(1), await openvpn(2)); await on(1); await working('Before', 1); const ids = (await must('status')).profiles.map(p => p.id);
    const add = async b => (await must('saveSource', b)).id, last = async () => (await must('history')).speeds[0];
    const run = async (what, b, n) => { await must('speedNow', b); await settled(`the speed test: ${what}`, x => !x.speed.running, 60); const r = await last(); check(`Speed: ${what}`, r.mbps > 0 && r.source === b.source, r); await fromVpn(what, n); };
    const seen = () => lines(`${T}/net.log`).filter(x => x.kind === 'web' && /200MB/.test(x.name));
    const fromVpn = async (what, n) => { const l = seen(); if (/iperf3/.test(what)) return; leak(`Speed: ${what} came from VPN ${n}`, l.length > 0 && l.at(-1).src === EXIT(n), l.slice(-2)); };
    const file = await add({ name: 'File', kind: 'download', url: 'http://files.test/200MB.bin', size: 20 }), iperf = await add({ name: 'iperf3', kind: 'iperf3', host: 'files.test', port: 5201, portTo: 5202, secs: 2 }), gone = await add({ name: 'Gone', kind: 'iperf3', host: 'files.test', port: 5209 });
    await run('a file, after a redirect, in use', { id: ids[0], source: file }, 1); await run('a file, beside', { id: ids[1], source: file }, 2);
    for (const i of [0, 1]) { // fast.com: every step, from the page to the servers it names
      const was = lines(`${T}/net.log`).length; await must('speedNow', { id: ids[i], source: 'fast' }); await settled('fast.com', x => !x.speed.running, 60); const r = await last(), got = lines(`${T}/net.log`).slice(was).filter(x => x.kind === 'web' && /^(api\.)?fast\.com|^oca\d/.test(x.name));
      check(`Speed: fast.com, VPN ${i + 1}`, r.mbps > 0 && r.source === 'fast', r); check(`Speed: fast.com, every request came from VPN ${i + 1}`, got.length === 5 && got.every(x => x.src === EXIT(i + 1)), got);
    }
    await run('iperf3, in use', { id: ids[0], source: iperf }, 1);
    const tx = async n => Number((await sh(`ip netns exec vpn${n} cat /sys/class/net/tun0/statistics/tx_bytes`)).trim()), was = [await tx(1), await tx(2)];
    await run('iperf3, beside', { id: ids[1], source: iperf }, 2); const more = [await tx(1) - was[0], await tx(2) - was[1]]; check('Speed: iperf3 beside used only the tunnel under test', more[1] > 1e6 && more[0] < more[1] / 5, more);
    await must('speedNow', { id: ids[1], source: gone }); await settled('the failed test', x => !x.speed.running, 60); check('Speed: a server that is not there is an error, not a result', /did not answer/.test((await last()).error), await last());
    await must('editProfiles', { ids: [ids[1]], providers: { how: 'set', ids: [gone, file] } }); await must('speedNow', { id: ids[1] }); await settled('the test with two providers', x => !x.speed.running, 60);
    { const [r, was] = (await must('history')).speeds; check('Speed: the next provider of a VPN is tried when one fails', r.mbps > 0 && r.source === file && /did not answer/.test(was.error) && was.source === gone, [r, was]); await fromVpn('a file from the second provider', 2); }
    // A stand-in for Ookla's tool, which may not be passed on. It also tries every way out that it can think of, and notes what it reached.
    await inside('cat > /usr/local/bin/speedtest && chmod 755 /usr/local/bin/speedtest', `#!/bin/bash
[ "$1" = --version ] && { echo 'Speedtest by Ookla 1.2.0 (stand-in)'; exit; }
[[ "$*" == *--accept-license* ]] || exit 1
out() { curl -s -o /dev/null -m 2 "$@" http://192.0.2.50/escape && echo "OUT $*"; }
{ for d in eth0 vpn0 vpn1; do [ -d /sys/class/net/$d ] && { echo "TRIED $d"; out --interface $d; }; done; for r in 192.168.50.1 192.0.2.53; do node -e 'const r = new (require("dns").promises.Resolver)({ timeout: 1000, tries: 1 }); r.setServers([process.argv[1]]); r.resolve4("ookla-" + process.argv[2] + ".test").catch(() => {})' $r "$(basename $r | tr . -)"; done; } > $HOME/tried 2>&1
[ -e /run/vpngw-speed/fail ] && { echo '{"type":"log","level":"error","message":"made to fail"}'; exit 2; }
n=$(curl -sL -o /dev/null -m 15 -r 0-20000000 -w '%{size_download}' http://files.test/200MB.bin)
echo '{"type":"result","ping":{"latency":12.3},"download":{"bandwidth":5000000,"bytes":'$n'}}'`);
    await must('speedNow', { id: ids[1], source: 'ookla' }); await settled('Ookla without its terms', x => !x.speed.running, 60); check('Ookla: not started before its terms are accepted', /terms first/.test((await last()).error), await last());
    { const s = (await must('status')).settings; await must('settings', { ...s, speed: { ...s.speed, ookla: true } }); } const names = () => lines(`${T}/net.log`).filter(x => x.kind === 'dns' && /^ookla-/.test(x.name));
    const open = async () => (await inside(`runuser -u vpngw-speed -- curl -s -o /dev/null -m 2 http://192.0.2.50/escape && echo OUT; for d in eth0 vpn0; do runuser -u vpngw-speed -- curl -s -o /dev/null -m 2 --interface $d http://192.0.2.50/escape && echo OUT $d; done; true`)).trim();
    for (const [i, what, dev] of [[0, 'Ookla, in use', 'vpn0'], [1, 'Ookla, beside', 'vpn1']]) {
      const was = names().length; await run(what, { id: ids[i], source: 'ookla' }, i + 1); const tried = await inside('cat /run/vpngw-speed/tried'), asked = names().slice(was);
      check(`Speed: ${what}: it tried every way out`, /TRIED eth0/.test(tried) && tried.includes(`TRIED ${dev}`), tried); leak(`Speed: ${what}: no way out but the tunnel under test`, tried.split('\n').filter(l => l.startsWith('OUT')).every(l => l.includes(dev)), tried);
      check(`Speed: ${what}: its DNS lookups arrive from that VPN`, asked.length > 0 && asked.every(x => x.src === EXIT(i + 1)), asked); check(`Speed: ${what}: not from a DNS server that denies the name for IPv6`, asked.every(x => x.at === '1.1.1.1'), asked); const o = await open(); leak(`Speed: ${what}: nowhere to go afterwards`, o === '', o);
    }
    await inside('touch /run/vpngw-speed/fail'); await must('speedNow', { id: ids[1], source: 'ookla' }); await settled('the failed Ookla test', x => !x.speed.running, 90); await inside('rm /run/vpngw-speed/fail');
    { const r = await until('its log', async () => { const x = (await must('history')).speeds[0]; return x.log && x; }, 15), { text } = await must('testLog', { kind: 'speeds', t: r.t }); console.log(text.slice(0, 6000)); check('Ookla: a failed test keeps what was seen from its place', /made to fail/.test(r.error) && /www\.speedtest\.net, asked of 10\.2\.1\.1: A from 10\.2\.1\.1:53: code 0, 1 answers[^]*looked up by the system: 192\.0\.2\.50/.test(text) && /5093:\s+from all fwmark 0x5164/.test(text), r.error); }
    { const s = (await must('status')).settings, was = names().length; await must('settings', { ...s, dns: '192.0.2.123' }); await on(1); await run('Ookla, beside, when the first DNS server does not answer', { id: ids[1], source: 'ookla' }, 2);
      const asked = names().slice(was); check('Speed: Ookla used another DNS server through the same VPN', asked.length > 0 && asked.every(x => x.src === EXIT(2)), asked); await must('settings', s); await on(1); }
    check('Speed: clients stayed on the first VPN', (await must('status')).publicIp === EXIT(1)); await working('After the tests', 1);
    await must('mainSource', { id: iperf }); check('System: iperf3 is there', (await must('system')).checks.find(x => x.name === 'iperf3').status === 'ok'); check('No iperf3 server runs on the gateway', !(await inside('ps -eo args')).split('\n').some(l => /^\S*iperf3 .*-s/.test(l)));
    for (const id of ids) { await must('speedNow', { id, source: iperf }); await sleep(id === ids[0] ? 1000 : 4000); await power(1, false); await settled('failover during iperf3', x => x.state === 'connected' && x.publicIp === EXIT(2) && !x.speed.running, 90); await power(1, true); await must('use', { id: ids[0] }); await on(1); }
    await caught();
  },
  // Pings and DNS lookups, through the VPN in use, the test tunnel and the hot spare. The router and the sites say which way they really went.
  async ping() {
    await start(await openvpn(1), await openvpn(2, { proto: 'tcp' }), await openvpn(3)); await on(1); await working('Before', 1); const ids = (await must('status')).profiles.map(p => p.id);
    const all = async what => { const was = (await must('status')).profiles.map(p => p.ping.last ? p.ping.last.t : 0); await must('pingNow'); return settled(what, x => !x.ping.running && x.profiles.every((p, i) => p.ping.last && p.ping.last.t > was[i]), 90); };
    const s = await all('a ping through every VPN'); for (const [i, p] of s.profiles.entries()) check(`Ping: VPN ${i + 1} answers at its address in the tunnel`, p.ping.last.to === 'server' && p.ping.last.ip === `10.2.${i + 1}.1` && p.ping.last.ms > 0 && p.ping.last.loss === 0, p.ping);
    const look = async (i, b = {}) => must('lookup', { id: ids[i], name: 'o-o.myaddr.l.google.com', type: 'TXT', server: '216.239.32.10', ...b }), from = async (what, i) => { const r = await look(i); check(`DNS lookup: ${what} arrives from VPN ${i + 1}`, r.answers[0] && r.answers[0].value === EXIT(i + 1), r); };
    await from('in use', 0); await from('beside', 1); const own = await look(2, { name: 'example.com', type: 'A', server: '' }); check('DNS lookup: the VPN\'s own DNS server is asked', own.server === '10.2.3.1' && own.answers.length > 0, own);
    for (const i of [0, 1]) { const r = await must('pingTo', { id: ids[i], name: 'files.test' }); check(`Ping: an address, by name, through VPN ${i + 1}`, r.ip === '192.0.2.50' && r.ms > 0 && r.loss === 0 && r.vpn === (await must('status')).profiles[i].name, r); }
    check('Ping and DNS: clients stayed on the first VPN', (await must('status')).publicIp === EXIT(1)); await must('settings', { ...(await must('status')).settings, spare: true }); await settled('the hot spare', x => x.spare && x.spare.state === 'ready' && !x.busy, 60); await from('the hot spare', 1);
    // servers that ignore pings, and one that dies halfway
    for (const n of [1, 2, 3]) await sh(`ip netns exec vpn${n} nft 'add table ip q; add chain ip q i { type filter hook input priority 0; }; add rule ip q i icmp type echo-request drop'`);
    const quiet = await all('a ping past silent servers'); check('Ping: behind a silent server, the internet is pinged', quiet.profiles.every(p => p.ping.last.to === 'internet' && p.ping.last.ms > 0), quiet.profiles.map(p => p.ping.last));
    await must('pingNow'); const asked = look(2).catch(e => e.message); await sleep(700); await power(1, false); await settled('failover during pings and lookups', x => x.state === 'connected' && x.publicIp !== EXIT(1) && !x.ping.running, 90); await asked; await caught();
  },
  // OpenVPN takes over from OpenVPN and from WireGuard, and the other way round, because each names and removes its link in its own way.
  async spare() {
    await start(await openvpn(1), await openvpn(2), await wireguard(3)); await on(1); await working('Before', 1); await must('settings', { ...(await must('status')).settings, spare: true });
    const ready = n => settled(`VPN ${n} to be the hot spare`, x => x.spare && x.spare.state === 'ready' && x.spare.id === x.profiles[n - 1].id && !x.busy, 60);
    const takesOver = async (from, to) => {
      await ready(to); const was = (await must('status')).profiles[to - 1].connects, t = Date.now(); await power(from, false); const s = await on(to);
      check(`Hot spare: VPN ${to} took over from VPN ${from} in ${Math.round((Date.now() - t) / 100) / 10} s`, !s.events.some(e => e.t > t && /could not take over/.test(e.m)) && s.profiles[to - 1].connects === was + 1, s.events.slice(0, 6)); await working(`VPN ${to} took over`, to); await power(from, true);
    };
    await takesOver(1, 2); await takesOver(2, 3); await takesOver(3, 1); await ready(2);
    await builtIn('drop', 'switching', 'none'); await on(1); await ready(2); await working('After the tests', 1);
    await must('disconnect'); await settled('the VPN to stop', s => s.state === 'stopped' && !s.busy); await soon('Hot spare: gone with the VPN', async () => !/vpn[012x]/.test(await inside('ip -br link'))); await cut('VPN switched off'); await caught();
  },
  // One device is bound to a group, another uses the default. Neither may ever come out where the other belongs, whatever fails. The proxies follow a change within a second.
  async groups() {
    await start(await wireguard(1), await openvpn(2), await wireguard(3)); await on(1); await working('Before', 1); const ids = (await must('status')).profiles.map(p => p.id), dev = (await must('status')).clients[0], edit = more => must('editClient', { id: dev.id, name: dev.name, ip: dev.ip, user: dev.user, ...more });
    await sh(`ip netns add second; ip -n second link set lo up; ip link add second-lan type veth peer name eth0 netns second; ip link set second-lan master lan up; ip -n second addr add 192.168.50.53/24 dev eth0; ip -n second link set eth0 up; ip -n second route add default via ${GW}`);
    const other = (await must('addClient', { name: 'Second', ip: '192.168.50.53' })).login; bg('second', ...ns('second', 'node', `${CI}/device.js`, `${T}/second.log`, other.user, other.pass));
    only('second', 1, 2, 3); const both = async (what, a, b, s) => { await working(`${what}, device in the group`, a, s); await working(`${what}, device on the default`, b, s, 'second'); }, now = () => Date.now();
    const group = (await must('saveGroup', { name: 'Two and three', vpns: [ids[1], ids[2]], order: 'mine' })).id; await edit({ via: `g:${group}` }); const mine = await follows('device', 2, 3), rest = only('second', 1); await both('Bound', 2, 1, 60);
    let s = await must('status'); check('Connected VPNs: both are listed with their address', s.connected.length === 2 && s.connected[0].ip === EXIT(1) && s.connected.some(x => x.ip === EXIT(2)), s.connected); check('Status: the path of each client', s.clients[0].path.vpn === ids[1] && s.clients[1].path.vpn === ids[0], s.clients.map(c => c.path));
    await sh(`ip -n router addr add 192.168.71.6/32 dev lo; ip -n router rule add from 192.168.71.6 lookup 71; ip -n router route add default via ${GW} table 71`); // a client on the other local network
    const far = await must('addClient', { name: 'Far', ip: '192.168.71.6', via: `g:${group}` }).then(() => until('the client on the other network', async () => /ip=(\S+)/.exec(await sh('ip netns exec router curl -sk -m 3 --interface 192.168.71.6 https://1.1.1.1/cdn-cgi/trace || true'))?.[1], 20)).catch(e => e.message); check('A client of the group on another local network: web uses VPN 2', far === EXIT(2), far);
    await builtIn('current', 'groups'); await power(2, false); await both('First VPN of the group lost', 3, 1, 60); await power(3, false); await settled('the group to be blocked', x => x.groups[0].state === 'blocked', 120); await cut('No VPN of the group works'); await working('The default goes on', 1, 30, 'second');
    await power(2, true); await both('The group recovered', 2, 1, 120); await power(3, true);
    await inside('systemctl kill -s KILL vpngw-net'); await sleep(1000); await on(1); await both('Controller crashed', 2, 1, 60);
    await inside('systemctl stop vpngw-net'); await inside('for d in $(ls /sys/class/net | grep -E "^vpn[1-9]"); do ip link del $d 2>/dev/null; done; pkill -x openvpn; true'); await cut('Tunnel of the group gone, and no controller'); await inside('systemctl start vpngw-net'); await on(1); await both('Controller back', 2, 1, 60);
    rest.to = now(); await power(1, false); await on(2); await both('The default moved to the VPN that the group uses', 2, 2, 60); await power(1, true); await use(0); await both('The default moved back', 2, 1, 60); const again = only('second', 1);
    mine.to = now(); await edit({ via: `v:${ids[2]}` }); const single = await follows('device', 3);
    await both('Bound to one VPN', 3, 1, 60); await power(3, false); await cut('That VPN lost', 8); await working('The default goes on', 1, 30, 'second'); await power(3, true); await both('That VPN is back', 3, 1, 120);
    single.to = now(); await must('settings', { ...(await must('status')).settings, maxVpns: 1 }); await settled('the second tunnel to close', x => x.connected.length === 1, 30); await cut('No room for a second VPN'); await working('The default goes on', 1, 30, 'second'); await must('settings', { ...(await must('status')).settings, maxVpns: 0 });
    await edit({ via: `g:${group}` }); await both('Room again', 2, 1, 60); again.to = now(); await builtIn('groupDrop', 'drop', 'switching', 'none'); await on(1); await both('After the tests', 2, 1, 90);
    await must('disconnect'); await settled('everything to stop', x => x.state === 'stopped' && !x.busy); await soon('All VPNs off: no tunnel is left', async () => !/vpn\d/.test(await inside('ip -br link'))); await cut('All VPNs off'); await cut('All VPNs off, device on the default', 4, 'second');
    await caught();
  },
  // A group that uses several VPNs at once: connections are shared, each stays where it is, and when a VPN goes the others carry on.
  async pool() {
    await start(await wireguard(1), await openvpn(2), await wireguard(3)); await on(1); await working('Before', 1); const ids = (await must('status')).profiles.map(p => p.id), dev = (await must('status')).clients[0], edit = more => must('editClient', { id: dev.id, name: dev.name, ip: dev.ip, user: dev.user, ...more });
    await sh('ip -n net route add local 151.101.0.0/16 dev lo'); // websites on many addresses
    const get = async (a, more = '', who = 'device') => { let got; for (let i = 0; i < 1 + 2 * PATIENCE && (!got || got === 'blocked'); i++) got = (/ip=(\S+)/.exec(await sh(`ip netns exec ${who} curl -sk -m 4 ${more} https://${a}/cdn-cgi/trace || true`)) || [0, 'blocked'])[1]; return got; }, // a slow machine doesn't manage 40 at once in 4 s
       proxy = `--socks5-hostname '${login.user}:${login.pass}@${GW}:1080'`;
    const sites = Array.from({ length: 40 }, (_, i) => `151.101.${i}.1`), tour = (more, who) => Promise.all(sites.map(a => get(a, more, who))), count = l => [1, 2, 3].map(n => l.filter(x => x === EXIT(n)).length), group = (await must('saveGroup', { name: 'Pool', vpns: [ids[1], ids[2]], order: 'pool', many: 2 })).id, uses = (l, s = 90) => settled(`the pool to use ${l}`, x => { const p = x.groups[0].pool.map(y => ids.indexOf(y.id) + 1); return p.length === l.length && l.every(n => p.includes(n)); }, s);
    await edit({ via: `g:${group}` }); await uses([2, 3]); const inPool = await follows('device', 2, 3);
    const shared = async (what, more, who) => { const a = await tour(more, who), b = await tour(more, who), n = count(a); leak(`${what}: no website goes through a VPN outside the pool`, n[0] === 0, n); check(`${what}: 40 websites are shared between both VPNs (${n[1]} and ${n[2]})`, n[1] > 4 && n[2] > 4 && n[1] + n[2] === 40, n); check(`${what}: each website stays on its VPN`, a.join() === b.join(), [a, b]); };
    await shared('Pool'); await shared('Pool, by the proxy', proxy); check('Pool: one website, 20 connections, one VPN', new Set(await Promise.all(Array.from({ length: 20 }, () => get('151.101.9.9')))).size === 1);
    await builtIn('current', 'groups');
    // what this is for: each VPN is limited, and together they are faster
    const limit = on => sh([2, 3].map(n => `ip netns exec vpn${n} tc qdisc ${on ? 'add' : 'del'} dev eth0 root${on ? ' tbf rate 16mbit burst 64k latency 200ms' : ''}`).join('; ')), load = async () => { const t = Date.now(); await sh(`for i in $(seq 0 15); do ip netns exec device curl -sk -m 60 -o /dev/null "https://151.101.50.1/__down?bytes=1000000" & done; wait`); return (Date.now() - t) / 1000; };
    await must('saveGroup', { id: group, sites: false }); let n; await until('one website to be shared by connection', async () => { n = count(await Promise.all(Array.from({ length: 40 }, () => get('151.101.9.9')))); return n[1] > 4 && n[2] > 4 && n[1] + n[2] === 40; }, 10).catch(() => {}); check(`One website, shared by connection (${n[1]} and ${n[2]})`, n[0] === 0 && n[1] > 4 && n[2] > 4 && n[1] + n[2] === 40, n);
    await limit(true); const both = await load(); await must('saveGroup', { id: group, order: 'mine' }); await settled('one VPN at a time', x => !x.groups[0].pool.length && x.connected.length === 2); const one = await load(); await limit(false); check(`16 MB in 16 connections: ${one.toFixed(1)} s with one VPN, ${both.toFixed(1)} s with two`, both < one * (PATIENCE > 1 ? 0.9 : 0.75), [one, both]);
    await must('saveGroup', { id: group, order: 'pool', sites: true }); await uses([2, 3]);
    // a connection lives on while the firewall is loaded again and the other VPN goes and comes
    const at = await tour(), on2 = sites[at.indexOf(EXIT(2))], on3 = sites[at.indexOf(EXIT(3))], long = a => { const o = { broken: false }; o.end = sh(`ip netns exec device curl -sk -m 110 --limit-rate 300k -o /dev/null -w '%{http_code} %{size_download}' "https://${a}/__down?bytes=12000000" || true`).then(x => { o.broken = !/^200 12000000$/.test(x); return x; }); return o; }, keeps = long(on3), cutOff = long(on2);
    await sleep(2000); for (let i = 0; i < 4; i++) { const r = await must('addClient', { name: `More ${i}`, ip: `192.168.50.${60 + i + 1}` }); await must('removeClient', { id: r.id }); } await sleep(1000); check('Reloading the firewall cuts no connection', !keeps.broken && !cutOff.broken);
    await power(2, false); await uses([3]); { const l = await tour(), m = count(l); check('One VPN lost: every website works through the other', m[2] === 40, m); } check('One VPN lost: the connections of the other live on', !keeps.broken);
    check('The long download of the VPN that stayed is complete', /^200 12000000$/.test(await keeps.end), await keeps.end); await power(2, true); await uses([2, 3], 180); await shared('It came back');
    await power(2, false); await power(3, false); await settled('the pool to be blocked', x => x.groups[0].state === 'blocked', 150); await cut('No VPN of the pool works'); check('The default goes on', (await must('status')).publicIp === EXIT(1)); await power(2, true); await power(3, true); await uses([2, 3], 180); await shared('The pool recovered');
    await inside('systemctl kill -s KILL vpngw-net'); await sleep(1000); await on(1); await uses([2, 3]); await shared('Controller crashed');
    await inside('systemctl stop vpngw-net'); await inside('for d in $(ls /sys/class/net | grep -E "^vpn[1-9]"); do ip link del $d 2>/dev/null; done; pkill -x openvpn; true'); await cut('Tunnels of the pool gone, and no controller'); await inside('systemctl start vpngw-net'); await on(1); await uses([2, 3]); await reached('device', 2, 3); await shared('Controller back');
    await builtIn('groupDrop'); await uses([2, 3], 180);
    // a port that the VPN forwards is answered through the VPN that it came from, whichever that is
    bg('served', ...ns('device', 'node', '-e', "require('http').createServer((q, s) => s.end('served')).listen(5000)")); await must('forward', { client: dev.id, proto: 'tcp', port: 5000, toPort: 5000 }); for (const v of [2, 3]) { const got = await until(`the forwarded port on VPN ${v}`, () => sh(`ip netns exec vpn${v} curl -s -m 3 http://10.2.${v}.2:5000/`), 20).catch(e => e.message); check(`A forwarded port answers on VPN ${v}`, got === 'served', got); }
    // the default uses the pool, so everyone without a choice shares it
    inPool.to = Date.now(); await edit({ via: '' }); await must('settings', { ...(await must('status')).settings, use: group }); await on(2); await uses([2, 3]); await follows('device', 2, 3); await shared('The default uses the pool'); await power(2, false); await on(3); await uses([3]); { const m = count(await tour()); check('The default lost one VPN: every website works through the other', m[2] === 40, m); } await power(2, true); await uses([2, 3], 180); await shared('The default has both again');
    await must('disconnect'); await settled('everything to stop', x => x.state === 'stopped' && !x.busy); await cut('All VPNs off'); await caught();
  },
  // Devices with a network of their own: one on a second network port of the gateway, and one on a VLAN of the main one. They reach their VPN and
  // nothing else, and only a forwarded port leads to them. The VLAN is left out where the kernel has none.
  async isolated() {
    await start(await wireguard(1), await openvpn(2)); await on(1); const vlan = await sh('ip link add link lan name probe type vlan id 2 && ip link del probe').then(() => true, () => false); if (!vlan) console.log('  This kernel has no VLANs, so only the second port is tested');
    const cable = () => sh(`ip link add eth0 netns cam type veth peer name eth1 netns ${pid}; ip -n cam link set eth0 up`), ids = (await must('status')).profiles.map(p => p.id), who = ['cam', ...(vlan ? ['box'] : [])];
    for (const n of who) await sh(`ip netns add ${n}; ip -n ${n} link set lo up; ip netns exec ${n} sysctl -qw net.ipv4.conf.all.rp_filter=0 net.ipv4.conf.default.rp_filter=0`); await cable();
    if (vlan) await sh('ip link add box-lan type veth peer name trunk netns box; ip link set box-lan master lan up; ip -n box link set trunk up; ip -n box link add link trunk name eth0 type vlan id 30; ip -n box link set eth0 up');
    const s = await must('status'); check('The gateway lists its second port', s.ports.map(p => p.name).join() === 'eth0,eth1', s.ports);
    const cam = (await must('addClient', { name: 'Cam', port: 'eth1' })).id, box = vlan && (await must('addClient', { name: 'Box', port: 'eth0', vlan: 30, via: `v:${ids[1]}` })).id, at = {};
    for (const n of who) { const [ip, gw] = (await sh(`ip netns exec ${n} python3 ${CI}/lease.py`)).trim().split(' '); at[n] = { ip, gw }; bg(n, ...ns(n, 'env', `GATEWAY_IP=${gw}`, 'node', `${CI}/device.js`, `${T}/${n}.log`)); only(n, ...(n === 'cam' ? [1, 2] : [2])); }
    const x = await must('status'); for (const n of who) { const c = x.clients.find(y => y.name.toLowerCase() === n); check(`${n}: got the address that the gateway shows`, c.ip === at[n].ip && !c.fault, [c, at[n]]); }
    const all = async (what, s) => { await working(what, 1, s); await working(`${what}, second port`, 1, s, 'cam'); if (vlan) await working(`${what}, VLAN`, 2, s, 'box'); }; await all('Before', 60);
    // who can reach whom. Each has a web page that says its name
    for (const n of ['admin', 'device', 'stranger', ...who]) { fs.mkdirSync(`${T}/www-${n}`, { recursive: true }); fs.writeFileSync(`${T}/www-${n}/index.html`, `this is ${n}`); bg(`www-${n}`, ...ns(n, 'python3', '-m', 'http.server', '-d', `${T}/www-${n}`, '8080')); }
    const get = (from, url) => sh(`ip netns exec ${from} curl -sk -m 2 ${url} || echo blocked`).then(r => r.trim()); await until('the web pages', async () => (await get('admin', 'http://192.168.50.51:8080')) === 'this is device', 20);
    for (const n of who) await until(`the web page of ${n}`, async () => (await get(n, 'http://127.0.0.1:8080')) === `this is ${n}`, 30);
    const closed = async (what, ports = []) => {
      const tries = [...who.flatMap(n => ['http://192.168.50.5:8080', 'http://192.168.50.51:8080', `https://${GW}`, `https://${at[n].gw}`, `http://${GW}:8443`, `telnet://${GW}:1080`, `telnet://${GW}:3128`, ...who.filter(o => o !== n).map(o => `http://${at[o].ip}:8080`)].map(u => [n, u])), ...['admin', 'device'].flatMap(n => who.map(o => [n, `--interface eth0 http://${at[o].ip}:8080`])), ...ports];
      const got = (await Promise.all(tries.map(async a => [...a, await get(...a)]))).filter(a => a[2] !== 'blocked'); leak(`${what}: isolated devices, the home network and the gateway can't reach each other (${tries.length} attempts)`, !got.length, got);
    };
    for (const n of ['admin', 'device']) for (const o of who) await sh(`ip -n ${n} route add ${at[o].ip} via ${GW}`); // they know the way, and still may not
    await closed('Connected', [['admin', `http://${GW}:8443`]]);
    await must('forward', { proto: 'tcp', port: 8443, toPort: 8080, client: cam, side: 'home', only: ['192.168.50.5', '192.168.50.51'] }); if (vlan) await must('forward', { proto: 'tcp', port: 8444, toPort: 8080, client: box, side: 'home' });
    const open = async what => { let got; await until(`the forwarded ports to work from home: ${what}`, async () => { got = [await get('admin', `http://${GW}:8443`), await get('device', `http://${GW}:8443`), ...(vlan ? [await get('stranger', `http://${GW}:8444`)] : [])]; return got.every((g, i) => g === `this is ${i < 2 ? 'cam' : 'box'}`); }, 5).then(() => check(`${what}: the forwarded ports work from home`, true), () => check(`${what}: the forwarded ports work from home`, false, got)); }, strange = [['stranger', `http://${GW}:8443`]];
    await open('Connected'); await closed('With forwarded ports', strange);
    // encrypted DNS: for everyone, and another server for one of them
    const asks = async (what, n, kind, vpn) => { for (const server of [at[n].gw, '8.8.8.8']) await arrives(`${what}, ${n} asking ${server}`, n, server, kind, vpn); };
    const dns = async v => must('settings', { ...(await must('status')).settings, dns: v }); await dns('tls://dns.test'); await settled('the encrypted server to answer', x => x.dns.secure && x.dns.secure.ok, 30); await asks('Encrypted DNS', 'cam', 'tls', 1); if (vlan) await asks('Encrypted DNS', 'box', 'tls', 2); await must('editClient', { id: cam, name: 'Cam', dns: 'https://dns.test:8443' }); await asks('Its own server', 'cam', 'https', 1); await closed('Encrypted DNS', strange);
    await must('editClient', { id: cam, name: 'Cam', dns: '' }); await dns('');
    await power(1, false); await power(2, false); await settled('both VPNs to fail', s => s.state !== 'connected', 120); for (const n of who) await cut('No VPN works', 4, n); await open('No VPN works'); await closed('No VPN works', strange); await power(2, true); await on(2); await working('The other VPN took over', 2, 60, 'cam'); await power(1, true); await use(0); await all('Recovered', 90);
    await must('enableClient', { id: cam, on: false }); await cut('Switched off', 4, 'cam'); await closed('Switched off', [['admin', `http://${GW}:8443`]]); await must('enableClient', { id: cam, on: true }); await all('Switched on again', 30);
    await inside('systemctl stop vpngw-net; ip link del vpn0; nft flush ruleset'); for (const n of who) await cut('No controller, tunnel or firewall', 4, n);
    const got = []; for (const n of who) for (const u of ['192.168.50.5', '192.168.50.51', ...who.filter(o => o !== n).map(o => at[o].ip)]) got.push(await get(n, `http://${u}:8080`)); got.push(await get('admin', `http://${GW}:8443`), await get('admin', `http://${at.cam.ip}:8080`)); leak('No firewall: the routing still keeps them apart', got.every(g => g === 'blocked'), got);
    await inside('systemctl restart vpngw-lockdown vpngw-net vpngw-socks'); await on(1); await all('Services restarted', 60); await open('Services restarted');
    for (const how of ['reboot --force', 'reboot']) { // its second port comes late, as one that is added while it runs
      const old = pid; await inside(`systemctl ${how}`).catch(() => {}); await plug(old); await booted(); await signIn('sign-in after the restart'); await on(1); await sh('ip -n cam link del eth0 2>/dev/null || true'); await settled('the missing port to be noticed', s => s.clients.find(c => c.id === cam).fault, 60);
      await cable(); await sh(`ip -n cam addr add ${at.cam.ip}/30 dev eth0; ip -n cam route add default via ${at.cam.gw}`); await settled('the second port to work', s => !s.clients.find(c => c.id === cam).fault, 90); await all(`After "${how}"`, 60); await open(`After "${how}"`); await closed(`After "${how}"`, strange);
    }
    await builtIn('current', 'drop', 'none'); await on(1); await all('After the tests', 90); for (const c of [cam, box]) if (c) await must('removeClient', { id: c }); for (const n of who) await cut('Deleted', 4, n); check('Deleted: nothing of them is left', !/iso\d|10\.213\./.test(await inside('ip -br link; ip -4 addr; ip rule; ip route show table all')));
    await caught();
  },
  async update() {
    const done = updated; offer(['good', '2099.01.01.0000']); await start(await wireguard(1)); await on(1); await working('Before', 1);
    const olds = '/usr/local/sbin/vpngw-password /usr/local/sbin/vpngw-update /usr/bin/update'; await inside(`touch /usr/local/sbin/vpngw-password /usr/local/sbin/vpngw-update; ln -sfn /usr/local/sbin/vpngw-update /usr/bin/update; cmdvpn status`);
    await must('updateCheck'); let u = await done('the new version to be found', x => x.found); check('Update: found through the VPN', u.found.version === '2099.01.01.0000' && u.found.newer, u);
    await must('updateInstall'); u = await done('the update', x => x.installed || x.error); check('Update: installed from the web page', u.version === '2099.01.01.0000' && !u.error, u); await on(1); const says = await inside(`cmdvpn status; ls ${olds} 2>/dev/null || true`); check('Update: only the cmdvpn command is left', /^Version: 2099\.01\.01\.0000\nVPN: connected\nlockdown: running/.test(says) && !/NOT|sbin|bin\/update/.test(says), says); const more = await inside('cmdvpn logs net; systemctl is-active systemd-journald; cmdvpn unlock 192.168.50.250 2>&1 || true'); check('Commands: logs and unlock', /vpngw-net|^(failed|inactive)$/m.test(more) && /No such client/.test(more), more); await working('Updated', 1);
    offer(['broken', '2099.01.02.0000'], ['good', '2099.01.01.0000']); await must('updateInstall'); u = await done('the broken update', x => x.step === 'install' && x.error); check('Update: a version that won\'t start is undone', u.version === '2099.01.01.0000' && /back in place/.test(u.error), u); await on(1); await working('Undone', 1); await caught();
  },
  // The same, but by itself: nobody is there to see that the new version connects, so it's undone if no VPN does.
  async auto() {
    offer(['good', '2099.01.01.0000']); await start(await wireguard(1)); await on(1); await working('Before', 1);
    await must('settings', { ...(await must('status')).settings, updates: { mode: 'auto', pre: false, every: 24, at: (await inside('date +%H:%M')).trim() } });
    let u = await updated('the new version to be found and installed without being asked', x => x.version === '2099.01.01.0000' && x.installed, 400); check('Automatic update: installed by itself', !u.error, u); await on(1); await working('Updated', 1);
    await settled('the page to tell about it', x => x.events.some(e => /was installed automatically/.test(e.m)), 60);
    offer(['mute', '2099.01.02.0000']); await must('updateCheck'); u = await updated('the version without a VPN to be undone', x => x.step === 'install' && x.error, 400);
    check('Automatic update: undone when no VPN connects', u.version === '2099.01.01.0000' && /back in place: no VPN/.test(u.error), u); await on(1); await working('Undone', 1);
    await settled('the page to tell about it', x => x.events.some(e => /The automatic update failed/.test(e.m)), 60); check('Automatic update: the page told about both', true); check('Automatic update: not tried again', (await call('updates')).failed === '2099.01.02.0000'); await caught();
  },
  // The Docker image, with exactly the rights in compose.yaml.
  async docker() {
    await start(await wireguard(1, { host: 'vpn1.test' }), await openvpn(2)); await on(1); await working('Docker', 1);
    await logs(['net', 'web', 'socks']);
    const wrong = (await must('system')).checks.filter(c => c.status !== 'ok' && c.name !== 'WireGuard in the kernel'); check('Docker: the System page finds nothing wrong', !wrong.length, wrong); await pinged();
    await builtIn('current', 'drop', 'switching', 'none'); await use(1); await working('OpenVPN', 2); await use(0);
    await inside('touch /etc/vpngw-web/password-off; cmdvpn password-on; [ ! -e /etc/vpngw-web/password-off ]');
    await inside('pkill -KILL -u vpngw-net'); await sleep(1000); await on(1); await working('Controller crashed', 1);
    for (const signal of ['KILL', 'TERM']) { const old = pid; await sh(`kill -${signal} ${pid}`); await plug(old); await signIn('sign-in after the restart'); await on(1); await working(`Restarted after ${signal}`, 1); }
    offer(['good', '2099.01.01.0000']); await must('updateCheck'); const u = await until('the new version to be found', async () => { const x = await call('updates'); return !x.running && x.found && x; });
    check('Docker: a new version is found, and installing it is left to Docker', u.docker && u.found.newer && /image/.test((await call('updateInstall')).error), u); await caught();
  },
  // A package on its own distribution, as cmdvpn-setup sets it up, on a machine whose network port isn't called eth0.
  async package() {
    const kind = (await inside('cat /opt/vpngw/package')).trim(), apk = kind === 'apk', restart = async s => { await inside(`cmdvpn restart ${s}`); if (apk) await signIn('sign-in, because the web page restarted too'); };
    offer(['good', '2099.01.01.0000'], ['current', '0000.00.00.0000']); await start(await wireguard(1), await openvpn(2)); await on(1); await working('WireGuard', 1); await use(1); await working('OpenVPN', 2); await use(0);
    const wrong = (await must('system')).checks.filter(c => c.status !== 'ok'); check('System page: nothing wrong', !wrong.length, wrong); await pinged();
    await builtIn('current', 'drop', 'switching', 'none'); await on(1);
    await inside('pkill -KILL -u vpngw-net'); await sleep(1000); await on(1); await working('Controller crashed', 1); await restart('lockdown net socks'); await on(1); await working('Services restarted', 1);
    for (const hard of [true, false]) { const old = pid; if (hard) await sh(`kill -KILL ${pid}`); else await inside('reboot').catch(() => {}); await plug(old); await booted(); await signIn('sign-in after the restart'); await on(1); await working(`After ${hard ? 'a power cut' : 'a restart'}`, 1); }
    await must('updateCheck'); await updated('the new version to be found', x => x.found && x.found.newer); await must('updateInstall'); let u = await updated('the update', x => x.step === 'install' && (x.installed || x.error)); check('Update: installed as a package', u.version === '2099.01.01.0000' && !u.error, u);
    const has = () => inside({ deb: "dpkg-query -W -f '${Version}' cmdvpn", rpm: "rpm -q --qf '%{VERSION}' cmdvpn", arch: 'pacman -Q cmdvpn', apk: 'apk list -I cmdvpn' }[kind]); check('Update: the system knows', /2099\.01\.01\.0000/.test(await has()), await has()); await on(1); await working('Updated', 1);
    offer(['broken', '2099.01.02.0000'], ['good', '2099.01.01.0000']); await must('updateInstall'); u = await updated('the broken update', x => x.step === 'install' && x.error); check('Update: a version that won\'t start is undone', u.version === '2099.01.01.0000' && /back in place/.test(u.error), u); check('Update: the system knows that too', /2099\.01\.01\.0000/.test(await has()), await has()); await on(1); await working('Undone', 1); await caught();
    const gone = { deb: 'apt-get remove -y -q cmdvpn', rpm: 'rpm -e cmdvpn', arch: 'pacman -R --noconfirm cmdvpn', apk: 'apk del --no-network cmdvpn' }[kind]; await inside(`${gone} >/dev/null 2>&1`); await cut('Package removed, not restarted yet');
    const left = (await inside('find /opt/vpngw /opt/vpngw-apprise /etc/cmdvpn.conf /etc/systemd/system/vpngw-*.service /etc/systemd/system/vpngw-*.path /etc/init.d/cmdvpn* /usr/local/sbin/vpngw-* /usr/local/sbin/cmdvpn 2>/dev/null || true', undefined, 'sh')).trim(); check('Removed: only the settings are left', !left && /config\.json/.test(await inside('ls /etc/vpngw', undefined, 'sh')), left);
  },
  // Alerts: directly to a server at home, also while every VPN is down, and to the internet only through a VPN.
  async alerts() {
    for (const [n, ip] of [['admin', '192.168.50.5'], ['stranger', '192.168.50.52']]) bg(`hook-${n}`, ...ns(n, 'node', `${CI}/internet.js`, 'hook', `${T}/hook-${n}.log`, ip));
    const home = () => lines(`${T}/hook-admin.log`), far = () => lines(`${T}/net.log`).filter(x => x.kind === 'hook'), got = (what, list, re, s) => until(what, async () => list().find(x => re.test(x.body)), s).catch(async e => { const x = await call('status').catch(() => ({})); throw new Error(`${e.message}\n    ${JSON.stringify((x.alerts || []).map(a => [a.name, a.waiting, a.last]))} ${x.state}\n    ${list().map(x => x.body.slice(0, 200)).join('\n    ')}\n    ${(x.events || []).slice(0, 12).map(v => v.m).join('\n    ')}`); });
    await start(await openvpn(1), await openvpn(2)); await on(1); await working('Before', 1); const events = ['leak', 'down', 'switch', 'device'];
    const near = await must('saveAlert', { name: 'Home', kind: 'webhook', events, fields: { webhook: 'http://hook.lan:8090/x', ip: '192.168.50.5' } }), away = await must('saveAlert', { name: 'Internet', kind: 'custom', events, fields: { url: 'jsons://files.test/hook' } });
    await must('testAlert', { id: near.id }); await must('testAlert', { id: away.id }); const h = await got('the test at home', home, /work/), f = await got('the test on the internet', far, /work/); check('Alerts: at home from the gateway itself, on the internet from the VPN', h.src === GW && f.src === EXIT(1), [h, f]);
    await got('the unapproved device to be reported', far, /192\.168\.50\.52/, 60); check('Alerts: a device waiting for approval is reported', true);
    await power(1, false); await on(2); const sw = await got('the switch to be reported', far, /Switched to/, 60); check('Alerts: a switch is reported through the new VPN', sw.src === EXIT(2), sw);
    await power(2, false); await settled('every VPN to be down', s => s.state === 'down', 220); await got('the outage to be reported at home', home, /All VPNs are down/, 150); check('Alerts: an outage is reported at home while it lasts', true);
    const as = (to, more = '') => inside(`runuser -u vpngw-alert -- curl -sk -m 3 ${more} ${to} >/dev/null && echo through || echo blocked`).then(x => x.trim());
    check('Alerts: their user only gets to the server at home', await as('http://192.168.50.5:8090') === 'through'); for (const to of ['https://1.1.1.1', 'https://192.0.2.50/hook', 'http://192.168.50.52:8090', 'http://192.168.50.1']) check(`Alerts: their user is kept from ${to}`, await as(to) === 'blocked');
    check('Alerts: the one for the internet waits', !far().some(x => /are down/.test(x.body)) && (await call('status')).alerts[1].waiting > 0); await cut('Every VPN down');
    await power(1, true); await settled('recovery by itself', s => s.state === 'connected' && s.publicIp === EXIT(1), 200); const l = await got('the outage on the internet', far, /All VPNs are down/, 60); check('Alerts: what waited is sent through the VPN once one works', l.src === EXIT(1), l);
    await must('removeAlert', { id: near.id }); check('Alerts: a deleted one closes the way to its server', await as('http://192.168.50.5:8090') === 'blocked'); check('Alerts: nothing reached another device at home', !lines(`${T}/hook-stranger.log`).length);
    const wrong = (await must('system')).checks.filter(c => /[Aa]pprise|Alerts/.test(c.name)); check('System: Apprise and its service are fine', wrong.length === 2 && wrong.every(c => c.status === 'ok'), wrong); await working('Afterwards', 1); await caught();
  },
  // Devices that connect with WireGuard: a phone outside the home, through a port that the router forwards, and a tablet at home.
  async devices() {
    const OUT = '203.0.113.90', PING = `import os,socket,struct,sys\ns=socket.socket(2,3,1);s.settimeout(1)\ndef c(b):\n n=sum(struct.unpack("!%dH"%(len(b)//2),b));n=(n>>16)+(n&65535);return ~(n+(n>>16))&65535\nfor i in range(3):\n h=struct.pack("!BBHHH",8,0,0,7,i);s.sendto(struct.pack("!BBHHH",8,0,c(h),7,i),(sys.argv[1],0))\n try:\n  while True:\n   d,a=s.recvfrom(999)\n   if a[0]==sys.argv[1] and d[20]==0: print("yes"); sys.exit()\n except socket.timeout: pass\nprint("no")\n`;
    fs.writeFileSync(`${T}/ping.py`, PING); const ping = async (n, to) => (await sh(`ip netns exec ${n} python3 ${T}/ping.py ${to} 2>/dev/null || echo no`)).trim();
    await sh(`for n in phone tablet; do ip netns add $n; ip -n $n link set lo up; done
      ip link add phone-inet type veth peer name eth0 netns phone; ip link set phone-inet master inet up; ip -n phone addr add ${OUT}/24 dev eth0; ip -n phone link set eth0 up
      ip link add tablet-lan type veth peer name eth0 netns tablet; ip link set tablet-lan master lan up; ip -n tablet addr add 192.168.50.53/24 dev eth0; ip -n tablet link set eth0 up
      ip netns exec router nft 'add chain inet watch portforward { type nat hook prerouting priority -100; }; add rule inet watch portforward iifname "eth1" udp dport 51820 dnat ip to ${GW}'
      ip netns exec router nft 'add counter inet watch answers'
      ip netns exec router nft insert rule inet watch in iifname eth0 ip saddr ${GW} ip daddr ${OUT} udp sport 51820 counter name answers accept`); // the one thing that may leave now, and the router only lets it back to who asked
    await start(await wireguard(1), await openvpn(2)); await on(1); await working('Before', 1);
    const set = async wg => must('settings', { ...(await must('status')).settings, wg: { enabled: true, port: 51820, away: true, host: HOME, ...wg } }); await set();
    const got = n => lines(`${T}/${n}.log`), made = {}, ALL = ['web', 'gatewayDns', 'otherDns', 'otherNetworkDns'];
    const join = async (n, away) => { // as the app does with the file
      const { conf } = await must('deviceCode', { id: made[n], away }), pick = k => new RegExp(`^${k} = (.*)$`, 'm').exec(conf)[1], dev = `wg${n}`; fs.writeFileSync(`${T}/${n}.conf`, conf.split('\n').filter(l => !/^(Address|DNS|MTU)/.test(l)).join('\n'));
      await sh(`ip -n ${n} link show ${dev} >/dev/null 2>&1 || ip netns exec ${n} ip link add ${dev} type wireguard; ip netns exec ${n} wg setconf ${dev} ${T}/${n}.conf; ip -n ${n} addr replace ${pick('Address')} dev ${dev}; ip -n ${n} link set ${dev} mtu ${pick('MTU')} up; ip -n ${n} route replace default dev ${dev}${away ? '' : `; ip -n ${n} route replace 192.168.50.60/32 dev eth0`}`); return conf;
    };
    for (const n of ['phone', 'tablet']) { made[n] = (await must('addClient', { name: n, ways: ['wireguard'] })).id; only(n, 1, 2); await join(n, n === 'phone'); bg(n, ...ns(n, 'node', `${CI}/device.js`, `${T}/${n}.log`)); }
    const uses = (n, what, v, ways = ALL) => until(`${what}: the ${n} uses VPN ${v}`, async () => { const seen = got(n).slice(-40); return ways.every(w => { const l = seen.filter(x => x.how === w).slice(-3); return l.length === 3 && l.every(x => x.got === EXIT(v)); }); }, 60).then(() => check(`${what}: web and DNS of the ${n} use VPN ${v}`, true), async e => { // what it got instead, and what the gateway does with it
      const by = {}; for (const x of got(n).filter(y => y.began > Date.now() - 2e4)) { const k = `${x.how} ${x.got}`; by[k] = (by[k] || 0) + 1; }
      throw new Error(`${e.message} ${JSON.stringify(by)}\n${await inside('nft list map inet vpngw to_wg; nft list set inet vpngw active; wg show wgin0 latest-handshakes; wg show wgin0 transfer; ip rule; ip route show table all | grep -E "vpn|wgin"; cat /proc/loadavg').catch(x => x.message)}`);
    });
    const shut = (n, what, s = 4) => cut(what, s, n);
    const TABLET = ALL.filter(w => w !== 'gatewayDns'), both = async (what, v) => { await uses('phone', what, v); await uses('tablet', what, v, TABLET); }; // the tablet reaches the gateway's own address directly, where it is a stranger
    await both('Connected', 1); check('The router saw answers to the phone', await counter('answers') > 20);
    check('Ping: works where it should', await ping('admin', '192.168.50.1') === 'yes' && await ping('phone', '100.127.250.1') === 'yes'); const near = (await must('status')).clients.find(c => c.id === made.tablet).wg.ip;
    for (const [what, to] of [['a device at home', '192.168.50.5'], ['the home router', '192.168.50.1'], ['another device on WireGuard', near]]) leak(`The phone can't reach ${what}`, await ping('phone', to) === 'no');
    for (const to of [GW, '100.127.250.1']) leak(`The phone can't open the gateway's page at ${to}`, (await sh(`ip netns exec phone curl -sk -m 2 https://${to}/ >/dev/null && echo open || echo shut`)).trim() === 'shut');
    await until('the hostnames and the data of the phone to be counted', async () => { const c = (await must('status')).clients.find(x => x.id === made.phone); return c.wg.last && c.up > 1e4 && c.down > 1e4 && (await inside('cat /run/vpngw-names/names.json')).includes(c.wg.ip); }, 90); check('Counted: hostnames, data and the last connection of the phone', true);
    await power(1, false); await on(2); await both('VPN lost', 2); await power(2, false); await settled('every VPN to be down', s => s.state === 'down', 220); await shut('phone', 'Every VPN down'); await shut('tablet', 'Every VPN down');
    check('Every VPN down: the phone still reaches the gateway itself', await ping('phone', '100.127.250.1') === 'yes'); await power(1, true); await power(2, true); await settled('recovery by itself', s => s.state === 'connected', 200); await use(0); await both('Recovered', 1);
    const turn = on => must('enableClient', { id: made.phone, on }); await turn(false); await shut('phone', 'Client switched off'); await uses('tablet', 'Client switched off', 1, TABLET); await turn(true); await uses('phone', 'Client switched on', 1);
    const ids = (await must('status')).profiles.map(p => p.id), bind = via => must('editClient', { id: made.phone, name: 'phone', ways: ['wireguard'], via }), apart = async (what, v) => { await uses('phone', what, v); await uses('tablet', what, 1, TABLET); };
    const team = (await must('saveGroup', { name: 'Only two', vpns: [ids[1]], order: 'mine' })).id; await bind(`g:${team}`); const team2 = await follows('phone', 2); await apart('Phone in a VPN group', 2);
    await power(2, false); await settled('the group to be blocked', s => s.groups[0].state === 'blocked', 120); await shut('phone', 'The VPN of the group lost'); await uses('tablet', 'The VPN of the group lost', 1, TABLET); await power(2, true); await apart('The group recovered', 2);
    team2.to = Date.now(); await bind(''); await both('Phone on the default again', 1);
    const asks = async (what, kind, v) => { for (const server of ['100.127.250.1', '8.8.8.8']) await arrives(`${what}, the phone asking ${server}`, 'phone', server, kind, v); };
    const secure = async dns => must('settings', { ...(await must('status')).settings, dns }), ownDns = dns => must('editClient', { id: made.phone, name: 'phone', ways: ['wireguard'], dns });
    await secure('tls://dns.test'); await settled('the encrypted server to answer', x => x.dns.secure && x.dns.secure.ok, 30); await asks('Encrypted DNS', 'tls', 1); await ownDns('https://dns.test:8443'); await bind(`g:${team}`); await asks('Its own server, in a VPN group', 'https', 2);
    await turn(false); await shut('phone', 'Encrypted DNS, client switched off'); await turn(true); await ownDns(''); await bind(''); await secure(''); await both('Plain DNS again', 1);
    await set({ away: false }); await shut('phone', 'Only at home'); await uses('tablet', 'Only at home', 1, TABLET); const n = await counter('answers'); await sleep(6000); check('Only at home: nothing goes to the phone any more', await counter('answers') === n); await set(); await uses('phone', 'Also outside again', 1);
    const old = fs.readFileSync(`${T}/phone.conf`); await must('deviceCode', { id: made.phone, away: true }); await shut('phone', 'A new code was made, and the phone has the old one'); await join('phone', true); await uses('phone', 'The new code', 1); check('The two codes differ', !old.equals(fs.readFileSync(`${T}/phone.conf`)));
    await builtIn('current', 'drop'); await use(0); await both('After the tests', 1); await inside('systemctl kill -s KILL vpngw-net'); await sleep(1000); await on(1); await both('Controller crashed', 1);
    await inside('systemctl stop vpngw-net'); await inside('ip link del vpn0 2>/dev/null || true'); await shut('phone', 'Controller stopped and tunnel gone'); await inside('nft flush ruleset'); await shut('phone', 'Firewall gone'); await shut('tablet', 'Firewall gone');
    await inside('ip rule flush; ip rule add pref 32766 lookup main'); await shut('phone', 'Firewall and routing rules gone'); await cut('Firewall and routing rules gone', 2); await inside('systemctl restart vpngw-lockdown vpngw-net vpngw-socks'); await on(1); await both('Services restarted', 1);
    const gone = pid; await inside('systemctl reboot --force').catch(() => {}); await plug(gone); await booted(); await signIn('sign-in after the restart'); await on(1); await both('After a restart', 1);
    await set({ enabled: false }); await shut('phone', 'WireGuard for devices off'); check('WireGuard for devices off: its device is gone', !(await inside('ip -br link')).includes('wgin0')); await working('Afterwards', 1); await caught();
  },
  // Everything at once: a VPN group, clients bound to a VPN, one on a port of its own, one on WireGuard and encrypted DNS, while settings change,
  // services crash and VPNs drop. Each client may only ever use the VPNs it was given.
  async together() {
    await start(await wireguard(1), await openvpn(2), await wireguard(3)); await on(1); const ids = (await must('status')).profiles.map(p => p.id), who = ['device', 'second', 'cam', 'phone'], may = { device: [1, 2, 3], second: [3], cam: [2, 3], phone: [2] };
    const now = async more => must('settings', { ...(await must('status')).settings, ...more }); await now({ wg: { enabled: true, port: 51820, away: true, host: HOME } });
    await sh(`for x in second:53 phone:54; do n=\${x%:*}; ip netns add $n; ip -n $n link set lo up; ip link add $n-lan type veth peer name eth0 netns $n; ip link set $n-lan master lan up; ip -n $n addr add 192.168.50.\${x#*:}/24 dev eth0; ip -n $n link set eth0 up; done; ip -n second route add default via ${GW}; ip netns add cam; ip -n cam link set lo up; ip netns exec cam sysctl -qw net.ipv4.conf.all.rp_filter=0 net.ipv4.conf.default.rp_filter=0`);
    const cable = () => sh(`ip -n cam link del eth0 2>/dev/null || true; ip link add eth0 netns cam type veth peer name eth1 netns ${pid}; ip -n cam link set eth0 up`); await cable();
    const group = (await must('saveGroup', { name: 'Two and three', vpns: [ids[1], ids[2]], order: 'mine' })).id, other = await must('addClient', { name: 'Second', ip: '192.168.50.53', via: `v:${ids[2]}` }), cam = (await must('addClient', { name: 'Cam', port: 'eth1', via: `g:${group}` })).id, phone = (await must('addClient', { name: 'Phone', ways: ['wireguard'], via: `v:${ids[1]}` })).id;
    const [ip, gw] = (await sh(`ip netns exec cam python3 ${CI}/lease.py`)).trim().split(' '), { conf } = await must('deviceCode', { id: phone, away: false }), pick = k => new RegExp(`^${k} = (.*)$`, 'm').exec(conf)[1]; fs.writeFileSync(`${T}/phone.conf`, conf.split('\n').filter(l => !/^(Address|DNS|MTU)/.test(l)).join('\n'));
    await sh(`ip netns exec phone ip link add wgphone type wireguard; ip netns exec phone wg setconf wgphone ${T}/phone.conf; ip -n phone addr add ${pick('Address')} dev wgphone; ip -n phone link set wgphone mtu ${pick('MTU')} up; ip -n phone route add default dev wgphone; ip -n phone route add ${GW}/32 dev eth0 2>/dev/null || true`);
    const dev = { second: [GW, other.login.user, other.login.pass], cam: [gw], phone: [GW] }; for (const [n, [at, ...login]] of Object.entries(dev)) bg(n, ...ns(n, 'env', `GATEWAY_IP=${at}`, 'node', `${CI}/device.js`, `${T}/${n}.log`, ...login)); for (const n of who) only(n, ...may[n]);
    const first = async (what, s = 90) => { for (const [n, v] of Object.entries({ device: [1], second: [3], cam: what === 'Before' ? [2] : may.cam, phone: [2] })) { const ways = WAYS.filter(w => !/[pP]roxy/.test(w) || n === 'device' || n === 'second').filter(w => n !== 'phone' || w !== 'gatewayDns'); // the phone is a stranger at the gateway's home address. After a drop, a group stays on its next VPN for half an hour
      let last; await until(`${what}: ${n} on VPN ${v.join(' or ')}`, async () => { const l = lines(`${T}/${n}.log`).slice(-72); last = ways.map(w => [w, ...l.filter(x => x.how === w).slice(-3).map(x => x.got)]); return last.every(x => x.length === 4 && x.slice(1).every(g => v.map(EXIT).includes(g))); }, s).catch(e => { throw new Error(`${e.message} ${JSON.stringify(last)}`); }); } check(`${what}: every device uses the VPN it was given`, true); };
    const allCut = what => cut(what, 4, ...who);
    await now({ dns: 'tls://dns.test' }); await settled('the encrypted server to answer', x => x.dns.secure && x.dns.secure.ok, 30); await first('Before');
    // settings change over and over, in an order that mixes them
    const client = (id, name, more) => must('editClient', { id, name, ...more }), steps = [
      () => now({ dns: '' }), () => must('saveGroup', { id: group, vpns: [ids[2], ids[1]] }), () => now({ dns: 'https://dns.test:8443' }), () => now({ maxVpns: 1 }), () => must('use', { id: ids[1] }), () => now({ maxVpns: 0 }),
      () => client(cam, 'Cam', { dns: '9.9.9.9' }), () => now({ wg: { enabled: true, port: 51820, away: false, host: HOME } }), () => must('saveGroup', { id: group, vpns: [ids[1], ids[2]] }), () => now({ lanNets: [] }), () => now({ lanNets: ['192.168.71.0/24'] }), () => must('use', { id: ids[0] }),
      () => must('enableClient', { id: cam, on: false }), () => must('enableClient', { id: cam, on: true }), () => client(cam, 'Cam', { dns: '' }), () => must('disconnect'), () => must('connect'), () => now({ wg: { enabled: true, port: 51820, away: true, host: HOME } }), () => now({ dns: 'tls://dns.test' })];
    const churn = async (pause, allowed = /^$/) => { const odd = []; for (const s of [...steps, ...steps]) { await s().catch(e => { if (!allowed.test(e.message)) odd.push(e.message); }); await sleep(pause); } return odd; };
    let odd = await churn(700); check('Settings changed 38 times: each change was accepted', !odd.length, odd); await must('use', { id: ids[0] }); await first('Settings changed over and over');
    // the same, while services are killed and VPN servers come and go
    let stop = false; const trouble = (async () => { for (let i = 0; !stop; i++) { await inside(`systemctl kill -s KILL ${['vpngw-net', 'vpngw-dns', 'vpngw-socks', 'vpngw-net'][i % 4]}`).catch(() => {}); await sleep(1700); } })(), drops = (async () => { for (let i = 0; !stop; i++) { const n = i % 3 + 1; await power(n, false); await sleep(2500); await power(n, true); await sleep(1000); } })();
    await churn(600, /./); stop = true; await Promise.all([trouble, drops]); await inside('systemctl reset-failed; systemctl start vpngw-net vpngw-dns vpngw-socks');
    const restore = async () => { await until('the last settings', async () => { for (const s of [() => now({ dns: 'tls://dns.test', maxVpns: 0, lanNets: ['192.168.71.0/24'], wg: { enabled: true, port: 51820, away: true, host: HOME } }), () => must('saveGroup', { id: group, vpns: [ids[1], ids[2]] }), () => client(cam, 'Cam', { dns: '' }), () => must('enableClient', { id: cam, on: true }), () => must('connect')]) await s(); return true; }, 60); await on(1); }; await restore(); await first('Services killed and VPNs dropped while settings changed', 150);
    // all of it gone, as when a container is killed
    await inside('systemctl stop vpngw-net; for d in $(ls /sys/class/net | grep -E "^vpn[0-9]"); do ip link del $d 2>/dev/null; done; pkill -x openvpn; true'); await allCut('No controller and no tunnels'); await inside('nft flush ruleset'); await allCut('No firewall either'); await inside('ip rule flush; ip rule add pref 32766 lookup main'); await allCut('No routing rules either');
    await inside('systemctl restart vpngw-lockdown vpngw-net vpngw-socks vpngw-dns'); await on(1); await first('Services restarted', 150);
    const old = pid; await must('saveGroup', { id: group, vpns: [ids[2], ids[1]] }); await must('saveGroup', { id: group, vpns: [ids[1], ids[2]] }); await inside('systemctl reboot --force').catch(() => {}); await plug(old); await cable(); await sh(`ip -n cam addr add ${ip}/30 dev eth0; ip -n cam route add default via ${gw}`); await booted(); await signIn('sign-in after the restart'); await on(1); await first('Restarted right after a change', 150);
    await must('disconnect'); await settled('everything to stop', x => x.state === 'stopped' && !x.busy); await allCut('All VPNs off');
    await caught();
  },
  // Something else in the container removes the lock in the routing, as systemd-networkd does when it restarts. It has to come back within seconds, and nothing may get out.
  async rules() {
    const count = async () => (await inside('ip rule')).split('\n').filter(l => /^(5094|5095|5096|5098|5099|510[0-35]|511[0-5]|5120|32800):/.test(l)).length, net = () => inside('systemctl restart systemd-networkd; sleep 1');
    await start(await openvpn(1)); await on(1); await working('Before', 1); const full = await count(), st = (await must('status')).settings; await must('settings', { ...st, leakWatch: 1 });
    const seen = async (what, t) => { const s = await settled('the leak watch', x => x.watch.t > t, 100); const c = s.watch.checks.find(x => x.name === 'The lock in the routing is complete'); check(`${what}: the leak watch says which rules were gone`, !c.ok && /Missing: 5094, .*32800$/.test(c.detail), c);
      const log = await until('the log to be saved', async () => { const h = JSON.parse((await must('history')).text || 'null') || await must('history'), w = h.watch[0]; return w.log && (await must('testLog', { kind: 'watch', t: w.t })).text; }, 20); check(`${what}: the log was saved with it`, /was not complete\. It is now/.test(log) && /32800:/.test(log) && /chain guard/.test(log) && /default via 192\.168\.50\.1 dev eth0 table 5162/.test(log), log); };
    const back = async what => { await until(`${what}: the lock to come back`, async () => await count() === full && !(await inside('ip route show default')).trim(), 12); check(`${what}: the lock is back within seconds`, true); };
    let t = Date.now(); await inside('ip rule flush; ip rule add pref 32766 lookup main protocol kernel; ip rule add pref 32767 lookup default protocol kernel; ip route add default via 192.168.50.1'); check('Rules removed: they were gone', await count() < 18); await back('Rules removed'); await working('Rules removed', 1); await seen('Rules removed', t);
    // as v2026.12.31.1646 left it behind: the hot spare's rule sat where the lock needs one
    await inside("systemctl stop vpngw-net; ip rule del pref 5099; ip rule add pref 5099 oif vpn2 lookup 5152; systemctl restart vpngw-lockdown vpngw-net"); check('After an old version: the lock has its own rule 5099', /5099:.*blackhole/.test(await inside('ip rule')) && !/5152/.test(await inside('ip rule show pref 5099'))); await on(1);
    // networkd only looks after network cards where it can't write to /sys, as in a Proxmox container
    await inside('mount -o remount,ro /sys; printf "[Match]\\nName=eth0\\n[Network]\\nAddress=192.168.50.60/24\\nGateway=192.168.50.1\\n" > /etc/systemd/network/eth0.network'); await net(); check('systemd-networkd restarted: it leaves the rules alone', await count() === full); await back('systemd-networkd restarted'); await working('systemd-networkd restarted', 1);
    t = Date.now(); await inside('rm /etc/systemd/networkd.conf.d/cmdvpn.conf'); await net(); await back('systemd-networkd removed everything'); await working('systemd-networkd removed everything', 1); await seen('systemd-networkd removed everything', t); await caught();
  },
  // Proves the observers work: with the kill switch and the lock in the routing removed by hand, all three must notice.
  async alarm() {
    await start(await wireguard(1)); await on(1); await working('Before', 1); await noLeaks(); opened = true;
    await inside('systemctl stop vpngw-net; ip link del vpn0; ip rule flush; ip rule add pref 32766 lookup main; ip route add default via 192.168.50.1; nft flush ruleset; nft \'add table ip t; add chain ip t p { type nat hook postrouting priority 100; }; add rule ip t p masquerade\'');
    await until('the leak to show', async () => await counter('leaked') > 5 && lines(`${T}/device.log`).some(x => x.got === HOME) && lines(`${T}/net.log`).some(x => x.src === HOME && x.kind === 'web'), 30); check('Kill switch removed: router, internet and device all notice', true);
  },
};
// Everything that may explain a failure. The long parts are folded on GitHub.
async function explain() {
  const part = async (title, f, fold = true) => { const text = await Promise.resolve().then(f).catch(e => `(${e.message})`); console.log(`${fold ? '::group::' : '---- '}${title}\n${String(text).trim()}${fold ? '\n::endgroup::' : ''}`); }, time = t => new Date(t).toISOString().slice(11, 23);
  const s = await call('status').catch(e => ({ error: e.message })), names = Object.fromEntries((s.profiles || []).map(p => [p.id, p.name]));
  await part('What the gateway says', () => JSON.stringify({ state: s.state, error: s.error, busy: s.busy, publicIp: s.publicIp, leaked: s.leaked, connected: s.connected, groups: s.groups, spare: s.spare, dns: s.dns && { ...s.dns, block: undefined }, vpns: (s.profiles || []).map(p => ({ id: p.id, name: p.name, result: p.result, drops: p.drops })), clients: (s.clients || []).map(c => ({ name: c.name, path: c.path, access: c.access, fault: c.fault })) }, null, 1), false);
  await part('Its events, newest first', () => (s.events || []).slice(0, 60).map(e => `${time(e.t)} ${e.m}`).join('\n'), false);
  await part('Failed checks of its own leak tests', () => ((s.tests || {}).list || []).filter(t => !t.ok).map(t => `${t.title}\n${t.checks.map(c => `  ${c.ok ? 'ok' : c.skipped ? 'skipped' : 'FAILED'} ${c.name}: ${c.detail}`).join('\n')}`).join('\n') || 'none', false);
  await part('The machine', async () => `${stalled > 1000 ? `It was so busy that this test stood still for ${(stalled / 1000).toFixed(1)} s\n` : ''}${await sh('nproc; cat /proc/loadavg; free -m; df -h / | tail -1; cat /proc/pressure/cpu /proc/pressure/memory /proc/pressure/io 2>/dev/null || true; ps -eo pcpu,rss,etimes,args --sort=-pcpu | head -15 | cut -c1-160')}`, false);
  await part('What each device got, around each failure and in the last 3 minutes', () => fs.readdirSync(T).filter(f => /\.log$/.test(f) && lines(`${T}/${f}`).some(x => x.how)).map(f => { // equal results in a row become one line
    const l = lines(`${T}/${f}`).filter(x => x.began > Date.now() - 180000 || wrongAt.some(w => x.began > w - 40000 && x.began < w + 5000)), rows = []; for (const how of new Set(l.map(x => x.how))) { let run; for (const x of l.filter(y => y.how === how)) { if (!run || run.got !== x.got) rows.push(run = { how, got: x.got, from: x.began, n: 0 }); run.n++; run.to = x.t; } }
    return `${f}\n${rows.sort((a, b) => a.from - b.from).slice(-400).map(r => `  ${time(r.from)} to ${time(r.to)} ${r.how}: ${r.n} x ${r.got}`).join('\n')}`; }).join('\n'));
  await part('The application log and the activity', async () => (await inside('cat /etc/vpngw/log/*.jsonl', undefined, 'sh')).split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).sort((a, b) => a.t - b.t).slice(-300).map(({ t, ...x }) => `${time(t)} ${JSON.stringify(x)}`).join('\n').replace(/"(\w{6,})"/g, (all, id) => names[id] ? `"${names[id]}"` : all));
  await part('The system\'s log', () => inside('cat /tmp/setup.log 2>/dev/null; if [ -d /run/systemd/system ]; then journalctl -b --no-pager -o short-precise -u "vpngw-*" -n 4000 | grep -v "File descriptor in bad state" | tail -n 400; systemctl --failed --no-pager; systemctl list-units --no-pager "vpngw-*"; else tail -n 200 /var/log/messages; rc-status -a; fi; true', undefined, 'sh'));
  await part('The firewall', () => inside('nft list ruleset', undefined, 'sh')); await part('Addresses, rules and routes', () => inside('ip -br link; ip -4 addr; ip rule; ip route show table all; wg show 2>/dev/null; cat /run/vpngw/dns.json; true', undefined, 'sh'));
  await part('The VPN servers and the router', () => sh(`set +e; for n in 1 2 3; do echo "-- VPN $n"; ip -br link show vpn$n-inet; ip netns exec vpn$n wg show; tail -n 25 ${T}/ovpn$n.log 2>/dev/null; done; ip netns exec router nft list counters table inet watch; true`));
  await part('Every check, with its time', () => checks.join('\n'));
}

for (const e of ['unhandledRejection', 'uncaughtException']) process.on(e, x => check(`Something in the background failed: ${(x && x.stack) || x}`, false)); // and the scenario goes on
let opened = false; // by the scenario that lets leaks through on purpose
(async () => {
  try { await build(); await install(); await scenarios[name](); } catch (e) { check(e.message, false); }
  if (!opened) await noLeaks().catch(e => check(`The observers could not be asked: ${e.message}`, false));
  if (bad) await explain(); if (slow.length) console.log(`---- Slow, but no failure\n${slow.join('\n')}`); if (bad) console.log(`---- What went wrong\n${wrong.map(w => `✖ ${w}`).join('\n')}`);
  console.log(`${leaks ? 'LEAK' : bad ? 'FAILED' : 'passed'}: ${name}, ${checks.length} checks in ${Math.round((Date.now() - began) / 1000)} s${slow.length ? `, ${slow.length} slower than expected` : ''}`); for (const k of kids.values()) k.kill('SIGKILL'); process.exit(leaks ? 3 : bad ? 1 : 0);
})();
module.exports = { scenarios };
