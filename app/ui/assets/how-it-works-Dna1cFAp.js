var e=`# How it works

What happens to a device's traffic, what keeps it from leaking, and why the gateway is built this way.

## The way out

A device sends its traffic to the gateway instead of your router. The gateway passes it into the VPN that the device may use, and answers come back the same way. Traffic to your networks at home stays at home.

If the VPN stops working, its clients are blocked while the next one connects. There is no setting that lets them use your home connection meanwhile.

## What prevents leaks

Several things would have to fail at once:

- **The firewall drops everything by default.** Client traffic may only leave through the VPN.
- **A second, separate block** checks every packet that leaves the network port. **Caught by backup block** on the [dashboard](dashboard.md) counts what it stopped, and should stay at 0.
- **A lock in the routing.** What devices send can only go into a VPN or to a network at home, never to your router. It also holds in the moment a container is killed, when Linux drops the firewall just before the network.
- **Each VPN is kept apart.** A client that is bound to a [group](groups.md) or a VPN has its own route, firewall rules and DNS. They end in a block, so a client whose VPN is gone can't slip into another one.
- **Isolated clients have networks of their own.** An [isolated client](isolated-clients.md) is kept away from your home network and the others by the firewall, and by the routing in case the firewall is gone.
- **Blocked from the start.** The firewall is up before the network. The rules stay if the gateway's own programs crash.
- **IPv6 is blocked.**
- **DNS goes through the VPN**, also when a device asks another DNS server at home through the gateway. If you choose [encrypted DNS](network.md#choose-the-server) and it fails, lookups are blocked instead of sent unencrypted.

Before it connects, the gateway looks up the name of the VPN server outside the VPN. That is the only lookup it makes that way. A VPN file with an IP address instead of a name avoids even that.

The home address in the sidebar is not looked up on the internet, because that would need a hole in the kill switch. The gateway asks your router for it, over your own network.

If you let [devices outside your home](wireguard.md) connect, the gateway has to answer them over your home connection. Only WireGuard's own encrypted packets can use that way, and only as an answer. They have a route of their own that nothing else can take, so what the devices send still only leaves through a VPN.

The [leak watch](leak-tests.md#leak-watch) looks after all this every few minutes and loads a damaged firewall again. The [leak tests](leak-tests.md) try to get past it with real traffic.

## Design choices

| Choice | Why |
| --- | --- |
| **Blocked is better than leaking** | When something is unclear, traffic stops. A short outage can be put right, an address that got out can't. |
| **Nothing gets in by itself** | A device needs your approval, unless you turn on automatic approval. |
| **A machine or container of its own** | The firewall takes it over completely, so nothing else can make a hole in it. |
| **The official WireGuard and OpenVPN** | The gateway sets them up and watches them. It has no encryption or tunnel of its own. |
| **DNS is part of a VPN's health** | A VPN that connects but can't look up names isn't used. |
| **Leaving a working VPN takes proof** | Another must be clearly faster in two tests, because each switch interrupts clients. |
| **Your data stays home** | No account and no cloud service. Statistics, hostnames and settings are only on the gateway. |
| **Few parts** | The gateway runs on Node.js without extra packages for it, so there is less that can break or be attacked. |

## Separate services

Each job has its own service and user, with only the rights it needs. The web page, for example, can't read the saved VPNs or change the network.

| Service | User | Job |
| --- | --- | --- |
| vpngw-lockdown | root | Blocks everything at boot |
| vpngw-net | vpngw-net | Tunnel, routes and firewall. No network port of its own |
| vpngw-web | vpngw-web | Web page |
| vpngw-socks | vpngw-socks | SOCKS5 and HTTP proxy |
| vpngw-ovpn | vpngw-ovpn | Runs OpenVPN |
| vpngw-test | vpngw-test | Simulated client for the leak tests |
| vpngw-testlink | root | Connects the simulated client to the gateway, then exits |
| vpngw-names | vpngw-names | Counts the hostnames clients look up. Only listens |
| vpngw-dns | vpngw-dns | Encrypts lookups and checks them against the blocklists. Each client's only leave through its own VPN |
| vpngw-alert | vpngw-alert | Sends alerts. Only reaches the VPN and the servers at home you entered |
| vpngw-speed | vpngw-speed | Starts Ookla's Speedtest tool, if you installed it. Only reaches the tunnel under test |
| vpngw-updater | root | Looks for or installs an update when the web page asks, then exits |

In Docker and on Alpine a small script runs them instead of systemd.

## Saved keys and passwords

VPN files, VPN logins, the services that alerts go to and the single sign-on secret are encrypted in the settings, and so is the gateway's own WireGuard key. The keys of devices aren't kept at all. The web password and proxy passwords are only stored as hashes.

The key is in a folder of its own, \`/etc/vpngw-key/secrets.key\`, so a copy of the settings alone gives nothing away. If you copy settings by hand, copy the key too, or the saved VPNs, logins and alerts have to be added again.

> **Warning:** The gateway has to connect by itself after a restart, so the key is on the same disk. Whoever has the whole disk, a full backup of it or root access can read everything. Use encrypted storage and backups if that matters to you.

## Limits

- IPv4 only. The proxies handle TCP, not UDP.
- A client uses one VPN at a time. Two VPNs on the same server can't be connected at once.
- A device with another way out can't be protected: a second gateway, IPv6 or another DNS server at home. See [Connecting a device](connecting-a-device.md#the-whole-device).
- Port forwarding only works if your VPN provider offers it.
- Nobody has done an independent security audit yet.
`;export{e as default};