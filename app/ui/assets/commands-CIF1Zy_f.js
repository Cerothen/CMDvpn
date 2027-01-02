var e=`# Commands

For the terminal, when the page isn't enough or can't be reached. Everything is in one command, \`cmdvpn\`. Run it on the gateway itself, as root. \`cmdvpn help\` lists what it can do.

## Get back in

| Command | What it does |
| --- | --- |
| \`cmdvpn password\` | Sets a new web password |
| \`cmdvpn password-on\` | Allows signing in with the password again, if single sign-on doesn't work |
| \`cmdvpn unlock\` and an IP address or name | Removes a client, if you locked your own device out |

## Look and restart

| Command | What it does |
| --- | --- |
| \`cmdvpn status\` | Shows the version, and whether the VPN and the services work |
| \`cmdvpn logs\` | Shows the newest messages. Add a service, such as \`net\`, for only its own |
| \`cmdvpn restart\` | Restarts all services, or the ones you add. Connections drop briefly |

[How it works](how-it-works.md) lists the services. Leave out \`vpngw-\` in front of their names.

## Update

The VPN must be connected. Settings are kept, and connections drop briefly.

| Command | What it does |
| --- | --- |
| \`cmdvpn update\` | Installs the newest version |
| \`cmdvpn update --check\` | Only says whether there is one |
| \`cmdvpn update --branch=dev\` | Switches to the development version |
| \`cmdvpn update --branch=main\` | Goes back to releases |
| \`cmdvpn update --to\` and a version | Installs that version, also an older one |

\`cmdvpn update --help\` shows the rest. A gateway stays on the branch it was installed from, unless you add \`--branch\`.

## On a Proxmox host

Replace \`CTID\` with the number of the container.

\`\`\`
pct exec CTID -- passwd root                      # change the SSH password
pct exec CTID -- cmdvpn logs                       # or any other command above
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
docker compose exec cmdvpn cmdvpn password          # or password-on, unlock or status
docker compose logs -n 50                           # logs
\`\`\`

Settings and statistics are in volumes. \`docker compose down -v\` deletes them.
`;export{e as default};