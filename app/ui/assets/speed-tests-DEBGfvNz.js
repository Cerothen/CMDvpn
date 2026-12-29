var e=`# Speed tests

Measure how fast each VPN is. With [Best connection](vpns.md#which-vpn-is-used), the results decide which VPN is used.

Each VPN gets the same test, from the provider you choose. To test only one VPN, choose it here or use **Test speed** in its menu under **VPNs**.

VPNs that aren't in use are tested through a separate tunnel that clients can't use. Two VPNs on the same server can't be tested side by side. If your provider limits simultaneous connections, allow one more.

## Providers

A provider is where a speed test downloads from. Use a built-in one, or add your own.

| Type | What it needs |
| --- | --- |
| **Download a file** | The direct address of a big file, best 100 MB or more, and how much of it to fetch |
| **iperf3 server** | The address and port of a server on the internet, and for how long to test |

The **main** provider is used for the automatic tests, and only its results decide which VPN is best. Results of different providers can't be compared, because one may be nearer or faster than another. After you choose another main provider, the VPNs are tested again.

The test always runs inside the VPN, so a server at home can't be used. iperf3 measures the download, from the server to you. If you change a provider's address or amount, its earlier results stop counting.

## Schedule

Leak checks, the leak watch and speed tests run by themselves. None of them interrupts clients.

Speed tests run once a day in the quietest hour unless you choose another time. If the VPN is down then, that day is left out. Automatic tests also use data, which counts towards the [data limit](vpns.md#data-limit) of each VPN.
`;export{e as default};