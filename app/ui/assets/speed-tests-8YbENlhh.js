var e=`# Speed tests

Measure how fast each VPN is. With [Best connection](vpns.md#which-vpn-is-used), the results decide which VPN is used.

Each VPN is tested with the providers linked to it, or with the main one. To test only one VPN, choose it here or use **Test speed** in its menu under **VPNs**. You can also choose one provider for a test. Its results only count for VPNs that use that provider.

VPNs that aren't in use are tested through a separate tunnel that clients can't use. Two VPNs on the same server can't be tested side by side. If your provider limits simultaneous connections, allow one more.

## Providers

A provider is where a speed test downloads from. Use a built-in one, or add your own.

| Type | What it needs |
| --- | --- |
| **Download a file** | The direct address of a big file, best 100 MB or more, and how much of it to fetch |
| **iperf3 server** | The address and port of a server on the internet, and for how long to test |

The **main** provider tests every VPN that isn't linked to others. After you choose another main provider, the VPNs are tested again.

The test always runs inside the VPN, so a server at home can't be used. iperf3 measures the download, from the server to you. If you change a provider's address or amount, its earlier results stop counting.

## Providers for a VPN

A provider may be far from a VPN, or refuse it. Link one or more **Speed test providers** in the window of the VPN and put them in order. Each test tries them from top to bottom until one works. To change many VPNs at once, see [Edit several VPNs](vpns.md#edit-several-vpns).

A provider you leave out isn't tried. To fall back to the main one, link it too, in last place.

## How VPNs are compared

One provider may be nearer or faster than another, so their results can't be compared as they are. The gateway keeps it fair like this:

- VPNs that were tested with the same provider are compared directly.
- Other results are converted with the VPNs that were tested with both providers. The list of VPNs then says what a result counts as.
- If no VPN was tested with both, the VPN in use is, in an extra test. Until then, a VPN that can't be compared comes after those that can.
- A converted result never makes a VPN look faster than the fastest one that was really measured.
- Before the gateway leaves a VPN because it is slow, it tests both VPNs with the same provider.

> **Example:** The VPN in use gets 200 Mbps from Cloudflare and 400 Mbps from Hetzner. Another VPN gets 300 Mbps from Hetzner, which counts as 150 Mbps from Cloudflare.

Comparing works best if the VPNs you want to compare share a provider.

## Schedule

Leak checks, the leak watch, speed tests and [pings](ping-and-dns.md#ping) run by themselves. None of them interrupts clients.

Speed tests run once a day in the quietest hour unless you choose another time. If the VPN is down then, that day is left out. Automatic tests also use data, which counts towards the [data limit](vpns.md#data-limit) of each VPN.
`;export{e as default};