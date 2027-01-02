#!/usr/bin/env bash
# Starts the virtual machine's disk in QEMU as a new installation would, then restarts it. Usage: bash vm/test.sh dist/cmdvpn-vm-amd64.qcow2
# Needs qemu-system and its UEFI (ovmf or qemu-efi-aarch64), mtools, curl and jq. Fast with /dev/kvm, slow without.
set -euo pipefail
disk=$(realpath "$1") p=real-test-password T=$(mktemp -d); cd "$T"
case "$disk" in
  *arm64*) qemu=(qemu-system-aarch64 -machine virt) uefi=/usr/share/AAVMF/AAVMF_CODE.fd vars=/usr/share/AAVMF/AAVMF_VARS.fd ;;
  *) qemu=(qemu-system-x86_64 -machine q35) uefi=/usr/share/OVMF/OVMF_CODE_4M.fd vars=/usr/share/OVMF/OVMF_VARS_4M.fd ;;
esac
if [ -w /dev/kvm ]; then qemu+=(-accel kvm -cpu host); else qemu+=(-accel tcg,thread=multi -cpu max); fi
trap 'kill "$q" 2>/dev/null || true; rm -rf "${T:?}"' EXIT
qemu-img create -q -f qcow2 -b "$disk" -F qcow2 disk.qcow2; cp $vars vars.fd
printf 'IP=10.0.2.15/24\r\nROUTER=10.0.2.2\r\nWEB_PASSWORD=%s\r\n' $p > cmdvpn.txt # with Windows line endings
truncate -s 1M answers.img; mformat -i answers.img -v CMDVPN -t 2 -h 16 -s 63 ::; mcopy -i answers.img cmdvpn.txt ::
start() {
  "${qemu[@]}" -smp 2 -m 1024 -display none -serial file:serial.log -drive if=pflash,format=raw,readonly=on,file=$uefi -drive if=pflash,format=raw,file=vars.fd \
    -drive file=disk.qcow2,if=virtio "$@" -nic user,model=virtio,hostfwd=tcp:127.0.0.1:8443-:443 & q=$!
  local t=$SECONDS; while [ $((SECONDS - t)) -lt ${WAIT:-480} ]; do if curl -fsk -m 3 -o /dev/null https://127.0.0.1:8443/; then echo "✔ The page is up after $((SECONDS - t)) s"; return; fi; kill -0 $q; sleep 2; done
  echo "✖ The page never came up"; tail -c 30000 serial.log; exit 1
}
call() { curl -fsk -m 60 -b jar -c jar -H 'Content-Type: application/json' -d "${2:-{\}}" "https://127.0.0.1:8443/api/$1"; }
good() {
  for ((i = 0; i < 20; i++)); do call login "{\"password\":\"$p\"}" >/dev/null && break; sleep 2; done
  for ((i = 0; i < 20; i++)); do wrong=$(call system | jq -c '[.checks[]|select(.status!="ok")]'); [ "$wrong" != '[]' ] || break; sleep 3; done
  [ "$wrong" = '[]' ] || { echo "✖ System page: $wrong"; exit 1; }; echo "✔ $1: signed in, and the System page finds nothing wrong"
}
start -drive file=answers.img,format=raw,if=virtio; good "First start"
kill "$q"; wait "$q" 2>/dev/null || true # as when the power fails
start; good "After a power cut"
