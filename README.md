# CMDvpn

A VPN gateway for your home network. It sends chosen devices' internet traffic through a VPN, and blocks it whenever the VPN is down.
It runs in a small Debian 13 container on Proxmox, in Docker, on a Linux machine of its own, or as a small virtual machine on Windows or a Mac.
Both x86-64 and 64-bit ARM work.

- **Gateway:** set it as a device's gateway and all its internet traffic uses the VPN
- **SOCKS5 proxy:** port 1080, with a separate login for each client
- **Several VPNs:** any number, WireGuard and OpenVPN mixed. If one fails, the next takes over. The gateway picks the best one, or follows your own order
- **Web page:** `https://GATEWAY_IP`, for status, VPNs, clients, checks and settings. Works on a phone

## Install

### On a Proxmox host

In the host's shell, as root:

    bash -c "$(curl -fsSL https://raw.githubusercontent.com/Cerothen/CMDvpn/main/install.sh)"

It creates an unprivileged Debian 13 container and does the rest inside it. **Default** asks for a fixed IP, your router's
IP, a root password for SSH and a password for the web page. **Advanced** also asks for the ID, name, bridge, VLAN and storage.

It doesn't change the host's own settings. It downloads a Debian 13 template if you have none.

### In a container you made yourself

Run the same command in the container's console. If `curl` is missing there, use `wget`:

    bash -c "$(wget -qO- https://raw.githubusercontent.com/Cerothen/CMDvpn/main/install.sh)"

It recognises that it is in an LXC container and first checks that everything needed is set up. It shows how to fix
anything that is missing, and changes nothing until you agree. To only run the checks, put `--check` after the command.

Use a new container that does nothing else, because the gateway's firewall takes it over. It needs:

- Debian 13 and a fixed IP on `eth0`, preferably unprivileged, with 512 MB of memory and a 4 GB disk
- Nesting: `pct set CTID --features nesting=1`
- `/dev/net/tun`, for OpenVPN: `pct set CTID --dev0 /dev/net/tun,mode=0666`

Restart the container after changing either. Also set it to start at boot, which the host installer does for you.

It won't install on anything else. For Docker, other Linux machines, Windows and Macs, see below.

### Without questions, or another version

Every question can be answered beforehand. These go in front of the command:

    YES=1 IP=192.168.1.60/24 GW=192.168.1.1 ROOT_PASSWORD=... WEB_PASSWORD=...

The others are `CTID`, `NAME`, `BRIDGE`, `VLAN`, `STORAGE` and `TEMPLATE_STORAGE`. `REF=v2026.12.27.1430` installs that release.

To install the development version, put `--branch=dev` after the command:

    bash -c "$(curl -fsSL https://raw.githubusercontent.com/Cerothen/CMDvpn/main/install.sh)" --branch=dev

The installer of the version you chose then takes over. Without `--branch` you get `main`, which is the newest release.
You can also copy this folder to the host or container and run `bash install.sh`.

### On a Linux machine of its own

A spare computer, a Raspberry Pi with a 64-bit system, or a virtual machine. It becomes the gateway and nothing else, because everything
it sends itself is blocked too, unless it goes through a VPN. Give it a fixed address first. Download the package from the
[newest release](https://github.com/Cerothen/CMDvpn/releases/latest), then:

    sudo apt install ./cmdvpn.deb                      # Debian 13, Ubuntu 25.04, Raspberry Pi OS 13, or newer
    sudo dnf install --nogpgcheck ./cmdvpn.rpm         # Fedora
    sudo pacman -U ./cmdvpn.pkg.tar.zst                # Arch
    sudo apk add --allow-untrusted ./cmdvpn.apk        # Alpine, with the community repository

    sudo cmdvpn-setup

Installing the package changes nothing yet. `cmdvpn-setup` checks the machine, says what is in the way and asks before it sets anything
up. `cmdvpn-setup --check` only checks. It turns off the system's own firewall, such as firewalld or ufw, because the gateway brings one,
and it refuses a machine that also runs Docker or virtual machines. It doesn't touch your SSH settings.

Removing the package keeps the settings in `/etc/vpngw`, `/etc/vpngw-web` and `/etc/vpngw-key`. Traffic stays blocked until you restart the
machine. On Fedora, SELinux can stay on, but that has not been tried yet.

### On Windows or a Mac

Neither can do what the gateway needs from its firewall, so there it runs in a small virtual machine: 1 GB of memory, up to 6 GB of disk. It
starts together with the computer, which has to stay on. Use a cable: over Wi-Fi, other devices often can't reach a virtual machine.

**Windows** Pro, Enterprise, Education or Server, with Hyper-V turned on. In PowerShell as administrator:

    irm https://raw.githubusercontent.com/Cerothen/CMDvpn/main/vm/windows.ps1 -OutFile cmdvpn.ps1
    powershell -ExecutionPolicy Bypass -File cmdvpn.ps1

**Mac** with macOS 13 or newer and [Homebrew](https://brew.sh). In Terminal: On an Intel Mac, Homebrew may first have to build QEMU itself, which can take an hour or more.

    curl -fsSLO https://raw.githubusercontent.com/Cerothen/CMDvpn/main/vm/macos.sh && bash macos.sh

**Windows Home, or any other virtual machine software:** download a disk from the [newest release](https://github.com/Cerothen/CMDvpn/releases/latest):
`cmdvpn-vm-amd64.vmdk` for VirtualBox or VMware, `.vhdx.zip` for Hyper-V, `.qcow2` for QEMU, UTM or Proxmox, and the `arm64` ones for ARM. Make
a 64-bit Debian machine with that disk, 1 GB of memory, **EFI turned on, Secure Boot off** and a **bridged** network. Its screen asks four questions
the first time it starts.

There is no Flatpak, because a Flatpak app may not control the system's firewall and network, and the kill switch depends on both.

### In Docker

On a Linux host with Docker Compose and a wired network connection. Docker Desktop and Wi-Fi don't work, because the gateway needs an address
of its own on your network. It runs on x86-64 and 64-bit ARM.

1. In an empty folder, download the compose file:

       curl -fsSLO https://github.com/Cerothen/CMDvpn/releases/latest/download/compose.yaml

2. Beside it, make a file named `.env`:

       GATEWAY_IP=192.168.1.60       # a free address, outside your router's DHCP range
       ROUTER_IP=192.168.1.1
       SUBNET=192.168.1.0/24
       HOST_INTERFACE=eth0           # the host's network port. "ip route show default" names it
       WEB_PASSWORD=...              # 10 or more characters. Remove this line after the first start

3. Run `docker compose up -d` and open `https://GATEWAY_IP`.

- Keep the settings in `compose.yaml` as they are. The kill switch depends on them, and the gateway won't start if it can't be sure of it.
- Docker warns that IPv4 forwarding is disabled. That is intended: the gateway turns it on itself once its firewall is up.
- The Docker host can't reach the gateway's address, and so can't use it. Other devices can. That is how macvlan networks work.
- The gateway doesn't work with `network_mode: service:cmdvpn`. Other containers can use the SOCKS5 proxy if they are on a network that reaches it.
- To run a certain version, add `VERSION=2026.12.27.1430` to `.env`, or `VERSION=pre` for the newest pre-release.

### First steps

Your browser warns about the certificate because the gateway made its own.

Then, on the web page:

1. Under **VPNs**, add your VPN files. You can drop in many at once, up to 100 in all, and choose one saved login for all of them.
   Under **My order**, put them in the order they should be tried.
2. Wait for **Connected**.
3. Under **Settings > Network**, enter your home public IP, or a dynamic DNS name if it changes. The leak tests need it to check where DNS
   lookups come from. The name must lead straight to your home, not to a proxy, and the device that updates it must not use the VPN.
4. Look at **System**. It lists anything missing in the container, and how to fix it.
5. Run all the leak tests under **Checks** before pointing anything at it.

## Clients

Nothing can use the VPN until it is a client. Add one yourself, or point a device at the gateway and approve it under
**Waiting for approval**, on the dashboard or under **Clients**. Approving fills in its IP and MAC address and creates its proxy login.

**Approve new devices automatically**, under **Clients**, does this for every device that uses the gateway. It is off by default, because
then anything on your local networks can use the VPN. To keep one device out, switch it off instead of deleting it.

| Identified by | What it can use |
|---|---|
| IP or MAC address (only one is needed) | Gateway and proxy |
| Both | Gateway and proxy, only when both match |
| Neither | Proxy only, from any local device that has the login |

- The switch beside a client turns its gateway and proxy access on or off together, and cuts open connections.
- **Temporary access:** choose how long when you approve a device, or set **Access ends** in the client's window. The client stays in the list afterwards, so you can let it in again.
- **Hours:** with **Only at certain hours**, a client has access on the days and at the times you choose, in the gateway's time zone.
- **Data limit:** an amount over a period, such as 100 GB over 1 week. At the limit the client is blocked until the next period starts, unless you raise the limit or start its count again.
- When access ends, open connections are cut within a few seconds, and automatic approval doesn't let the device back in. A device that also hides
  behind a new, random MAC address looks like a new one, so don't combine automatic approval with devices you want to keep out.
- A client with an IP or MAC can't open the gateway's web page or SSH, even while switched off.
- That block can't cover proxy-only clients, because they have no fixed address. The page marks them.
- MAC addresses only work for devices on the gateway's own network, not behind a router.

## Connect a device

After you add or approve a client, the page shows the addresses to enter on the device, with steps for Windows, iPhone, Android and TVs, and for
the proxy. To see them again, choose **How to connect** in the client's menu.

- A client known by its MAC address needs the private or random MAC address turned off on the device for this network. Phones use one by default.
- Phones and many TVs can't turn IPv6 off. If your home network has IPv6, turn it off on the router, or some traffic goes around the VPN.
- On mobile data, a phone doesn't use the gateway. Turn off switching to it automatically.

## Point a container at it

    pct set CTID -net0 "name=eth0,bridge=vmbr0,ip=CLIENT_IP/24,gw=GATEWAY_IP" -nameserver GATEWAY_IP

- Keep the existing `hwaddr=` and `tag=` values if there are any. Leave out every `ip6` setting.
- The device must be on the same network and VLAN as the gateway.
- Use the gateway as its DNS server. With any other local DNS server, lookups go out over your home connection.
- To open the device's web page from another VLAN, add that VLAN under **Settings > Network**.

## Check it from a real client too

The leak tests use a simulated client inside the gateway. Check a real one once. Leave this running in it:

    while sleep 1; do curl -s -m 3 https://1.1.1.1/cdn-cgi/trace | grep ^ip= || echo blocked; done

Switch **All VPNs** off and on again, then reboot the gateway container. The output must only ever be `blocked` or the
VPN's address, never your home one. `curl -6 -m 5 https://ifconfig.co` must fail.

## How leaks are prevented

- The firewall drops everything by default. Client traffic may only leave through the VPN interface.
- A second, separate block checks every packet leaving the network port. **Caught by backup block** should stay at 0.
- A lock in the routing: what devices send can only go into a VPN or to a local network, never to your router. It also holds in the moment a container is killed, when Linux drops the firewall just before the network card.
- At boot, everything is blocked before the network starts. The rules stay loaded if the app crashes.
- IPv6 is blocked.
- DNS sent through the gateway to a DNS server on your local networks goes to the VPN's DNS server instead. If the VPN is
  down, it is blocked.
- Before connecting, the gateway looks up the VPN server's own name outside the VPN. Nothing else is ever looked up that way.
  VPN files with an IP address instead of a name avoid even that.

The gateway can't protect a device that has another way out: a second gateway, IPv6, or another local DNS server.
To close that off, block the device's own internet access in your router.

## DNS problems

DNS is part of a VPN's health. A VPN whose DNS doesn't work isn't used. If DNS stops working on a connected VPN, the gateway first
switches to another DNS server through the same VPN (`1.1.1.1`, then `9.9.9.9`), and only moves to the next VPN if none answers. It goes back to
the usual server once that works again. These lookups always go through the VPN. The dashboard shows which server is in use.

## Alerts

Under **Alerts**, the gateway can send you a message when:

- a leak is caught, by the leak watch or a leak test
- all VPNs are down, and when one works again
- the VPN switches to another one by itself
- a new device is waiting for approval

There are forms for ntfy, Discord, Telegram, Pushover, Slack, email, Gotify, Microsoft Teams, Google Chat, Mattermost, Matrix, Signal,
Home Assistant, Pushbullet and a plain webhook. **Custom** takes an [Apprise URL](https://github.com/caronc/apprise/wiki), which covers every
other service [Apprise](https://github.com/caronc/apprise) supports. Add as many as you like, each with its own choice of events, and press
**Send test** to see if it arrives.

- **On the internet:** only reached through the VPN. What happens while no VPN works is sent once one does, for up to three days.
- **At home**, such as your own ntfy, Gotify or Home Assistant: reached directly, so it can tell you about an outage while it lasts. If you
  enter the server by name, also enter its local IP address, because names are looked up through the VPN.
- The firewall holds the service that sends them to that: the VPN, and the addresses at home you entered.
- The service you choose sees the text of the alerts: names of your VPNs, and the IP and MAC addresses of new devices. Your home address is left out.

## Automatic checks

Change these under **Checks > Schedule**. Neither interrupts clients. Results are kept under **Leak tests** and **Speed tests** there.

- **Leak watch**, every 5 minutes. Checks that the kill switch is complete, that the backup block caught nothing, and that websites and DNS
  servers see the VPN and not your home address. A damaged kill switch is loaded again at once.
- **Speed tests**, once a day in the hour in which clients use the least, or at a time you choose. Each VPN gets the same
  test, by default a download of up to 50 MB from Cloudflare. VPNs that aren't in use are tested through a separate tunnel that clients can't use.
  Under **Checks > Speed test providers** you can choose another main provider or add your own: a big file on a website, or an iperf3 server
  on the internet. Only the main provider's results decide which VPN is best. **Test speed** in a VPN's menu tests just that one.
- **Leak check**, every 24 hours. Sends real traffic from a simulated client.

Two VPNs on the same server can't be tested side by side. If your provider limits simultaneous connections, allow one more.

## Which VPN is used

Choose this at the top of the **VPNs** page:

- **Best connection.** The default. VPNs are ranked by their speed in recent tests. Each drop in the last week costs a VPN a fifth of its
  score, and one that failed in the last hour comes last. New VPNs are tested about a minute after you add them. A VPN that works is only left when another is
  clearly faster (30%) in two tests, 30 minutes apart.
- **My order.** VPNs are tried from top to bottom. **VPNs > Switching** decides when the gateway returns to one higher in the list:
  once that has kept working for a while (the default, 30 minutes), once a day, or never. It waits up to 2 hours for clients to use less
  than 1 Mbps. If the VPN drops again within an hour, it has to work twice as long the next time.

Switching blocks clients for a few seconds. A VPN you picked with **Use now** is kept, unless you allow leaving it.

### Hot spare

**Keep the next VPN connected** is off by default. With it, the VPN that would be next is already connected, so it takes over within
seconds when the one in use drops. Clients stay blocked in between, and can't use the spare before it has taken over. It needs a second VPN on another server, and one more
simultaneous connection at your provider.

### Data limits

A VPN can have a data limit in its window, such as 1 TB over 1 month, counted from a day you choose, such as the day your provider bills you.

- At its limit it is passed over until the next period starts, and clients move to the next VPN. If all are at their limit, clients stay blocked.
- Downloads and uploads count together, and so do speed tests and the hot spare. A provider may count a little more, so set the limit slightly below theirs.
- The gateway notices within seconds, so a little more than the limit can go through. A leak test that is running is finished first.
- Clearing the statistics doesn't change the count. **Start count again** does.

### Switching everything off

**All VPNs**, on the dashboard and the **VPNs** page, closes every tunnel at once: the one in use, the hot spare and any being tested.
Clients stay blocked, and nothing connects again until you switch it back on, not even after a restart or an import.

The switch beside a VPN takes only that one out of use. It keeps its place in the list, but isn't connected or tested.

## Statistics

- **Each VPN:** data, time in use, connections, drops, every public IP it has had, busiest rate and speed tests.
- **Each client:** data by day and hour, which VPN it used and when, and how often it looked up each hostname.

Hostnames come from the DNS questions that reach the gateway and from the proxy. The gateway only listens to them, so lookups work the
same without it. Devices that encrypt their DNS (DoH or DoT) don't show up. Hostnames are kept for 7 days and everything else for 365.
Change that, turn hostnames off or delete them under **Settings > Statistics**. A single client can be left out in its own window.

All of it stays in the container, in `/etc/vpngw/stats`.

## Health check for uptime monitors

`http://GATEWAY_IP/health` (or `https://`) needs no sign-in. It answers 200 when the VPN is connected and neither the last leak test nor the
leak watch found a leak, otherwise 503. It shows no addresses or names. The monitor can't be a gateway client, because clients are refused
on that port.

## Data totals

The page shows the total data carried by each VPN and used by each client. Totals survive reconnects and restarts, and are
deleted with the VPN or client. A crash can lose up to the last minute.

## Single sign-on (OIDC)

At your provider, create a client with the redirect URL shown under **Settings > Single sign-on**, then fill in that page.

- List the users or groups who may sign in. Nobody else can.
- For a provider at home, enter the local IP of whatever answers HTTPS for its address, such as your reverse proxy.
- Without a local IP, the provider is reached through the VPN, so sign-in fails while the VPN is down.
- The web password keeps working as a fallback, unless you turn it off.

To allow only single sign-on, sign in with it once, then turn off **Allow signing in with the password** on the same page. The gateway only
accepts that from someone who came in through the provider, so you can't lock yourself out with settings that never worked. Changing the
provider's settings or turning single sign-on off turns the password back on.

If the provider is down later, run `vpngw-password-on` in the container. Without a local IP for the provider, this also happens when the VPN is
down. The web password is still needed for exporting settings.

## Limits

- IPv4 only. The proxy handles TCP, not UDP.
- Port forwarding only works if your VPN provider offers it.

## Updates

**System > Updates** looks for a new version, shows what changed and installs it. If the new version doesn't start, the old one is put back.
Updates are downloaded through the VPN, and connections drop briefly.

By default the gateway checks once a day and tells you, on the page and through **Alerts**. Under **When a new version is out** you can also
choose to have it installed, in the quietest hour or at a time you set, or not to check at all. After an automatic update a VPN must connect
within 5 minutes, or the old version is put back. Each version is tried once. **Include pre-releases** counts those too.

A gateway installed from a package gets its updates as packages, so your system still knows which version is installed.

In Docker the page only tells you about new versions. See below for installing them.

## Backups

**System > Backups** lists the settings as they were after each change, for the newest 30 changes. **Roll back** first shows what would be
different, then puts that set back: VPNs, saved logins, clients, alerts, networks, single sign-on and the other settings. The settings it replaces are
kept as a backup too, so you can undo it.

- The VPN only reconnects if its own settings change. Client access changes at once.
- The web password, statistics and the **All VPNs** switch stay as they are.
- You are warned if the older settings would lock out the device you are using.
- Changes within 10 seconds of each other share one backup. Devices that are approved automatically don't get one of their own.
- What you delete stays in the backups until 30 newer changes push it out. Keys and passwords in them are encrypted.

The backups are in `/etc/vpngw/backups`, so they are lost together with the container. Export a file for that.

### Export and import

**Export settings** on the same page saves your VPNs, saved logins, clients, schedules, alerts, networks and single sign-on in one file, for a new container or as a backup.
Importing replaces everything set up there. The whole file is checked first, so a bad one changes nothing. Statistics, hostnames and
the web password aren't in it.

**The file holds your VPN keys, passwords and alert tokens and isn't encrypted.** Keep it somewhere safe.

## Saved keys and passwords

VPN files, VPN logins (saved ones too), the services alerts are sent to and the OIDC client secret are encrypted in the settings files. The key is in a folder of its own,
`/etc/vpngw-key/secrets.key`, so a copy of the settings alone gives nothing away. The web password and proxy passwords are only stored as
hashes.

The gateway has to connect by itself after a restart, so the key is on the same disk. Whoever has the whole disk, a full backup of the
container or root access can read everything. Use encrypted storage and encrypted backups if that matters to you.

If you copy settings by hand, copy the key too. Without it the saved VPNs, logins and alerts can't be read, and have to be added again.

## Maintenance

### Proxmox

Inside the container:

    update                      # install the newest version. The VPN must be connected
    update --check              # only say whether there is one. See --help for more
    update --branch=dev         # switch to the development version, or back with --branch=main
    vpngw-password              # set a new web password
    vpngw-password-on           # allow signing in with the password again, if single sign-on doesn't work
    vpngw-unlock IP-or-name     # remove a client, if you locked your own device out

On the Proxmox host:

    bash -c "$(curl -fsSL https://raw.githubusercontent.com/Cerothen/CMDvpn/main/install.sh)" --update CTID
    pct exec CTID -- passwd root                      # change the SSH password
    pct exec CTID -- journalctl -u 'vpngw-*' -n 50    # logs

Updates keep your settings and stay on the branch you installed from, unless you add `--branch`. Connections drop briefly. Updating from the host also works while the VPN is down, but then
leaves out Node.js and packages. Debian security updates install by themselves while the VPN is connected.

### Docker

On the Docker host, in the folder with `compose.yaml`:

    docker compose pull && docker compose up -d         # install the newest version. Settings are kept
    docker compose exec cmdvpn vpngw-password           # set a new web password
    docker compose exec cmdvpn vpngw-password-on        # allow signing in with the password again, if single sign-on doesn't work
    docker compose exec cmdvpn vpngw-unlock IP-or-name  # remove a client, if you locked your own device out
    docker compose logs -n 50                           # logs

Settings and statistics are in the volumes `settings` and `web`. `docker compose down -v` deletes them.

## Inside the container

In Proxmox these are systemd services. In Docker, `docker/start.sh` runs them, and `vpngw-testlink` and `vpngw-updater` are part of it.

| Service | User | Job |
|---|---|---|
| vpngw-lockdown | root | Blocks everything at boot |
| vpngw-net | vpngw-net | Tunnel, routes and firewall. No network port of its own |
| vpngw-web | vpngw-web | Web page. Can't read the saved VPNs or change the network |
| vpngw-socks | vpngw-socks | SOCKS5 proxy |
| vpngw-ovpn | vpngw-ovpn | Runs OpenVPN |
| vpngw-test | vpngw-test | Simulated client for the leak tests |
| vpngw-names | vpngw-names | Counts the hostnames clients look up. Only listens |
| vpngw-alert | vpngw-alert | Sends alerts with Apprise. Only reaches the VPN and the servers at home you entered |
| vpngw-updater | root | Looks for or installs an update when the web page asks, then exits |
| vpngw-testlink | root | Connects the simulated client to the gateway each time vpngw-test starts, then exits |

## Development

    bash test/run.sh      # run the tests
    bash test/real/run.sh # test real gateways, firewalls and tunnels in Docker. See CONTRIBUTING.md
    node test/demo.js     # show the page with made-up data, at https://localhost:8123

The web page's source is in `web/`, and its built files are in `app/ui`. After changing the source, build it and commit both.
This needs Node.js and npm on your own computer. The gateway itself uses no npm packages.

    cd web && npm ci && npm run build

## License

Apache License 2.0. See [LICENSE](LICENSE).
