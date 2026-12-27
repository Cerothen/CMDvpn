# Changelog

Changes are listed under **Unreleased** as they reach `dev`, and move under a version when it is released.
Versions are dates: vYYYY.MM.DD.HHmm (UTC).

## Unreleased

### New
- Install by piping one command into a Proxmox host, with menus and suggested values.
- The same command also installs inside an LXC container you made yourself. It first checks for Debian 13, a fixed IP, `/dev/net/tun`,
  WireGuard, nesting, free ports, memory and disk, and shows how to fix what is missing.
- `vpngw-update` in the container installs the newest release, and puts the old version back if the new one doesn't start.
- Releases and pre-releases on GitHub, with checksums.
