var e=`# Isolated clients

A client can have a network of its own. It gets out through its VPN like any other client, but it can't reach your home network or another client, and they can't reach it. Use it for devices and services that you don't trust, or that must have no other way out.

## Where a client connects

Choose it under **Connects on** in the client's window. You can change it at any time, and mix all three.

| Choice | When to use it |
| --- | --- |
| **Main port** | The usual way. The device stays on your home network. |
| **Main port, isolated by a VLAN** | Isolates a client without adding anything to the gateway |
| **Another port, isolated** | A second cable or virtual switch that is only for isolated clients. Shown if the gateway has one. |

A VLAN is a number that keeps networks on the same cable or virtual switch apart. Give each isolated client its own. Without a VLAN, the whole port belongs to one client, and nothing else may be on it.

An isolated client gets its address from the gateway by DHCP, so leave the device's network settings on automatic. It has no proxy access.

> **Warning:** The gateway only controls its own side. If a device has a second network interface or Wi-Fi, or its VLAN is set wrong on the switch, it still has another way out.

## On Proxmox

To keep isolated clients on a virtual switch of their own:

1. On the host, open **System › Network** and create a Linux bridge, such as \`vmbr1\`, with **VLAN aware** ticked and no address or physical port.
2. Add a network device to the gateway on that bridge, without a VLAN tag. In a container, leave its IP address and gateway empty.
3. In the client's window, choose that port and a VLAN, such as 10.
4. Give the device's network interface the same bridge and VLAN tag. **How to connect** shows the command.

Always set the tag on the device's side. An interface without one sees the traffic of every VLAN on that bridge.

To use the main port with a VLAN instead, skip the first two steps. The bridge that the gateway is on must be VLAN aware.

If the client's list says **Its network doesn't work**, the host may not have loaded its VLAN support. Run \`modprobe 8021q\` on the host, and add \`8021q\` to \`/etc/modules\` to keep it after a restart.

## With a managed switch

1. Make the switch port of the device an untagged member of the client's VLAN only, with the same number as its PVID.
2. Make the switch port of the gateway a tagged member of that VLAN.

## Reach it from home

Nothing at home can reach an isolated client, unless you forward a port to it. See [Port forwarding](port-forwarding.md#from-your-home-network).

## Addresses

Each isolated client gets a small network out of 10.213.0.0/18. If that overlaps with a network of yours, choose another under **Gateway › Settings › Network**. Clients get their new address within the hour, or when you restart them.
`;export{e as default};