# Working on CMDvpn

## Branches

- `dev` is where work goes, and where pre-releases come from.
- `main` holds full releases. It only ever moves by fast-forwarding it to `dev`, so never commit to it directly.

## Trying it

    node test/demo.js                   # the page with made-up data, at https://localhost:8123

The web page's source is in `web/`, and its built files are in `app/ui`. Building it needs Node.js and npm on your own computer. The gateway
itself uses no npm packages.

`README.md` stays short: what the gateway is, pictures, the main features and the shortest way to install it. Everything else goes in
`docs/install.md` or `docs/guide`. Take pictures from the demo page, never from a real gateway.

## Before you push

    bash test/run.sh                    # the gateway
    node --test test/update.test.js     # the release build and cmdvpn update

The rules for the web page, its parts and its wording are in [docs/ui](docs/ui/README.md). Read them before changing `web/`. Every text is in the four
languages in `web/src/locales`, messages from the gateway included, and the help articles are in `docs/guide`. Both belong to the same change.

After changing `web/`, `docs/guide` or `docs/ui`, check and build it, and commit `app/ui` too:

    cd web && npm ci && npm run lint && npm test && npm run build

Then open every page in a real browser:

    cd test/ui && npm ci && npx playwright install chromium && npx playwright test

For changes to the firewall, tunnels, DNS, services or updates, also run the real tests:

    sudo bash test/real/run.sh          # or only some: sudo bash test/real/run.sh dns restart

They need Linux with Docker and WireGuard in the kernel. Each scenario starts a real gateway with systemd in a made-up home network
with a router, an internet and three VPN servers. The router and that internet record every packet, so a leak shows even if the gateway
misses it. The scenarios are `wireguard`, `openvpn`, `failover`, `dns`, `restart`, `devices`, `speed`, `providers`, `ping`, `spare`, `groups`, `pool`, `isolated`, `together`, `alerts`, `update`, `auto`, `alarm` and `docker`, and run a few at a time, side by side.
`docker` tests the Docker image with exactly the rights in `compose.yaml`.
`alarm` breaks the firewall on purpose, to prove that the tests would notice.

A test that passes takes one line. One that fails shows everything it knows: what went wrong at the end, and above it the gateway's state and logs, its
firewall and routes, what each device got, and how busy the machine was. Both `test/run.sh` and `test/real/run.sh` then run it once more, by itself and with
more time. If it passes, the run is fine, with a warning that names it. A leak fails the run, whatever a second try says. So in a new test, use `leak` or
`only` for what may never happen, `check` for the rest, and wait for a result with `until` or `soon` instead of a fixed `sleep`.
In the real tests, `TRIES=1` turns the second try off, and `SHOW=1` shows everything of what passes too.

To test a package on its own distribution, with `deb`, `rpm`, `arch` or `apk`: `sudo PACKAGE=rpm bash test/real/run.sh`

CI runs these checks and a few more, and the real tests on both x86-64 and ARM. Pushing doesn't start it, to save Actions minutes. Start it under
**Actions > CI > Run workflow**. Every release runs it first, and isn't published if it fails.

**Actions > CodeQL** looks for security flaws. Every release starts it too, but doesn't wait for it. Its findings are under **Security > Code
scanning**. What it skips, and why, is in `.github/codeql.yml`.

## Packages and the virtual machine

`packaging/` holds the Linux packages, and `vm/` the virtual machine for Windows, which has the Debian package inside. To build them:

    bash build.sh && bash packaging/build.sh && bash vm/build.sh        # vm/build.sh needs Docker
    bash vm/test.sh dist/cmdvpn-vm-amd64.qcow2                          # starts it in QEMU

- `setup.sh` sets up the services everywhere. In a package it leaves the installing of other packages to the system. `packaging/openrc.sh` is its
  counterpart for Alpine, which has no systemd and uses the Docker image's supervisor, `docker/start.sh`.
- Packages use the distribution's own Node.js, which can be as old as version 20. So the gateway may not use anything newer.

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

To move `main` without a release, do put `[skip ci]` in that last commit. New installs and `cmdvpn update` still get the newest release, not
`main` itself. The next release then needs a new commit without it.

Each release has the same files, so their addresses don't change:

| File | Newest full release |
|---|---|
| `cmdvpn.tar.gz` | `https://github.com/Cerothen/CMDvpn/releases/latest/download/cmdvpn.tar.gz` |
| `install.sh` | `https://github.com/Cerothen/CMDvpn/releases/latest/download/install.sh` |
| `cmdvpn.deb`, `cmdvpn.rpm`, `cmdvpn.pkg.tar.zst`, `cmdvpn.apk` | the same address, with that name |
| `cmdvpn-vm-amd64` and `-arm64` with `.qcow2` and `.vhdx.zip`, and `cmdvpn-vm-amd64.vmdk` | the same address, with that name |
| `compose.yaml` | `https://github.com/Cerothen/CMDvpn/releases/latest/download/compose.yaml` |
| `SHA256SUMS` | `https://github.com/Cerothen/CMDvpn/releases/latest/download/SHA256SUMS` |

For one version, including pre-releases, use `releases/download/<version>/` instead of `releases/latest/download/`.

The Docker image is `ghcr.io/cerothen/cmdvpn`, for x86-64 and 64-bit ARM. Its tags are the version without the `v`, `latest` for the newest full
release and `pre` for the newest release of any kind. After the first one, make the package public in its settings on GitHub.
