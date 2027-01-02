var e=`# Getting started

Four steps bring the first device behind the VPN. The dashboard shows them too, until they are done.

![The dashboard with a VPN connected](images/dashboard.webp)

## 1. Add a VPN

1. Download a WireGuard \`.conf\` or an OpenVPN \`.ovpn\` file from your VPN provider.
2. Open **VPNs** and press **Add VPNs**.
3. Drop the file in the window, and press **Save**.

The gateway connects at once. More about this in [VPNs](vpns.md#add-a-vpn).

## 2. Enter your home address

Open **Gateway › Settings › Network** and enter your **Home public IP or hostname**. The leak tests compare with it. Without it, they can't tell whether DNS lookups come from home.

## 3. Run the leak tests

Open **Checks › Leak tests** and press **Run all**. Do this before you point a device at the gateway. See [Leak tests](leak-tests.md).

## 4. Add a client

1. Open **Clients** and press **New client**.
2. Give it a name and an IP address or a MAC address.
3. Press **Save**, and follow the steps shown for the device.

See [Connecting a device](connecting-a-device.md).

## Find anything

Press **Ctrl+K**, or **⌘K** on a Mac, and type a word. It finds pages, single settings, VPNs, clients and other items, things to do, and this help.

- **?** at the top of a page or window opens the article about it.
- **(i)** after a field explains that field.
`;export{e as default};