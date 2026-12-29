var e=`# Connecting a device

A device uses the VPN when this gateway is its way to the internet. The page shows the right steps and addresses for each client.

## Show the steps

After you add a client, they are shown by themselves. To see them again, choose **How to connect** in the client's menu. There are steps for Windows, iPhone, Android and TVs.

## The whole device

1. In the network settings of the device, enter the gateway's address as the gateway, also called router.
2. Enter the same address as the DNS server.
3. Turn IPv6 off, if the device allows it.
4. If the client is known by its MAC address, turn off the private or random MAC address for this network. Phones use one unless told otherwise.

> **Warning:** A device that has another way out, such as a second gateway, IPv6 or another DNS server at home, can't be protected by this gateway.

## One app only

Enter the [SOCKS5 proxy](network.md#socks5-proxy) in the settings of that app, with the client's proxy username and password. The password is only shown when it is made. If you no longer have it, make a new one in the client's window.

## Check it

Open a website that shows your public address on the device. It must show the address of the VPN and not the one of your home.
`;export{e as default};