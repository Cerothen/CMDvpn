#!/usr/bin/env bash
# The first start of the virtual machine. Takes the answers from cmdvpn.txt if there is one, on the boot partition or on a disk named
# CMDVPN, and otherwise asks on the screen. Then it sets up the gateway, and never runs again. cmdvpn.txt has lines such as:
#   IP=192.168.1.60/24
#   ROUTER=192.168.1.1
#   WEB_PASSWORD=...
#   ROOT_PASSWORD=...      for SSH and this screen. Without it, neither can be used
set -euo pipefail
export LC_ALL=C.UTF-8 PATH=/usr/local/sbin:/usr/sbin:/usr/bin:/sbin:/bin
say() { echo "$*"; echo "<2>$*" > /dev/kmsg 2>/dev/null || true; } # the second is for the serial port and the log
number() { local a b c d; IFS=. read -r a b c d <<<"$1"; echo $(((a << 24) + (b << 16) + (c << 8) + d)); }
is_ip() { [[ "$1" =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]] && [ "${BASH_REMATCH[1]}" -le 255 ] && [ "${BASH_REMATCH[2]}" -le 255 ] && [ "${BASH_REMATCH[3]}" -le 255 ] && [ "${BASH_REMATCH[4]}" -le 255 ]; }
wrong_ip() { local n=${1#*/}; if ! [[ "$1" = */* ]] || ! is_ip "${1%/*}" || ! [[ "$n" =~ ^[0-9]+$ ]] || [ "$n" -lt 8 ] || [ "$n" -gt 30 ]; then echo "Write it like 192.168.1.60/24"; fi; }
wrong_router() {
  if ! is_ip "$1"; then echo "Write it like 192.168.1.1"; return; fi
  local m=$((0xffffffff << (32 - ${IP#*/}) & 0xffffffff)); if [ $(($(number "$1") & m)) != $(($(number "${IP%/*}") & m)) ] || [ "$1" = "${IP%/*}" ]; then echo "It has to be another address in the same network as ${IP%/*}"; fi
}
wrong_password() { if [ ${#1} -lt 10 ]; then echo "Use at least 10 characters"; fi; }
ask() { # VARIABLE QUESTION CHECK [secret]
  local v again why
  if [ -n "$FILE" ]; then why=$($3 "${!1:-}"); [ -n "$why" ] || return 0; say "CMDvpn: $1 in cmdvpn.txt can't be used. $why"; FILE=""; fi
  while :; do
    if [ -n "${4:-}" ]; then read -rsp "$2: " v; echo; read -rsp "Type it again: " again; echo; if [ "$v" != "$again" ]; then echo "They did not match."; continue; fi
    else read -rp "$2: " v; fi
    why=$($3 "$v"); [ -n "$why" ] || break; echo "$why."
  done
  printf -v "$1" %s "$v"
}

FILE="" IP="" ROUTER="" WEB_PASSWORD="" ROOT_PASSWORD="" m=/run/cmdvpn-answers
mkdir -p $m; findmnt -n /boot/efi >/dev/null || mount /boot/efi || true
udevadm settle -t 10 || true
if [ -e /dev/disk/by-label/CMDVPN ]; then mount -o ro /dev/disk/by-label/CMDVPN $m || true; fi
for f in $m/cmdvpn.txt /boot/efi/cmdvpn.txt; do
  if [ -z "$FILE" ] && [ -f "$f" ]; then
    FILE=$f
    while IFS='=' read -r k v || [ -n "$k" ]; do v=${v%$'\r'}; case ${k#$'\xef\xbb\xbf'} in IP) IP=$v ;; ROUTER) ROUTER=$v ;; WEB_PASSWORD) WEB_PASSWORD=$v ;; ROOT_PASSWORD) ROOT_PASSWORD=$v ;; esac; done < "$f"
  fi
done
echo; echo "  Welcome to CMDvpn"; echo
[ -n "$FILE" ] || { echo "  Four questions, and the gateway is ready. Choose an address outside your router's DHCP range."; echo; }
ask IP "Address for the gateway, such as 192.168.1.60/24" wrong_ip
ask ROUTER "Your router's address, such as 192.168.1.1" wrong_router
ask WEB_PASSWORD "Password for the web page" wrong_password secret
if [ -z "$FILE" ] || [ -n "$ROOT_PASSWORD" ]; then ask ROOT_PASSWORD "Password for root, for this screen and SSH" wrong_password secret; fi

for ((i = 0; i < 60; i++)); do [ ! -e /sys/class/net/eth0 ] || break; sleep .5; done
[ -e /sys/class/net/eth0 ] || { say "CMDvpn: this virtual machine has no network card. Add one and restart it"; exit 1; }
printf '[Match]\nName=eth0\n[Network]\nAddress=%s\nGateway=%s\nLinkLocalAddressing=no\nIPv6AcceptRA=no\n' "$IP" "$ROUTER" > /etc/systemd/network/10-lan.network
rm -f /etc/resolv.conf; echo "nameserver $ROUTER" > /etc/resolv.conf
networkctl reload; networkctl reconfigure eth0
for ((i = 0; i < 60; i++)); do [ -z "$(ip -4 route show default dev eth0)" ] || break; sleep .5; done
[ -z "$ROOT_PASSWORD" ] || printf 'root:%s\n' "$ROOT_PASSWORD" | chpasswd
ssh-keygen -A >/dev/null
export WEB_PASSWORD
cmdvpn-setup --yes || { rm -f /etc/cmdvpn.conf; say "CMDvpn: the setup failed. The reason is above. Trying again in a moment"; sleep 20; exit 1; }
# Only now is it done, also if the power fails in the next second. Until then the next start does all of this again.
sync; touch /etc/cmdvpn-ready; sync
# The answers hold passwords.
umount $m 2>/dev/null || true; rm -f /boot/efi/cmdvpn.txt; sync
say "CMDvpn is ready: https://${IP%/*}"
