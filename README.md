<div align="center">

<img src="web/public/icon.svg" width="88" alt="">

# CMDvpn

**Put any device in your home behind a VPN. When the VPN drops, its internet stops instead of leaking.**

[Install](#install) · [Features](#features) · [Documentation](#documentation) · [Releases](https://github.com/Cerothen/CMDvpn/releases)

</div>

TVs, consoles and containers often can't run a VPN app, and an app that quietly drops exposes your home address. CMDvpn is a small gateway for
your own network that does the work for them. Add the WireGuard or OpenVPN files from your provider, point a device at the gateway, and
all its internet traffic uses the VPN. If that VPN fails, the next one takes over. Until one works, the device is blocked.

It keeps checking that nothing leaks, and you run all of it from one web page.

> **Beta.** CMDvpn is young and still changing. It passes automatic tests against real tunnels and firewalls, but has seen few real homes and
> no independent security audit. Run the leak tests before you rely on it, and please
> [report what goes wrong](https://github.com/Cerothen/CMDvpn/issues).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/dashboard-dark.webp">
  <img src="docs/guide/images/dashboard.webp" alt="The dashboard: the VPN in use, a device waiting for approval, and the last leak test">
</picture>

<table>
<tr>
<td width="50%">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/leaks-dark.webp">
  <img src="docs/guide/images/leaks.webp" alt="The leak tests, and the leak watch with all checks passed">
</picture>
</td>
<td width="50%">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/statistics-dark.webp">
  <img src="docs/guide/images/statistics.webp" alt="Statistics: data through each VPN on each day">
</picture>
</td>
</tr>
<tr>
<td align="center">Leak tests with real traffic</td>
<td align="center">Statistics for each VPN and device</td>
</tr>
</table>

## Features

- **A kill switch in layers.** A firewall that drops everything by default, a second block behind it, and a lock in the routing. [How it works](docs/guide/how-it-works.md)
- **Leak tests built in.** A simulated client tries to get out while the VPN is cut, switched and turned off. A quick look repeats every 5 minutes.
- **Many VPNs, any way you like.** WireGuard and OpenVPN mixed, with automatic failover, a hot spare, and the best one or your own order.
- **A VPN for each device.** Bind a device to one VPN or to a group with failover of its own. If none of them works, it is blocked. A group can also share connections among several VPNs at once, for more speed.
- **Isolate what you don't trust.** Give a device a network of its own, by VLAN or a second port, and open only the ports you choose to it from home.
- **You decide who gets in.** Approve new devices, for good, for a few hours or on a schedule, and set data limits.
- **Whole devices or single apps.** Use it as a device's gateway, or as a SOCKS5 or HTTP proxy with a login for each client. Browsers can use the VPN for chosen websites only. Phones and laptops can also connect with WireGuard, at home or from outside.
- **It tells you.** Alerts through ntfy, Discord, Telegram, email, Home Assistant and many more.
- **Statistics that stay home.** Data, speed, uptime and looked-up hostnames, kept only on the gateway for as long as you choose.
- **Easy to live with.** Updates that undo themselves if they fail, settings you can roll back, single sign-on, four languages, and help on every page.

## Install

The gateway needs a fixed IP address of its own on your network.

**Proxmox VE.** One line in the host's shell. It makes a small Debian container and asks a few questions:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/Cerothen/CMDvpn/main/install.sh)"
```

**Docker**, on a wired Linux host. First put your addresses and a password in a [`.env` file](docs/install.md#in-docker):

```bash
curl -fsSLO https://github.com/Cerothen/CMDvpn/releases/latest/download/compose.yaml
docker compose up -d
```

Then open `https://GATEWAY_IP`. The [install guide](docs/install.md) has the details, and covers packages
for Debian, Fedora, Arch and Alpine, Raspberry Pi and Windows.

## Documentation

- [Installing](docs/install.md) and [getting started](docs/guide/getting-started.md)
- [How it works](docs/guide/how-it-works.md): the design choices, what prevents leaks, and the limits
- [User guide](docs/guide/index.md): every page and setting. The same guide is in the web page under **Help**
- [Commands](docs/guide/commands.md) for the terminal
- [Changelog](CHANGELOG.md), [contributing](CONTRIBUTING.md) and [reporting a security flaw](SECURITY.md)

## License and credits

[Apache License 2.0](LICENSE). CMDvpn stands on the work of others, above all [WireGuard](https://www.wireguard.com),
[OpenVPN](https://openvpn.net), [nftables](https://www.nftables.org), [Node.js](https://nodejs.org),
[Apprise](https://github.com/caronc/apprise), [React](https://react.dev) and [Mantine](https://mantine.dev).
[Third-party software](docs/third-party.md) has the full list. CMDvpn isn't affiliated with any of these projects or with any VPN provider.

Built with the help of AI: [@claude](https://github.com/claude)
