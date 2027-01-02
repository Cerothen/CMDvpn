var e=`# Activity

What the gateway did and why, newest first: which VPN it chose, hot spares that were connected, changed or closed, VPNs that dropped or work again, tests, sign-ins, and changes to clients and settings. The list is kept through restarts and updates.

Choose the period at the top, or show only problems. Type in the heading of **What happened** to search, and choose a subject under **About**.

## Reasons

Each entry shows its main reason. Open it for the rest:

- **Why** has every reason. For a VPN that was chosen, that is what started it (such as the one before it dropped), the rule that counted, and which VPNs were tried before it and how they failed.
- **What it chose from** lists the VPNs in the order that counted at that moment, with their speed, ping and drops.
- **Log of that moment** is what the gateway did in the minute before.

While no VPN works, the gateway tries each of them again and again. Only what is new about that is listed here. The rest is in the application log.

## Application log

The technical messages of every part of the gateway: the gateway itself, OpenVPN, the proxies, DNS, the hostname counter, the web page and updates. Use it to find out what went wrong.

- **Part** shows only one of them.
- **Detail** goes from only errors to everything, with each command that changes the network.
- **Copy** and **Download** give you what the filters show. Look through it before you share it: it can hold your clients' names, addresses, and VPN servers. Passwords and keys are never in it.

The log is always in English.

## How long it is kept

The activity is kept for 90 days and the application log for 7. Change that, or delete them, under **Gateway › Settings › Statistics**. Both are only on the gateway, in \`/etc/vpngw/log\`, and a day that gets too long is cut off.

What came before the web page could start is in the system's own log, see [commands](commands.md).
`;export{e as default};