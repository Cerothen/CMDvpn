#!/usr/bin/env bash
# Runs every test, in groups side by side. Usage: bash test/run.sh
cd "$(dirname "$0")/.." || exit 1
t=$(mktemp -d); fail=0; i=0; pids=()
for g in '^(VPN files|DNS|Second|Clients|Web|Leak judge|OIDC)' '^Kill switch' '^Groups: (who|clients|addresses)' '^Isolated' '^Groups: with' '^Groups: more' '^(SOCKS5|HTTP proxy|OpenVPN)' '^Gateway' '^Leak tests: pass' '^Leak tests: a client' '^Speed' '^Ping' '^Scheduled' '^Totals' '^(Names|Statistics|Usage)' '^Switching VPNs' '^Going back' '^Best' '^Hot spare' '^Data limits' '^Alert' '^Leak watch' '^(Backup DNS|Updates|Automatic updates|Export)' '^Settings backups' '^(Saved|Editing|System|Live|Interface)'; do
  i=$((i+1)); PORTS=$((10000+i*500)) node --test --test-reporter=spec --test-name-pattern="$g" test/test.js > "$t/$i" 2>&1 & pids+=($!)
done
bash test/install.sh > "$t/install.out" 2>&1 & pids+=($!)
for p in "${pids[@]}"; do wait "$p" || fail=1; done
cat "$t"/[0-9]* | grep -E '^(✔|✖)|Assertion|Error' | cut -c1-${WIDTH:-400}
grep -vE '^✔' "$t/install.out"
echo "passed: $(cat "$t"/[0-9]* | grep -c '^✔')  expected: $(grep -c "^test('" test/test.js)"; rm -rf "$t"; exit $fail
