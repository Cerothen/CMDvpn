'use strict';
// Turns what real.js found out about this container into plain results: what is wrong, what it affects and how to fix it.
// No side effects, so it can be tested. Nothing here is ever run: the page only shows the commands.
const ON_HOST = 'On the Proxmox host, with this container\'s number in place of CTID';
const IN_CONTAINER = 'In the container';
const COMPOSE = 'On the Docker host, in the folder with compose.yaml';
const TOOLS = [
  ['nft', 'nftables', 'The kill switch. Without it nothing can connect'],
  ['ip', 'iproute2', 'Links and routes. Without it nothing can connect'],
  ['wg', 'wireguard-tools', 'WireGuard VPNs', 'wireguard'],
  ['openvpn', 'openvpn', 'OpenVPN VPNs', 'openvpn'],
  ['curl', 'curl', 'Speed tests'],
  ['iperf3', 'iperf3', 'Speed tests with an iperf3 provider', 'iperf3'],
  ['speedtest', '', 'Speed tests with Ookla Speedtest', 'ookla'],
  ['apprise', 'python3', 'Alerts', 'alerts'],
  ['aioquic', 'python3-aioquic', 'DNS over QUIC', 'quic'],
  ['tcpdump', 'tcpdump', 'Hostname counts in the statistics', 'names'],
];
const SERVICES = { 'vpngw-net': 'Controller', 'vpngw-web': 'Web page', 'vpngw-socks': 'Proxies', 'vpngw-ovpn': 'OpenVPN runner', 'vpngw-test': 'Test client', 'vpngw-names': 'Hostname counter', 'vpngw-alert': 'Alerts', 'vpngw-speed': 'Ookla Speedtest runner', 'vpngw-dns': 'Encrypted DNS and blocklists' };

// The commands below are for a Proxmox container. This turns them into the ones for a machine where CMDvpn was installed from a package.
function ownWay(c, kind) {
  let m = /apt-get install -y (\S+)$/.exec(c);
  if (m) { const pkg = m[1] === 'iproute2' && kind === 'rpm' ? 'iproute' : m[1]; return [{ deb: c, rpm: `dnf install -y ${pkg}`, arch: `pacman -S ${pkg.replace('python3', 'python')}`, apk: `apk add ${pkg.replace('python3-', 'py3-')}` }[kind]]; }
  if (/^pct set .*tun/.test(c)) return ['modprobe tun']; if (/^pct set .*nesting/.test(c)) return [kind === 'apk' ? 'rc-service cmdvpn restart' : 'systemctl restart vpngw-test']; if (/^pct /.test(c)) return [];
  if (/setup\.sh$/.test(c)) return ['ls /opt/vpngw-apprise']; if (c === 'modinfo wireguard') return ['modprobe wireguard'];
  if (kind === 'apk') return [/^journalctl/.test(c) ? 'grep cmdvpn /var/log/messages | tail -n 50' : 'rc-service cmdvpn restart'];
  return [c];
}

// f: see facts() in real.js. types: the kinds of VPN in the list. tests: a leak test is running. iperf3, ookla: the scheduled speed tests use it. alerts: there are some. quic: a DNS server over QUIC is set.
function judge(f, { types = [], tests = false, names = false, iperf3 = false, ookla = false, alerts = false, quic = false } = {}) {
  const out = [], add = (group, name, status, detail, more = {}) => out.push({ group, name, status, detail, ...more });
  const docker = f.container.kind === 'docker', own = f.container.kind === 'package';
  const INSIDE = own ? 'On this machine, as root' : IN_CONTAINER, HOST = own ? INSIDE : ON_HOST;
  // In Docker nothing is installed or restarted by hand, so there the advice is the same for everything inside the container.
  const fix = (where, ...commands) => ({ fix: docker ? { where: COMPOSE, commands: ['docker compose up -d --force-recreate', 'docker compose logs -n 50'] } : { where, commands: commands.flatMap(own ? c => ownWay(c, f.container.package) : c => [c]) } });

  for (const [cmd, pkg, use, type] of TOOLS) {
    const version = f.tools[cmd];
    if (version) { add('Tools', cmd, 'ok', version); continue; }
    if (type === 'ookla') { if (ookla) add('Tools', cmd, 'bad', 'Not installed', { effect: 'Needed for: Speed tests with Ookla Speedtest. Open it under Speed test providers to see how to install it' }); continue; } // nobody has to want it
    if (type === 'names') { add('Tools', cmd, 'warn', names ? 'Not installed. Only the proxy\'s hostnames are counted' : 'Not installed. Counting hostnames is off', { effect: `Needed for: ${use}`, ...fix(`${INSIDE}, while a VPN is connected`, `apt-get update && apt-get install -y ${pkg}`) }); continue; }
    if (type === 'alerts') { add('Tools', cmd, alerts ? 'bad' : 'warn', alerts ? 'Not installed' : 'Not installed. You have no alerts', { effect: `Needed for: ${use}`, ...fix(`${INSIDE}, while a VPN is connected`, 'bash /opt/vpngw/setup.sh') }); continue; }
    if (type === 'quic') { add('Tools', cmd, quic ? 'bad' : 'warn', quic ? 'Not installed' : 'Not installed. No DNS server over QUIC is set', { effect: `Needed for: ${use}`, ...fix(`${INSIDE}, while a VPN is connected`, `apt-get update && apt-get install -y ${pkg}`) }); continue; }
    if (type === 'iperf3') { add('Tools', cmd, iperf3 ? 'bad' : 'warn', iperf3 ? 'Not installed' : 'Not installed. The speed test providers in use don\'t need it', { effect: `Needed for: ${use}`, ...fix(`${INSIDE}, while a VPN is connected`, `apt-get update && apt-get install -y ${pkg}`) }); continue; }
    const needed = !type || types.includes(type);
    add('Tools', cmd, needed ? 'bad' : 'warn', needed ? 'Not installed' : 'Not installed. No VPN in your list needs it', { effect: `Needed for: ${use}`,
      ...fix(`${INSIDE}, while a VPN is connected`, `apt-get update && apt-get install -y ${pkg}`) });
  }
  add('Tools', 'Node.js', 'ok', f.node);

  const { container: c } = f;
  if (docker) add('Container', 'Environment', 'ok', `Docker, ${f.os}`);
  else if (own) add('Container', 'Environment', 'ok', `Installed as a package, ${f.os}`);
  else add('Container', 'Environment', c.kind === 'lxc' ? 'ok' : 'warn', c.kind === 'lxc' ? `Proxmox container (LXC), ${c.unprivileged ? 'unprivileged' : 'privileged'}, ${f.os}` : `${c.kind || 'Not a container'}, ${f.os}`,
    c.kind === 'lxc' ? {} : { effect: 'This version is made for a Proxmox container or Docker. Elsewhere it is untested' });
  if (c.kind === 'lxc' && !c.unprivileged) add('Container', 'Privileges', 'warn', 'This container is privileged', { effect: 'A break-in here could reach the Proxmox host. The installer creates unprivileged containers', });

  add('Container', '/dev/net/tun', f.tun === 'ok' ? 'ok' : types.includes('openvpn') ? 'bad' : 'warn', { ok: 'Available', missing: 'Missing', denied: 'There, but may not be used' }[f.tun], f.tun === 'ok' ? {} : {
    effect: `OpenVPN VPNs can\'t connect. WireGuard is not affected${docker ? '. compose.yaml needs /dev/net/tun under devices' : ''}`, ...fix(HOST, 'pct set CTID --dev0 /dev/net/tun,mode=0666', 'pct reboot CTID') });

  add('Container', 'WireGuard in the kernel', f.wireguard ? 'ok' : types.includes('wireguard') ? 'bad' : 'warn', f.wireguard ? 'Available' : 'The host\'s kernel did not provide it', f.wireguard ? {} : {
    effect: 'WireGuard VPNs can\'t connect. OpenVPN is not affected', ...(docker ? { fix: { where: 'On the Docker host. This only looks, and changes nothing', commands: ['modinfo wireguard'] } } : fix('On the Proxmox host. This only looks, and changes nothing', 'modinfo wireguard')) });

  if (f.tester === 'ok') add('Container', 'Separate test network', 'ok', 'The simulated client is isolated and linked');
  else if (f.tester === 'not isolated') add('Container', 'Separate test network', 'bad', 'The simulated client shares the real network', { effect: 'Leak tests can\'t run', ...fix(HOST, 'pct set CTID --features nesting=1', 'pct reboot CTID') });
  else if (tests) add('Container', 'Separate test network', 'unknown', 'Busy with a leak test. Check again when it has finished');
  else add('Container', 'Separate test network', 'bad', f.tester === 'not linked' ? 'The simulated client has no link to the gateway' : 'The simulated client does not answer', { effect: `Leak tests can\'t run${docker ? '. compose.yaml needs SYS_ADMIN under cap_add' : ''}`, ...fix(INSIDE, 'systemctl restart vpngw-test', 'journalctl -u vpngw-testlink -n 20') });

  add('Protection', 'Kill switch', f.guard ? 'ok' : 'bad', f.guard ? 'Loaded, with the backup block' : 'The full firewall rules are not loaded', f.guard ? {} : {
    effect: 'Point no device at this gateway until this is fixed', ...fix(INSIDE, 'systemctl restart vpngw-lockdown vpngw-net', 'journalctl -u vpngw-net -n 50') });
  add('Protection', 'Forwarding', f.forward ? 'ok' : 'bad', f.forward ? 'On' : 'Off', f.forward ? {} : { effect: 'Devices can\'t use this as their gateway. The proxy is not affected', ...fix(INSIDE, 'systemctl restart vpngw-lockdown') });
  add('Protection', 'IPv6', 'ok', f.ipv6 ? 'On in this container, and blocked by the firewall' : 'Off');
  add('Protection', 'DNS settings', f.resolv ? 'ok' : 'warn', f.resolv ? 'Managed by the gateway' : 'Proxmox may overwrite them when the container starts', f.resolv ? {} : {
    effect: 'The gateway\'s own lookups could go to the wrong server. They stay blocked, so they can\'t leak', ...fix(INSIDE, 'touch /etc/.pve-ignore.resolv.conf') });

  for (const [unit, name] of Object.entries(SERVICES)) {
    const up = f.services[unit];
    add('Services', name, up ? 'ok' : up === undefined ? 'unknown' : 'bad', up ? 'Running' : up === undefined ? 'Could not be checked from here' : 'Not running',
      up === false ? fix(INSIDE, `systemctl restart ${unit}`, `journalctl -u ${unit} -n 50`) : {});
  }
  return out;
}
module.exports = { judge, SERVICES };
