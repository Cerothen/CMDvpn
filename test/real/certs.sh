#!/usr/bin/env bash
# A private authority for the made-up internet and VPN servers. Only this test image trusts it.
set -euo pipefail
mkdir -p /ci/pki; cd /ci/pki
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 30 -subj '/CN=Test authority' -keyout ca.key -out ca.crt 2>/dev/null
issue() { # name, extensions
  openssl req -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -subj "/CN=$1" -keyout "$1.key" -out "$1.csr" 2>/dev/null
  openssl x509 -req -in "$1.csr" -CA ca.crt -CAkey ca.key -CAcreateserial -days 30 -extfile <(echo "$2") -out "$1.crt" 2>/dev/null
}
issue internet 'subjectAltName=IP:1.1.1.1,IP:9.9.9.9,DNS:speed.cloudflare.com,DNS:api.github.com,DNS:files.test,DNS:fast.com,DNS:api.fast.com,DNS:oca1.test,DNS:oca2.test,DNS:dns.test,DNS:lists.test'
issue vpn $'keyUsage=digitalSignature\nextendedKeyUsage=serverAuth'
cp ca.crt /usr/local/share/ca-certificates/ci.crt; update-ca-certificates >/dev/null 2>&1
for u in net web test updater dns; do
  mkdir -p "/etc/systemd/system/vpngw-$u.service.d"
  printf '[Service]\nEnvironment=NODE_EXTRA_CA_CERTS=/ci/pki/ca.crt VPNGW_VPN_WAIT=40\n' > "/etc/systemd/system/vpngw-$u.service.d/ci.conf"
done
