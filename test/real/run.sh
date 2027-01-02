#!/usr/bin/env bash
# Tests real gateways with real firewalls and tunnels, against a made-up internet. Needs Linux with Docker, root and WireGuard in the kernel.
# Usage: bash test/real/run.sh [SCENARIO...]     without names, all of them a few side by side (JOBS=3, or as many as there are processors)
#        PART=1/2 bash test/real/run.sh          only the first half of them, for two machines that share the work
#        PACKAGE=deb bash test/real/run.sh       installs that package on its own distribution instead: deb, rpm, arch or apk
set -euo pipefail
cd "$(dirname "$0")/../.."
# The longest ones first. Too many at once starve each other, and then what they wait for comes too late.
all=(isolated auto devices groups pool together secure openvpn failover alerts providers spare restart docker dns wireguard speed ping update rules alarm) PACKAGE=${PACKAGE:-}
if [ -n "$PACKAGE" ]; then all=(package); fi
if [ -n "${PART:-}" ]; then some=(); for i in "${!all[@]}"; do if [ $((i % ${PART#*/} + 1)) = "${PART%/*}" ]; then some+=("${all[i]}"); fi; done; all=("${some[@]}"); fi
run=("${@:-${all[@]}}") image=cmdvpn-real-test logs=$(mktemp -d) id=$$
export GATEWAY_IP=192.168.50.60 ROUTER_IP=192.168.50.1 SUBNET=192.168.50.0/24 HOST_INTERFACE=none WEB_PASSWORD=real-test-password
compose() { docker compose -p "cmdvpn-real-$id" -f compose.yaml -f test/real/docker.yaml "$@"; }
OUT=dist VERSION=0000.00.00.0000 bash build.sh >/dev/null
bash test/real/releases.sh "$PACKAGE"
docker build -q -t $image -f test/real/Dockerfile ${BASE:+--build-arg BASE=$BASE} . >/dev/null
trap 'docker rm -f $(docker ps -aqf label=run=$id) >/dev/null 2>&1 || true; compose down -v >/dev/null 2>&1 || true' EXIT
if [[ " ${run[*]} " = *" docker "* ]]; then
  docker build -q -t cmdvpn-docker-test ${BASE:+--build-arg BASE=$BASE} . >/dev/null
  docker build -q -t cmdvpn-docker-test:ci -f test/real/docker.Dockerfile . >/dev/null
fi
gimage=$image
if [ -n "$PACKAGE" ]; then
  case $PACKAGE in deb) from=debian:trixie ;; rpm) from=fedora:latest ;; arch) from=archlinux:latest ;; apk) from=alpine:latest ;; esac
  gimage=$image-$PACKAGE; docker build --progress=plain -t $gimage -f test/real/package.Dockerfile --build-arg KIND=$PACKAGE --build-arg BASE=${PACKAGE_BASE:-$from} . >"$logs/build" 2>&1 || { tail -n 60 "$logs/build"; exit 1; }
fi
gateway() { # a Proxmox-like container with systemd, or the Docker version as compose.yaml runs it
  if [ "$1" = docker ]; then compose up -d; else docker run -d --privileged --cgroupns=private --network none --restart=always --tmpfs /run --tmpfs /tmp --label run=$id -e GATEWAY="$1" $gimage; fi
}
pids=() max=${JOBS:-$(nproc)}
for s in "${run[@]}"; do while [ "$(jobs -pr | wc -l)" -ge "$max" ]; do sleep 1; done; (
  gateway "$s" >"$logs/$s" 2>&1
  docker run --rm --privileged --pid=host --network none --tmpfs /tmp --label run=$id $image node /ci/world.js "$s" >>"$logs/$s" 2>&1 || { if [ "$s" = docker ]; then compose ps -a >>"$logs/$s" 2>&1; compose logs -n 60 >>"$logs/$s" 2>&1; docker inspect -f '{{json .State}} {{.RestartCount}}' $(compose ps -aq) >>"$logs/$s" 2>&1; echo "FAILED: docker" >>"$logs/$s"; fi; exit 1; }
) & pids+=($!); done
fail=0; for i in "${!pids[@]}"; do wait "${pids[$i]}" || fail=1; echo "::group::${run[$i]}: $(tail -1 "$logs/${run[$i]}")"; cat "$logs/${run[$i]}"; echo "::endgroup::"; done
for s in "${run[@]}"; do tail -1 "$logs/$s"; done
rm -rf "$logs"; exit $fail
