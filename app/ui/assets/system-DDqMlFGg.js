var e=`# System

Checks the tools the gateway uses, the container it runs in, the kill switch and its services.

Each problem says what it affects and how to fix it. Commands are only shown here. Nothing is run for you, and nothing on the Proxmox host is ever changed.

## Uptime monitors

\`http://GATEWAY_IP/health\` needs no sign-in, also with \`https\`. It answers 200 when the VPN is connected and neither the last leak test nor the leak watch found a leak, and otherwise 503. It shows no addresses or names. The monitor can't be a gateway client, because clients are refused there.

## Commands

In commands for the host, replace \`CTID\` with the number of this container.

The commands for the gateway itself are under [Commands](commands.md).
`;export{e as default};