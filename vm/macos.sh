#!/usr/bin/env bash
# Installs CMDvpn on a Mac, as a small virtual machine in QEMU that starts together with the Mac. In Terminal, as your own user:
#   curl -fsSLO https://raw.githubusercontent.com/Cerothen/CMDvpn/main/vm/macos.sh && bash macos.sh
# Needs macOS 13 or newer, Homebrew (https://brew.sh), and a cable to your home network. Wi-Fi works with some routers only.
#
#   bash macos.sh --remove   stops it and deletes it, with its settings
# Any question can be answered beforehand with a variable: IP=192.168.1.60/24 ROUTER=192.168.1.1 WEB_PASSWORD=... ROOT_PASSWORD=...
# PORT=en0 (the Mac's network port), VERSION=v2026.12.27.1430 (default: the newest), DISK=... (a cmdvpn-vm-*.qcow2 you already have) YES=1
set -euo pipefail
DIR=/opt/cmdvpn JOB=io.github.cerothen.cmdvpn; PLIST=/Library/LaunchDaemons/$JOB.plist
die() { echo "Error: $*" >&2; exit 1; }
sure() { local v; [ -n "${YES:-}" ] || { read -rp "$1 [y/N]: " v; [[ "$v" = [yY]* ]]; }; }
[ "$(uname -s)" = Darwin ] || die "this is for a Mac"
[ "$(id -u)" != 0 ] || die "run this as your own user. It asks for your password when it needs it"
if [ "${1:-}" = --remove ]; then
  sure "Delete the gateway and its settings?" || exit 1
  sudo launchctl bootout "system/$JOB" 2>/dev/null || true; sudo rm -f "$PLIST"; sudo rm -rf /opt/cmdvpn; echo "Removed."; exit 0
fi
[ -z "${1:-}" ] || { sed -n '2,/^set /s/^# \{0,1\}//p' "$0"; exit 2; }
[ ! -e "$PLIST" ] || die "it is already installed. It updates itself, from its web page"

ask() { # VARIABLE QUESTION PATTERN HINT [secret]
  local v=${!1:-} given=${!1:-} again
  while ! [[ "$v" =~ $3 ]]; do
    [ -z "$given" ] || die "$1: $4"; if [ -n "$v" ]; then echo "$4."; fi
    if [ -n "${5:-}" ]; then read -rsp "$2: " v; echo; read -rsp "Type it again: " again; echo; if [ "$v" != "$again" ]; then echo "They did not match."; v=""; fi
    else read -rp "$2: " v; fi
  done
  printf -v "$1" %s "$v"
}
n='[0-9]{1,3}'
ask IP "Address for the gateway, such as 192.168.1.60/24. Outside your router's DHCP range" "^$n\.$n\.$n\.$n/[0-9]{1,2}\$" "Write it like 192.168.1.60/24"
ask ROUTER "Your router's address, such as 192.168.1.1" "^$n\.$n\.$n\.$n\$" "Write it like 192.168.1.1"
ask WEB_PASSWORD "Password for the web page" '^.{10,}$' "Use at least 10 characters" secret
[ -z "${ROOT_PASSWORD:-}" ] || ask ROOT_PASSWORD "Password for root" '^.{10,}$' "Use at least 10 characters" secret
PORT=${PORT:-$(route -n get default 2>/dev/null | awk '/interface:/{print $2}')}; [ -n "$PORT" ] || die "this Mac has no network. Connect it first"
if grep -qw "$PORT" <<<"$(networksetup -listallhardwareports 2>/dev/null | grep -A1 'Wi-Fi')"; then echo "This Mac uses Wi-Fi ($PORT). Many routers don't let a virtual machine through there, so a cable is better."; sure "Go on?" || exit 1; fi

command -v brew >/dev/null || die "Homebrew is missing. Get it at https://brew.sh"
command -v qemu-img >/dev/null || { echo "Installing QEMU"; if [ "$(uname -m)" != arm64 ]; then echo "Homebrew may have to build it first on an Intel Mac, which can take an hour or more."; fi; brew install --quiet qemu; }
case "$(uname -m)" in arm64) arch=arm64 qemu=qemu-system-aarch64 code=edk2-aarch64-code.fd vars=edk2-arm-vars.fd ;; *) arch=amd64 qemu=qemu-system-x86_64 code=edk2-x86_64-code.fd vars=edk2-i386-vars.fd ;; esac
bin=$(command -v $qemu); share=$(brew --prefix qemu)/share/qemu; file=cmdvpn-vm-$arch.qcow2
[ -f "$share/$code" ] || die "QEMU's UEFI is missing: $share/$code"

T=$(mktemp -d); trap 'rm -rf "${T:?}"' EXIT
if [ -z "${DISK:-}" ]; then
  from=https://github.com/Cerothen/CMDvpn/releases/; if [ -n "${VERSION:-}" ]; then from+=download/$VERSION; else from+=latest/download; fi
  echo "Downloading the virtual machine"; DISK=$T/$file
  curl -fL --progress-bar -o "$DISK" "$from/$file"; curl -fsSL -o "$T/sums" "$from/SHA256SUMS"
  (cd "$T" && grep "  $file\$" sums | shasum -a 256 -c -) >/dev/null || die "the download does not match its checksum"
fi
# The first start reads the answers from this small disc, which is deleted once the web page is up.
mkdir "$T/answers"; printf 'IP=%s\nROUTER=%s\nWEB_PASSWORD=%s\n' "$IP" "$ROUTER" "$WEB_PASSWORD" > "$T/answers/cmdvpn.txt"
[ -z "${ROOT_PASSWORD:-}" ] || printf 'ROOT_PASSWORD=%s\n' "$ROOT_PASSWORD" >> "$T/answers/cmdvpn.txt"
hdiutil makehybrid -quiet -iso -joliet -default-volume-name CMDVPN -o "$T/answers.iso" "$T/answers"

echo "Installing it in $DIR. This needs your Mac's password, because only root may put a virtual machine on the home network."
sudo mkdir -p "$DIR"; sudo chown root:wheel "$DIR"; sudo chmod 700 "$DIR"
sudo cp "$DISK" "$DIR/disk.qcow2"; sudo cp "$share/$vars" "$DIR/uefi-vars.fd"; sudo cp "$T/answers.iso" "$DIR/answers.iso"; sudo chmod 600 "$DIR"/*
if [ $arch = arm64 ]; then machine=virt; else machine=q35; fi
mac=$(printf '52:54:00:%02x:%02x:%02x' $((RANDOM % 256)) $((RANDOM % 256)) $((RANDOM % 256)))
sudo tee "$DIR/run.sh" >/dev/null <<R
#!/bin/bash
cd $DIR || exit 1
first=(); if [ -f answers.iso ]; then first=(-drive file=answers.iso,format=raw,if=virtio,readonly=on); fi
exec $bin -machine $machine -accel ${ACCEL:-hvf} -cpu ${CPU:-host} -smp 2 -m 1024 -display none -serial file:console.log \\
  -drive if=pflash,format=raw,readonly=on,file=$share/$code -drive if=pflash,format=raw,file=uefi-vars.fd \\
  -drive file=disk.qcow2,if=virtio "\${first[@]}" -netdev ${NETDEV:-vmnet-bridged,id=lan,ifname=$PORT} -device virtio-net-pci,netdev=lan,mac=$mac
R
sudo tee "$PLIST" >/dev/null <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$JOB</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$DIR/run.sh</string></array>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>10</integer>
  <key>StandardErrorPath</key><string>$DIR/error.log</string>
</dict></plist>
P
sudo chmod 644 "$PLIST"; sudo launchctl bootstrap system "$PLIST"
echo "Started. Waiting for the gateway"
for ((i = 0; i < ${WAIT:-240}; i += 3)); do
  if curl -fsk -m 2 -o /dev/null "https://${CHECK:-${IP%/*}}/"; then
    sudo rm -f "$DIR/answers.iso"
    echo "The gateway is ready. Open https://${IP%/*} and add your VPNs. The browser warns once, because the gateway made its own certificate."
    echo "It starts together with this Mac. A Mac that sleeps takes the gateway with it: System Settings > Energy."; exit 0
  fi; sleep 3
done
echo "The web page did not answer. What went wrong may be in $DIR/error.log and $DIR/console.log: sudo tail $DIR/error.log $DIR/console.log" >&2
echo "The passwords you gave are still in $DIR/answers.iso until it works. To start again: bash macos.sh --remove" >&2; exit 1
