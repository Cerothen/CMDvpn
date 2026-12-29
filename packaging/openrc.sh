#!/usr/bin/env bash
# What setup.sh does with systemd, for Alpine's OpenRC. setup.sh calls it. One service runs start.sh, the supervisor of the Docker image,
# in a process list of its own, so stopping it also stops everything that it started.
set -euo pipefail
export LC_ALL=C.UTF-8
HERE=/opt/vpngw NODE=/usr/local/bin/node
mkdir -p /usr/local/sbin
part() { sed -n "/^# >>> $1/,/^# <<< $1/p" $HERE/setup.sh; }
eval "$(part lan)"; eval "$(part users)"; eval "$(part lockdown)"; eval "$(part commands)"
cat > /usr/local/sbin/vpngw-update <<'C'
#!/bin/sh
# Updates the gateway. Only one can run at a time. See vpngw-update --help.
exec flock -n -E 75 /run/vpngw-update.lock /usr/local/bin/node /opt/vpngw/app/update.js "$@"
C
chmod 755 /usr/local/sbin/vpngw-*
cat > /etc/init.d/cmdvpn-lockdown <<'C'
#!/sbin/openrc-run
description="CMDvpn: block all traffic until the gateway is ready"
depend() { need localmount; before net networking firewall; after modules sysctl; }
start() {
  ebegin "Blocking all traffic until the gateway is ready"
  sh /opt/vpngw/lockdown.sh && sysctl -qw net.ipv4.ip_forward=1; local r=$?
  sysctl -qw net.ipv6.conf.all.disable_ipv6=1 2>/dev/null
  eend $r
}
stop() { ewarn "The block stays until this machine restarts"; }
C
cat > /etc/init.d/cmdvpn <<C
#!/sbin/openrc-run
description="CMDvpn: VPN gateway"
command=/usr/bin/unshare
command_args="--pid --fork --kill-child --mount-proc /bin/bash $HERE/start.sh"
command_background=yes
pidfile=/run/cmdvpn.pid
output_logger="logger -t cmdvpn"
error_logger="logger -t cmdvpn"
export VPNGW_HOST=1 VPNGW_LAN="$LAN"
depend() { need cmdvpn-lockdown; after net networking; use logger; }
stop() { # unshare ignores the usual signal, so this asks the supervisor in it, which stops everything
  ebegin "Stopping cmdvpn"
  local p i=0; p=\$(cat "\$pidfile" 2>/dev/null)
  if [ -n "\$p" ]; then
    pkill -TERM -P "\$p"
    while kill -0 "\$p" 2>/dev/null && [ \$i -lt 100 ]; do sleep .1; i=\$((i + 1)); done
    kill -KILL "\$p" 2>/dev/null; rm -f "\$pidfile"
  fi
  eend 0
}
C
cat > /etc/init.d/cmdvpn-updater <<C
#!/sbin/openrc-run
description="CMDvpn: look for or install an update when the web page asks"
command=/bin/bash
command_args="-c 'while sleep 1; do if [ -e /run/vpngw-update/ask/request ]; then flock -w 60 /run/vpngw-update.lock $NODE $HERE/app/updater.js || rm -rf /run/vpngw-update/ask/request; fi; done'"
command_background=yes
pidfile=/run/cmdvpn-updater.pid
output_logger="logger -t cmdvpn"
error_logger="logger -t cmdvpn"
depend() { after cmdvpn; use logger; }
C
chmod 755 /etc/init.d/cmdvpn-lockdown /etc/init.d/cmdvpn /etc/init.d/cmdvpn-updater
grep -qx tun /etc/modules 2>/dev/null || echo tun >> /etc/modules
modprobe tun 2>/dev/null || true
if [ -L /etc/resolv.conf ]; then cat /etc/resolv.conf > /etc/resolv.new; rm /etc/resolv.conf; mv /etc/resolv.new /etc/resolv.conf; fi
rc-update -q add cmdvpn-lockdown boot; rc-update -q add cmdvpn default; rc-update -q add cmdvpn-updater default
sync
rc-service cmdvpn-lockdown status >/dev/null 2>&1 || rc-service cmdvpn-lockdown start
rc-service cmdvpn restart
# An update runs from this service, so it is only started, never restarted.
rc-service cmdvpn-updater status >/dev/null 2>&1 || rc-service cmdvpn-updater start
