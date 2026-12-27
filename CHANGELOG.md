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
- Statistics page: data, time in use, dropped connections, public addresses and busiest rate of each VPN; data, busy hours, hostnames
  and the VPN used by each client. Hostnames are kept for 7 days and the rest for a year, and both can be changed.
- Leak watch: every 5 minutes the gateway checks its kill switch, the backup block, its public address and DNS. It reloads a damaged kill switch.
- VPNs can be switched off without removing them or changing the order.
- After a failover, the gateway goes back up the list once the higher VPN has worked for 30 minutes. It can also do so once a day, or never.

### Changed
- Speed tests run once a day, in the hour in which clients use the least, instead of every 6 hours.
- Restarting the controller no longer counts client data twice.
