var e=`# Connecting a device

A device uses the VPN when this gateway is its way to the internet. The page shows the right steps and addresses for each client.

## Show the steps

After you add a client, they are shown by themselves. To see them again, choose **How to connect** in the client's menu. There are steps for Windows, iPhone, Android and TVs.

## The whole device

1. In the network settings of the device, enter the gateway's address as the gateway, also called router.
2. Enter the same address as the DNS server.
3. Turn IPv6 off, if the device allows it.
4. If the client is known by its MAC address, turn off the private or random MAC address for this network. Phones use one unless told otherwise.

Phones and many TVs can't turn IPv6 off. If your home network has IPv6, turn it off on the router, or some traffic goes around the VPN. A phone doesn't use the gateway on mobile data, so turn off switching to it by itself.

> **Warning:** A device that has another way out, such as a second gateway, IPv6 or another DNS server at home, can't be protected by this gateway. To close that off, block the device's own internet access in your router.

## A Proxmox container

On the Proxmox host, with your own numbers and addresses:

\`\`\`
pct set CTID -net0 "name=eth0,bridge=vmbr0,ip=CLIENT_IP/24,gw=GATEWAY_IP" -nameserver GATEWAY_IP
\`\`\`

Keep the \`hwaddr=\` and \`tag=\` values it already has, and leave out every \`ip6\` setting. The container must be on the same network and VLAN as the gateway. To open its web page from another VLAN, add that VLAN under [Network](network.md#network).

## One app only

Enter the [SOCKS5 proxy](network.md#socks5-proxy) in the settings of that app, with the client's proxy username and password. The password is only shown when it is made. If you no longer have it, make a new one in the client's window.

## Check it

Open a website that shows your public address on the device. It must show the address of the VPN and not the one of your home.

To be thorough, leave this running on a Linux device or container while you switch **All VPNs** off and on, and restart the gateway:

\`\`\`
while sleep 1; do curl -s -m 3 https://1.1.1.1/cdn-cgi/trace | grep ^ip= || echo blocked; done
\`\`\`

It must only ever show \`blocked\` or the address of the VPN. This must fail: \`curl -6 -m 5 https://ifconfig.co\`
`;export{e as default};