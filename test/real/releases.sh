#!/usr/bin/env bash
# Made-up releases for the update tests, in dist/: one that works, one whose controller won't start, and one that never reports a VPN.
# Their setup.sh skips the downloads, because the test has no real internet. Usage: releases.sh [PACKAGE], with that package in each too
set -euo pipefail
cd "$(dirname "$0")/../../dist"; rm -rf good broken mute current releases.json; mkdir good broken mute current; x=$(mktemp -d); trap 'rm -rf "$x"' EXIT
tar -xzf cmdvpn.tar.gz -C "$x"; app=$x/cmdvpn/app; cp "$app/net.js" "$x/net.js"
pack() {
  printf "module.exports = '%s';\n" "$2" > "$app/version.js"; tar -C "$x" -czf "$1/cmdvpn.tar.gz" cmdvpn; (cd "$1" && sha256sum cmdvpn.tar.gz > SHA256SUMS)
  case "$K" in "") ;; *) VERSION=$2 OUT=dist/$1 KINDS=$K bash ../packaging/build.sh >/dev/null ;; esac
}
case "${1:-}" in arch) K=archlinux ;; *) K=${1:-} ;; esac
pack current 0000.00.00.0000
sed -i '2i set -- --offline' "$x/cmdvpn/setup.sh"; pack good 2099.01.01.0000
sed 's/  async health() {/&\n    return { status: "down" };/' "$x/net.js" > "$app/net.js"; ! cmp -s "$x/net.js" "$app/net.js"; pack mute 2099.01.02.0000
echo 'process.exit(1);' > "$app/net.js"; pack broken 2099.01.02.0000
