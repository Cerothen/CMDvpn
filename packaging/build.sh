#!/usr/bin/env bash
# Builds the Linux packages into dist/: cmdvpn.deb, cmdvpn.rpm, cmdvpn.pkg.tar.zst (Arch) and cmdvpn.apk (Alpine).
# GitHub runs it for every release, after build.sh. Needs curl and python3, and downloads nfpm once into packaging/.nfpm.
# Options (environment): VERSION (YYYY.MM.DD.HHmm), OUT (default: dist), KINDS (default: all), FROM (a cmdvpn.tar.gz, default: $OUT's)
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=${VERSION:-0000.00.00.0000}
OUT=${OUT:-dist} KINDS=${KINDS:-deb rpm archlinux apk} V=2.46.3
nfpm=packaging/.nfpm/nfpm-$V
if [ ! -x "$nfpm" ]; then
  case "$(uname -m)" in x86_64) a=x86_64 ;; aarch64) a=arm64 ;; *) echo "No nfpm for $(uname -m)" >&2; exit 1 ;; esac
  url=https://github.com/goreleaser/nfpm/releases/download/v$V f=nfpm_${V}_Linux_$a.tar.gz t=$(mktemp -d)
  curl -fsSL --retry 3 -o "$t/$f" "$url/$f"; curl -fsSL --retry 3 -o "$t/sums" "$url/checksums.txt"
  (cd "$t" && grep " $f\$" sums | sha256sum -c --quiet); mkdir -p packaging/.nfpm; tar -xzf "$t/$f" -C "$t" nfpm; mv "$t/nfpm" "$nfpm"; rm -rf "$t"
fi
STAGE=$(mktemp -d); trap 'rm -rf "$STAGE"' EXIT
tar -xzf "${FROM:-$OUT/cmdvpn.tar.gz}" -C "$STAGE" --strip-components=1
for k in deb rpm arch apk; do echo $k > "$STAGE/kind-$k"; done
# Apprise is part of the packages, in the version and with the checksum that setup.sh names.
eval "$(sed -n '/^# >>> apprise/,/^# <<< apprise/p' setup.sh)"
apprise "$PWD/packaging/.nfpm/apprise"; cp -R packaging/.nfpm/apprise "$STAGE/apprise"; find "$STAGE/apprise" -name __pycache__ -prune -exec rm -rf {} +
chmod -R go+rX,go-w "$STAGE"
# Every file by name, because nfpm gives the folders of a "tree" a mode that Alpine refuses.
list() { (cd "$STAGE/$1" && find . -type d -printf "  - { dst: \"$2/%P\", type: dir, file_info: { mode: 0755 } }\n" -o -type f -printf "  - { src: \"$STAGE/$1/%P\", dst: \"$2/%P\", file_info: { mode: 0644 } }\n" | sed 's#/", type: dir#", type: dir#' | sort); }
{ list app /opt/vpngw/app; list apprise /opt/vpngw-apprise; } > "$STAGE/files"
sed "s,@STAGE@,$STAGE,; s,@VERSION@,$VERSION,; /@FILES@/{r $STAGE/files
d}" packaging/nfpm.yaml > "$STAGE/nfpm.yaml"
for k in $KINDS; do
  case $k in archlinux) f=cmdvpn.pkg.tar.zst ;; *) f=cmdvpn.$k ;; esac
  "$nfpm" package -f "$STAGE/nfpm.yaml" -p "$k" -t "$OUT/$f" >"$STAGE/log" 2>&1 || { cat "$STAGE/log" >&2; exit 1; }
done
(cd "$OUT" && find . -maxdepth 1 -type f ! -name SHA256SUMS -printf '%f\0' | sort -z | xargs -0 sha256sum > "$STAGE/sums" && cp "$STAGE/sums" SHA256SUMS)
echo "Built the packages for version $VERSION in $OUT"
