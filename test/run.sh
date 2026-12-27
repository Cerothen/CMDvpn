#!/usr/bin/env bash
# Runs every test, in groups side by side. Usage: bash test/run.sh
cd "$(dirname "$0")/.." || exit 1
t=$(mktemp -d); fail=0; i=0; pids=()
for g in '^(VPN files|DNS|Second|Clients|Web|Leak judge|OIDC)' '^Kill switch' '^(SOCKS5|OpenVPN)' '^Gateway' '^Leak tests' '^Speed' '^Scheduled' '^Totals' '^(Editing|System|Live|Interface)'; do
  i=$((i+1)); node --test --test-reporter=spec --test-name-pattern="$g" test/test.js > "$t/$i" 2>&1 & pids+=($!)
done
for p in "${pids[@]}"; do wait "$p" || fail=1; done
cat "$t"/* | grep -E '^(✔|✖)|Assertion|Error' | cut -c1-${WIDTH:-400}
echo "passed: $(cat "$t"/* | grep -c '^✔')  expected: $(grep -c "^test('" test/test.js)"; rm -rf "$t"; exit $fail
