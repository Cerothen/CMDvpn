# Changelog

Changes are listed under **Unreleased** as they reach `dev`, and move under a version when it is released.
Versions are dates: vYYYY.MM.DD.HHmm (UTC).

## Unreleased

### New
- **Several VPNs at once.** A group can share its clients' connections among as many VPNs as you choose, so that many connections together are faster than one VPN. Each website stays on one VPN, unless you turn that off. It is off until you choose it for a group. [How it works](docs/guide/groups.md#use-several-vpns-at-once)
- **Activity** says much more: every VPN that was chosen and why, what it was chosen from with speed, ping and drops, hot spares that were connected, changed or closed, VPNs that work again, the result of speed tests, sign-ins, and every change to clients, forwarded ports and settings. It is kept through restarts, for 90 days.
- **Application log**, a new tab under **Activity**: the messages of every part of the gateway, to filter, copy or download. It is kept for 7 days.
- **Settings > Statistics** sets how long both are kept, and deletes them.
- **Alerts** can go to Fluxer, through a webhook: on fluxer.com, or on a server of your own.
- **fast.com**, Netflix's speed test, is a built-in speed test provider. Link it to VPNs or make it the main one.
- **Statistics**: if the leak watch found problems, click its card to see what they were.

### Changed
- **One command, `cmdvpn`**, for everything in the terminal: `cmdvpn password`, `cmdvpn password-on`, `cmdvpn unlock`, `cmdvpn update`, and new ones to see the status, read the logs and restart services. The old commands `vpngw-password`, `vpngw-password-on`, `vpngw-unlock`, `vpngw-update` and `update` are gone, and an update removes them. [Commands](docs/guide/commands.md)
- The sidebar has new groups: **Connections** (VPNs and clients), **Gateway** (activity, alerts, checks and settings) and **Application** (system, settings and help). Single sign-on, the password and personal settings moved to **Application > Settings**. Old links to them still work.
- While no VPN works, the same failure is listed once under **Activity**. Each try is in the application log.

### Fixed
- On a slow device, Ctrl+K could open the page of a setting without putting the cursor in it.

## v2027.01.02.1337

The full release of everything in v2027.01.02.0111, with:

### New
- **Mark as false alarm**, for results of the leak tests and the leak watch that you judged to be harmless. They stay in the history but no longer count as a leak. Under **Checks > Leak tests**.
- **View log** on a failed leak test or leak watch result: the gateway's log from around it, and its routes and firewall, to read or copy. The newest 30 are kept on the gateway.
- **View log** also on a failed Ookla Speedtest, with what the tool said and how lookups went from its place.
- **Ping** any name or IP address through a VPN of your choice. It shares one card with DNS lookups, under **Checks > Ping and DNS**.

### Fixed
- The leak test "VPN fails suddenly" could report "an address that is not a known VPN address" when the provider gives each connection another public address. Addresses a VPN had earlier in the same test now count as its own. Your home address is still reported.
- After an update from v2026.12.31.1646 with a hot spare, one rule of the lock in the routing could be missing for a minute, until the leak watch added it. It only concerns clients that are bound to a VPN or group, and the firewall blocked those on its own.
- The lock in the routing is checked every 5 seconds and put back at once. Before, missing rules waited for the next leak watch or reconnect.
- The leak watch now also reports routing rules that were put back before it looked, and says which ones were missing. In some cases it said that the lock was complete.
- A failed Ookla Speedtest now says why. Before, it only showed the tool's last message, "Could not retrieve or read configuration", and not the reason before it, such as an address that Ookla refuses.
- Ookla Speedtest failed on a VPN that isn't the default if the first DNS server of that VPN didn't answer, or answered "no such name" to questions about IPv6. It now uses the next one, through the same VPN.
- Ookla Speedtest failed on every WireGuard VPN with "Could not resolve hostname". The firewall took the encrypted packets to the VPN server for the tool's own and dropped them.
- A failed Ookla Speedtest has a short note in the list. **View log** has the rest.
- While Ookla Speedtest tested a VPN that isn't the default, its DNS lookups could go through the default VPN. They never left the VPNs.
- Results of the leak watch that are marked as false alarms no longer count as problems under **Statistics**.
- The menu button on phones was too dark on dark themes. It is now an icon as light as the text beside it.
- Ookla Speedtest and isolated clients no longer share a routing table.
- systemd-networkd no longer removes the gateway's routes and routing rules when it restarts. If it does remove a route to a VPN server, the gateway puts it back within seconds, and the VPN no longer stands still for half a minute.

## v2027.01.02.0111

VPN groups, isolated clients, WireGuard for devices, the HTTP proxy and encrypted DNS are new. They pass the automatic tests, with made-up networks and VPNs, but haven't been tried in a real home yet.

### New
- **HTTP proxy** beside the SOCKS5 proxy, with the same login for each client. Chrome, Edge and Firefox can sign in to it. It is on after an update, on port 3128: **Settings > Proxies**.
- **Automatic setup** for the HTTP proxy: one address to enter on a device, and only the websites you list, or all but those, go through the VPN.
- **WireGuard for devices**: a phone or laptop connects to the gateway with the WireGuard app and a QR code, and all its traffic goes out through the VPNs of its client. It also works away from home, if you turn that on and open a port on your router. Off until you turn it on: **Settings > WireGuard**.
- A switch for each client and each way to connect: as its gateway, by the SOCKS5 proxy, by the HTTP proxy and by WireGuard. Clients you have keep both ways they had, and can use the HTTP proxy too.
- **VPN groups**, under **VPNs > Groups**: a choice of VPNs with failover of its own, in your order or the best one by speed, ping or both. Bind clients to a group or to a single VPN. If none of its VPNs is available, a client is blocked. Several VPNs can be connected at once, and the default can use a group too.
- The leak tests check that the clients of each group only use its own VPNs, also while one fails. The leak watch looks after it too.
- **VPNs > Switching** can limit how many VPNs are connected at once. Without it there is no limit.
- Any number of VPNs can be added, also switched off and right into groups. A VPN can be switched off in its window, and groups of several VPNs can be edited at once.
- **Isolated clients**: choose per client which network port it connects on. On the main port with a VLAN, or on another port of the gateway with or without one, it has a network of its own and reaches nothing but its VPN. The gateway gives it its address, and **How to connect** shows what to set on Proxmox or a managed switch.
- **Port forwarding** can also open ports from your home network to an isolated client, for every device or only some addresses.
- **Map**: a page that shows which client goes through which VPN, with the state of each path in colour.
- **How to connect** has commands to copy for Windows and Linux, with the addresses filled in.
- **How to connect** has a tab for Proxmox containers. Enter the container's number, and it shows the commands that change its gateway and DNS server and keep its VLAN, bridge and MAC address. A container with more than one network interface is left alone.
- The bottom of the sidebar shows the public address of your home connection and of each connected VPN. The gateway gets the home address from your router (NAT-PMP) without sending anything outside the VPN, or else from **Settings > Network**.
- Ping tests of every VPN server, through its own tunnel only. Connected VPNs are pinged every 5 minutes, and the others along with their speed test. Under **Checks > Ping and DNS**.
- DNS lookups through a VPN of your choice, also one that isn't connected, with its own DNS server or another.
- **Encrypted DNS**: lookups can go to a server of your choice over TLS, HTTPS or QUIC, always through the client's own VPN. If no encrypted server answers, lookups are blocked and never sent unencrypted. Under **Settings > Network**. A client can have a DNS server of its own.
- **Blocklists** stop lookups that lead to listed IP addresses or names, and can be switched off for single clients. They don't stop a device that already knows the address.
- Speed tests with Ookla's Speedtest tool, if you install it yourself and accept its terms.
- Each VPN can have speed test providers of its own, in order: if one doesn't work, the next is tried.

### Fixed
- On a slow machine, an update could be reported as failed because the firewall took longer than 5 seconds to load. The updater now waits up to a minute for it.
- When a client's access ended by itself, its proxy login could go on working until the next change, if the firewall was updated in the same second. It only ever used the VPN. Now both end together.
- A VPN that was added while a speed test ran was not tested itself until the next scheduled test.

## v2026.12.31.1646

The full release of everything in v2026.12.30.0054, with:

### Improved
- The readme is a short introduction with pictures. The rest moved to `docs/install.md` and the help.
- Two new help articles: **How it works**, about what prevents leaks and why the gateway is built this way, and **Commands**.

## v2026.12.30.0054

The Linux packages and the Windows virtual machine are new. They pass the automatic tests, with made-up networks and VPNs, but haven't been tried in a real home yet.

### New
- The web page is in English, French, German and Italian, with messages from the gateway, dates and numbers. It follows the browser, or choose under **Settings > Personal**. Logs, terminal commands and alerts stay English.
- Help in the page: 19 articles with pictures, under **Help** and beside any page or window with **?**. The (i) texts lead to the matching part.
- Ctrl+K finds every setting, field and command, and opens it at the right place.
- Items open and can be made from where they are linked. A new client or saved login is chosen in the window you came from, and lists show what uses an item.
- Password sign-in can be turned off when single sign-on is on. `vpngw-password-on` in the container turns it back on.
- **VPNs > Saved logins** keeps a username and password that several VPNs can use, so a provider's password is only changed in one place. A login you already entered can be shared without typing it again.
- Speed test providers: choose among built-in ones, or add your own file address or iperf3 server under **Checks > Speed test providers**. The results of the main one decide which VPN is best.
- Speed tests of a single VPN, from its menu or under **Checks > Speed tests**, with any provider.
- The home public IP for the leak tests can be a hostname, for connections whose address changes. It is looked up through the VPN before each test.
- Clients can have access that ends at a time you choose, or only at certain hours of the week. Open connections are cut when it ends.
- After you add or approve a client, the page shows the exact addresses to enter on the device, with short steps for Windows, iPhone, Android and TVs, or for the proxy. **How to connect** in the client's menu shows them again.
- Data limits for clients and VPNs, such as 1 TB over 1 month. A client at its limit is blocked until the next period starts. A VPN at its limit is passed over, and clients move to the next one.
- **All VPNs** closes every tunnel at once and keeps them closed until you switch it back on. It replaces Disconnect, works during a leak test, and adding a VPN or importing settings no longer turns it back on.
- Many VPN files can be added at once, with one saved login for all that need one. Files that can't be used, or that you already have, are named and left out.
- Several VPNs can be selected in the list and deleted at once. If the one in use is among them, the gateway switches to another only once.
- **System > Backups** keeps the settings after each change, for the newest 30 changes, and can roll back to any of them. It shows what would change first, and a rollback can be undone.
- **Alerts** sends a message when a leak is caught, all VPNs are down, the VPN switches or a new device is waiting for approval. It has forms for 15 services, such as ntfy, Discord, Telegram, email and Home Assistant, and takes any other Apprise URL. Services on the internet are only reached through the VPN, and those at home directly.
- Automatic updates under **System > Updates**: check only, or also install in the quietest hour or at a time you choose. If no VPN connects afterwards, the old version is put back. A new alert tells about new versions and automatic updates.
- **System > Updates** lists the newest releases with their notes.
- The Docker image also runs on 64-bit ARM.
- Packages for Debian, Ubuntu, Fedora, Arch and Alpine, for a machine of its own. `cmdvpn-setup` then checks the machine and sets it up.
- Windows: a small virtual machine, with an installer for Hyper-V. Its disk also works in other virtual machine software.

### Improved
- **Include pre-releases** is now one of the settings, so backups include it. If you had it on, turn it on again.
- The client window says that an IP address or a MAC address is enough, and that a device must match both if you enter both.

### Fixed
- A power cut right after installing or updating no longer leaves a gateway that does not start.
- Importing settings now encrypts the single sign-on client secret, as saving it on the page already did.
- The web page no longer goes blank in newer browsers when you leave a page with tabs or change tabs.

## v2026.12.27.1729

The first release. CMDvpn sends the devices you choose through a VPN, and blocks them whenever the VPN is down.

### Installing
- One command on a Proxmox host creates the container and sets it up. It also works inside an LXC container you made yourself, or with Docker Compose.
- `--branch=dev` installs the development version instead.
- `update` in the container, or **System > Updates** in the web page, installs newer versions. If one doesn't start, the old one is put back.

### Gateway
- WireGuard and OpenVPN, any number of them, with failover. "Best connection" ranks them by speed and drops. "My order" follows your list.
- An optional hot spare: the next VPN stays connected and takes over within seconds.
- A kill switch, a second independent block behind it, a third lock in the routing, and a leak watch that checks them every 5 minutes.
- Devices use it as their network gateway or through the SOCKS5 proxy. Only devices you approve get in. New ones can be approved automatically, which is off by default.
- Leak tests on demand and every day, and a daily speed test of each VPN.
- DNS is part of a VPN's health.
- Saved VPN files and logins are encrypted, with a key file in a folder of its own.

### Web page
- New interface with light and dark themes, for computers and phones.
- Statistics for each VPN and client.
- A System page that lists what is missing and how to fix it.
- Export and import of all settings.
