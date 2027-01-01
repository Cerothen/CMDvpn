/** The commands that point a device at this gateway. They are in English everywhere, like all terminal commands. */
export interface Target { /** The device's own address. */ ip: string; bits: number; mask: string; gw: string }

/** For PowerShell. netsh replaces the address, gateway and DNS servers that are there, and turns DHCP off. */
export const windows = ({ ip, mask, gw }: Target) => [
  '$a = (Get-NetRoute -DestinationPrefix 0.0.0.0/0 | Sort-Object { $_.RouteMetric + $_.InterfaceMetric } | Select-Object -First 1).InterfaceAlias',
  `netsh interface ipv4 set address "name=$a" static ${ip} ${mask} ${gw}`,
  `netsh interface ipv4 set dnsservers "name=$a" static ${gw} primary validate=no`,
  'Disable-NetAdapterBinding -Name $a -ComponentID ms_tcpip6',
].join('\n');

/** One command after the first line, so that a pasted line never ends up as the answer to sudo's question for a password. */
export const linux = ({ ip, bits, gw }: Target) => [
  `con=$(nmcli -g GENERAL.CON-UUID device show "$(ip -4 route show default | awk '{print $5; exit}')")`,
  `sudo nmcli connection modify "$con" ipv4.method manual ipv4.addresses ${ip}/${bits} ipv4.gateway ${gw} ipv4.dns ${gw} ipv4.ignore-auto-dns yes ipv6.method disabled && sudo nmcli connection up "$con"`,
].join('\n');

export const containerOk = (id: string) => /^[1-9]\d{2,8}$/.test(id);
export const interfaces = (id: string) => `pct config ${id} | grep '^net[0-9]'`;
/** pct replaces the whole interface, and gives it a new MAC address if none is named. So everything but the addresses is read first and kept. */
export const container = (id: string, { ip, bits, gw }: Target) => [
  `net=$(${interfaces(id)})`,
  'if [ "$(echo "$net" | grep -c .)" = 1 ]; then',
  `  keep=$(echo "\${net#*: }" | tr , '\\n' | grep -vE '^(ip|gw|ip6|gw6)=' | paste -sd,)`,
  `  pct set ${id} "-\${net%%:*}" "$keep,ip=${ip}/${bits},gw=${gw}" -nameserver ${gw}`,
  `  pct config ${id} | grep -E '^(net|nameserver)'`,
  `else echo "Nothing was changed: container ${id} doesn't have exactly one network interface."; fi`,
].join('\n');
export const containerIpv6 = (id: string) => [
  `pct exec ${id} -- sh -c 'mkdir -p /etc/sysctl.d && echo net.ipv6.conf.all.disable_ipv6=1 > /etc/sysctl.d/90-no-ipv6.conf'`,
  `pct reboot ${id}`,
].join('\n');
/** Moves the only interface of a container to an isolated network, where it gets its address from the gateway. */
export const isolated = (id: string, bridge: string, vlan: number) => [
  `net=$(${interfaces(id)})`,
  'if [ "$(echo "$net" | grep -c .)" = 1 ]; then',
  `  keep=$(echo "\${net#*: }" | tr , '\\n' | grep -vE '^(ip|gw|ip6|gw6|bridge|tag|trunks)=' | paste -sd,)`,
  `  pct set ${id} "-\${net%%:*}" "$keep,bridge=${bridge}${vlan ? `,tag=${vlan}` : ''},ip=dhcp"`,
  `  pct set ${id} --delete nameserver`,
  `  pct config ${id} | grep -E '^(net|nameserver)'`,
  `else echo "Nothing was changed: container ${id} doesn't have exactly one network interface."; fi`,
].join('\n');
