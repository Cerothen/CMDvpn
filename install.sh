#!/usr/bin/env bash
# Installs the VPN gateway. On a Proxmox host it creates a container for it. In an LXC container it checks that everything
# needed is there, then installs into that container. As root, in either place:
#   bash -c "$(curl -fsSL https://raw.githubusercontent.com/Cerothen/CMDvpn/main/install.sh)"
# It does not change the Proxmox host's own settings.
#
# Options, given straight after the command above or after "bash install.sh":
#   --branch=dev    install the development version. Without it: main, which is the newest release
#   --update CTID   on the Proxmox host: update that gateway, keeping its settings
#   --update        in the container: the same
#   --check         in the container: only run the checks
# An update stays on the branch the gateway was installed from, unless --branch says otherwise.
# REF=v2026.12.27.1430 installs one particular release.
# Any question can be answered beforehand with a variable: MODE CTID NAME BRIDGE VLAN IP GW STORAGE TEMPLATE_STORAGE
# ROOT_PASSWORD WEB_PASSWORD. YES=1 skips the last "Create it?" or "Install it here?".
set -euo pipefail
REPO=Cerothen/CMDvpn
TITLE="CMDvpn gateway"
CT=""        # the container to work on from a Proxmox host. Empty means this machine
OS_RELEASE=/etc/os-release
SRC=""       # folder holding the gateway's files
BRANCH=""    # where this gateway's updates come from. Kept in /opt/vpngw/source, which update.js reads too
TMP=""; CREATED=""; STARTED=""; ROOT_NOTE=""

# ---- messages and questions
if [ -t 1 ]; then R=$'\e[31m' G=$'\e[32m' Y=$'\e[33m' N=$'\e[0m'; else R="" G="" Y="" N=""; fi
step() { echo "  … $*"; }
ok() { echo " ${G}✓${N} $*"; }
warn() { echo " ${Y}!${N} $*"; }
bad() { echo " ${R}✗${N} $*"; }
die() { echo "${R}Error:${N} $*" >&2; exit 1; }
cancel() { echo "Cancelled." >&2; exit 1; }
finish() {
  local code=$?
  [ -z "$TMP" ] || rm -rf "$TMP"
  if [ "$code" != 0 ] && [ -n "$CREATED" ]; then
    echo "Container $CREATED was created but isn't finished. To remove it and start again:" >&2
    echo "  pct stop $CREATED; pct destroy $CREATED" >&2
  elif [ "$code" != 0 ] && [ -n "$STARTED" ]; then
    echo "The installation isn't finished. The reason is above. After fixing it, run this again to carry on." >&2
  fi
}
has_tty() { { : </dev/tty; } 2>/dev/null; }
boxes() { command -v whiptail >/dev/null && [ -t 2 ] && [ "${TERM:-dumb}" != dumb ]; }
box() { whiptail --title "$TITLE" "$@" 3>&1 1>&2 2>&3 </dev/tty; }
need_tty() { has_tty || die "there is no terminal to ask \"$1\" on. Set $2 beforehand"; }

# ask VARIABLE QUESTION DEFAULT [CHECK]. CHECK is a function that prints what is wrong with the answer, or nothing.
ask() {
  local v why="" preset=${!1+x}
  while :; do
    if [ -n "$preset" ]; then v=${!1}
    else
      need_tty "$2" "$1"
      if boxes; then v=$(box --inputbox "${why:+$why.\n\n}$2" 11 70 -- "$3") || cancel
      else [ -z "$why" ] || echo "$why."; read -rp "$2${3:+ [$3]}: " v </dev/tty || cancel; v=${v:-$3}; fi
    fi
    why=""; [ -z "${4:-}" ] || why=$("$4" "$v")
    [ -n "$why" ] || break
    [ -z "$preset" ] || die "$1=$v: $why"
  done
  printf -v "$1" %s "$v"
}
# pick VARIABLE QUESTION DEFAULT NAME DESCRIPTION [NAME DESCRIPTION...]. One choice is not a question.
pick() {
  local var=$1 q=$2 def=$3 v i; shift 3
  if [ -n "${!var+x}" ]; then
    for ((i=1; i<=$#; i+=2)); do [ "${!i}" != "${!var}" ] || return 0; done
    die "$var=${!var} is not one of the choices here"
  fi
  if [ $# = 2 ]; then printf -v "$var" %s "$1"; return; fi
  need_tty "$q" "$var"
  if boxes; then v=$(box --default-item "$def" --menu "$q" 18 74 9 -- "$@") || cancel
  else
    echo "$q"; for ((i=1; i<=$#; i+=2)); do local d=$((i+1)); echo "  ${!i}: ${!d}"; done
    while :; do
      read -rp "Choice [$def]: " v </dev/tty || cancel; v=${v:-$def}
      for ((i=1; i<=$#; i+=2)); do [ "${!i}" != "$v" ] || break 2; done
      echo "Type one of the names before the colon."
    done
  fi
  printf -v "$var" %s "$v"
}
confirm() { # question. The details have been printed above it
  local a
  [ "${YES:-}" != 1 ] || return 0
  need_tty "$1" YES=1
  read -rp "$1 [y/N] " a </dev/tty || cancel
  [[ "$a" =~ ^[Yy] ]] || cancel
}
secret() { # VARIABLE QUESTION MINIMUM. An empty answer is allowed when the minimum is 0
  local p q why="" min=$3
  while :; do
    need_tty "$2" "$1"
    if boxes; then
      p=$(box --passwordbox "${why:+$why.\n\n}$2" 11 70) || cancel
      [ -n "$p" ] || [ "$min" -gt 0 ] || break
      [ ${#p} -ge "$min" ] || { why="Too short"; continue; }
      q=$(box --passwordbox "Type it again" 11 70) || cancel
    else
      [ -z "$why" ] || echo "$why."
      read -rsp "$2: " p </dev/tty || cancel; echo
      [ -n "$p" ] || [ "$min" -gt 0 ] || break
      [ ${#p} -ge "$min" ] || { why="Too short"; continue; }
      read -rsp "Type it again: " q </dev/tty || cancel; echo
    fi
    [ "$p" != "$q" ] || break
    why="They did not match"
  done
  printf -v "$1" %s "$p"
}
ask_web_password() {
  if [ -n "${WEB_PASSWORD:-}" ]; then [ ${#WEB_PASSWORD} -ge 10 ] || die "WEB_PASSWORD needs 10 or more characters"
  else secret WEB_PASSWORD "Password for the web page (10 or more characters)" 10; fi
}
ask_root_password() {
  [ -n "${ROOT_PASSWORD:-}" ] || secret ROOT_PASSWORD "Root password for SSH (blank to generate one)" 0
  if [ -z "$ROOT_PASSWORD" ]; then
    ROOT_PASSWORD=$(head -c 12 /dev/urandom | base64 | tr '+/' '-_')
    ROOT_NOTE="Generated root password: $ROOT_PASSWORD"
  fi
}

# ---- the gateway's files, and working on it from either side
valid_branch() { [[ "$1" =~ ^[A-Za-z0-9][A-Za-z0-9._/-]*$ ]] && [[ "$1" != *..* ]]; }
installed_branch() { # prints the branch of the gateway being updated, if it is known
  local repo b
  read -r repo b < <(run cat /opt/vpngw/source 2>/dev/null) || true
  if [ "${repo:-}" = "$REPO" ] && valid_branch "${b:-}"; then echo "$b"; fi
}
# The files next to this script, if it was run from the project's folder.
beside_me() {
  local me=${BASH_SOURCE[0]:-} dir
  [ -n "$me" ] && [ -f "$me" ] || return 1
  dir=$(dirname "$(readlink -f "$me")")
  [ -f "$dir/setup.sh" ] && [ -f "$dir/app/net.js" ] || return 1
  [ -f "$dir/app/ui/index.html" ] || die "app/ui is missing. Copy the whole folder to this machine"
  SRC=$dir
}
download() {
  local ref=${REF:-} what url base=https://github.com/$REPO/releases sha
  [[ "$ref" =~ ^(v[0-9.]+)?$ ]] || die "REF must be a release, such as v2026.12.27.1430. For a branch, use --branch=$ref"
  TMP=$(mktemp -d); SRC=$TMP/files; mkdir "$SRC"
  if [ -n "$ref" ]; then what=$ref url=$base/download/$ref
  elif [ "$BRANCH" = main ]; then what="the newest release" url=$base/latest/download
  else what="the $BRANCH branch" url=""; fi # a branch has no release files, only its source
  step "Downloading $what"
  if [ -n "$url" ] && fetch "$url/cmdvpn.tar.gz" "$TMP/cmdvpn.tar.gz"; then
    fetch "$url/SHA256SUMS" "$TMP/SHA256SUMS" || die "could not download $url/SHA256SUMS"
    (cd "$TMP" && grep -E '^[0-9a-f]{64} [ *]cmdvpn\.tar\.gz$' SHA256SUMS | sha256sum -c --status) || die "the download does not match its checksum. Try again"
  else
    [ -z "$ref" ] || die "could not download $url/cmdvpn.tar.gz"
    if [ -n "$url" ]; then warn "There is no release to download, so this uses the main branch itself"; what="the main branch"; fi
    url=https://codeload.github.com/$REPO/tar.gz/refs/heads/$BRANCH
    fetch "$url" "$TMP/cmdvpn.tar.gz" || die "could not download $url. Is there a branch called $BRANCH?"
    # GitHub writes the commit at the start of the archive. It becomes the version, so an update can tell what is new.
    sha=$({ gzip -dc "$TMP/cmdvpn.tar.gz" 2>/dev/null | head -c 1024 | tr '\0' '\n' | sed -n 's/.*comment=\([0-9a-f]\{40\}\).*/\1/p'; } || true)
  fi
  tar -xzf "$TMP/cmdvpn.tar.gz" -C "$SRC" --strip-components=1 --no-same-owner || die "the download is damaged. Try again"
  [ -f "$SRC/setup.sh" ] && [ -f "$SRC/app/net.js" ] && [ -f "$SRC/app/ui/index.html" ] && [ -f "$SRC/install.sh" ] || die "$what doesn't hold a complete gateway"
  [ -z "${sha:-}" ] || printf "module.exports = '%s %s';\n" "$BRANCH" "${sha:0:12}" > "$SRC/app/version.js"
  ok "Downloaded $what"
}
# Finds the gateway's files. If they have to be downloaded, the installer that came with them takes over, because another
# branch or release can need other steps than this one.
get_files() { # this script's own arguments, without --branch
  local code=0
  if [ -n "${CMDVPN_BRANCH:-}" ]; then # started by the lines below
    BRANCH=$CMDVPN_BRANCH; valid_branch "$BRANCH" || die "that is not a branch name"
    beside_me || die "the gateway's files are missing"; return
  fi
  if [ -z "$BRANCH${REF:-}" ]; then
    BRANCH=$(installed_branch); BRANCH=${BRANCH:-main}
    if beside_me || [ "${1:-}" = --check ]; then return; fi
  fi
  BRANCH=${BRANCH:-main}
  download
  env -u REF CMDVPN_BRANCH="$BRANCH" bash "$SRC/install.sh" "$@" || code=$?
  exit "$code"
}
fetch() { # a minimal container may only have one of them
  if command -v curl >/dev/null; then curl -fsSL --retry 2 "$1" -o "$2"; else wget -qO "$2" "$1"; fi
}
run() { if [ -n "$CT" ]; then pct exec "$CT" -- "$@"; else "$@"; fi; }
put_app() {
  local f
  # Built files get a new name whenever they change, so the old ones are cleared first.
  run rm -rf /opt/vpngw/app/ui
  run mkdir -p /opt/vpngw/app/ui/assets
  cd "$SRC"
  for f in app/*.js app/ui/*.* app/ui/assets/*.* setup.sh; do
    if [ -n "$CT" ]; then pct push "$CT" "$f" "/opt/vpngw/$f"; else install -m 644 "$f" "/opt/vpngw/$f"; fi
  done
  run sh -c 'echo "$1" > /opt/vpngw/source' _ "$REPO $BRANCH"
  cd /
}
# Passwords are sent on stdin so they never show in the process list.
set_root_password() { printf 'root:%s\n' "$ROOT_PASSWORD" | run chpasswd; }
set_web_password() {
  # REF can name a release from before there was a cmdvpn command.
  printf '%s\n' "$WEB_PASSWORD" | run sh -c 'cd /usr/local/sbin; if [ -x cmdvpn ]; then exec ./cmdvpn password; else exec ./vpngw-password; fi'
  run systemctl restart vpngw-web
}
check_running() {
  local u on=${CT:+pct exec $CT -- }
  sleep 5
  for u in lockdown net web socks ovpn test names; do
    run systemctl is-active -q "vpngw-$u" || die "vpngw-$u did not start. See: ${on}cmdvpn logs $u"
  done
  run nft list chain inet vpngw forward | grep 'policy drop' >/dev/null || die "the firewall did not load. Do not use this gateway"
  # The full rules replace the start-up lockdown within seconds. If they were rejected, only the lockdown is there.
  run nft list chain inet vpngw guard >/dev/null 2>&1 || die "only the start-up lockdown is loaded, so nothing can connect. See: ${on}cmdvpn logs net"
  ok "The services are running and the kill switch is loaded"
}
wireguard_works() { # the kernel normally loads its WireGuard support by itself when a container first asks for it
  run ip link add vpncheck type wireguard 2>/dev/null && run ip link del vpncheck
}
ready() { # address
  echo; echo "Ready:  https://$1   (your browser will warn once about the self-signed certificate)"
  echo "SSH:    ssh root@$1   (local networks only)"
  [ -z "$ROOT_NOTE" ] || echo "$ROOT_NOTE"
  echo "Add your VPN files on that page. Nothing gets out until you do."
}
update_gateway() {
  local root="" web=""
  if [ -n "$CT" ]; then pct status "$CT" 2>/dev/null | grep running >/dev/null || die "container $CT is not running on this host"; fi
  run test -f /etc/vpngw/config.json || die "container ${CT:-this} is not a VPN gateway"
  run passwd -S root | grep '^root P' >/dev/null || root=1
  run test -f /etc/vpngw-web/auth.json || web=1
  [ -z "$root" ] || ask_root_password
  [ -z "$web" ] || ask_web_password
  step "Updating"
  put_app
  # Packages and Node.js need internet, which the gateway only has while its VPN is up.
  if run timeout 8 bash -c 'exec 3<>/dev/tcp/1.1.1.1/443' 2>/dev/null; then
    run bash /opt/vpngw/setup.sh
    ok "Updated"
  else
    run bash /opt/vpngw/setup.sh --offline
    ok "Updated the gateway itself"
    warn "Node.js and packages were skipped because the VPN is not connected. Connect it and update again to include them"
  fi
  [ -z "$root" ] || set_root_password
  [ -z "$web" ] || set_web_password
  check_running
  [ -z "$ROOT_NOTE" ] || echo "$ROOT_NOTE"
}

# ---- where is this running?
where_am_i() { # prints: host, lxc, or what else it is
  local v
  if [ -d /etc/pve ] || command -v pveversion >/dev/null; then echo host; return; fi
  v=$(systemd-detect-virt --container 2>/dev/null || true)
  # Without systemd's own tool, the first process says which kind of container it was started in.
  if [ -z "$v" ] || [ "$v" = none ]; then v=$(tr '\0' '\n' 2>/dev/null </proc/1/environ | sed -n 's/^container=//p' || true); fi
  case "$v" in lxc*) echo lxc;; "") echo "not a container";; *) echo "a $v container";; esac
}

# ---- on a Proxmox host
num() { local a b c d; IFS=. read -r a b c d <<<"$1"; echo $(((10#$a<<24) + (10#$b<<16) + (10#$c<<8) + 10#$d)); }
is_ip() { local o; [[ "$1" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || return 1; for o in ${1//./ }; do [ $((10#$o)) -le 255 ] || return 1; done; }
v_id() {
  [[ "$1" =~ ^[1-9][0-9]{2,8}$ ]] || { echo "The ID must be a number from 100 up"; return; }
  pvesh get /cluster/nextid --vmid "$1" >/dev/null 2>&1 || echo "ID $1 is already in use"
}
v_name() { [[ "$1" =~ ^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$ ]] || echo "Use only letters, numbers and dashes"; }
v_vlan() { [ -z "$1" ] || { [[ "$1" =~ ^[1-9][0-9]{0,3}$ ]] && [ "$1" -le 4094 ]; } || echo "The VLAN tag must be 1 to 4094, or blank"; }
v_ip() {
  local bits=${1#*/} n size
  { [[ "$1" == */* ]] && is_ip "${1%/*}" && [[ "$bits" =~ ^[0-9]{1,2}$ ]] && [ "$((10#$bits))" -ge 8 ] && [ "$((10#$bits))" -le 30 ]; } ||
    { echo "The gateway needs a fixed IP with a prefix, such as 192.168.1.60/24"; return; }
  n=$(num "${1%/*}"); size=$((1 << (32 - 10#$bits)))
  if [ $((n % size)) = 0 ] || [ $((n % size)) = $((size - 1)) ]; then echo "${1%/*} is the network's own address, not one a device can have"; return; fi
  ! ping -c 1 -W 1 "${1%/*}" >/dev/null 2>&1 || echo "Something already answers at ${1%/*}"
}
v_gw() {
  is_ip "$1" || { echo "That is not an IP address"; return; }
  [ "$1" != "${IP%/*}" ] || { echo "The router can't have the gateway's own address"; return; }
  local size=$((1 << (32 - 10#${IP#*/})))
  [ $(($(num "$1") / size)) = $(($(num "${IP%/*}") / size)) ] || echo "The router must be on the same network as $IP"
}
has_tun() { [ -c /dev/net/tun ]; }
bridge_names() { # leaves out the ones Proxmox's firewall, Docker and libvirt make for themselves
  local b
  for b in /sys/class/net/*/bridge; do
    b=${b%/bridge}; b=${b##*/}
    [[ "$b" =~ ^(\*|fwbr.*|docker.*|virbr.*|br-.*)$ ]] || echo "$b"
  done
}
storages() { pvesm status --content "$1" 2>/dev/null | awk 'NR>1 && $3=="active" {printf "%s\n%s, %.0f GB free\n", $1, $2, $6/1048576}'; }
prefer() { local want=$1 i; shift; for ((i=1; i<=$#; i+=2)); do [ "${!i}" != "$want" ] || { echo "$want"; return; }; done; echo "${1:-}"; }
template() { pveam list "$TEMPLATE_STORAGE" | awk '$1 ~ /debian-13-standard/{print $1}' | sort -V | tail -n 1; }

on_host() {
  local a T F i list
  command -v pct >/dev/null || die "this looks like a Proxmox host, but it has no pct command"
  case "${1:-}" in
    --update) CT=${2:-}; [[ "$CT" =~ ^[1-9][0-9]+$ ]] || die "on a Proxmox host, --update needs the container's number"; update_gateway; return;;
    --check) die "--check is for use inside a container";;
    "") ;;
    *) die "unknown option $1";;
  esac
  has_tun || die "this host has no /dev/net/tun, which OpenVPN needs"
  [ "${YES:-}" != 1 ] || : "${MODE=default}"
  pick MODE "This is a Proxmox host. A new container will be created for the gateway." default \
    default "Ask only for the IP address and passwords" advanced "Also ask for the ID, name, bridge, VLAN and storage"
  local bridges=() disks=() templates=() b
  for b in $(bridge_names); do bridges+=("$b" "Network bridge"); done
  list=$(storages rootdir); [ -z "$list" ] || mapfile -t disks <<<"$list"
  list=$(storages vztmpl); [ -z "$list" ] || mapfile -t templates <<<"$list"
  [ ${#bridges[@]} -gt 0 ] || die "this host has no network bridge"
  [ ${#disks[@]} -gt 0 ] || die "no storage on this host can hold container disks"
  [ ${#templates[@]} -gt 0 ] || die "no storage on this host can hold container templates"
  local id bridge disk tpl
  id=$(pvesh get /cluster/nextid | tr -d '"'); bridge=$(prefer vmbr0 "${bridges[@]}")
  disk=$(prefer local-lvm "${disks[@]}"); tpl=$(prefer local "${templates[@]}")
  if [ "$MODE" = default ]; then
    : "${CTID=$id}" "${NAME=vpn-gateway}" "${BRIDGE=$bridge}" "${VLAN=}" "${STORAGE=$disk}" "${TEMPLATE_STORAGE=$tpl}"
  fi
  ask CTID "Container ID" "$id" v_id
  ask NAME "Hostname" vpn-gateway v_name
  pick BRIDGE "Network bridge" "$bridge" "${bridges[@]}"
  ask VLAN "VLAN tag (blank for none)" "" v_vlan
  pick STORAGE "Storage for the container's disk" "$disk" "${disks[@]}"
  pick TEMPLATE_STORAGE "Storage for the Debian template" "$tpl" "${templates[@]}"
  ask IP "Fixed IP for the gateway with its prefix, for example 192.168.1.60/24" "" v_ip
  ask GW "Your router's IP" "$(ip -4 route show default | awk '{print $3; exit}')" v_gw
  ask_root_password
  ask_web_password

  echo; echo "Container $CTID ($NAME): unprivileged Debian 13, 2 cores, 512 MB memory, 4 GB disk on $STORAGE"
  echo "Network: $IP on $BRIDGE${VLAN:+, VLAN $VLAN}, router $GW"
  echo "This host's own settings are not changed. A Debian 13 template is downloaded to $TEMPLATE_STORAGE if it has none."
  confirm "Create it?"

  # Use a Debian 13 template that is already there. Otherwise download one.
  T=$(template)
  if [ -z "$T" ]; then
    step "Downloading a Debian 13 template"
    pveam update >/dev/null || true
    F=$(pveam available --section system | awk '/debian-13-standard/{print $2}' | sort -V | tail -n 1)
    [ -n "$F" ] || die "no Debian 13 template available"
    pveam download "$TEMPLATE_STORAGE" "$F" >/dev/null
    T=$(template); [ -n "$T" ] || die "the template did not download"
  fi
  step "Creating container $CTID"
  pct create "$CTID" "$T" --hostname "$NAME" --unprivileged 1 --features nesting=1 \
    --cores 2 --memory 512 --swap 256 --rootfs "$STORAGE:4" --onboot 1 --startup order=2,up=15 --tags vpn \
    --dev0 /dev/net/tun,mode=0666 --net0 "name=eth0,bridge=$BRIDGE,ip=$IP,gw=$GW${VLAN:+,tag=$VLAN}" >/dev/null
  CREATED=$CTID CT=$CTID
  pct start "$CTID"
  ok "Created container $CTID"
  step "Waiting for its network"
  for i in $(seq 30); do
    ! run getent hosts deb.debian.org >/dev/null 2>&1 || break
    [ "$i" != 30 ] || die "container $CTID has no internet. Check the IP, VLAN and router"
    sleep 2
  done
  step "Installing. This takes a few minutes"
  put_app
  run bash /opt/vpngw/setup.sh
  ok "Installed"
  wireguard_works || warn "This host's kernel did not provide WireGuard to the container, so WireGuard VPNs will not connect. OpenVPN is not affected"
  set_root_password
  set_web_password
  check_running
  CREATED=""
  ready "${IP%/*}"
}

# ---- in a container
# The System page repeats most of these while the gateway runs. Keep the advice the same as in app/checks.js.
HOST_FIX="On the Proxmox host, with this container's number in place of CTID"
BAD=0 WARN=0
good() { ok "$1: $2"; }
problem() { # bad|warn, name, what is wrong, how to fix it (lines)
  if [ "$1" = bad ]; then BAD=$((BAD+1)); bad "$2: $3"; else WARN=$((WARN+1)); warn "$2: $3"; fi
  shift 3; local l; for l in "$@"; do echo "     $l"; done
}
tun_state() { # prints: ok, missing or denied
  [ -c /dev/net/tun ] || { echo missing; return; }
  { : <>/dev/net/tun; } 2>/dev/null || { echo denied; return; }
  # OpenVPN runs as its own user. The gateway can open the device to it only if this container's root owns the device.
  if [ $((8#$(stat -c %a /dev/net/tun) & 6)) = 6 ] || [ "$(stat -c %u /dev/net/tun)" = 0 ]; then echo ok; else echo denied; fi
}
own_network_works() { # can a service get a network of its own? systemd carries on without one when it can't, so compare
  local theirs
  theirs=$(systemd-run -q --pipe --wait -p PrivateNetwork=yes -p PrivateTmp=yes -p ProtectSystem=strict readlink /proc/self/ns/net 2>/dev/null </dev/null) || return 1
  [ -n "$theirs" ] && [ "$theirs" != "$(readlink /proc/self/ns/net)" ]
}
check_container() { # new|installed
  local os id ver addr busy free mem
  echo; echo "Checking this container"
  # shellcheck disable=SC1090
  { read -r id; read -r ver; read -r os; } < <(. "$OS_RELEASE"; printf '%s\n' "${ID:-}" "${VERSION_ID:-}" "${PRETTY_NAME:-Linux}")
  if [ "$id" = debian ] && [[ "${ver%%.*}" =~ ^[0-9]+$ ]] && [ "${ver%%.*}" -ge 13 ]; then good System "$os"
  else problem bad System "$os. The gateway needs Debian 13" "On the Proxmox host's web page: create a container from a Debian 13 template"; fi

  if [ -d /run/systemd/system ]; then good systemd "running"
  else problem bad systemd "not running. The gateway's services need it"; fi

  if grep -qE '^\s*0\s+0\s' /proc/self/uid_map; then
    problem warn Privileges "this container is privileged, so a break-in here could reach the Proxmox host" "An unprivileged container is safer. That can only be chosen when a container is created"
  else good Privileges "unprivileged"; fi

  addr=$(ip -4 -o addr show dev eth0 scope global 2>/dev/null || true)
  if [ -z "$addr" ]; then problem bad Network "there is no network port called eth0 with an IPv4 address" "On the Proxmox host's web page: this container > Network"
  elif [[ "$addr" == *" dynamic "* ]]; then problem warn Network "the address comes from DHCP. Devices need the gateway to stay at one address" "On the Proxmox host's web page: this container > Network > eth0, set IPv4 to Static"
  else good Network "fixed address $(awk '{print $4; exit}' <<<"$addr")"; fi

  local tun wg="" ovpn_only="OpenVPN VPNs can't connect. WireGuard is not affected" wg_only="WireGuard VPNs can't connect. OpenVPN is not affected" how=warn
  tun=$(tun_state); ! wireguard_works || wg=1
  if [ "$tun" != ok ] && [ -z "$wg" ]; then how=bad ovpn_only="Neither kind of VPN can connect" wg_only=$ovpn_only; fi
  if [ "$tun" = ok ]; then good /dev/net/tun "available"
  else
    if [ "$tun" = missing ]; then tun="missing"; else tun="there, but may not be used"; fi
    problem "$how" /dev/net/tun "$tun. $ovpn_only" "$HOST_FIX:" "  pct set CTID --dev0 /dev/net/tun,mode=0666" "  pct reboot CTID"
  fi
  if [ -n "$wg" ]; then good WireGuard "available in the kernel"
  else problem "$how" WireGuard "the host's kernel did not provide it. $wg_only" "On the Proxmox host. This only looks, and changes nothing:" "  modinfo wireguard"; fi

  if [ -d /run/systemd/system ]; then
    if own_network_works; then good Nesting "services can have a separate network"
    else problem bad Nesting "services can't have a separate network, which the leak tests need" "$HOST_FIX:" "  pct set CTID --features nesting=1" "  pct reboot CTID"; fi
  fi

  if [ -w /proc/sys/net/ipv4/ip_forward ]; then good Forwarding "can be switched on"
  else problem bad Forwarding "this container may not change its network settings, so devices can't use it as their gateway"; fi

  [ "$1" = new ] || return 0
  busy=$(ss -Hltnp 2>/dev/null | awk '{n=split($4,a,":"); p=a[n]; if (p==80||p==443||p==1080) {w=$NF; if (w !~ /users:/) w=""; sub(/^users:\(\("/,"",w); sub(/".*/,"",w); print p (w ? " (" w ")" : "")}}' | sort -u | paste -sd, | sed 's/,/, /g')
  if [ -z "$busy" ]; then good Ports "80, 443 and 1080 are free"
  else problem bad Ports "already in use: $busy" "The gateway needs 80, 443 and 1080. Use a container that does nothing else"; fi

  mem=$(awk '/^MemTotal/{print int($2/1024)}' /proc/meminfo); free=$(df -Pm / | awk 'NR==2{print $4}')
  if [ "$mem" -lt 400 ]; then problem warn Memory "$mem MB. 512 MB is recommended" "$HOST_FIX:" "  pct set CTID --memory 512"; else good Memory "$mem MB"; fi
  if [ "$free" -lt 1200 ]; then problem bad Disk "$free MB free. The gateway needs about 1.2 GB" "$HOST_FIX:" "  pct resize CTID rootfs +2G"; else good Disk "$free MB free"; fi

  if timeout 15 getent hosts deb.debian.org >/dev/null; then good Internet "working"
  else problem bad Internet "names can't be looked up. Check the container's IP, VLAN, router and DNS server"; fi
}

in_container() {
  local installed=new root="" addr
  [ ! -f /etc/vpngw/config.json ] || installed=installed
  case "${1:-}" in
    --check) ;;
    --update) [ $# = 1 ] || die "inside the container, --update needs no number"; [ "$installed" = installed ] || die "this container is not a VPN gateway";;
    "") ;;
    *) die "unknown option $1";;
  esac
  check_container "$installed"
  echo
  if [ "${1:-}" = --check ]; then
    [ "$BAD" = 0 ] || die "problems to fix: $BAD"
    if [ "$WARN" = 0 ]; then echo "Everything needed is set up."; else echo "The gateway can run here. Things to know about: $WARN"; fi
    return
  fi
  # An update must not be held up by something the gateway already lives with.
  if [ "$installed" = installed ]; then echo "The gateway is already installed here. Updating it and keeping its settings."; update_gateway; return; fi
  [ "$BAD" = 0 ] || die "fix the problems marked ✗ and run this again. Nothing was changed"
  [ "$WARN" = 0 ] || echo "The points marked ! don't stop the installation."
  echo "The gateway takes over this container: its firewall blocks everything else, and root can sign in over SSH with a password."
  echo "Use a container that does nothing else."
  confirm "Install it here?"
  passwd -S root | grep '^root P' >/dev/null || root=1
  [ -z "$root" ] || ask_root_password
  ask_web_password
  step "Installing. This takes a few minutes"
  STARTED=1
  put_app
  bash /opt/vpngw/setup.sh
  ok "Installed"
  [ -z "$root" ] || set_root_password
  set_web_password
  check_running
  addr=$(ip -4 -o addr show dev eth0 scope global | awk '{sub("/.*","",$4); print $4; exit}')
  ready "$addr"
}

main() {
  local place args=()
  while [ $# -gt 0 ]; do
    case "$1" in
      --branch=*) BRANCH=${1#*=}; valid_branch "$BRANCH" || die "\"$BRANCH\" is not a branch name";;
      --branch) die "write it as --branch=dev";;
      *) args+=("$1");;
    esac
    shift
  done
  [ -z "$BRANCH" ] || [ -z "${REF:-}" ] || die "use either --branch or REF"
  set -- ${args[@]+"${args[@]}"}
  place=$(where_am_i)
  [ "$(id -u)" = 0 ] || die "run this as root"
  trap finish EXIT
  export LC_ALL=C.UTF-8
  case "$place" in
    host) [ "${1:-}" != --update ] || ! [[ "${2:-}" =~ ^[1-9][0-9]+$ ]] || CT=$2; get_files "$@"; on_host "$@";;
    lxc) get_files "$@"; in_container "$@";;
    *docker*|*podman*) die "this is $place. In Docker, use compose.yaml instead. See README.md";;
    *) die "this is $place. The gateway installs on a Proxmox host, or in an LXC container on one. For other machines there are packages, see https://github.com/Cerothen/CMDvpn#install";;
  esac
}
# The whole file is read before anything runs, so a download that is cut off does nothing. Tests load it without running it.
# With bash -c, the first option lands in $0 unless something is put before it.
if [ "${BASH_SOURCE[0]:-$0}" = "$0" ]; then case "$0" in --*) set -- "$0" "$@";; esac; main "$@" </dev/null; exit; fi
