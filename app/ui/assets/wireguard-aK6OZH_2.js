var e=`# WireGuard for devices

A phone or laptop can connect to the gateway with the WireGuard app. All its traffic then goes out through your VPNs. It suits devices whose network settings you can't change, and it also works away from home if you open a port on your router.

## Turn it on

1. Go to **Gateway > Settings > WireGuard**, turn on **Let devices connect with WireGuard** and press **Save**.
2. Open the client, or make a new one. It needs no IP or MAC address.
3. Choose **How to connect**, then **WireGuard**, and press **Make a QR code**. Scan it with the WireGuard app on a phone, or download the file and import it on a computer.

The QR code and the file hold the device's key. They are shown once, and the gateway doesn't keep that key. If you lose them, make new ones. The old ones stop working at once.

> **Warning:** Whoever has the QR code or the file can use your VPNs as that client. Make one for each device, and never share one between two. They would keep cutting each other off.

## Away from home

1. In **Gateway > Settings > WireGuard**, turn on **Also from outside the home**.
2. On your router, forward the UDP port, normally 51820, to the gateway's address.
3. Make the QR code with **Also away from home** chosen. It then uses your public address.

If your home address changes now and then, enter a hostname that follows it, from a dynamic DNS service.

Some providers give homes no public address of their own. Then nothing from outside can reach your router, and this only works at home.

At home, a device with such a code connects through the router's public address. Some routers don't allow that from inside. Then make a second client with a code for home.

## What a connected device can do

- It follows its client: the same VPN or group, DNS server, blocklists, times and data limit. When its VPN is down or its access ends, it is blocked.
- It can't reach your devices at home, other WireGuard devices or this page.
- IPv6 goes into the tunnel too and is dropped there, so it can't go around the VPN.
- It can't use the SOCKS5 or HTTP proxy through the tunnel, and doesn't need to. Forwarded ports don't reach it.
- While the tunnel is off, the device uses its own connection. On Android, turn on **Always-on VPN** and **Block connections without VPN**. On Windows, leave **Block untunneled traffic** on.

## Does this open a hole?

With **Also from outside the home** off, nothing changes for the outside. With it on, the gateway may answer a device on the internet over your home connection. Only WireGuard's own encrypted packets can use that, from that one port, and only as an answer to a device that wrote first. What the device sends still only leaves through a VPN.

Your router's open port doesn't answer strangers. WireGuard stays silent unless the key is right.
`;export{e as default};