#!/bin/sh
# Turns a distribution's Docker image into an ordinary machine with the package installed, and makes it trust the made-up internet.
set -eux
cd /tmp/current
case $1 in
  deb) export DEBIAN_FRONTEND=noninteractive; apt-get update -qq; apt-get install -y -qq --no-install-recommends systemd systemd-sysv dbus ./cmdvpn.deb; ca=/usr/local/share/ca-certificates/ci.crt; update=update-ca-certificates ;;
  rpm) dnf install -y -q systemd procps-ng ./cmdvpn.rpm; ca=/etc/pki/ca-trust/source/anchors/ci.crt; update=update-ca-trust ;;
  arch) pacman -Syu --noconfirm; pacman -U --noconfirm ./cmdvpn.pkg.tar.zst; ca=/etc/ca-certificates/trust-source/anchors/ci.crt; update=update-ca-trust ;;
  apk) apk add -q openrc busybox-openrc busybox-extras-openrc --allow-untrusted ./cmdvpn.apk; ca=/usr/local/share/ca-certificates/ci.crt; update=update-ca-certificates ;;
esac
mkdir -p "$(dirname $ca)"; cp /ci/pki/ca.crt $ca; $update
[ ! -e /opt/vpngw/lockdown.sh ] # installing the package must not have done anything yet
# The network service of a machine with a fixed address, on a port that isn't called eth0.
printf '%s\n' 'until [ -e /sys/class/net/enp5s0 ]; do sleep .02; done' 'ip link set lo up; ip addr add 192.168.50.60/24 dev enp5s0; ip link set enp5s0 up; ip route add default via 192.168.50.1' > /ci/lan.sh
if [ $1 = apk ]; then
  printf '%s\n' '#!/sbin/openrc-run' 'depend() { provide net; }' 'start() { sh /ci/lan.sh; }' > /etc/init.d/lan; chmod 755 /etc/init.d/lan
  mkdir -p /run/openrc; rc-update add lan default; rc-update add syslog boot
  sed -i 's/^tty/#&/' /etc/inittab; echo 'rc_provide="loopback"' >> /etc/rc.conf
  for s in cmdvpn cmdvpn-updater; do echo 'export NODE_EXTRA_CA_CERTS=/ci/pki/ca.crt VPNGW_VPN_WAIT=40' > /etc/conf.d/$s; done
else
  printf '%s\n' '[Unit]' 'Wants=network-pre.target' 'After=network-pre.target' 'Before=network.target' '[Service]' 'Type=oneshot' 'RemainAfterExit=yes' 'ExecStart=/bin/sh /ci/lan.sh' '[Install]' 'WantedBy=multi-user.target' > /etc/systemd/system/lan.service
  systemctl enable lan.service
  for u in net web test updater; do mkdir -p /etc/systemd/system/vpngw-$u.service.d; printf '[Service]\nEnvironment=NODE_EXTRA_CA_CERTS=/ci/pki/ca.crt VPNGW_VPN_WAIT=40\n' > /etc/systemd/system/vpngw-$u.service.d/ci.conf; done
fi
rm -rf /tmp/current /tmp/package.sh
