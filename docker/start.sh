#!/usr/bin/env bash
# The first process in the Docker image, and the service on Alpine (packaging/openrc.sh), which sets VPNGW_HOST and has done the lockdown. It does what systemd does in a Proxmox container: blocks everything, then runs each
# service as its own user with only the rights it needs, and starts it again if it stops. The services are the same as in setup.sh.
set -euo pipefail
export LC_ALL=C.UTF-8
HERE=/opt/vpngw NODE=/usr/local/bin/node
part() { sed -n "/^# >>> $1/,/^# <<< $1/p" $HERE/setup.sh; } # a marked part of setup.sh
eval "$(part lan)"
fail() { echo "CMDvpn can't start: $1" >&2; exit 1; }

# service NAME USER CAPABILITIES COMMAND...
service() {
  local name=$1 user=$2 caps=${3:+,+${3//,/,+}}; shift 3
  while :; do
    setpriv --reuid "$user" --regid "$user" --init-groups --bounding-set="-all$caps" --inh-caps="-all$caps" --ambient-caps="-all$caps" --no-new-privs "$@" || true
    echo "$name stopped. Starting it again" >&2; sleep 3
  done
}

case "${1:-}" in
build) # while the image is built
  eval "$(part users)"; eval "$(part lockdown)"; eval "$(part commands)"; eval "$(part apprise)"; apprise
  cat > /usr/local/sbin/vpngw-update <<'C'
#!/bin/sh
echo "In Docker, update on the Docker host, in the folder with compose.yaml: docker compose pull && docker compose up -d"
C
  chmod 755 /usr/local/sbin/vpngw-*; ln -sfn /usr/local/sbin/vpngw-update /usr/bin/update; exit ;;
tester) # in the simulated client's own empty network
  service vpngw-test vpngw-test net_admin $NODE $HERE/app/tester.js ;;
esac

if [ "${1:-}" != services ]; then
  # On the host's own network the firewall below would cut off the whole host.
  [ -n "${VPNGW_HOST:-}" ] || for i in /sys/class/net/*; do
    if [ -e "$i/device" ] || [ "${i##*/}" = docker0 ]; then fail "it must not use the host's network. Use compose.yaml, which gives it an address of its own"; fi
  done
  sh $HERE/lockdown.sh || fail "it may not set up its firewall. compose.yaml has the rights it needs (cap_add)"
  if [ -z "${VPNGW_HOST:-}" ]; then
  # Docker connects the network before anything here runs. With forwarding already on, devices would get out in that moment.
  [ "$(cat /proc/sys/net/ipv4/ip_forward)" = 0 ] || fail "forwarding was on before the firewall was. Set net.ipv4.ip_forward=0 under sysctls, as in compose.yaml. The gateway turns it on itself"
  # /proc/sys is read-only in Docker. The mounted copy only reaches this container's own network settings.
  echo 1 2>/dev/null > "$VPNGW_SYSCTL/ip_forward" || fail "it can't turn on forwarding. Mount /proc/sys/net/ipv4 at $VPNGW_SYSCTL, as in compose.yaml"
  fi

  mkdir -p /run/vpngw-update
  install -d -m 711 -o vpngw-net -g vpngw-net /run/vpngw
  install -d -m 700 -o vpngw-web -g vpngw-web /run/vpngw-update/ask
  for u in socks ovpn names dns; do install -d -o vpngw-$u -g vpngw-$u /run/vpngw-$u; done
  for u in test alert speed; do install -d -m 750 -o vpngw-$u -g vpngw-$u /run/vpngw-$u; done
  install -d /run/vpngw-log; install -d -m 750 -g vpngw-net /run/vpngw-log/updater # what each service says, for the log on the web page
  for u in web socks ovpn names dns; do install -d -m 750 -o vpngw-$u -g vpngw-$u /run/vpngw-log/$u; done
  install -d -m 700 -o vpngw-dns -g vpngw-dns /var/lib/vpngw-dns
  install -d -m 700 -o vpngw-net -g vpngw-net /etc/vpngw
  install -d -m 700 -o vpngw-web -g vpngw-web /etc/vpngw-web

  # On Alpine the controller may already have moved the way to the router out of the main table, so there it finds the router itself.
  if [ -n "${VPNGW_HOST:-}" ]; then for ((i = 0; i < 300; i++)); do [ -z "$(ip -4 -o addr show dev "$LAN" scope global 2>/dev/null)" ] || break; sleep .1; done; router=host; fi
  for ((i = 0; i < 100; i++)); do [ -z "${router:-}" ] || break; router=$(ip -4 route show default dev "$LAN" 2>/dev/null | awk '{print $3; exit}') || true; sleep .1; done
  [ -n "$router" ] || fail "it has no network. compose.yaml shows how to give it an address"
  # Docker's own DNS server would look things up outside the VPN, so it is never used. The router only looks up VPN servers' names.
  [ -n "${VPNGW_HOST:-}" ] || printf 'nameserver %s\n' ${VPN_LOOKUP_DNS:-$router} > /etc/resolv.conf
  chown vpngw-net /etc/resolv.conf
  # Lets the controller send pings, as in setup.sh. Docker allows it by itself.
  g=$(id -g vpngw-net); read -r a b < /proc/sys/net/ipv4/ping_group_range || true
  if [ "${a:-1}" -gt "$g" ] || [ "$g" -gt "${b:-0}" ]; then echo "$g $g" 2>/dev/null > "${VPNGW_SYSCTL:-/proc/sys/net/ipv4}/ping_group_range" || echo "Ping tests won't work: pings are not allowed here" >&2; fi
  eval "$(part settings)"
  if [ ! -f /etc/vpngw-web/auth.json ]; then
    if [ -n "${WEB_PASSWORD:-}" ]; then printf '%s\n' "$WEB_PASSWORD" | vpngw-password
    else echo "Set a web password to open the web page: docker compose exec cmdvpn vpngw-password"; fi
  fi
  if [ -e /dev/net/tun ]; then chmod 666 /dev/net/tun; fi

  # The simulated client for the leak tests gets a network of its own. Only this needs SYS_ADMIN, which is given up right after.
  if unshare --net true 2>/dev/null; then
    unshare --net setpriv --bounding-set=-sys_admin bash $HERE/start.sh tester & t=$!
    for ((i = 0; i < 100; i++)); do [ "$(readlink /proc/$t/ns/net)" = "$(readlink /proc/self/ns/net)" ] || break; sleep .1; done
    ip link del vtest0 2>/dev/null || true
    ip link add vtest0 type veth peer name vtest1 netns $t || echo "The leak tests won't work: no link to the simulated client" >&2
  else echo "The leak tests won't work: SYS_ADMIN is missing under cap_add" >&2; fi
  unset WEB_PASSWORD
  exec setpriv --bounding-set=-sys_admin bash $HERE/start.sh services
fi

trap 'trap "" TERM; kill -TERM -1; wait; exit 0' TERM INT
service vpngw-net vpngw-net net_admin,net_bind_service $NODE $HERE/app/net.js &
service vpngw-ovpn vpngw-ovpn net_admin $NODE $HERE/app/ovpn.js &
service vpngw-socks vpngw-socks "" $NODE $HERE/app/socks.js &
service vpngw-names vpngw-names net_raw $NODE $HERE/app/names.js &
service vpngw-dns vpngw-dns "" $NODE $HERE/app/dns.js &
service vpngw-alert vpngw-alert "" /usr/bin/python3 -I $HERE/app/alert.py &
service vpngw-speed vpngw-speed "" /usr/bin/python3 -I $HERE/app/ookla.py &
(until [ -f /etc/vpngw-web/auth.json ]; do sleep 1; done; service vpngw-web vpngw-web net_bind_service $NODE $HERE/app/web.js) &
# Looks for a new version when the web page asks. Installing one is up to Docker.
[ -n "${VPNGW_HOST:-}" ] || (while sleep 1; do if [ -e /run/vpngw-update/ask/request ]; then $NODE $HERE/app/updater.js || true; fi; done) &
wait
