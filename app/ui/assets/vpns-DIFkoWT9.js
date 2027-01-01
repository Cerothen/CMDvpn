var e=`# VPNs

The connections that client traffic goes through. When one fails, another takes over. There is no limit to how many you can add.

![The list of VPNs](images/vpns.webp)

## Add a VPN

1. Press **Add VPNs**.
2. Drop the WireGuard \`.conf\` or OpenVPN \`.ovpn\` files from your provider in the window. You can add one or many at once. Unzip them first.
3. If a file needs a username and password, choose a [saved login](saved-logins.md), make one, or enter the login only for this VPN.
4. Press **Save**. With several files, the button says how many are added.

**Switched on** is on at first. Turn it off to add a VPN that isn't connected, tested or used yet. You can also put new VPNs in [groups](groups.md) right away.

The files that need a username and password all get the login you choose. A file that can't be used is listed with the reason, and the others can still be added.

A saved VPN file is never shown again, because it holds your keys. To change it, open the VPN and add the new file. Replacing the file or login of the VPN in use reconnects it. Renaming it doesn't.

## Which VPN is used

Clients use the **default**, unless they are bound to a [group](groups.md) or a single VPN. **VPNs of the default** says which ones that is: every VPN, or those of a group. With a group, its own order counts. Otherwise choose:

| Choice | What the gateway does |
| --- | --- |
| **Best connection** | Ranks the VPNs by the speed in recent tests, by their ping, or by both. Each time a VPN dropped in the last week costs it a fifth, and one that failed in the last hour comes last. A new VPN is tested about a minute after you add it. |
| **My order** | Tries the VPNs from top to bottom. You decide the order by dragging the cards or with **Move up** and **Move down**. |

Either way, if the VPN in use stops working, the next takes over, and clients are blocked in between. Changing the order doesn't interrupt the VPN in use. Press **Use now** to go to another one yourself. What happens after that is described in [Switching](switching.md).

## Hot spare

With **Keep the next VPN connected**, the next VPN is connected already, so it takes over in a few seconds. Clients are still blocked in between, and never get out another way.

The groups have a hot spare of their own, in their window.

- The spare can't be on the same server as the VPN in use.
- It uses one more connection at your provider, and speed tests use another for a moment.

## Switch VPNs off

The switch on a VPN, in the list or in its window, leaves it out without removing it or changing the order. It isn't connected, tested or used until you switch it on again.

**All VPNs** closes every tunnel at once: those in use, the hot spares and any being tested. Clients stay blocked. Nothing connects again until you switch it on, not even after a restart.

## Data limit

A VPN can have a data limit, such as 1 TB over 1 month. At its limit it is passed over until the next period starts, and clients move to the next VPN. If all of them are at their limit, clients stay blocked.

Downloads and uploads count together, and so do speed tests and the hot spare. The gateway notices the limit within seconds, so a little more can go through. Clearing the statistics doesn't change the count, but **Start count again** does. A leak test that is running is finished first.

> **Example:** Your provider allows 1 TB from the 15th of each month. Enter 950 GB over 1 month, counted from the 15th. That leaves room if the provider counts a little more.

## Edit several VPNs

Tick the VPNs in the list and press **Edit**. For their [groups](groups.md) and [speed test providers](speed-tests.md#providers-for-a-vpn), choose what happens to the links:

| Choice | What it does |
| --- | --- |
| **Add** | Puts the VPNs at the end of the groups, or the providers after the ones a VPN has. A VPN that only used the main provider keeps it in first place. |
| **Remove** | Takes the VPNs out of the groups, or the providers out of the VPNs. A VPN without any provider uses the main one. |
| **Replace** | Puts all the VPNs in exactly these groups, or gives them the same providers in the same order. |

## Delete VPNs

Choose **Delete** in the menu of a VPN. To delete several, tick them in the list and press **Delete**. If the one in use is among them, another takes over. A VPN that a client is bound to can't be deleted until you choose something else for that client.
`;export{e as default};