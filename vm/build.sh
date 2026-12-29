#!/usr/bin/env bash
# Builds the virtual machine's disk for this kind of processor, for Windows and macOS (see vm/windows.ps1 and vm/macos.sh). It needs
# Docker, and UEFI in the virtual machine. dist/cmdvpn.deb has to be there already.
# Results, with ARCH amd64 or arm64: dist/cmdvpn-vm-ARCH.qcow2 (QEMU, UTM), .vhdx.zip (Hyper-V) and, for amd64, .vmdk (VirtualBox, VMware)
# Options (environment): OUT (default: dist), FORMATS (default: all), BASE (default: debian:trixie), KERNEL (its kernel package)
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=$(realpath "${OUT:-dist}") ARCH=$(uname -m | sed 's/x86_64/amd64/; s/aarch64/arm64/') BASE=${BASE:-debian:trixie}
FORMATS=${FORMATS:-qcow2 vhdx $([ "$ARCH" = arm64 ] || echo vmdk)}
docker build -q -t cmdvpn-vm --build-arg BASE="$BASE" --build-arg KERNEL="${KERNEL:-linux-image-$ARCH}" -f vm/Dockerfile . >/dev/null
docker build -q -t cmdvpn-vm-tools --build-arg BASE="$BASE" -f vm/tools.Dockerfile vm >/dev/null
c=$(docker create cmdvpn-vm); trap 'docker rm -f "$c" >/dev/null' EXIT
docker export "$c" | docker run --rm -i -v "$OUT:/out" -e ARCH="$ARCH" -e FORMATS="$FORMATS" cmdvpn-vm-tools
