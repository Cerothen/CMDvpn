# One image for both halves of the real tests: the gateway as setup.sh installs it, booted with systemd, and the made-up home
# network, VPN servers and internet around it. Built from the repository's folder by test/real/run.sh.
ARG BASE=debian:trixie
FROM node:lts-trixie-slim AS node
FROM $BASE
COPY setup.sh /tmp/setup.sh
# The packages are read from setup.sh, so the test always has what a real gateway has.
RUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends systemd systemd-sysv dbus \
  $(sed -n 's/^ *apt-get install .*--no-install-recommends \(.*\) >.*/\1/p' /tmp/setup.sh) >/dev/null && rm -rf /var/lib/apt/lists/* /usr/sbin/policy-rc.d
COPY --from=node /usr/local/bin/node /usr/local/bin/node
RUN eval "$(sed -n '/^# >>> apprise/,/^# <<< apprise/p' /tmp/setup.sh)"; apprise; [ -d /opt/vpngw-apprise ]
COPY test/real/certs.sh /ci/certs.sh
RUN bash /ci/certs.sh
# The network card appears at once, but as on Proxmox it's the container's own network service that gives it an address.
RUN printf '%s\n' '[Unit]' 'Wants=network-pre.target' 'After=network-pre.target' 'Before=network.target' '[Service]' 'Type=oneshot' 'RemainAfterExit=yes' 'ExecStart=/bin/bash /ci/lan.sh' '[Install]' 'WantedBy=multi-user.target' > /etc/systemd/system/lan.service && ln -s ../lan.service /etc/systemd/system/multi-user.target.wants/lan.service
COPY app /opt/vpngw/app
COPY setup.sh /opt/vpngw/setup.sh
COPY test/real /ci
COPY dist /ci/dist
RUN bash /ci/releases.sh
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
