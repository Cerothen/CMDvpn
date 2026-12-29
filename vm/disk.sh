#!/usr/bin/env bash
# Runs in vm/tools.Dockerfile: reads the system as a tar file and writes the disks. No loop devices or mounts, so it needs no special rights.
set -euo pipefail
name=cmdvpn-vm-${ARCH:?}
mkdir -p /work/root /work/esp; cd /work
tar -xpf - -C root --numeric-owner --exclude=.dockerenv
v=$(basename "$(find root/lib/modules/ root/usr/lib/modules/ -mindepth 1 -maxdepth 1 2>/dev/null | sort -V | tail -n1)")
case $ARCH in amd64) boot=x64 ;; arm64) boot=aa64 ;; esac
# The layout that systemd's kernel-install uses, so Debian's kernel updates continue it.
mkdir -p esp/EFI/BOOT esp/EFI/systemd esp/loader/entries "esp/cmdvpn/$v"
cp "root/usr/lib/systemd/boot/efi/systemd-boot$boot.efi" "esp/EFI/BOOT/BOOT${boot^^}.EFI"; cp "root/usr/lib/systemd/boot/efi/systemd-boot$boot.efi" esp/EFI/systemd/
printf 'timeout 0\n' > esp/loader/loader.conf; printf 'type1\n' > esp/loader/entries.srel
cp "root/boot/vmlinuz-$v" "esp/cmdvpn/$v/linux"; cp "root/boot/initrd.img-$v" "esp/cmdvpn/$v/initrd.img-$v"
printf 'title CMDvpn\nversion %s\nsort-key debian\noptions %s\nlinux /cmdvpn/%s/linux\ninitrd /cmdvpn/%s/initrd.img-%s\n' "$v" "$(cat root/etc/kernel/cmdline)" "$v" "$v" "$v" > "esp/loader/entries/cmdvpn-$v.conf"
echo cmdvpn > root/etc/hostname; printf '127.0.0.1 localhost\n127.0.1.1 cmdvpn\n' > root/etc/hosts; mkdir -p root/boot/efi

# 512 MB to boot from, with room for a few kernels, and the rest for the system.
esp=512 total=6144
truncate -s ${esp}M esp.img; mkfs.vfat -F 32 -n BOOT esp.img >/dev/null; mcopy -s -i esp.img esp/* ::
truncate -s $((total - esp - 2))M root.img; mkfs.ext4 -q -L cmdvpn -d root root.img
truncate -s ${total}M disk.img
sfdisk -q disk.img <<P
label: gpt
start=1MiB, size=${esp}MiB, type=C12A7328-F81F-11D2-BA4B-00A0C93EC93B, name=boot
start=$((esp + 1))MiB, type=0FC63DAF-8483-4772-8E79-3D69D8477DE4, name=cmdvpn
P
dd if=esp.img of=disk.img bs=1M seek=1 conv=notrunc,sparse status=none; dd if=root.img of=disk.img bs=1M seek=$((esp + 1)) conv=notrunc,sparse status=none
for f in ${FORMATS:?}; do case $f in
  qcow2) qemu-img convert -O qcow2 -c -o compression_type=zstd disk.img "/out/$name.qcow2" ;;
  vmdk) qemu-img convert -O vmdk -o subformat=streamOptimized disk.img "/out/$name.vmdk" ;;
  vhdx) qemu-img convert -O vhdx -o subformat=dynamic disk.img "$name.vhdx"; zip -q - "$name.vhdx" > "/out/$name.vhdx.zip" ;;
esac; done
chmod 644 "/out/$name".*
