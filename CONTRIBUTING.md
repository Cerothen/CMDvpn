# Working on CMDvpn

## Branches

- `dev` is where work goes, and where pre-releases come from.
- `main` holds full releases. It only ever moves by fast-forwarding it to `dev`, so never commit to it directly.

## Before you push

    bash test/run.sh                    # the gateway
    node --test test/update.test.js     # the release build and vpngw-update

After changing `web/`, build it and commit `app/ui` too: `cd web && npm ci && npm run build`

For changes to the firewall, tunnels, DNS, services or updates, also run the real tests:

    sudo bash test/real/run.sh          # or only some: sudo bash test/real/run.sh dns restart

They need Linux with Docker and WireGuard in the kernel. Each scenario starts a real gateway with systemd in a made-up home network
with a router, an internet and three VPN servers. The router and that internet record every packet, so a leak shows even if the gateway
misses it. The scenarios are `wireguard`, `openvpn`, `failover`, `dns`, `restart`, `speed`, `providers`, `spare`, `alerts`, `update`, `alarm` and `docker`, and run side by side.
`docker` tests the Docker image with exactly the rights in `compose.yaml`.
`alarm` breaks the firewall on purpose, to prove that the tests would notice.

CI runs these checks and a few more. Pushing doesn't start it, to save Actions minutes. Start it under
**Actions > CI > Run workflow**. Every release runs it first, and isn't published if it fails.

## Releases

Versions are the date and time in UTC, such as `v2026.12.27.1430`. GitHub creates the tags.

**Pre-release:** write `docs/releases/<version>.md` with short lists under **New**, **Improved** and **Fixed**, update
`CHANGELOG.md`, and push both to `dev`.

**Full release:** fast-forward `main` to `dev`:

    git fetch origin
    git push origin origin/dev:main

It gets the current date and time as its version, and the newest pre-release's notes. To give it notes of its own, for
example with everything since the last full release, commit them on `dev` and push both branches at once. That publishes one full
release under the version of the notes, and no pre-release:

    git push --atomic origin dev dev:main

Don't put `[skip actions]` or `[skip ci]` in the last commit before a release, because GitHub then doesn't run it.

To move `main` without a release, do put `[skip ci]` in that last commit. New installs and `update` still get the newest release, not
`main` itself. The next release then needs a new commit without it.

Each release has the same four files, so their addresses don't change:

| File | Newest full release |
|---|---|
| `cmdvpn.tar.gz` | `https://github.com/Cerothen/CMDvpn/releases/latest/download/cmdvpn.tar.gz` |
| `install.sh` | `https://github.com/Cerothen/CMDvpn/releases/latest/download/install.sh` |
| `compose.yaml` | `https://github.com/Cerothen/CMDvpn/releases/latest/download/compose.yaml` |
| `SHA256SUMS` | `https://github.com/Cerothen/CMDvpn/releases/latest/download/SHA256SUMS` |

For one version, including pre-releases, use `releases/download/<version>/` instead of `releases/latest/download/`.

The Docker image is `ghcr.io/cerothen/cmdvpn`, for x86-64. Its tags are the version without the `v`, `latest` for the newest full
release and `pre` for the newest release of any kind. After the first one, make the package public in its settings on GitHub.
