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

## fast.com

You can also test with fast.com, Netflix's speed test. It is built in and needs no setup.

- **How it tests:** it downloads up to 50 MB from up to four of Netflix's servers at once. Netflix chooses servers near the VPN.
- **Streaming:** these are the servers that Netflix's films come from. A provider that slows down streaming shows here, and may look fast elsewhere. It doesn't tell whether Netflix itself lets the VPN in.
- **Privacy:** Netflix sees the public IP of the VPN, not your home address.
- **If it stops working:** Netflix has no official way for other programs to use fast.com, so a change there can break this test. The result then says so, and the next provider of the VPN is tried.

## Ookla Speedtest

You can also test with the official Speedtest tool from Ookla, the one behind speedtest.net. Link it to VPNs like any other provider. It finds the nearest server itself.

Ookla doesn't allow others to pass its tool on, so it isn't part of the gateway. To set it up:

1. Open **Ookla Speedtest** in the list of providers. It shows how to install the tool on your gateway.
2. Install it, then choose **Look again**.
3. Read Ookla's terms, tick the box to accept them, and save.

> **Warning:** Ookla's [license](https://www.speedtest.net/about/eula) allows personal, non-commercial use on a personal computer of your own. It doesn't allow use on a router, a modem or another device that isn't a personal computer. Your gateway may count as one. Decide for yourself whether you may use it.

- **Data:** it always tests the upload too and uses as much data as the VPN can carry. On a fast VPN that can be more than 1 GB for each test.
- **Failed tests:** **View log** on a failed result shows what the tool said and how lookups and connections went from its place, with a button to copy it all. Together with the logs of failed leak tests, the newest 30 are kept, on the gateway only.
- **Refused addresses:** Ookla's website may refuse the public address of a VPN that many people share. The result then says so, with "(403)". The gateway can't change that. Add a second provider to that VPN, and it is used instead.
- **Privacy:** Ookla receives the results and the public IP of the VPN, not your home address.
- **No way around the VPN:** the tool runs as its own user. The firewall only lets that user into the tunnel under test, and only during the test. The names it looks up go to the DNS server of that VPN.

If the tool isn't installed or the terms aren't accepted, the test says so and the next provider of the VPN is tried.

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