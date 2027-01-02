var e=`# Updates

Looks for a newer version on GitHub, through the VPN, once a day and when you open the page. Unless you choose automatic updates, nothing is installed until you press **Install**.

## Install one

Press **Install**. The page stops answering for a moment, and clients are blocked meanwhile. The download is checked against its checksum. If the new version doesn't start, the old one is put back.

A gateway installed from a Linux package gets its updates as packages, so the system still knows which version it has.

In Docker the page only tells you about new versions. Install them on the Docker host, with the commands shown.

## By itself

Automatic updates wait for the quietest hour, or a time you set. Each version is tried once. A VPN must connect within 5 minutes. If it doesn't, the old one is put back and the gateway waits for a newer one.

**Include pre-releases** counts those too. They have the newest features, and may have faults.

To get a message about new versions, turn that on for one of your [alerts](alerts.md).

## In the terminal

The \`cmdvpn update\` command does the same, and can install an older version. See [Commands](commands.md#update).
`;export{e as default};