var e=`# Network, DNS and proxies

Which networks at home may use the gateway, how names are looked up, and the proxies for single apps and websites. All of it is under **Gateway › Settings**.

## Network

- **Other local networks** are networks at home besides the gateway's own, such as another VLAN. Traffic to them stays at home and skips the VPN. Changing them reconnects the VPN.
- **Addresses for isolated clients** is the network that [isolated clients](isolated-clients.md) get their addresses from. Change it only if it overlaps with one of yours.
- **Home public IP or hostname** is the address of your internet connection. The [leak tests](leak-tests.md) compare with it.

## DNS

Lookups from clients always go through the VPN. Lookups that clients send to another DNS server at home are redirected through the VPN too.

If that DNS server stops answering, a backup one is used through the same VPN: 1.1.1.1 or 9.9.9.9. If none answers, the next VPN takes over. It goes back to the usual server once that works again.

### Choose the server

| Choice | Where lookups go |
| --- | --- |
| **Automatic** | The server of the VPN provider |
| **Encrypted** | A server on the internet, over TLS, HTTPS or QUIC |
| **Unencrypted** | A server on the internet, at the IP address you enter |

All three go through the VPN. Encryption also hides the lookups from the VPN provider and from everyone between it and the DNS server. The DNS server itself still sees them, and **Websites see lookups from** then shows its address or one of its provider.

Pick a provider or write the address yourself, such as \`tls://dns.example.com\`, \`https://dns.example.com/dns-query\` or \`quic://dns.example.com\`. You can enter up to three with commas between: the next one is used when one fails. **Try it** asks each one through the VPN before you save.

If no encrypted server answers, lookups are blocked. They are never sent unencrypted instead. Only the DNS server's own name is looked up with the VPN's server.

With an encrypted server, all ordinary lookups of a client go there, also those it sends to another DNS server. A device or browser that encrypts its own lookups isn't redirected: those go through the VPN to the server it chose.

[A single client](clients.md#dns-of-a-client) can have another server. Alerts, update checks and the gateway's own lookups always use the VPN's server.

### Blocklists

A lookup gets no answer if it leads to an IP address on a blocklist, or if the name itself is on one.

1. Press **Add a list** and choose a known one, or enter the address of another. It must start with \`https://\`.
2. Add IP addresses, networks or hostnames of your own under **Also block**.
3. If something you need is blocked, add its name under **Never block**.
4. Press **Save**.

Lists can hold IP addresses, networks, hostnames, hosts files and the common formats of ad blockers. They are fetched through the VPN and updated every day. If that fails, the last copy stays in use. **Recently blocked** shows what was stopped and why, unless you turned off counting hostnames.

Blocklists work with every DNS choice, and can be switched off for [a single client](clients.md#dns-of-a-client). They only stop lookups. A device that already knows an IP address can still connect to it, and so can one that encrypts its own lookups.

### What is counted

For the [statistics](statistics.md#hostnames) it counts which names clients look up, unless you turn that off.

## Proxies

They let single apps or websites use the VPN while the rest of the device doesn't. There are two, and both can be switched off:

- **SOCKS5 proxy**, on port 1080.
- **HTTP proxy**, on port 3128. More apps know this kind, and Chrome, Edge and Firefox can sign in to it. It carries \`https\` and \`http\` websites and any other TCP connection an app sends through it.

Both use the same username and password, one for each client, and go through the [VPNs that client may use](clients.md#choose-the-vpns-of-a-client). They are open to local devices that have a login, and never use your home connection. Each client can be kept to one of them, or to neither, under [Ways to connect](clients.md#ways-to-connect).

They handle TCP, not UDP. The password crosses your home network unencrypted, as with any proxy of these kinds, so it is made up for this and used nowhere else. See [Connecting a device](connecting-a-device.md#one-app-or-some-websites).

## Automatic setup

Gives devices one address to enter, such as \`http://192.168.1.60:3128/proxy.pac\`. Browsers load a small file from it that says which websites go through the HTTP proxy. When you change the list, devices follow by themselves, though a browser may need a restart.

- **Only these use the VPN**: the websites on the list do, and everything else uses your home connection.
- **All except these**: everything does, apart from the websites on the list.

A website includes everything under it, so \`example.com\` also covers \`www.example.com\`. Many websites load parts from other addresses, and those follow the list too. Devices at home are always reached directly.

If the gateway doesn't answer, websites that belong in the VPN fail. They don't fall back to your home connection. If a device can't load the file at all, though, most browsers connect directly. So use this for convenience, and [this as the gateway](connecting-a-device.md) for a device that must never use your home connection.

Anyone on your local networks can read the list, because devices load it before they sign in.
`;export{e as default};