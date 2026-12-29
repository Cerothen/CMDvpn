var e=`# Updates

Looks for a newer version on GitHub, through the VPN, once a day and when you open the page. Unless you choose automatic updates, nothing is installed until you press **Install**.

## Install one

Press **Install**. The page stops answering for a moment, and clients are blocked meanwhile. The download is checked against its checksum. If the new version doesn't start, the old one is put back.

In Docker the page only tells you about new versions. Install them on the Docker host, with the commands shown.

## By itself

Automatic updates wait for the quietest hour, or a time you set. Each version is tried once. If it doesn't work, the old one is put back and the gateway waits for a newer one.

To get a message about new versions, turn that on for one of your [alerts](alerts.md).

## In the container

| Command | What it does |
| --- | --- |
| \`update\` | Installs the newest version |
| \`update --branch=dev\` | Switches to the development version |
| \`update --branch=main\` | Goes back to releases |
| \`update --to\` and a version | Installs that version, also an older one |
`;export{e as default};