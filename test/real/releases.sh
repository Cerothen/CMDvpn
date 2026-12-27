#!/usr/bin/env bash
# Two made-up releases for the update test: one that works, and one whose controller won't start.
# Their setup.sh skips the downloads, because the test has no real internet.
set -euo pipefail
cd /ci/dist; mkdir good broken x; tar -xzf cmdvpn.tar.gz -C x
sed -i '2i set -- --offline' x/cmdvpn/setup.sh
pack() { printf "module.exports = '%s';\n" "$2" > x/cmdvpn/app/version.js; tar -C x -czf "$1/cmdvpn.tar.gz" cmdvpn; (cd "$1" && sha256sum cmdvpn.tar.gz > SHA256SUMS); }
pack good 2099.01.01.0000
echo 'process.exit(1);' > x/cmdvpn/app/net.js; pack broken 2099.01.02.0000
rm -rf x
