#!/usr/bin/env bash
# Builds the files of a release into dist/. GitHub runs it for every release. To try it: bash build.sh
#   cmdvpn.tar.gz   everything needed to install or update, in a folder named cmdvpn
#   install.sh      the installer on its own
#   compose.yaml    for running the Docker image
#   SHA256SUMS      checksums of all three
# packaging/build.sh and vm/build.sh then add the packages and the virtual machine.
# Options (environment): VERSION (default: dev), OUT (default: dist)
set -euo pipefail
cd "$(dirname "$0")"
VERSION=${VERSION:-dev} OUT=${OUT:-dist}
stage=$(mktemp -d); trap 'rm -rf "$stage"' EXIT
mkdir -p "$OUT" "$stage/cmdvpn"
# Only files that are in the repository, so nothing private or left over gets in.
git ls-files -z -- app install.sh setup.sh README.md LICENSE NOTICE | tar --null -T - -c | tar -x -C "$stage/cmdvpn"
printf "module.exports = '%s';\n" "$VERSION" > "$stage/cmdvpn/app/version.js"
tar -C "$stage" --owner=0 --group=0 --sort=name -czf "$OUT/cmdvpn.tar.gz" cmdvpn
cp install.sh compose.yaml "$OUT/"
(cd "$OUT" && sha256sum cmdvpn.tar.gz install.sh compose.yaml > SHA256SUMS)
echo "Built version $VERSION in $OUT"
