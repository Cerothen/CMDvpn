#!/usr/bin/env bash
# Tests install.sh with made-up Proxmox commands, so it runs anywhere. Usage: bash test/install.sh
cd "$(dirname "$0")/.." || exit 1
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
mkdir "$t/bin"; export LOG=$t/log PATH=$t/bin:$PATH T=$t
stub() { printf '#!/bin/bash\n%s\n' "$2" > "$t/bin/$1"; chmod +x "$t/bin/$1"; }
stub pvesh '[ "${4:-}" != 100 ] || exit 1; echo "\"105\""'
stub pvesm 'echo "Name Type Status Total Used Available %"
case $3 in rootdir) echo "tank zfspool active 9 9 104857600 1%"; echo "local-lvm lvmthin active 9 9 52428800 1%"; echo "old dir disabled 0 0 0 1%";; *) echo "local dir active 9 9 20971520 1%";; esac'
stub pveam '[ "$1" != list ] || echo "local:vztmpl/debian-13-standard_13.1-2_amd64.tar.zst tzst 120MB"'
stub pct 'echo "pct $*" >> "$LOG"; case "$1 $*" in "exec "*vpngw-password*|"exec "*passwd*|"exec "*chpasswd*) [ -n "${NOREAD:-}" ] || cat >> "$LOG";; esac
case "$*" in status*) echo "status: running";; *"$FAIL"*) [ -z "$FAIL" ] || exit 1;; esac
case "$*" in *"vpngw forward") echo "policy drop;";; *"passwd -S root") echo "root P";; esac'
stub ping 'exit 1'
stub ip 'echo "default via 192.168.1.1 dev vmbr0"'
stub sleep ''
export FAIL="" YES=1
n=0 failed=0
is() { n=$((n+1)); if [[ "$2" == *"$3"* ]]; then echo "✔ Installer: $1"; else failed=1; echo "✖ Installer: $1"; echo "  Error: wanted \"$3\" in: ${2:0:600}"; fi; }
no() { if [[ "$2" == *"$3"* ]]; then is "$1" "$2" "not \"$3\""; else is "$1" x x; fi; }
# Loads the script, replaces what looks at this machine, and runs one function. No terminal, so a question is an error.
go() { : > "$LOG"; setsid env "${V[@]}" bash -c '
  . ./install.sh; exec </dev/null
  id() { echo 0; }
  '"$1" 2>&1; echo "exit $?"; }
host='where_am_i() { echo host; }; bridge_names() { echo vmbr0; echo vmbr1; }; has_tun() { :; }; main'
V=(IP=192.168.1.60/24 GW=192.168.1.1 ROOT_PASSWORD=root:pass WEB_PASSWORD=0123456789)

out=$(go "$host"); log=$(cat "$LOG")
is "host: finishes with the address" "$out" "https://192.168.1.60 "; is "host: exit code" "$out" "exit 0"
is "host: unprivileged, with nesting" "$log" "--unprivileged 1 --features nesting=1"; is "host: passes in /dev/net/tun" "$log" "--dev0 /dev/net/tun,mode=0666"
is "host: free ID and default storage" "$log" "pct create 105 local:vztmpl/debian-13"; is "host: disk on local-lvm" "$log" "--rootfs local-lvm:4"
is "host: network" "$log" "name=eth0,bridge=vmbr0,ip=192.168.1.60/24,gw=192.168.1.1"
is "host: copies the app" "$log" "pct push 105 app/ui/index.html /opt/vpngw/app/ui/index.html"
is "host: root password goes through stdin" "$log" $'chpasswd\nroot:root:pass'
no "host: passwords stay out of commands" "$(grep '^pct' "$LOG")" 0123456789
V+=(VLAN=20 STORAGE=tank BRIDGE=vmbr1 CTID=200); go "$host" >/dev/null; is "host: chosen values are used" "$(cat "$LOG")" "tank:4 --onboot 1 --startup order=2,up=15 --tags vpn --dev0 /dev/net/tun,mode=0666 --net0 name=eth0,bridge=vmbr1,ip=192.168.1.60/24,gw=192.168.1.1,tag=20"
FAIL=setup.sh; out=$(go "$host"); FAIL=""; is "host: a failure says how to remove the container" "$out" "pct destroy 200"; is "host: a failure is a failure" "$out" "exit 1"
for x in "CTID=100|already in use" "IP=192.168.1.60|with a prefix" "IP=192.168.1.255/24|network's own" "IP=192.168.300.1/24|with a prefix" "GW=192.168.2.1|same network" "GW=192.168.1.60|own address" "VLAN=5000|1 to 4094" "STORAGE=old|not one of" "WEB_PASSWORD=short|10 or more" "NAME=-x|letters"; do
  out=$(V+=("${x%%|*}"); go "$host"); is "host: refuses ${x%%|*}" "$out" "${x#*|}"; no "host: ${x%%|*} creates nothing" "$(cat "$LOG")" "pct create"
done
out=$(go "$host --update 100"); is "host: update" "$out" "Updated"; no "host: update creates nothing" "$(cat "$LOG")" "pct create"
out=$(go "$host --update"); is "host: update needs a number" "$out" "needs the container's number"
V=(YES=); out=$(go "$host"); is "host: no terminal and no answers" "$out" "there is no terminal"

for p in "a docker container" "not a container"; do out=$(go "where_am_i() { echo '$p'; }; main"); is "refuses: $p" "$out" "this is $p"; done
printf 'ID=debian\nVERSION_ID="13"\nPRETTY_NAME="Debian 13"\n' > "$t/os"; printf 'ID=ubuntu\nVERSION_ID="24.04"\nPRETTY_NAME="Ubuntu 24.04"\n' > "$t/other"
lxc='OS_RELEASE=$T/os; where_am_i() { echo lxc; }; wireguard_works() { :; }; own_network_works() { :; }; tun_state() { echo '
V=(YES=1)
out=$(go "$lxc missing; }; main --check"); is "container: missing tun gives the command" "$out" "pct set CTID --dev0 /dev/net/tun,mode=0666"
out=$(go "$lxc ok; }; main --check"); is "container: tun is there" "$out" "/dev/net/tun: available"
out=$(go "$lxc missing; }; wireguard_works() { return 1; }; main --check"); is "container: no kind of VPN can work" "$out" "Neither kind of VPN can connect"; is "container: that is a failure" "$out" "exit 1"
out=$(go "$lxc ok; }; OS_RELEASE=$t/other; main --check"); is "container: another system is refused" "$out" "needs Debian 13"
stub ip 'echo "2: eth0 inet 192.168.1.60/24 brd 192.168.1.255 scope global dynamic eth0"'
out=$(go "$lxc ok; }; main --check"); is "container: DHCP is pointed out" "$out" "comes from DHCP"
out=$(go "$lxc ok; }; main --update"); is "container: nothing to update" "$out" "not a VPN gateway"
# The installer and the System page must give the same advice.
for c in 'pct set CTID --dev0 /dev/net/tun,mode=0666' 'pct set CTID --features nesting=1' 'modinfo wireguard'; do is "same advice as the System page: $c" "$(grep -cF "$c" app/checks.js)$(grep -cF "$c" install.sh)" 1; done
# Downloads, with a made-up GitHub. The script is piped here, so it has no files beside it.
dl() { : > "$LOG"; setsid env "$@" bash -c "$(sed '$d' install.sh)"$'\nget_files; echo "got $(ls "$SRC/app/net.js" >/dev/null && echo files)"; rm -rf "$TMP"' </dev/null 2>&1; }
mkdir "$t/web"; OUT=$t/web VERSION=2026.12.27.1430 bash build.sh >/dev/null
stub curl 'echo "curl $*" >> "$LOG"; o=${@: -1}; u=${@: -3:1}; [ -z "${GONE:-}" ] || exit 22; cp "$T/web/$(case $u in */SHA256SUMS) echo SHA256SUMS;; *) echo cmdvpn.tar.gz;; esac)" "$o"'
out=$(dl A=1); is "download: works" "$out" "got files"; is "download: the newest release" "$(cat "$LOG")" "/releases/latest/download/cmdvpn.tar.gz"
dl REF=v2026.12.27.1430 >/dev/null; is "download: a chosen release" "$(cat "$LOG")" "/releases/download/v2026.12.27.1430/cmdvpn.tar.gz"
dl REF=dev >/dev/null; is "download: a branch" "$(cat "$LOG")" "codeload.github.com/Cerothen/CMDvpn/tar.gz/dev"
out=$(dl GONE=1); is "download: not there" "$out" "could not download"
sed -i 's/^......../00000000/' "$t/web/SHA256SUMS"; out=$(dl A=1); is "download: a wrong checksum is refused" "$out" "does not match its checksum"
# A download that stops half way must not run anything.
for part in 2000 9000 20000; do : > "$LOG"; head -c $part install.sh | bash >/dev/null 2>&1; is "a partial download does nothing ($part bytes)" "$(wc -c < "$LOG")" 0; done
out=$(setsid bash -c "$(cat install.sh)" </dev/null 2>&1); is "bash -c runs it" "$out" "Error: "; out=$(setsid bash < install.sh 2>&1); is "a pipe runs it" "$out" "Error: "
echo "installer checks passed: $((failed ? 0 : n)) of $n"; exit $failed
