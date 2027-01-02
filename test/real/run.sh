#!/usr/bin/env bash
# Tests real gateways with real firewalls and tunnels, against a made-up internet. Needs Linux with Docker, root and WireGuard in the kernel.
# Usage: bash test/real/run.sh [SCENARIO...]     without names, all of them a few side by side (JOBS=3, or as many as there are processors)
#        PART=1/2 bash test/real/run.sh          only the first half of them, for two machines that share the work
#        PACKAGE=deb bash test/real/run.sh       installs that package on its own distribution instead: deb, rpm, arch or apk
# A scenario that passes takes one line. One that fails shows everything it knows, and is tried once more when the others are done: by itself, and with a
# lot more time. If it passes then, the machine was too slow, and the run is fine, with a warning. A leak fails the run at once, whatever a second try would
# say. TRIES=1 tries nothing again, and SHOW=1 shows everything of what passed too.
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
  if [ "$1" = docker ]; then compose up -d; else docker run -d --privileged --cgroupns=private --network none --restart=always --tmpfs /run --tmpfs /tmp --label run=$id --label scenario=$id-$1 -e GATEWAY="$1" $gimage; fi
}
# A finished gateway goes at once, so that it takes nothing from the others.
remove() { if [ "$1" = docker ]; then compose down -v; else docker rm -f $(docker ps -aqf "label=scenario=$id-$1"); fi >/dev/null 2>&1 || true; }
# Runs SCENARIO for the nth time, and leaves its log and its exit code: 0 passed, 3 leaked, anything else failed.
try() {
  local s=$1 log=$logs/$1.$2 code=0
  { gateway "$s" && docker run --rm --privileged --pid=host --network none --tmpfs /tmp --label run=$id -e PATIENCE="$2" -e SHOW="${SHOW:-}" $image node /ci/world.js "$s"; } >"$log" 2>&1 || code=$?
  if [ $code != 0 ]; then {
    last=$(tail -n 1 "$log"); echo '::group::The gateway container'
    if [ "$s" = docker ]; then compose ps -a; compose logs -n 200; docker inspect -f '{{json .State}} {{.RestartCount}}' $(compose ps -aq); else docker inspect -f '{{json .State}} {{.RestartCount}}' $(docker ps -aqf "label=scenario=$id-$s"); fi
    echo '::endgroup::'; [[ "$last" =~ ^(FAILED|LEAK): ]] || last="FAILED: $s, it ended with code $code: $last"; echo "$last"
  } >>"$log" 2>&1 || true; fi
  remove "$s"; echo $code >"$log.code"; if [ $code = 0 ]; then echo "✔ $(tail -n 1 "$log")"; else echo "✖ $(tail -n 1 "$log")"; fi
}
code() { cat "$logs/$1.$2.code" 2>/dev/null || echo 1; }
show() { echo; echo "======== $1, try $2: everything about it"; cat "$logs/$1.$2"; echo "======== the end of $1, try $2"; echo; }
# One line on top of the run's page on GitHub, with the first thing that went wrong
note() { echo "::$1 title=$2::$(sed -n '/^---- What went wrong/,$p' "$logs/$3" | sed -n 2p | cut -c1-300 | grep . || tail -n 1 "$logs/$3")"; }

for s in "${run[@]}"; do while [ "$(jobs -pr | wc -l)" -ge "${JOBS:-$(nproc)}" ]; do sleep 1; done; try "$s" 1 & done; wait
fail=0 again=() result=()
for s in "${run[@]}"; do case $(code "$s" 1) in
  0) result+=("✔ $(tail -n 1 "$logs/$s.1")"); if [ -n "${SHOW:-}" ]; then show "$s" 1; else sed -n '/^---- Slow/,$p' "$logs/$s.1" | sed '1d;$d' | sed "s/^/  $s was slow: /"; fi ;;
  3) fail=1; result+=("✖ $(tail -n 1 "$logs/$s.1")"); show "$s" 1; note error "$s leaked" "$s.1" ;;
  *) again+=("$s"); show "$s" 1 ;;
esac; done
if [ ${#again[@]} -gt 3 ] && [ $((${#again[@]} * 2)) -gt ${#run[@]} ]; then echo "${#again[@]} of ${#run[@]} failed, so it isn't the machine, and nothing is tried again"; TRIES=1; fi
for s in "${again[@]}"; do
  if [ "${TRIES:-2}" = 1 ]; then fail=1; result+=("✖ $(tail -n 1 "$logs/$s.1")"); note error "$s failed" "$s.1"; continue; fi
  echo "… $s again, by itself and with more time"; try "$s" 2
  if [ "$(code "$s" 2)" = 0 ]; then result+=("✔ $(tail -n 1 "$logs/$s.2"), on its second try"); note warning "$s only passed on its second try" "$s.1"
  else fail=1; result+=("✖ $(tail -n 1 "$logs/$s.2"), on its second try too"); show "$s" 2; note error "$s failed twice" "$s.2"; fi
done
echo; printf '%s\n' "${result[@]}"; if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then printf -- '- %s\n' "${result[@]}" >>"$GITHUB_STEP_SUMMARY"; fi
rm -rf "$logs"; exit $fail
