var e=`# Map

Shows which client goes through which VPN right now, as boxes with wires between them: clients on the left, groups in the middle, VPNs on the right.

It only shows. To change something, choose a box and press **Edit**.

## Follow a path

Choose a box to see only what it is connected to. A line below the map says the same in words. **Show all paths** goes back. With a mouse, pointing at a box is enough.

**Only what is in use** hides the VPNs that wait, the groups that no client uses, and the clients that have no access now. That helps with a long list of VPNs.

## What the colours mean

| Wire | Means |
| --- | --- |
| Green, thick | In use: client traffic can go this way now |
| Blue, thin | Standing by: this VPN is connected, and can take over |
| Yellow, dashed | Connecting. Clients are blocked until it is connected |
| Red, dotted | Doesn't work, is switched off, or has reached its data limit |
| Gray, thin | Not in use, such as a VPN that isn't connected or a client that is switched off |

A client whose wire is red has no internet. It never falls back to your home connection, see [How it works](how-it-works.md).

## Which VPNs are shown

Every VPN that is switched on. VPNs that carry clients are at the top of their column, and the others follow.
`;export{e as default};