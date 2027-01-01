var e=`# VPN groups

A group is a choice of your VPNs with failover of its own. Clients that are bound to a group use its VPNs and no others. While none of them works, those clients are blocked, even if another VPN works.

![The list of groups](images/groups.webp)

## Make a group

1. Open **VPNs › Groups** and press **New group**.
2. Give it a name, such as Streaming.
3. Press **Link** and choose its VPNs. A VPN can be in any number of groups.
4. Choose how it picks a VPN, and press **Save**.

| Choice | What the group does |
| --- | --- |
| **My order** | Uses the first VPN in its list that works. Drag the VPNs into the order you want. |
| **Best connection** | Uses the best one. Choose whether **Speed**, **Ping** or **Both** counts. |

To put many VPNs in groups at once, tick them in the list of VPNs and press **Edit**. See [Edit several VPNs](vpns.md#edit-several-vpns).

With **Keep the next VPN connected**, the group has a hot spare of its own while clients use it.

## Bind clients to it

Open a client and choose **A group** or **One VPN** under **VPNs it may use**. To change many at once, tick them in the list of clients and press **Choose VPNs**. See [Choose the VPNs of a client](clients.md#choose-the-vpns-of-a-client).

Clients without a choice of their own use the **default**: every VPN, or the group you choose under **VPNs › List**.

> **Example:** The group Streaming holds three VPNs in the United States, and the TV is bound to it. If the first one fails, the TV goes on with the second. It never appears to be in another country.

## When a VPN is connected

A group only connects while a client that has access is bound to it, or while the default uses it. Each group in use, each VPN that a client is bound to, and the default can be connected at the same time. If two of them use the same VPN, they share one tunnel.

When a group fails over or goes back to a better VPN is decided under [Switching](switching.md), the same as for the default. There you can also limit [how many VPNs are connected](switching.md#connected-at-once).

> **Warning:** Two VPNs on the same server can't be connected at the same time. If two groups need them, one of the groups goes to its next VPN, or its clients are blocked.

## State

| State | Means |
| --- | --- |
| **Connected** | Its clients go through the VPN named below it |
| **Connecting** | Its clients are blocked until a VPN is connected |
| **Blocked** | None of its VPNs is available. The gateway keeps trying |
| **Not in use** | No client uses it, so nothing is connected for it |

## Delete a group

A group can be deleted once no client and not the default uses it. Its VPNs stay.
`;export{e as default};