#!/usr/bin/env bash
# Runs inside the container, on install and on update. install.sh calls it; do not run it on the Proxmox host.
# With --offline it skips everything that needs internet.
set -euo pipefail
[ -e /etc/pve ] && { echo "This is a Proxmox host. Run install.sh instead." >&2; exit 1; }
export DEBIAN_FRONTEND=noninteractive LC_ALL=C.UTF-8
# How this was installed: deb, rpm, arch or apk from a package, which then already brought everything it needs, or nothing from install.sh.
PACKAGE=$(cat /opt/vpngw/package 2>/dev/null || true)
# Whether the whole system is the gateway's, so this also looks after SSH and Debian's updates: in our container and our virtual machine.
if [ -z "$PACKAGE" ] || [ -e /opt/vpngw/appliance ]; then OURS=1; else OURS=""; fi
# >>> lan
# The network port to the home network. cmdvpn-setup writes this file. Without it: eth0, as in a Proxmox container.
LAN=$(sed -n 's/^LAN=\([A-Za-z0-9_.-]\{1,15\}\)$/\1/p' /etc/cmdvpn.conf 2>/dev/null || true); LAN=${LAN:-eth0}
# <<< lan
if [ "${1:-}" != --offline ] && [ -z "$PACKAGE" ]; then
  apt-get update -qq
  apt-get install -y -qq --no-install-recommends nftables wireguard-tools openvpn iproute2 procps openssl ca-certificates curl tcpdump iperf3 python3 python3-requests python3-requests-oauthlib python3-yaml python3-markdown python3-click python3-certifi python3-cryptography python3-paho-mqtt python3-aioquic xz-utils libatomic1 openssh-server unattended-upgrades >/dev/null
  # Node.js LTS through nvm. It lives in /opt because the service users cannot read /root.
  NVM_VERSION=v0.42.0
  export NVM_DIR=/opt/nvm
  mkdir -p "$NVM_DIR"
  curl -fsSL "https://raw.githubusercontent.com/nvm-sh/nvm/$NVM_VERSION/install.sh" -o /tmp/nvm-install.sh
  METHOD=script PROFILE=/dev/null bash /tmp/nvm-install.sh >/dev/null
  rm -f /tmp/nvm-install.sh
  # nvm does not support "set -eu", so it gets its own shell.
  NODE_BIN=$(bash -c '. /opt/nvm/nvm.sh && nvm install --lts >&2 && nvm alias default "lts/*" >&2 && nvm which default')
  [ -x "$NODE_BIN" ] || { echo "Node.js did not install" >&2; exit 1; }
  chmod -R go+rX /opt/nvm
  # The services use this link, so they keep working when nvm installs a newer version.
  ln -sfn "$NODE_BIN" /usr/local/bin/node
  printf 'export NVM_DIR=/opt/nvm\n. "$NVM_DIR/nvm.sh"\n' > /etc/profile.d/nvm.sh
fi
NODE=/usr/local/bin/node
[ -x $NODE ] || ln -sfn "$(command -v node)" $NODE
# >>> apprise
# Apprise sends the alerts. Debian's own version is too old for some services, such as Microsoft Teams, so this gets one file from PyPI and
# checks it. What it needs comes from Debian. Without it everything but the alerts works.
apprise() {
  local to=${1:-/opt/vpngw-apprise} v=2.4.0 sum=99c154c730ec8bec469aeb7b35c110801f74c89947c566cfa285e67cf16655ac t
  [ ! -d "$to/apprise-$v.dist-info" ] || return 0
  t=$(mktemp -d "$(dirname "$to")/.apprise.XXXXXX")
  if curl -fsSL --retry 2 -o "$t/apprise.whl" "https://files.pythonhosted.org/packages/cf/38/71c1bb9d94f60ea50928383acd8b9d536697b432d290000d5aeb3a7fb661/apprise-$v-py3-none-any.whl" \
    && echo "$sum  $t/apprise.whl" | sha256sum -c --quiet && python3 -m zipfile -e "$t/apprise.whl" "$t/new" && python3 -m compileall -q "$t/new" >/dev/null; then
    rm -rf "$to"; mv "$t/new" "$to"; chmod -R go+rX,go-w "$to"
  else echo "Apprise could not be installed, so alerts can't be sent. To try again: bash /opt/vpngw/setup.sh" >&2; fi
  rm -rf "$t"
}
# <<< apprise
if [ "${1:-}" != --offline ] && [ -z "$PACKAGE" ]; then apprise; fi
for c in nft wg openvpn openssl curl sysctl; do command -v $c >/dev/null || { echo "$c is missing. Connect the VPN and update again" >&2; exit 1; }; done

if [ "$PACKAGE" = apk ]; then exec bash /opt/vpngw/openrc.sh; fi # Alpine has no systemd

# Root login with a password. The gateway firewall only accepts SSH from the local networks, never from clients.
if [ -n "$OURS" ] && [ -x /usr/sbin/sshd ]; then
  mkdir -p /etc/ssh/sshd_config.d /run/sshd
  printf 'PermitRootLogin yes\nPasswordAuthentication yes\n' > /etc/ssh/sshd_config.d/00-vpngw.conf
  /usr/sbin/sshd -t
  systemctl enable -q ssh
  systemctl restart ssh
fi
systemctl disable --now openvpn iperf3 >/dev/null 2>&1 || true

# The Docker image uses the parts between >>> and <<< too. See docker/start.sh.
# >>> users
# One user per job. The controller joins the other groups so it can hand each service its own settings file.
for u in net web socks ovpn test names alert speed dns; do
  id "vpngw-$u" >/dev/null 2>&1 || useradd --system --user-group --no-create-home --shell /usr/sbin/nologin "vpngw-$u"
done
usermod -aG vpngw-web,vpngw-socks,vpngw-ovpn,vpngw-test,vpngw-names,vpngw-alert,vpngw-speed,vpngw-dns vpngw-net
# May read the key that the saved VPNs and sign-in secrets are encrypted with.
getent group vpngw-key >/dev/null || groupadd --system vpngw-key
usermod -aG vpngw-key vpngw-net
usermod -aG vpngw-key vpngw-web
# <<< users
install -d -m 700 -o vpngw-net -g vpngw-net /etc/vpngw
install -d -m 700 -o vpngw-web -g vpngw-web /etc/vpngw-web
# The web service may only write in "ask". What the updater reports back is root's.
{
  printf '%s\n' 'd /run/vpngw 0711 vpngw-net vpngw-net' 'd /run/vpngw-update 0755 root root' 'd /run/vpngw-update/ask 0700 vpngw-web vpngw-web'
  # What each service says, for the log on the web page. The controller reads it.
  printf '%s\n' 'd /run/vpngw-log 0755 root root' 'd /run/vpngw-log/updater 0750 root vpngw-net'
  for u in web socks ovpn names dns; do echo "d /run/vpngw-log/$u 0750 vpngw-$u vpngw-$u"; done
} > /etc/tmpfiles.d/vpngw.conf
chown -R root:root /opt/vpngw
chmod -R go+rX,go-w /opt/vpngw

# >>> lockdown
# Loaded before the network starts: nothing gets out until the controller takes over.
cat > /opt/vpngw/lockdown.nft <<'R'
table inet vpngw {}
delete table inet vpngw
table inet vpngw {
 chain input { type filter hook input priority filter; policy drop; iifname "lo" accept; }
 chain forward { type filter hook forward priority filter; policy drop; }
 chain output { type filter hook output priority filter; policy drop; oifname "lo" accept; }
}
R
# A second lock, in the routing: what devices send is never sent on to the home router, only into a VPN or to a local network, and DNS
# only into a VPN. When a container is killed, Linux removes its firewall a moment before its network card, and in some versions these
# rules too. So the main table has no way to the internet or to other local networks either: the controller moves the
# first to a table that nothing uses, and the others to 5161, which is only found through these rules. 5160 only has routes for looking up
# the names of VPN servers, while that lasts. Clients that are bound to a group or a VPN are marked by the firewall. Each tunnel has a rule 5097 and a table
# of its own for them, and a mark without a tunnel ends at 5099. What comes in through a tunnel finds the local networks at 5094 and 5095. app/net.js checks the rules (LOCK).
# ipproto 17 is UDP and 6 is TCP: the names need a file that not every system has.
cat > /opt/vpngw/lockdown.sh <<'S'
#!/bin/sh
set -eu
nft -f /opt/vpngw/lockdown.nft
# Older versions let Linux choose the number of these two, and one of them could sit where a rule below belongs.
for r in 'vpn1 lookup 5151' 'vpn2 lookup 5152'; do while ip rule del oif $r 2>/dev/null; do :; done; done
lock() { [ -n "$(ip rule show pref "$1")" ] || ip rule add pref "$@"; }
lock 5110 iif eth0 lookup main suppress_prefixlength 0
lock 5111 iif eth0 blackhole
lock 5112 iif vtest0 lookup main suppress_prefixlength 0
lock 5113 iif vtest0 blackhole
lock 5114 iif wgin0 lookup main suppress_prefixlength 0
lock 5115 iif wgin0 blackhole
lock 5100 iif eth0 ipproto 17 dport 53 goto 5110
lock 5101 iif eth0 ipproto 6 dport 53 goto 5110
lock 5102 iif eth0 ipproto 17 dport 853 goto 5110
lock 5103 iif eth0 ipproto 6 dport 853 goto 5110
lock 5094 fwmark 0x80000/0x80000 lookup 5161
lock 5095 fwmark 0x80000/0x80000 lookup main suppress_prefixlength 1
lock 5096 iif eth0 fwmark 0x10000/0x30000 lookup 5161
lock 5098 from 100.127.224.0/20 blackhole
lock 5099 fwmark 0x10000/0x10000 blackhole
lock 5105 iif eth0 lookup 5161
lock 5120 lookup 5161
lock 32800 iif lo lookup 5160
S
sed -i "s/ iif eth0 / iif ${LAN:-eth0} /" /opt/vpngw/lockdown.sh
chmod 755 /opt/vpngw/lockdown.sh
# <<< lockdown
nft -c -f /opt/vpngw/lockdown.nft

SAFE='NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
RestrictSUIDSGID=yes
RestrictRealtime=yes
LockPersonality=yes
Restart=always
RestartSec=3
Environment=VPNGW_LAN='"$LAN"
unit() { cat > "/etc/systemd/system/$1.service"; }
unit vpngw-lockdown <<'U'
[Unit]
Description=VPN gateway: block all traffic until the gateway is ready
DefaultDependencies=no
RequiresMountsFor=/opt/vpngw
Before=network-pre.target networking.service systemd-networkd.service systemd-sysctl.service shutdown.target
Wants=network-pre.target
Conflicts=shutdown.target
[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/bin/sh /opt/vpngw/lockdown.sh
# Forwarding only starts if the line above worked.
ExecStart=/usr/sbin/sysctl -qw net.ipv4.ip_forward=1
ExecStart=-/usr/sbin/sysctl -qw net.ipv6.conf.all.disable_ipv6=1
[Install]
WantedBy=sysinit.target
U
# Makes the key if it is gone, so the gateway still starts. The VPNs then have to be added again.
unit vpngw-key <<'U'
[Unit]
Description=VPN gateway: key for saved secrets
Before=vpngw-net.service vpngw-web.service
ConditionPathExists=!/etc/vpngw-key/secrets.key
[Service]
Type=oneshot
ExecStart=/bin/sh -c 'install -d -m 750 -g vpngw-key /etc/vpngw-key && umask 027 && openssl rand -hex 32 > /etc/vpngw-key/secrets.key && chgrp vpngw-key /etc/vpngw-key/secrets.key'
U
unit vpngw-net <<U
[Unit]
Description=VPN gateway controller (tunnel, routes, firewall)
Requires=vpngw-lockdown.service
Wants=vpngw-key.service
After=vpngw-lockdown.service vpngw-key.service network.target
[Service]
User=vpngw-net
# In case something outside replaced the file while the container was off. Without this no VPN could connect.
ExecStartPre=-+/bin/chown -h vpngw-net /etc/resolv.conf
# Lets the controller send pings, and nothing else that needs raw network access. Skipped where everyone may already.
ExecStartPre=-+/bin/sh -c 'g=\$\$(id -g vpngw-net); read a b < /proc/sys/net/ipv4/ping_group_range; [ \$\$a -le \$\$g ] && [ \$\$g -le \$\$b ] || sysctl -qw "net.ipv4.ping_group_range=\$\$g \$\$g"'
ExecStart=$NODE /opt/vpngw/app/net.js
# NET_BIND_SERVICE: port 67, to give isolated clients their address.
AmbientCapabilities=CAP_NET_ADMIN CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_ADMIN CAP_NET_BIND_SERVICE
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK
ReadWritePaths=/etc/vpngw /run/vpngw /etc/resolv.conf
$SAFE
[Install]
WantedBy=multi-user.target
U
unit vpngw-web <<U
[Unit]
Description=VPN gateway web page
Wants=vpngw-key.service
After=vpngw-net.service vpngw-key.service
[Service]
User=vpngw-web
ExecStart=$NODE /opt/vpngw/app/web.js
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
RestrictAddressFamilies=AF_UNIX AF_INET AF_NETLINK
ReadWritePaths=/etc/vpngw-web /run/vpngw-update/ask -/run/vpngw-log/web
InaccessiblePaths=/etc/vpngw
$SAFE
[Install]
WantedBy=multi-user.target
U
unit vpngw-socks <<U
[Unit]
Description=VPN gateway SOCKS5 and HTTP proxy
After=vpngw-net.service
[Service]
User=vpngw-socks
ExecStart=$NODE /opt/vpngw/app/socks.js
RuntimeDirectory=vpngw-socks
ReadWritePaths=-/run/vpngw-log/socks
CapabilityBoundingSet=
RestrictAddressFamilies=AF_UNIX AF_INET AF_NETLINK
LimitNOFILE=8192
$SAFE
[Install]
WantedBy=multi-user.target
U
unit vpngw-ovpn <<U
[Unit]
Description=VPN gateway OpenVPN runner
After=vpngw-net.service
[Service]
User=vpngw-ovpn
ExecStartPre=-+/bin/chmod 0666 /dev/net/tun
ExecStart=$NODE /opt/vpngw/app/ovpn.js
RuntimeDirectory=vpngw-ovpn
ReadWritePaths=-/run/vpngw-log/ovpn
AmbientCapabilities=CAP_NET_ADMIN
CapabilityBoundingSet=CAP_NET_ADMIN
$SAFE
[Install]
WantedBy=multi-user.target
U
unit vpngw-names <<U
[Unit]
Description=VPN gateway hostname counter
After=vpngw-net.service
[Service]
User=vpngw-names
ExecStart=$NODE /opt/vpngw/app/names.js
RuntimeDirectory=vpngw-names
ReadWritePaths=-/run/vpngw-log/names
# Only lets it listen on the network port. The controller keeps the counts.
AmbientCapabilities=CAP_NET_RAW
CapabilityBoundingSet=CAP_NET_RAW
RestrictAddressFamilies=AF_UNIX AF_INET AF_NETLINK AF_PACKET
$SAFE
[Install]
WantedBy=multi-user.target
U
unit vpngw-speed <<U
[Unit]
Description=VPN gateway: runs Ookla Speedtest, if you installed it
After=vpngw-net.service
ConditionPathExists=/usr/bin/python3
ConditionPathExists=/opt/vpngw/app/ookla.py
[Service]
User=vpngw-speed
ExecStart=/usr/bin/python3 -I /opt/vpngw/app/ookla.py
# Only the controller may ask it for a test. The firewall decides what it can reach, and when.
RuntimeDirectory=vpngw-speed
RuntimeDirectoryMode=0750
CapabilityBoundingSet=
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK
InaccessiblePaths=-/etc/vpngw -/etc/vpngw-web -/etc/vpngw-key
$SAFE
[Install]
WantedBy=multi-user.target
U
unit vpngw-dns <<U
[Unit]
Description=VPN gateway: encrypted DNS and blocklists
After=vpngw-net.service
[Service]
User=vpngw-dns
ExecStart=$NODE /opt/vpngw/app/dns.js
RuntimeDirectory=vpngw-dns
ReadWritePaths=-/run/vpngw-log/dns
# The last copy of each blocklist.
StateDirectory=vpngw-dns
StateDirectoryMode=0700
CapabilityBoundingSet=
RestrictAddressFamilies=AF_UNIX AF_INET AF_NETLINK
LimitNOFILE=16384
$SAFE
[Install]
WantedBy=multi-user.target
U
unit vpngw-alert <<U
[Unit]
Description=VPN gateway: sends alerts with Apprise
After=vpngw-net.service
ConditionPathExists=/usr/bin/python3
ConditionPathExists=/opt/vpngw/app/alert.py
[Service]
User=vpngw-alert
ExecStart=/usr/bin/python3 -I /opt/vpngw/app/alert.py
# Only the controller may ask it to send something. The firewall decides what it can reach.
RuntimeDirectory=vpngw-alert
RuntimeDirectoryMode=0750
CapabilityBoundingSet=
RestrictAddressFamilies=AF_UNIX AF_INET AF_NETLINK
$SAFE
[Install]
WantedBy=multi-user.target
U
unit vpngw-test <<U
[Unit]
Description=VPN gateway simulated client for leak tests
Wants=vpngw-testlink.service
[Service]
# "exec" means started only once its own network exists, which the link below depends on.
Type=exec
User=vpngw-test
ExecStart=$NODE /opt/vpngw/app/tester.js
# An empty network of its own. Its only link is off except while a test runs.
PrivateNetwork=yes
RuntimeDirectory=vpngw-test
RuntimeDirectoryMode=0750
AmbientCapabilities=CAP_NET_ADMIN
CapabilityBoundingSet=CAP_NET_ADMIN
$SAFE
[Install]
WantedBy=multi-user.target
U

# Runs after every start of the simulated client and plugs in its link, switched off.
cat > /opt/vpngw/testlink.sh <<'C'
#!/bin/sh
set -eu
pid=$(systemctl show -P MainPID vpngw-test)
[ "$pid" -gt 0 ] || { echo "vpngw-test is not running"; exit 1; }
theirs=$(readlink "/proc/$pid/ns/net"); ours=$(readlink /proc/self/ns/net)
[ -n "$theirs" ] && [ "$theirs" != "$ours" ] || { echo "vpngw-test has no network of its own"; exit 1; }
ip link del vtest0 2>/dev/null || true
ip link add vtest0 type veth peer name vtest1
ip link set dev vtest1 netns "$pid" || { ip link del vtest0; exit 1; }
C
chmod 755 /opt/vpngw/testlink.sh
unit vpngw-testlink <<'U'
[Unit]
Description=VPN gateway: link for the simulated client
After=vpngw-test.service
[Service]
Type=oneshot
ExecStart=/bin/sh /opt/vpngw/testlink.sh
U

# Updates asked for on the web page. The page can't install anything: it leaves a request, and this looks for the newest release itself.
unit vpngw-updater <<U
[Unit]
Description=VPN gateway: look for or install an update asked for on the web page
[Service]
Type=oneshot
ExecStart=/usr/bin/flock -w 60 /run/vpngw-update.lock $NODE /opt/vpngw/app/updater.js
# Whatever goes wrong, the request must not start this again. After a success it is already gone, and a new one may be waiting.
ExecStopPost=/bin/sh -c '[ "\$SERVICE_RESULT" = success ] || rm -rf /run/vpngw-update/ask/request'
TimeoutStartSec=30min
U
cat > /etc/systemd/system/vpngw-updater.path <<'U'
[Unit]
Description=VPN gateway: watch for update requests from the web page
[Path]
PathExists=/run/vpngw-update/ask/request
[Install]
WantedBy=multi-user.target
U

# Debian security updates. They need internet, so they wait for the VPN and are tried four times a day.
if [ -n "$OURS" ] && [ -x /usr/bin/unattended-upgrade ]; then
  printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades
  for t in apt-daily apt-daily-upgrade; do
    mkdir -p /etc/systemd/system/$t.service.d /etc/systemd/system/$t.timer.d
    printf '[Service]\nExecCondition=/bin/sh -c "test -e /sys/class/net/vpn0"\n' > /etc/systemd/system/$t.service.d/vpngw.conf
  done
  printf '[Timer]\nOnCalendar=\nOnCalendar=*-*-* 0/6:00\nRandomizedDelaySec=30m\n' > /etc/systemd/system/apt-daily.timer.d/vpngw.conf
  printf '[Timer]\nOnCalendar=\nOnCalendar=*-*-* 1/6:00\nRandomizedDelaySec=30m\n' > /etc/systemd/system/apt-daily-upgrade.timer.d/vpngw.conf
fi

# >>> commands
# The one command for use inside the container, with everything a person may need in the terminal.
cat > /usr/local/sbin/cmdvpn <<'C'
#!/usr/bin/env bash
# Looks after the gateway from the terminal. See cmdvpn help.
set -euo pipefail
ALL=(lockdown net web socks ovpn test names alert speed dns)
usage() { cat <<'H'
usage: cmdvpn COMMAND

  status              the version, and whether the VPN and the services work
  password            set a new password for the web page
  password-on         allow signing in with the password again, if single sign-on doesn't work
  unlock IP-or-NAME   remove a client, if you locked your own device out of the web page
  update              install the newest version. "cmdvpn update --help" shows the options
  logs [SERVICE]      the newest messages, of one service or of all
  restart [SERVICE…]  restart these services, or all of them. Connections drop briefly

Services: lockdown net web socks ovpn test testlink names alert speed dns updater
H
}
die() { echo "$*" >&2; exit 1; }
apk() { [ "$(cat /opt/vpngw/package 2>/dev/null)" = apk ]; }
docker() { [ -n "${VPNGW_DOCKER:-}" ]; }
# known SERVICE...: refuses names that don't exist.
known() { local s; for s in "$@"; do [[ " ${ALL[*]} testlink updater " = *" $s "* && "$s" != *" "* ]] || die "There is no service called \"$s\". See: cmdvpn help"; done; }

password() { # takes effect at once and signs everyone out
  local p q t
  if [ -t 0 ]; then
    read -rsp "New web password (10 or more characters): " p; echo
    read -rsp "Type it again: " q; echo
    [ "$p" = "$q" ] || die "They did not match. Nothing changed."
  else IFS= read -r p; fi
  [ ${#p} -ge 10 ] || die "Use at least 10 characters. Nothing changed."
  t=$(mktemp); trap "rm -f '$t'" EXIT
  printf %s "$p" | /usr/local/bin/node -e 'console.log(JSON.stringify({password:require("/opt/vpngw/app/web.js").hashPw(require("fs").readFileSync(0,"utf8"))}))' > "$t"
  install -m 600 -o vpngw-web -g vpngw-web "$t" /etc/vpngw-web/auth.json
  echo "Web password changed."
  if [ -e /etc/vpngw-web/password-off ]; then echo "Signing in with a password is turned off. To allow it again: cmdvpn password-on"; fi
}
password_on() {
  if [ -e /etc/vpngw-web/password-off ]; then rm -f /etc/vpngw-web/password-off; echo "Password sign-in is on again."
  else echo "Password sign-in was already on."; fi
  echo "Forgot the password? Set a new one: cmdvpn password"
}
unlock() {
  [ $# = 1 ] && [ -n "$1" ] || die "usage: cmdvpn unlock IP-or-NAME"
  /usr/local/bin/node - "$1" <<'J'
const http = require('http'), want = process.argv[2];
const ask = (n, b = {}) => new Promise((ok, no) => { const r = http.request({ socketPath: '/run/vpngw/control.sock', path: '/' + n, method: 'POST' }, s => { let t = ''; s.on('data', d => t += d); s.on('end', () => ok(JSON.parse(t))); }); r.on('error', no); r.end(JSON.stringify(b)); });
(async () => {
  const hit = (await ask('status')).clients.filter(c => c.ip === want || c.name === want);
  if (hit.length !== 1) { console.error(hit.length ? 'More than one client has that name. Use the IP.' : 'No such client.'); process.exit(1); }
  const r = await ask('removeClient', { id: hit[0].id }); console.log(r.error || `Removed "${hit[0].name}".`);
})().catch(e => { console.error(e.message); process.exit(1); });
J
}
update() {
  if docker; then die "In Docker, update on the Docker host, in the folder with compose.yaml: docker compose pull && docker compose up -d"; fi
  # Only one can run at a time. An update replaces this file, so nothing here may run after it.
  exec flock -n -E 75 /run/vpngw-update.lock /usr/local/bin/node /opt/vpngw/app/update.js "$@"
}
logs() {
  [ $# -le 1 ] || die "usage: cmdvpn logs [SERVICE]"
  known "$@"
  if docker; then die "In Docker, run this on the Docker host, in the folder with compose.yaml: docker compose logs -n 50"; fi
  if apk; then grep cmdvpn /var/log/messages | tail -n 50; return; fi # there all services write as one
  journalctl --no-pager -u "vpngw-${1:-*}" -n 50
}
restart() {
  known "$@"
  [[ " $* " != *" updater "* ]] || die "The updater only runs when the web page asks for an update."
  if docker; then die "In Docker, run this on the Docker host, in the folder with compose.yaml: docker compose restart"; fi
  if apk; then rc-service cmdvpn restart; return; fi # there they only restart together
  [ $# -gt 0 ] || set -- "${ALL[@]}"
  systemctl restart "${@/#/vpngw-}"
}
status() {
  echo "Version: $(/usr/local/bin/node -p 'require("/opt/vpngw/app/version.js")')"
  echo "VPN: $(curl -fsS -m 5 --unix-socket /run/vpngw/control.sock -X POST -d '{}' http://localhost/health 2>/dev/null | sed -n 's/.*"status":"\([^"]*\)".*/\1/p' | grep . || echo 'the controller does not answer')"
  if docker || apk; then return; fi
  local s bad=0
  for s in "${ALL[@]}"; do
    if systemctl is-active -q "vpngw-$s"; then echo "$s: running"; else echo "$s: NOT running. See: cmdvpn logs $s"; bad=1; fi
  done
  return $bad
}

c=${1:-help}; [ $# = 0 ] || shift
case "$c" in
  help|-h|--help) usage; exit ;;
  status|password|password-on|unlock|update|logs|restart) ;;
  *) usage >&2; exit 2 ;;
esac
[ "$(id -u)" = 0 ] || die "Run this as root."
"${c//-/_}" "$@"
C
chmod 755 /usr/local/sbin/cmdvpn
# Up to v2027.01.02.1337 each of these was a command of its own. "update" may be somebody else's, so it only goes if it is the old link.
rm -f /usr/local/sbin/vpngw-password /usr/local/sbin/vpngw-password-on /usr/local/sbin/vpngw-unlock /usr/local/sbin/vpngw-update
if [ "$(readlink /usr/bin/update)" = /usr/local/sbin/vpngw-update ]; then rm -f /usr/bin/update; fi
# <<< commands
# "pct exec CTID -- cmdvpn" only looks in /usr/bin and the like.
[ -n "$PACKAGE" ] || ln -sfn /usr/local/sbin/cmdvpn /usr/bin/cmdvpn

# >>> settings
# The key for secrets in the settings files. Never replaced: without it they can't be read any more.
install -d -m 750 -o root -g vpngw-key /etc/vpngw-key
[ -s /etc/vpngw-key/secrets.key ] || openssl rand -hex 32 > /etc/vpngw-key/secrets.key
chown root:vpngw-key /etc/vpngw-key/secrets.key
chmod 640 /etc/vpngw-key/secrets.key
# First-run settings.
if [ ! -f /etc/vpngw/config.json ]; then
  $NODE - <<'J'
const fs = require('fs'), net = require('net');
const dns = [...fs.readFileSync('/etc/resolv.conf', 'utf8').matchAll(/^nameserver\s+(\S+)/gm)].map(m => m[1]).filter(a => net.isIPv4(a) && !a.startsWith('127.'));
fs.writeFileSync('/etc/vpngw/config.json', JSON.stringify({ bootstrapDns: dns.slice(0, 3) }), { mode: 0o600 });
J
fi
if [ ! -s /etc/vpngw-web/key.pem ] || [ ! -s /etc/vpngw-web/cert.pem ]; then
  addr=$(ip -4 -o addr show dev "$LAN" scope global | awk '{sub("/.*","",$4); print $4; exit}')
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 3650 -subj "/CN=$(uname -n)" \
    -addext "subjectAltName=DNS:$(uname -n),IP:$addr" -keyout /etc/vpngw-web/key.pem -out /etc/vpngw-web/cert.pem 2>/dev/null
fi
chown -R vpngw-net:vpngw-net /etc/vpngw
chown -R vpngw-web:vpngw-web /etc/vpngw-web
chmod 600 /etc/vpngw-web/*
# <<< settings

# The controller manages the DNS server, so stop Proxmox and NetworkManager rewriting it.
if [ -z "$PACKAGE" ]; then touch /etc/.pve-ignore.resolv.conf; fi
if [ -d /etc/NetworkManager ]; then
  mkdir -p /etc/NetworkManager/conf.d; printf '[main]\ndns=none\nrc-manager=unmanaged\n' > /etc/NetworkManager/conf.d/cmdvpn.conf
  systemctl reload NetworkManager 2>/dev/null || true
fi
# When systemd-networkd starts again it removes every route and routing rule that isn't its own, and with them the lock in the routing.
mkdir -p /etc/systemd/networkd.conf.d; printf '[Network]\nManageForeignRoutes=no\nManageForeignRoutingPolicyRules=no\n' > /etc/systemd/networkd.conf.d/cmdvpn.conf
if [ -L /etc/resolv.conf ]; then cat /etc/resolv.conf > /etc/resolv.new; rm /etc/resolv.conf; mv /etc/resolv.new /etc/resolv.conf; fi
chown vpngw-net /etc/resolv.conf

systemctl daemon-reload
systemd-tmpfiles --create /etc/tmpfiles.d/vpngw.conf
systemctl enable -q vpngw-lockdown vpngw-net vpngw-web vpngw-socks vpngw-ovpn vpngw-test vpngw-names vpngw-alert vpngw-speed vpngw-dns vpngw-updater.path
[ -z "$OURS" ] || [ ! -x /usr/bin/unattended-upgrade ] || systemctl restart apt-daily.timer apt-daily-upgrade.timer
# A version that kept crashing uses up systemd's restarts. Without this the old one couldn't start again when an update is undone.
systemctl reset-failed 'vpngw-*' 2>/dev/null || true
# Without this, a power cut in the next half minute could leave empty files, and a gateway that doesn't start.
sync -f /etc 2>/dev/null || sync
systemctl restart vpngw-lockdown
systemctl restart vpngw-updater.path
systemctl restart vpngw-net vpngw-socks vpngw-ovpn vpngw-test vpngw-names vpngw-alert vpngw-speed vpngw-dns
if [ -f /etc/vpngw-web/auth.json ]; then systemctl restart vpngw-web; fi
