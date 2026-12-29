# Security policy

CMDvpn keeps devices from reaching the internet outside a VPN, and holds VPN keys and passwords. Reports about security come first.

## Reporting a flaw

**Please don't open a public issue.** Report it privately: [Security > Report a vulnerability](https://github.com/Cerothen/CMDvpn/security/advisories/new).

Say what you found, which version it is in (**System > Updates** shows it), how to repeat it, and what someone could do with it.
Leave out your own VPN files, passwords and addresses. Please allow time for a fix before you make it public.

## Which versions get fixes

Only the newest release and the `dev` branch.

## What counts

- **A leak:** any traffic of a client, or of the gateway itself, that gets out without the VPN, except to the VPN server
- Getting into the web page, the proxy or the updater without the right to
- Reading saved keys, passwords or alert tokens without root
- A VPN file, settings file or update that does more than it should

Not covered: flaws in WireGuard, OpenVPN, Debian or Node.js themselves (please tell those projects), and anything that needs root on the
gateway or its host.

## How it is checked

- The [tests](CONTRIBUTING.md) run before every release, including real gateways whose every packet is recorded.
- CodeQL looks through the code, and Dependabot reports old libraries, workflows and images.
- Nobody has done an independent security audit yet.
