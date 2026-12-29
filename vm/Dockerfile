# The system inside the virtual machine: Debian 13 with CMDvpn's own package. vm/build.sh turns it into a disk.
ARG BASE=debian:trixie
FROM $BASE
ARG KERNEL=linux-image-amd64
ENV DEBIAN_FRONTEND=noninteractive
COPY dist/cmdvpn.deb /tmp/cmdvpn.deb
RUN mkdir -p /etc/kernel && echo 'root=LABEL=cmdvpn ro quiet net.ifnames=0 console=ttyS0 console=ttyAMA0 console=tty0' > /etc/kernel/cmdline && echo cmdvpn > /etc/kernel/entry-token \
  && apt-get update -qq && apt-get install -y -qq --no-install-recommends /tmp/cmdvpn.deb systemd systemd-sysv dbus udev systemd-boot systemd-boot-efi initramfs-tools $KERNEL \
     openssh-server unattended-upgrades iputils-ping less nano e2fsprogs dosfstools zstd >/dev/null \
  && rm -rf /tmp/cmdvpn.deb /var/lib/apt/lists/* /etc/ssh/ssh_host_* /etc/machine-id && : > /etc/machine-id && ls /boot
COPY vm/first-boot.sh /usr/local/sbin/cmdvpn-first-boot
COPY vm/first-boot.service /etc/systemd/system/cmdvpn-first-boot.service
# "appliance" makes setup.sh look after SSH and Debian's updates as well, as it does in a Proxmox container.
# The first start uses the screen, so nobody is asked to sign in there until it is done.
RUN chmod 755 /usr/local/sbin/cmdvpn-first-boot && touch /opt/vpngw/appliance \
  && printf 'LABEL=cmdvpn / ext4 defaults,noatime,errors=remount-ro 0 1\nLABEL=BOOT /boot/efi vfat umask=0077 0 2\n' > /etc/fstab \
  && printf 'tun\nwireguard\n' > /etc/modules-load.d/cmdvpn.conf \
  && mkdir -p /etc/systemd/system/getty@tty1.service.d && printf '[Unit]\nConditionPathExists=/etc/cmdvpn-ready\n' > /etc/systemd/system/getty@tty1.service.d/cmdvpn.conf \
  && systemctl enable -q systemd-networkd cmdvpn-first-boot && { systemctl disable -q ssh ssh.socket 2>/dev/null || true; } && passwd -l root >/dev/null
