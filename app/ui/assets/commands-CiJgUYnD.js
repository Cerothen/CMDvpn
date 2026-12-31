var e=`# Commands

For the terminal, when the page isn't enough or can't be reached. Run them on the gateway itself, as root.

## Get back in

| Command | What it does |
| --- | --- |
| \`vpngw-password\` | Sets a new web password |
| \`vpngw-password-on\` | Allows signing in with the password again, if single sign-on doesn't work |
| \`vpngw-unlock\` and an IP address or name | Removes a client, if you locked your own device out |

## Update

The VPN must be connected. Settings are kept, and connections drop briefly.

| Command | What it does |
| --- | --- |
| \`update\` | Installs the newest version |
| \`update --check\` | Only says whether there is one |
| \`update --branch=dev\` | Switches to the development version |
| \`update --branch=main\` | Goes back to releases |
| \`update --to\` and a version | Installs that version, also an older one |

\`update --help\` shows the rest. A gateway stays on the branch it was installed from, unless you add \`--branch\`.

## On a Proxmox host

Replace \`CTID\` with the number of the container.

\`\`\`
pct exec CTID -- passwd root                      # change the SSH password
pct exec CTID -- journalctl -u 'vpngw-*' -n 50    # logs
\`\`\`

This updates from the host, and also works while the VPN is down. It then leaves out Node.js and other packages.

\`\`\`
bash -c "$(curl -fsSL https://raw.githubusercontent.com/Cerothen/CMDvpn/main/install.sh)" --update CTID
\`\`\`

Debian's security updates install by themselves while the VPN is connected.

## In Docker

On the Docker host, in the folder with \`compose.yaml\`:

\`\`\`
docker compose pull && docker compose up -d         # install the newest version
docker compose exec cmdvpn vpngw-password           # or vpngw-password-on, or vpngw-unlock
docker compose logs -n 50                           # logs
\`\`\`

Settings and statistics are in volumes. \`docker compose down -v\` deletes them.
`;export{e as default};