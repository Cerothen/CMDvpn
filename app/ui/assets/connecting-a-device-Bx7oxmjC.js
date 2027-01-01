var e=`# Connecting a device

A device uses the VPN when this gateway is its way to the internet. The page shows the right steps and addresses for each client.

## Show the steps

After you add a client, they are shown by themselves. To see them again, choose **How to connect** in the client's menu. There are steps for Windows, Linux, iPhone, Android, TVs and Proxmox containers, and commands to copy for Windows, Linux and Proxmox.

## The whole device

1. In the network settings of the device, enter the gateway's address as the gateway, also called router.
2. Enter the same address as the DNS server.
3. Turn IPv6 off, if the device allows it.
4. If the client is known by its MAC address, turn off the private or random MAC address for this network. Phones use one unless told otherwise.

Phones and many TVs can't turn IPv6 off. If your home network has IPv6, turn it off on the router, or some traffic goes around the VPN. A phone doesn't use the gateway on mobile data, so turn off switching to it by itself.

> **Warning:** A device that has another way out, such as a second gateway, IPv6 or another DNS server at home, can't be protected by this gateway. To close that off, block the device's own internet access in your router.

## With WireGuard

If you can't change the network settings of a device, or want to use it away from home too, connect it with the WireGuard app. It scans a QR code and needs no other settings. See [WireGuard for devices](wireguard.md).

## Commands for Windows and Linux

**How to connect** fills in your addresses. If the client has no IP address of its own, it asks for one first. The commands change the connection in use: a fixed address, this gateway as the gateway and DNS server, and IPv6 off.

- **Windows:** paste them into Terminal or PowerShell, opened as administrator.
- **Linux:** they use NetworkManager. Without it, enter the same addresses where your distribution keeps them.

To go back to automatic addresses on Windows, with the name of your connection:

\`\`\`
netsh interface ipv4 set address "Ethernet" dhcp
netsh interface ipv4 set dnsservers "Ethernet" dhcp
Enable-NetAdapterBinding -Name "Ethernet" -ComponentID ms_tcpip6
\`\`\`

On Linux:

\`\`\`
sudo nmcli connection modify "NAME" ipv4.method auto ipv4.addresses "" ipv4.gateway "" ipv4.dns "" ipv4.ignore-auto-dns no ipv6.method auto
sudo nmcli connection up "NAME"
\`\`\`

## A Proxmox container

Choose **How to connect**, then **Proxmox container**, and enter the number of the container. Run the commands on the Proxmox host.

- \`pct set\` replaces the whole network interface, so the command first reads the one the container has. The bridge, VLAN tag, MAC address and firewall setting stay. Only the addresses change, and the IPv6 ones are removed.
- With more than one network interface, nothing is changed. Each one can be a way around the VPN, so look at them yourself: \`pct config CTID | grep '^net[0-9]'\`
- The second command turns IPv6 off inside the container and restarts it. Otherwise the container can still get an IPv6 address from your router.

To do it by hand, keep every value the interface already has, such as \`hwaddr=\` and \`tag=\`, and leave out every \`ip6\` setting:

\`\`\`
pct set CTID -net0 "name=eth0,bridge=vmbr0,hwaddr=MAC,tag=VLAN,ip=CLIENT_IP/24,gw=GATEWAY_IP" -nameserver GATEWAY_IP
\`\`\`

The container must be on the same network and VLAN as the gateway. To open its web page from another VLAN, add that VLAN under [Network](network.md#network).

## An isolated client

For an [isolated client](isolated-clients.md), **How to connect** shows what to set on Proxmox or your switch instead. The device itself stays on automatic addresses.

## One app or some websites

Use a [proxy](network.md#proxies), with the client's proxy username and password. The password is only shown when it is made. If you no longer have it, make a new one in the client's window.

- **One app:** enter the HTTP or SOCKS5 proxy in the settings of that app. For a browser, use HTTP.
- **Some websites:** switch on [automatic setup](network.md#automatic-setup), and enter its address on the device. The **Proxy** tab under **How to connect** says where.

To try the HTTP proxy from a terminal:

\`\`\`
curl -x http://USERNAME:PASSWORD@GATEWAY_IP:3128 https://1.1.1.1/cdn-cgi/trace
\`\`\`

## Check it

Open a website that shows your public address on the device. It must show the address of the VPN and not the one of your home.

To be thorough, leave this running on a Linux device or container while you switch **All VPNs** off and on, and restart the gateway:

\`\`\`
while sleep 1; do curl -s -m 3 https://1.1.1.1/cdn-cgi/trace | grep ^ip= || echo blocked; done
\`\`\`

It must only ever show \`blocked\` or the address of the VPN. This must fail: \`curl -6 -m 5 https://ifconfig.co\`
`;export{e as default};