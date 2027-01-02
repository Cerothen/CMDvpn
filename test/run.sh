#!/usr/bin/env bash
# Runs every test, in groups side by side. Usage: bash test/run.sh
# A test that passes takes one line (none on GitHub, only the count). One that fails shows everything it said, and is run once more when the others are done:
# by itself and with more time. If it passes then, the machine was too slow, and the run is fine. A leak fails the run, whatever a second try says.
cd "$(dirname "$0")/.." || exit 1
t=$(mktemp -d); fail=0; i=0; names=()
run() { # LOG FILE PORTS PATTERN
  PORTS=$3 node --test --test-reporter=spec --test-name-pattern="$4" "$2" > "$t/$1" 2>&1; echo $? > "$t/$1.code"
}
# Each group has ports of its own, below 20000, where those of the DNS service start.
for g in '^(VPN files|DNS|Second|Clients|Web|Leak judge|OIDC)' '^(Kill switch|Lookups)' '^Groups: (who|how|clients|addresses)' '^Groups: with a pool' '^Isolated' '^Groups: with OpenVPN' '^Groups: 40' '^(SOCKS5|HTTP proxy|OpenVPN)' '^Gateway: [^e]' '^Gateway: e' '^Leak tests: pass' '^Leak tests: a (client|provider)' '^Speed' '^Ping' '^Scheduled' '^Totals' '^(Names|Statistics|Usage)' '^Switching VPNs' '^Going back' '^Best' '^Hot spare' '^(Activity|Journal)' '^Data limits' '^Alert' '^Devices' '^Leak watch' '^(Backup DNS|Updates|Automatic updates|Export)' '^Settings backups' '^(Saved|Editing|System|Live|Interface)'; do
  i=$((i+1)); names+=("$i"); run $i test/test.js $((10000+i*300)) "$g" &
done
names+=(dns); run dns test/dns.test.js 0 . & { bash test/install.sh > "$t/install.out" 2>&1; echo $? > "$t/install.code"; } &
wait
passed() { cat "${names[@]/#/$t/}" | grep '^✔'; }
[ -n "${GITHUB_ACTIONS:-}" ] || passed | cut -c1-200
n=$(passed | wc -l); [ "$(cat "$t/install.code")" = 0 ] || { fail=1; cat "$t/install.out"; }; tail -n 1 "$t/install.out"
for g in "${names[@]}"; do [ "$(cat "$t/$g.code")" != 0 ] || grep -q 'LEAK: ' "$t/$g" || continue
  file=test/test.js; [ "$g" != dns ] || file=test/dns.test.js
  echo; echo "======== Everything the failed group said"; cat "$t/$g"; echo "======== its end"; cat /proc/loadavg
  if grep -q 'LEAK: ' "$t/$g"; then fail=1; echo "::error title=A simulated test leaked::$(grep -m 1 'LEAK: ' "$t/$g" | cut -c1-300)"; continue; fi
  mapfile -t failed < <(sed '/^✖ failing tests:/,$d' "$t/$g" | sed -n 's/^✖ \(.*\) ([0-9.]*ms)$/\1/p' | sort -u)
  [ ${#failed[@]} -gt 0 ] || { fail=1; echo "::error title=The tests ended too early::$(tail -n 1 "$t/$g" | cut -c1-300)"; }
  for name in "${failed[@]}"; do
    echo "… again, by itself and with more time: $name"; pattern="^$(sed 's/[][\.*^$+?(){}|/]/\\&/g' <<< "$name")\$"
    PATIENCE=2 run again "$file" 19400 "$pattern"
    if [ "$(cat "$t/again.code")" = 0 ] && grep -q '^✔' "$t/again" && ! grep -q 'LEAK: ' "$t/again"; then n=$((n+1)); echo "✔ $name, on its second try"; echo "::warning title=Only passed on its second try::$name"
    else fail=1; cat "$t/again"; echo "✖ $name, on its second try too"; echo "::error title=A test failed twice::$name"; fi
  done
done
echo "passed: $n  expected: $(($(grep -c "^test('" test/test.js) + $(grep -c "^test(" test/dns.test.js) + 3)) (one less without aioquic for Python)"; rm -rf "$t"; exit $fail
