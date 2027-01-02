var e=`# Dashboard

Shows whether client traffic is going through the VPN right now, and anything that needs you.

![The dashboard](images/dashboard.webp)

## What it shows

- The VPN in use, its public address, and how much it has carried since it connected.
- How many clients have access now.
- The last leak test, the leak watch and the last activity.
- Problems, each with a button that leads to the place to fix it.

While the VPN is down or switched off, clients have no internet. They never fall back to your home connection.

## Public IPs in the sidebar

The bottom of the sidebar lists the public address of your home connection and of each connected VPN. With more than three VPNs, **+2 more** or similar opens this page, which lists them all.

The home address comes from your router, which the gateway asks over your own network every 5 minutes. Nothing is sent to the internet outside the VPN for it. The router needs NAT-PMP turned on, often found next to UPnP. If it doesn't answer, or is behind another router, the address from **Gateway > Settings > Network** is shown. That one is only as current as you keep it, unless it is a hostname.

## Caught by backup block

Counts packets that got past the main firewall and were stopped by a second, separate one. It should stay at 0. If it doesn't, run the [leak tests](leak-tests.md).
`;export{e as default};