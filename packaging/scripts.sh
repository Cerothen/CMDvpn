#!/usr/bin/env bash
# Undoes what setup.sh did to this machine, before the package is removed. The settings stay in /etc/vpngw*.
set -uo pipefail
[ "${1:-}" = remove ] || exit 0
if [ -d /run/systemd/system ]; then
  units=(vpngw-lockdown vpngw-net vpngw-web vpngw-socks vpngw-ovpn vpngw-test vpngw-names vpngw-alert vpngw-speed vpngw-dns vpngw-updater.path)
  systemctl disable -q "${units[@]}" 2>/dev/null
  systemctl stop "${units[@]:1}" 2>/dev/null
  rm -f /etc/systemd/system/vpngw-*.service /etc/systemd/system/vpngw-updater.path /etc/tmpfiles.d/vpngw.conf /etc/NetworkManager/conf.d/cmdvpn.conf /etc/systemd/networkd.conf.d/cmdvpn.conf
  systemctl daemon-reload
else
  for s in cmdvpn cmdvpn-updater cmdvpn-lockdown; do rc-service -q "$s" stop 2>/dev/null; rc-update -qa del "$s" 2>/dev/null; rm -f "/etc/init.d/$s"; done
fi
# The kernel keeps WireGuard tunnels open by itself. The firewall stays as it is, so you can still get in with SSH.
for l in $(ls /sys/class/net | grep -E '^(vpn[0-9x]|vtest0)$'); do ip link del "$l" 2>/dev/null; done
rm -f /usr/local/sbin/vpngw-password /usr/local/sbin/vpngw-password-on /usr/local/sbin/vpngw-unlock /usr/local/sbin/vpngw-update
rm -f /opt/vpngw/lockdown.nft /opt/vpngw/lockdown.sh /opt/vpngw/testlink.sh /etc/cmdvpn.conf
if [ -L /usr/local/bin/node ]; then rm -f /usr/local/bin/node; fi
rm -rf /var/lib/cmdvpn
chown root /etc/resolv.conf 2>/dev/null
echo "CMDvpn is removed. Traffic stays blocked until you restart this machine. After that it is an ordinary machine again."
echo "Its settings are still in /etc/vpngw, /etc/vpngw-web and /etc/vpngw-key."
