var e=`# Ping and DNS

Find out how quickly each VPN answers, and look up names through a VPN of your choice. Both go through the VPN's tunnel only. If the tunnel closes, nothing is sent another way.

VPNs that aren't connected are connected for a moment, through a separate tunnel that clients can't use. Clients stay on their VPN. If your provider limits simultaneous connections, allow one more. Two VPNs on the same server can't be connected side by side.

One card does both. The star (*) marks the fields that only count for **Look up**, the button that has one too. **Ping** only uses the name and the VPN.

## DNS lookup

1. Enter a name such as \`example.com\`. With an IPv4 address, you get the name that belongs to it.
2. Choose the VPN to ask through.
3. Choose the **Type**: **A** for IPv4 addresses, **AAAA** for IPv6, **MX** for mail servers, **TXT** for notes and so on.
4. Leave **DNS server** blank to ask the one this VPN uses, or enter another, such as \`9.9.9.9\`. One at home can't be reached through a VPN.
5. Choose **Look up**.

> **Example:** A site opens through one VPN and not through another. Look its name up through both to see whether they get the same address.

What you look up is not saved or logged.

## Ping

- **Ping** pings a name or IP address through the VPN you choose. Names are looked up through the same VPN. Without a name, it pings the VPN's own server. Addresses on your local network can't be pinged, because a VPN doesn't lead there.
- **Ping all** measures how long an answer from each VPN server takes, inside its tunnel, one VPN after another. The results are in the table.

Each test sends five tiny packets and measures how long the answers take. Lower is better. It matters most for calls, games and remote desktops.

| Column | Meaning |
| --- | --- |
| **Ping** | The middle value of the last five tests, so one bad moment changes little |
| **Last time** | The newest test |
| **Varies by** | How much the answers of the newest test differed |
| **Lost** | How many of its packets got no answer |
| **Measured to** | **VPN server**, or **Internet behind it** |

Many VPN servers don't answer pings. Then the nearest big DNS server on the internet is pinged through the VPN instead. It is usually close to the VPN server, so the result hardly differs.

**No answer** means that nothing answered in the last two tests. Some VPNs block pings altogether but work fine otherwise.

Connected VPNs are pinged every 5 minutes, and the others along with their [speed test](speed-tests.md). Change that under **Schedule**. Pings use almost no data. Only pings of VPN servers count in the table.
`;export{e as default};