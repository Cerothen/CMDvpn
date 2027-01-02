#!/usr/bin/env bash
# Runs every test, in groups side by side. Usage: bash test/run.sh
cd "$(dirname "$0")/.." || exit 1
# Each group has ports of its own, below 20000, where those of the DNS service start.
t=$(mktemp -d); fail=0; i=0; pids=()
for g in '^(VPN files|DNS|Second|Clients|Web|Leak judge|OIDC)' '^(Kill switch|Lookups)' '^Groups: (who|how|clients|addresses)' '^Groups: with a pool' '^Isolated' '^Groups: with OpenVPN' '^Groups: 40' '^(SOCKS5|HTTP proxy|OpenVPN)' '^Gateway: [^e]' '^Gateway: e' '^Leak tests: pass' '^Leak tests: a (client|provider)' '^Speed' '^Ping' '^Scheduled' '^Totals' '^(Names|Statistics|Usage)' '^Switching VPNs' '^Going back' '^Best' '^Hot spare' '^(Activity|Journal)' '^Data limits' '^Alert' '^Devices' '^Leak watch' '^(Backup DNS|Updates|Automatic updates|Export)' '^Settings backups' '^(Saved|Editing|System|Live|Interface)'; do
  i=$((i+1)); PORTS=$((10000+i*300)) node --test --test-reporter=spec --test-name-pattern="$g" test/test.js > "$t/$i" 2>&1 & pids+=($!)
done
node --test --test-reporter=spec test/dns.test.js > "$t/dns" 2>&1 & pids+=($!)
bash test/install.sh > "$t/install.out" 2>&1 & pids+=($!)
for p in "${pids[@]}"; do wait "$p" || fail=1; done
cat "$t"/[0-9]* "$t/dns" | grep -E '^(✔|✖)|Assertion|Error' | cut -c1-${WIDTH:-400}
grep -vE '^✔' "$t/install.out"
echo "passed: $(cat "$t"/[0-9]* "$t/dns" | grep -c '^✔')  expected: $(($(grep -c "^test('" test/test.js) + $(grep -c "^test(" test/dns.test.js) + 3)) (one less without aioquic for Python)"; rm -rf "$t"; exit $fail
