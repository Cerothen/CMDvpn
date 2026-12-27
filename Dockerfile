# The gateway as a Docker image. compose.yaml shows how to run it: it needs its own address on your network.
# To build it: docker build -t ghcr.io/cerothen/cmdvpn .
ARG BASE=debian:trixie-slim
FROM node:lts-trixie-slim AS node
FROM $BASE
COPY setup.sh /opt/vpngw/setup.sh
# The packages, users and commands come from setup.sh, so they are the same as in a Proxmox container.
RUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
  $(sed -n 's/^ *apt-get install .*--no-install-recommends \(.*\) >.*/\1/p' /opt/vpngw/setup.sh | sed 's/openssh-server\|unattended-upgrades\|xz-utils//g') util-linux >/dev/null && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY docker/start.sh /opt/vpngw/start.sh
RUN bash /opt/vpngw/start.sh build
COPY app /opt/vpngw/app
ARG VERSION=dev
RUN printf "module.exports = '%s';\n" "$VERSION" > /opt/vpngw/app/version.js && chmod -R go+rX,go-w /opt/vpngw
LABEL org.opencontainers.image.source=https://github.com/Cerothen/CMDvpn org.opencontainers.image.licenses=Apache-2.0
ENV VPNGW_DOCKER=1 VPNGW_SYSCTL=/run/sysctl
VOLUME ["/etc/vpngw", "/etc/vpngw-web", "/etc/vpngw-key"]
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s CMD curl -fs -o /dev/null http://127.0.0.1/health
CMD ["bash", "/opt/vpngw/start.sh"]
