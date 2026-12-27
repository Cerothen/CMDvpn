# VPN Gateway for Proxmox

A small Debian 13 container that sends chosen devices' internet traffic through a VPN, and blocks it whenever the VPN is down.

- **Gateway:** set it as a device's gateway and all its internet traffic uses the VPN
- **SOCKS5 proxy:** port 1080, with a separate login for each client
- **Several VPNs:** any number, WireGuard and OpenVPN mixed. If one fails, the next in the list takes over
- **Web page:** `https://GATEWAY_IP`, for status, VPNs, clients, checks and settings. Works on a phone

## Install

Copy this folder to a Proxmox host. There, as root:

    bash install.sh

It doesn't change the host's own settings. It downloads a Debian 13 template if you have none, creates the container and
does the rest inside it.

It asks for an ID, a fixed IP, VLAN, storage, a root password for SSH and a password for the web page.
Your browser warns about the certificate because the gateway made its own.

Then, on the web page:

1. Under **VPNs**, add your VPN files in the order they should be tried.
2. Wait for **Connected**.
3. Under **Settings > Network**, enter your home public IP. The leak tests need it to check where DNS lookups come from.
4. Look at **System**. It lists anything missing in the container, with the command that fixes it.
5. Run all the leak tests under **Checks** before pointing anything at it.

## Clients

Nothing can use the VPN until it is a client. Add one yourself, or point a device at the gateway and approve it under
**Waiting for approval**, on the dashboard or under **Clients**. Approving fills in its IP and MAC address and creates its proxy login.

| Identified by | What it can use |
|---|---|
| IP, MAC or both (both must match) | Gateway and proxy |
| Neither | Proxy only, from any local device that has the login |

- The switch beside a client turns its gateway and proxy access on or off together, and cuts open connections.
- A client with an IP or MAC can't open the gateway's web page or SSH, even while switched off.
- That block can't cover proxy-only clients, because they have no fixed address. The page marks them.
- MAC addresses only work for devices on the gateway's own network, not behind a router.

## Point a container at it

    pct set CTID -net0 "name=eth0,bridge=vmbr0,ip=CLIENT_IP/24,gw=GATEWAY_IP" -nameserver GATEWAY_IP

- Keep the existing `hwaddr=` and `tag=` values if there are any. Leave out every `ip6` setting.
- The device must be on the same network and VLAN as the gateway.
- Use the gateway as its DNS server. With any other local DNS server, lookups go out over your home connection.
- To open the device's web page from another VLAN, add that VLAN under **Settings > Network**.

## Check it from a real client too

The leak tests use a simulated client inside the gateway. Check a real one once. Leave this running in it:

    while sleep 1; do curl -s -m 3 https://1.1.1.1/cdn-cgi/trace | grep ^ip= || echo blocked; done

Click **Disconnect** and **Connect**, then reboot the gateway container. The output must only ever be `blocked` or the
VPN's address, never your home one. `curl -6 -m 5 https://ifconfig.co` must fail.

## How leaks are prevented

- The firewall drops everything by default. Client traffic may only leave through the VPN interface.
- A second, separate block checks every packet leaving the network port. **Caught by backup block** should stay at 0.
- At boot, everything is blocked before the network starts. The rules stay loaded if the app crashes.
- IPv6 is blocked.
- DNS sent through the gateway to a DNS server on your local networks goes to the VPN's DNS server instead. If the VPN is
  down, it is blocked.
- Before connecting, the gateway looks up the VPN server's own name outside the VPN. Nothing else is ever looked up that way.
  VPN files with an IP address instead of a name avoid even that.

The gateway can't protect a device that has another way out: a second gateway, IPv6, or another local DNS server.
To close that off, block the device's own internet access in your router.

## Automatic checks

Change these under **Checks > Schedule**. Neither interrupts clients. Results are kept under **Leak tests** and **Speed tests** there.

- **Speed tests**, every 6 hours. Each VPN gets the same download of up to 50 MB. VPNs that aren't in use are tested through
  a separate tunnel that clients can't use.
- **Switching away from a slow VPN.** If the VPN in use is 50% slower than another, the gateway waits 30 minutes and tests
  both again. It only switches if the first is still slow and the other works. Switching blocks clients for a few seconds.
- **Leak check**, every 24 hours.

Two VPNs on the same server can't be tested side by side. If your provider limits simultaneous connections, allow one more.

## Health check for uptime monitors

`http://GATEWAY_IP/health` (or `https://`) needs no sign-in. It answers 200 when the VPN is connected and the last leak test found
no leak, otherwise 503. It shows no addresses or names. The monitor can't be a gateway client, because clients are refused
on that port.

## Data totals

The page shows the total data carried by each VPN and used by each client. Totals survive reconnects and restarts, and are
deleted with the VPN or client. A crash can lose up to the last minute.

## Single sign-on (OIDC)

At your provider, create a client with the redirect URL shown under **Settings > Single sign-on**, then fill in that page.

- List the users or groups who may sign in. Nobody else can.
- For a provider at home, enter the local IP of whatever answers HTTPS for its address, such as your reverse proxy.
- Without a local IP, the provider is reached through the VPN, so sign-in fails while the VPN is down.
- The web password always works as a fallback.

## Limits

- IPv4 only. The proxy handles TCP, not UDP.
- Port forwarding only works if your VPN provider offers it.
- After a failover, the gateway stays on the VPN that works. Click **Use now** to go back.

## Maintenance

On the Proxmox host:

    bash install.sh --update CTID                     # update everything, keeping settings
    pct exec CTID -- passwd root                      # change the SSH password
    pct exec CTID -- journalctl -u 'vpngw-*' -n 50    # logs

Inside the container:

    vpngw-password              # set a new web password
    vpngw-unlock IP-or-name     # remove a client, if you locked your own device out

Debian security updates install by themselves while the VPN is connected. Node.js and the gateway itself are updated by
`--update`, which skips anything that needs internet if the VPN is down.

**Updating from the first version:** every device is blocked until you make it a client. The page moves to HTTPS.

## Inside the container

| Service | User | Job |
|---|---|---|
| vpngw-lockdown | root | Blocks everything at boot |
| vpngw-net | vpngw-net | Tunnel, routes and firewall. No network port of its own |
| vpngw-web | vpngw-web | Web page. Can't read VPN keys or change the network |
| vpngw-socks | vpngw-socks | SOCKS5 proxy |
| vpngw-ovpn | vpngw-ovpn | Runs OpenVPN |
| vpngw-test | vpngw-test | Simulated client for the leak tests |
| vpngw-testlink | root | Connects the simulated client to the gateway each time vpngw-test starts, then exits |

## Development

    bash test/run.sh      # run the tests
    node test/demo.js     # show the page with made-up data, at https://localhost:8123

The web page's source is in `web/`, and its built files are in `app/ui`. After changing the source, build it and commit both.
This needs Node.js and npm on your own computer. The gateway itself uses no npm packages.

    cd web && npm ci && npm run build
