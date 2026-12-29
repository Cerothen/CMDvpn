# The tools that turn a system into a disk, so building needs nothing but Docker.
ARG BASE=debian:trixie
FROM $BASE
RUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends fdisk e2fsprogs dosfstools mtools qemu-utils zip >/dev/null && rm -rf /var/lib/apt/lists/*
COPY disk.sh /disk.sh
CMD ["bash", "/disk.sh"]
