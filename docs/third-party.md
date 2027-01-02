# Third-party software

CMDvpn itself is under the [Apache License 2.0](../LICENSE). It uses the software below, each under its own license. The tables show the main license
of each. Some contain parts under others, which their own license files list.

## On the gateway

Installed from the system's own packages, except for Apprise, which comes from PyPI, and Node.js, which some installations get from nodejs.org.

| Software | Used for | License |
|---|---|---|
| [WireGuard tools](https://www.wireguard.com) | WireGuard tunnels | GPL-2.0 |
| [OpenVPN](https://openvpn.net) | OpenVPN tunnels | GPL-2.0, with an exception for OpenSSL |
| [nftables](https://www.nftables.org) | The firewall | GPL-2.0 |
| [iproute2](https://wiki.linuxfoundation.org/networking/iproute2) | Routes and network settings | GPL-2.0 |
| [Node.js](https://nodejs.org) | The gateway and its web page | MIT |
| [Apprise](https://github.com/caronc/apprise) | Alerts | BSD-2-Clause |
| [aioquic](https://github.com/aiortc/aioquic) | DNS over QUIC | BSD-3-Clause |
| [Python](https://www.python.org) | Runs Apprise and aioquic | PSF-2.0 |
| [tcpdump](https://www.tcpdump.org) | Counting hostnames | BSD-3-Clause |
| [iperf3](https://github.com/esnet/iperf) | Speed tests | BSD-3-Clause |
| [OpenSSL](https://www.openssl.org) | Certificates | Apache-2.0 |

Not included: [Speedtest CLI](https://www.speedtest.net/apps/cli) by Ookla. The gateway can use it for speed tests, but doesn't contain, download or
install it, because [its license](https://www.speedtest.net/about/eula) doesn't allow passing it on. Who wants it installs it and accepts Ookla's terms.

## In the web page

| Software | Used for | License |
|---|---|---|
| [React](https://react.dev) | The page itself | MIT |
| [Mantine](https://mantine.dev) and [Mantine DataTable](https://icflorescu.github.io/mantine-datatable) | Buttons, windows and lists | MIT |
| [Tabler Icons](https://tabler.io/icons) | Icons | MIT |
| [TanStack Query and Router](https://tanstack.com) | Loading data, addresses of pages | MIT |
| [dnd kit](https://dndkit.com) | Dragging VPNs into order | MIT |
| [i18next](https://www.i18next.com) and react-i18next | Languages | MIT |
| [react-markdown](https://github.com/remarkjs/react-markdown), remark-gfm, rehype-slug and [MiniSearch](https://github.com/lucaong/minisearch) | The help and its search | MIT |
| [uqr](https://github.com/unjs/uqr) | QR codes | MIT |
| clsx | Styles | MIT |
| github-slugger | Links to headings in the help | ISC |
| [Outfit](https://github.com/Outfitio/Outfit-Fonts) | The font of headings | OFL-1.1 |

Exact versions are in `web/package-lock.json`, `setup.sh` and `packaging/nfpm.yaml`.

WireGuard is a registered trademark of Jason A. Donenfeld. OpenVPN is a trademark of OpenVPN Inc. Ookla and Speedtest are trademarks of Ookla, LLC. Netflix and FAST.com are trademarks of Netflix, Inc. CMDvpn isn't affiliated with them, or with any other
project or company named here.
