var e=`# Dashboard

Shows whether client traffic is going through the VPN right now, and anything that needs you.

![The dashboard](images/dashboard.webp)

## What it shows

- The VPN in use, its public address, and how much it has carried since it connected.
- How many clients have access now.
- The last leak test, the leak watch and the last activity.
- Problems, each with a button that leads to the place to fix it.

While the VPN is down or switched off, clients have no internet. They never fall back to your home connection.

## Caught by backup block

Counts packets that got past the main firewall and were stopped by a second, separate one. It should stay at 0. If it doesn't, run the [leak tests](leak-tests.md).
`;export{e as default};