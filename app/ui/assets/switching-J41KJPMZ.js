var e=`# Switching

Decides when the gateway leaves a VPN that works for a better one. When a VPN stops working, the next always takes over at once.

The settings count for the default and for every [group](groups.md). Those with **Best connection** use the first part, those with **My order** the second. Only the parts you need are shown.

## With Best connection

A VPN that works is only left when another is clearly better in two tests, some time apart. Unless you change it, that is 30% better, twice within 30 minutes. After a failover the VPNs are tested again after the same time.

- **Switch if slower by** says how much slower the VPN in use must be.
- **Test again after** is the time between the two tests.

## With My order

The gateway can go back to a VPN higher in the list after a failover.

| Go back up the list | When it goes back |
| --- | --- |
| Once it has kept working for a while | The higher VPN has worked without a break for the time you set |
| Once a day, at a set or quiet time | Once a day, if the higher VPN works then |
| Never | It stays on the VPN that works |

The higher VPN is tried through a separate tunnel that clients can't use. Before it goes back, the gateway waits up to 2 hours for clients to use less than 1 Mbps, unless you change that. Clients are only blocked for the few seconds of the switch itself. If it drops again within an hour of going back, it has to work twice as long the next time, up to a day.

> **Warning:** Two VPNs on the same server can't be tried side by side. Those are only gone back to with the once a day setting. If your provider limits simultaneous connections, allow one more.

## A VPN you picked yourself

The gateway doesn't leave a VPN you picked with **Use now**, unless you turn on **Also leave a VPN I picked with Use now**.

## Connected at once

Every group in use, every VPN that a client is bound to, and every hot spare can need a connection of its own. That is useful, but your provider may only allow so many.

**Limit how many VPNs are connected** sets the most that may be connected at once. There is no limit unless you turn it on. When there isn't room for all:

1. The default goes first, then the groups and single VPNs in the order of their lists.
2. Hot spares are left out first. Then groups that use [several VPNs at once](groups.md#use-several-vpns-at-once) go on with fewer.
3. Clients that get no VPN are blocked until there is room.

Testing a VPN that isn't connected needs room for one more. At the limit, such VPNs aren't tested, and the gateway can't check whether a VPN higher in the list works again. So allow one more than you need.
`;export{e as default};