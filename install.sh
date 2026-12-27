#!/usr/bin/env bash
# Creates the VPN gateway container. Run as root on a Proxmox host, from this folder:
#   bash install.sh
# It does not change the host's own settings. It creates the container (downloading a Debian 13 template if there is
# none) and does the rest inside it.
# To update an existing gateway, keeping its settings:
#   bash install.sh --update CTID
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
die() { echo "Error: $*" >&2; exit 1; }
command -v pct >/dev/null || die "run this on a Proxmox host"
[ "$(id -u)" = 0 ] || die "run this as root"

push_app() {
  local f
  [ -f app/ui/index.html ] || die "app/ui is missing. Copy the whole folder to this host"
  # Built files get a new name whenever they change, so the old ones are cleared first.
  pct exec "$1" -- rm -rf /opt/vpngw/app/ui
  pct exec "$1" -- mkdir -p /opt/vpngw/app/ui/assets
  for f in app/*.js app/ui/*.* app/ui/assets/*.* setup.sh; do pct push "$1" "$f" "/opt/vpngw/$f"; done
}
set_web_password() {
  local p=${WEB_PASSWORD:-} q
  while [ ${#p} -lt 10 ]; do
    read -rsp "Password for the web page (10 or more characters): " p </dev/tty; echo
    [ ${#p} -ge 10 ] || { echo "Too short."; continue; }
    read -rsp "Type it again: " q </dev/tty; echo
    [ "$p" = "$q" ] || { echo "They did not match."; p=""; }
  done
  printf '%s\n' "$p" | pct exec "$1" -- /usr/local/sbin/vpngw-password
  pct exec "$1" -- systemctl restart vpngw-web
}
check_running() {
  sleep 5
  for u in lockdown net web socks ovpn test; do
    pct exec "$1" -- systemctl is-active -q "vpngw-$u" || die "vpngw-$u did not start. See: pct exec $1 -- journalctl -u vpngw-$u -n 50"
  done
  pct exec "$1" -- nft list chain inet vpngw forward | grep -q 'policy drop' || die "the firewall did not load. Do not use this gateway"
  # The full rules replace the start-up lockdown within seconds. If they were rejected, only the lockdown is there.
  pct exec "$1" -- nft list chain inet vpngw guard >/dev/null 2>&1 || die "only the start-up lockdown is loaded, so nothing can connect. See: pct exec $1 -- journalctl -u vpngw-net -n 50"
}
check_wireguard() { # the kernel normally loads its WireGuard support by itself when a container first asks for it
  if pct exec "$1" -- ip link add wgcheck type wireguard 2>/dev/null; then pct exec "$1" -- ip link del wgcheck
  else echo "Warning: this host's kernel did not provide WireGuard to the container, so WireGuard VPNs will not connect. OpenVPN is not affected."; fi
}
set_root_password() {
  local p=${ROOT_PASSWORD:-} q
  while [ -z "$p" ]; do
    read -rsp "Root password for SSH (blank to generate one): " p </dev/tty; echo
    if [ -z "$p" ]; then p=$(head -c 12 /dev/urandom | base64 | tr '+/' '-_'); echo "Generated root password: $p"; break; fi
    read -rsp "Type it again: " q </dev/tty; echo
    [ "$p" = "$q" ] || { echo "They did not match."; p=""; }
  done
  # Sent on stdin so it never shows in the process list.
  printf 'root:%s\n' "$p" | pct exec "$1" -- chpasswd
}
if [ "${1:-}" = --update ]; then
  id=${2:-}; [ -n "$id" ] || die "usage: bash install.sh --update CTID"
  pct exec "$id" -- test -f /etc/vpngw/config.json || die "container $id is not a VPN gateway"
  push_app "$id"
  # Packages and Node.js need internet, which the gateway only has while its VPN is up.
  if pct exec "$id" -- timeout 8 bash -c 'exec 3<>/dev/tcp/1.1.1.1/443' 2>/dev/null; then
    pct exec "$id" -- bash /opt/vpngw/setup.sh
    pct exec "$id" -- passwd -S root | grep -q '^root P' || set_root_password "$id"
    echo "Updated container $id."
  else
    pct exec "$id" -- bash /opt/vpngw/setup.sh --offline
    echo "Updated the app in container $id. Node.js and packages were skipped because the VPN is not connected."
    echo "Connect the VPN and run this again to update those too."
  fi
  pct exec "$id" -- test -f /etc/vpngw-web/auth.json || set_web_password "$id"
  check_running "$id"
  exit
fi

ask() { # variable, question, default
  local v=${!1:-}
  if [ -z "$v" ]; then read -rp "$2${3:+ [$3]}: " v </dev/tty; fi
  printf -v "$1" %s "${v:-$3}"
}
ask CTID "Container ID" "$(pvesh get /cluster/nextid)"
[[ "$CTID" =~ ^[1-9][0-9]{2,8}$ ]] || die "container ID must be a number from 100 up"
ls /etc/pve/nodes/*/{lxc,qemu-server}/"$CTID".conf >/dev/null 2>&1 && die "ID $CTID is already in use"
ask NAME "Hostname" "vpn-gateway"
ask BRIDGE "Network bridge" "vmbr0"
ask VLAN "VLAN tag (blank for none)" ""
ask IP "Fixed IP with prefix, for example 192.168.1.60/24" ""
[[ "$IP" =~ ^[0-9.]+/[0-9]+$ ]] || die "the gateway needs a fixed IP with a prefix, such as 192.168.1.60/24"
ask GW "Your router's IP" ""
[[ "$GW" =~ ^[0-9.]+$ ]] || die "router IP is not valid"
ask STORAGE "Storage for the container disk" "local-lvm"
ask TEMPLATE_STORAGE "Storage for templates" "local"
[ -c "${TUN:=/dev/net/tun}" ] || die "this host has no /dev/net/tun, which the container needs"

echo; echo "Creating container $CTID ($NAME) at $IP on $BRIDGE${VLAN:+ VLAN $VLAN}, router $GW, disk on $STORAGE."
echo "This host's own settings are not changed. A Debian 13 template is downloaded to $TEMPLATE_STORAGE if it has none."
if [ "${YES:-}" != 1 ]; then read -rp "Continue? [y/N] " a </dev/tty; [[ "$a" =~ ^[Yy] ]] || exit 1; fi

# Use a Debian 13 template that is already there. Otherwise download one.
have() { pveam list "$TEMPLATE_STORAGE" | awk '$1 ~ /debian-13-standard/{print $1}' | sort -V | tail -n 1; }
T=$(have)
if [ -z "$T" ]; then
  pveam update >/dev/null || true
  F=$(pveam available --section system | awk '/debian-13-standard/{print $2}' | sort -V | tail -n 1)
  [ -n "$F" ] || die "no Debian 13 template available"
  pveam download "$TEMPLATE_STORAGE" "$F"
  T=$(have); [ -n "$T" ] || die "the template did not download"
fi
pct create "$CTID" "$T" --hostname "$NAME" --unprivileged 1 --features nesting=1 \
  --cores 2 --memory 512 --swap 256 --rootfs "$STORAGE:4" --onboot 1 --startup order=2,up=15 --tags vpn \
  --dev0 /dev/net/tun,mode=0666 --net0 "name=eth0,bridge=$BRIDGE,ip=$IP,gw=$GW${VLAN:+,tag=$VLAN}"
pct start "$CTID"
echo "Waiting for the network..."
for i in $(seq 30); do pct exec "$CTID" -- getent hosts deb.debian.org >/dev/null 2>&1 && break; [ "$i" = 30 ] && die "container $CTID has no internet. Check the IP, VLAN and router, then remove it and try again"; sleep 2; done
push_app "$CTID"
pct exec "$CTID" -- bash /opt/vpngw/setup.sh
check_wireguard "$CTID"
set_root_password "$CTID"
set_web_password "$CTID"
check_running "$CTID"
echo
echo "Ready:  https://${IP%/*}   (your browser will warn once about the self-signed certificate)"
echo "SSH:    ssh root@${IP%/*}   (local networks only)"
echo "Add your VPN files there. Nothing gets out until you do."
