var e=`# Network, DNS and proxy

Which networks at home may use the gateway, how names are looked up, and the proxy for single apps. All of it is under **Settings**.

## Network

- **Other local networks** are networks at home besides the gateway's own, such as another VLAN. Traffic to them stays at home and skips the VPN. Changing them reconnects the VPN.
- **Home public IP or hostname** is the address of your internet connection. The [leak tests](leak-tests.md) compare with it.

## DNS

Lookups from clients always go through the VPN. Lookups that clients send to another DNS server at home are redirected through the VPN too.

If the DNS server stops answering, a backup one is used through the same VPN: 1.1.1.1 or 9.9.9.9. If none answers, the next VPN takes over. It goes back to the usual server once that works again.

The gateway forwards lookups. It doesn't run a DNS server of its own. For the [statistics](statistics.md#hostnames) it counts which names clients look up, unless you turn that off.

## SOCKS5 proxy

Lets a single app use the VPN. Each client signs in with its own username and password, and goes through the [VPNs it may use](clients.md#choose-the-vpns-of-a-client).

It handles TCP, not UDP, and is open to local devices that have a login. See [Connecting a device](connecting-a-device.md#one-app-only).
`;export{e as default};