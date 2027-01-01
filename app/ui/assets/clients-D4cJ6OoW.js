var e=`# Clients

The devices that may use the VPN. Nothing gets through until it is a client.

![The list of clients](images/clients.webp)

## Add a client

1. Press **New client** and give it a name.
2. Enter its IP address or its MAC address.
3. Press **Save**. The steps for the device are shown next. See [Connecting a device](connecting-a-device.md).

A client is known by its IP address or its MAC address. Only one is needed. If you enter both, the device must match both. A MAC address only works for devices on the gateway's own network, not behind another router. With neither, it can only use a [proxy](network.md#proxies), from any local device that has the login, or [WireGuard](wireguard.md).

> **Warning:** A client with an IP or MAC address can't open this page or SSH, even while switched off. That can't be done for proxy-only clients, because they have no fixed address.

## Approve a device

You can also point a device at the gateway first. It is blocked, and shows up under **Waiting for approval**. Give it a name, choose for how long it gets access, and press **Approve**. Ignore any you don't know.

With **Approve new devices automatically**, any device that uses the gateway becomes a client by itself, known by its MAC address. Devices this page was opened from are left out, because they would lose access to it. To keep a device out, switch it off. A deleted one is approved again when it comes back. A device that hides behind a new, random MAC address looks like a new one, so don't use this together with devices you want to keep out.

## Ways to connect

In the client's window you choose how it may connect. The first three are on for a new client.

- **Use this as its gateway**: everything on the device goes through the VPN. [Forwarded ports](port-forwarding.md) need this too.
- **SOCKS5 proxy** and **HTTP proxy**: only the apps or websites you set up for it. See [Proxies](network.md#proxies).
- **WireGuard**: everything on the device goes through a tunnel to the gateway, at home or from outside. It is off until you make a QR code for the client. See [WireGuard for devices](wireguard.md).

Switching one off cuts the connections that use it, and leaves the others alone. The settings on the device don't change by themselves: one that still has this gateway set, but may not use it, has no internet.

## Choose the VPNs of a client

**VPNs it may use**, in the client's window, decides where its traffic goes.

| Choice | What the client uses |
| --- | --- |
| **Default** | What is chosen under [VPNs](vpns.md#which-vpn-is-used) |
| **A group** | Only the VPNs of a [group](groups.md), with failover inside it |
| **One VPN** | Only that VPN |

While none of the VPNs it may use is available, the client has no internet. It never falls back to another VPN or to your home connection. The same counts for its proxy login and its DNS lookups.

To change several clients, tick them in the list and press **Choose VPNs**. Open connections are cut when a client moves to another VPN.

## Keep a client apart

A client can have a network of its own, away from your home network and the other clients. Choose that under **Connects on** in its window. See [Isolated clients](isolated-clients.md).

## DNS of a client

**DNS of this client**, in its window, gives it another [DNS server](network.md#choose-the-server) than everyone: the VPN's own, an encrypted one, or one at an IP address. Its lookups still go through the VPN it uses, and its proxy login uses the same server.

**Use the blocklists for this client** switches the [blocklists](network.md#blocklists) off for it.

## Switch a client off

The switch turns gateway and proxy access on or off together, and cuts open connections.

## Times

Access can end at a time you choose, or only be open at certain hours, in the gateway's time zone. Set that in the client's window, or choose how long when you approve a device.

When access ends, open connections are cut within a few seconds, and automatic approval doesn't let the device back in.

## Data limit

A client can have a data limit, such as 100 GB over 1 week. At the limit it is blocked until the next period starts. To let it in sooner, raise the limit or start its count again in its window.

A new limit counts what the client already used in the current period, except when the period is in hours.

## Delete a client

Deleting a client also deletes its statistics and its [forwarded ports](port-forwarding.md). The list shows under **Forwarded ports** which clients have any.
`;export{e as default};