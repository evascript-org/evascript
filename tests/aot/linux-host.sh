#!/bin/sh
# Run from the repository with the Windows job's synthetic proof directory.
set -eu
base=$(pwd -P)
record=${2:-}
fixtures=$(cd "$1" && pwd -P)
tmp=$(mktemp -d /tmp/evahost.XXXXXXXXXX)
case "$tmp" in /tmp/evahost.??????????) ;; *) exit 1 ;; esac
child=""
finish() {
  if [ -n "$child" ]; then kill "$child" 2>/dev/null || true; fi
  rm -rf -- "$tmp"
}
trap finish EXIT
trap 'exit 1' HUP INT TERM
digest() { sha256sum "$1" | cut -d' ' -f1; }
require_hash() {
  actual=$(digest "$1")
  if [ "$actual" != "$2" ]; then
    echo "Non-reproducible artifact $(basename "$1") $actual != $2" >&2
    exit 1
  fi
}
fail() { echo "$1" >&2; exit 1; }
win=$(cat "$fixtures/host-windows.sha256")
elf=$(cat "$fixtures/host-linux.sha256")
eva="$tmp/eva"
cp "$fixtures/eva-linux.elf" "$eva"
require_hash "$eva" "$elf"
chmod +x "$eva"
"$eva" --version
"$eva" self --sdk "$base" -o "$tmp/rebuilt.elf"
require_hash "$tmp/rebuilt.elf" "$elf"
cd "$tmp"
./rebuilt.elf sdk -o "fresh SDK Ω"
if ./eva sdk -o "fresh SDK Ω"; then fail "overwrote an existing SDK"; fi
./rebuilt.elf self --sdk "fresh SDK Ω" -o "next host/eva.elf"
require_hash "next host/eva.elf" "$elf"
"./next host/eva.elf" self -o final.elf
require_hash final.elf "$elf"
./final.elf self --windows -o win.exe
require_hash win.exe "$win"
# Reproduce a repair with the freshly bootstrapped Linux host. Only its
# standalone output crosses to the other compiler for verification.
./final.elf run "$base/tests/aot/goals.eva"
./final.elf goal "$base/examples/continuity/dispatch.zh-CN.goal" --observe '[4,3]' '[0,4]' -o decision.eva --explain
./eva goal "$base/examples/continuity/dispatch.goal" --check decision.eva
./eva check decision.eva
# The host test needs no NDK. Compare both static source ABIs with Windows
# without allowing paths from the incoming proof to select local files.
counter="$base/examples/ui/counter.eva"
kernel="$base/tests/aot/native-kernel.eva"
pocket="$base/examples/pocket/page.eva"
[ "$(./final.elf check --android --json "$counter")" = '{"schema":"evascript.check/v1","target":"android","ok":true,"diagnostics":[]}' ] || fail "Android check schema"
./final.elf build --android "$counter" -o "native Ω"
./final.elf build --kernel --android "$kernel" -o "kernel Ω"
./eva build --android "$counter" -o "another native"
./eva build --android --kernel "$kernel" -o "another kernel"
./final.elf build --android "$pocket" -o "pocket Ω"
./eva build --android "$pocket" -o "another pocket"
for pair in native kernel pocket; do
  case "$pair" in
    pocket) stem=eva_native; prefix=pocket/ ;;
    *) stem=eva_$pair; prefix="" ;;
  esac
  for kind in c h; do
    name="$stem.$kind"
    h=$(digest "$pair Ω/$name")
    require_hash "another $pair/$name" "$h"
    printf '%s  %s\n' "$h" "$prefix$name" >> android.sha256
  done
done
[ "$(cat android.sha256)" = "$(cat "$fixtures/host-android.sha256")" ] || fail "Android sources differ"
if ./eva build --android "$counter" -o "native Ω"; then fail "overwrote native sources"; fi
if ./eva check --android --linux "$counter"; then fail "mixed Android target"; fi
echo "Android counter, kernel and Pocket C and headers match Windows and the rebuilt Linux host."
printf '(fail "intentional")\n' > 'exit status.eva'
rc=0
./eva run 'exit status.eva' > failure.log || rc=$?
[ "$rc" = 1 ] && grep -q intentional failure.log || fail "lost child exit"
cat > 'args Ω.eva' <<'EVA'
(import "std/http" :as http)
(let [o (http/options 9999)]
  (print (json [(get o :port) (get o :max-requests) (get o :idle-seconds) (get o :workers)])))
EVA
[ "$(./eva run 'args Ω.eva' -- 8111 27 12 3)" = '[8111,27,12,3]' ] || fail "invalid argv"
printf '(import "std/cli" :as cli)\n(print (json [(cli/arguments) (cli/options)]))\n' > cli.eva
[ "$(./eva run cli.eva -- 'Ω app' -- --port 8202)" = '[["Ω app","--","--port","8202"],["--port","8202"]]' ] || fail "cli options"
./eva run "$base/tests/aot/language.eva" > language.log
[ "$(cat language.log)" = "$(cat "$base/tests/aot/language.expected")" ] || fail "Linux language contract"
[ "$(./eva run "$base/examples/loans/checks/behavior.eva")" = "Loan transaction checks passed" ] || fail "Linux loans"
[ "$(./eva check --json "$base/tests/aot/language.eva")" = '{"schema":"evascript.check/v1","target":"linux","ok":true,"diagnostics":[]}' ] || fail "Linux check schema"
printf '(print "Ω" missing)\r\n' > 'bad Ω.eva'
if ./eva check --json 'bad Ω.eva' > error.log; then fail "accepted an unbound variable"; fi
grep -Fq '"code":"E_NAME","severity":"error","path":"bad Ω.eva","line":1,"column":13,"byteLength":7' error.log || fail "wrong Linux source span"
ln -s 'args Ω.eva' alias.elf
old=$(digest 'args Ω.eva')
if ./eva build 'args Ω.eva' -o alias.elf; then fail "wrote through a symlink"; fi
require_hash 'args Ω.eva' "$old"
[ -L alias.elf ] || fail "replaced a symlink"
if ./eva build 'args Ω.eva' -o 'args Ω.eva'; then fail "overwrote a source"; fi
if ./eva run --windows 'args Ω.eva'; then fail "ran a foreign image"; fi
if ./eva check --storage 'args Ω.eva'; then fail "accepted Windows storage"; fi
if ./eva check "$base/examples/appointments/preview.eva"; then fail "accepted native Linux desktop"; fi
# Exercise the embedded module handoff features without an external SDK.
./eva run "$base/tests/aot/evolution.eva"
./eva run "$base/tests/aot/policy.eva"
./eva new "$tmp/Relay" --template evolution
./eva build "$tmp/Relay"
./eva test "$tmp/Relay"
./eva pack "$tmp/Relay"
./Relay/dist/linux/Relay.elf
./eva run "$tmp/Relay/src/decisions.eva"
./eva run "$tmp/Relay/src/rollout.eva"
./eva run "$tmp/Relay/src/discover.eva"
./eva run "$tmp/Relay/src/connect.eva"
./eva synth "$tmp/Relay/assets/school.json" -o "$tmp/Relay/build/connected.eva"
./eva check "$tmp/Relay/build/connected.eva"
cd "$base/examples/appointments"
"$eva" check quote.eva
[ "$("$eva" run quote.eva)" = "$(cat "$fixtures/target-quote.txt")" ] || fail "Linux quote differs"
n=0
while read -r target entry output expected; do
  case "$target" in
    tools|storage) set -- --windows "--$target" ;;
    windows|linux|web|wasm) set -- "--$target" ;;
    *) fail "unknown target" ;;
  esac
  case "$output" in *[!a-zA-Z0-9.-]*|.*) fail "unsafe output" ;; esac
  "$eva" build "$@" "$entry" -o "$tmp/$output"
  require_hash "$tmp/$output" "$expected"
  n=$((n+1))
done < "$fixtures/target-builds.txt"
[ "$n" -gt 0 ] || fail "empty build matrix"
cd "$tmp"
./quote-linux.elf > linux-quote.txt
[ "$(cat linux-quote.txt)" = "$(cat "$fixtures/target-quote.txt")" ] || fail "Linux executable differs"
count=$(awk 'END{print NR}' "$fixtures/target-http.txt")
[ "$count" -gt 0 ] || fail "empty HTTP cases"
./main-linux.elf 0 "$count" 10 4 > listener.log &
child=$!
i=0
while ! grep -q '^LISTEN 127\.0\.0\.1:[0-9][0-9]*$' listener.log; do
  i=$((i+1))
  if [ "$i" -gt 200 ]; then cat listener.log; fail "no loopback listener"; fi
  sleep 0.05
done
port=$(sed -n 's/^LISTEN 127\.0\.0\.1:\([0-9]*\)$/\1/p' listener.log)
i=0
while IFS='|' read -r payload status expected; do
  i=$((i+1))
  got=$(curl --noproxy '*' --max-time 6 -sS -H 'Content-Type: application/json' \
    --data-binary "$payload" -w '|%{http_code}' "http://127.0.0.1:$port/cancellation")
  [ "$got" = "$expected|$status" ] || fail "HTTP difference in case $i ($got)"
  printf '%s|%s\n' "$payload" "$got" >> linux-http.txt
done < "$fixtures/target-http.txt"
wait "$child"
child=""
[ "$i" = "$count" ] && grep -q "^STOP requests=$count .*handlerErrors=0" listener.log || fail "lost requests"
if find "$tmp" -name '*.eva-tmp-*' | grep -q .; then fail "leaked a temporary image"; fi
if [ "$record" = "--collect" ]; then
  (set -C; cat linux-quote.txt > "$fixtures/linux-quote.txt"; cat linux-http.txt > "$fixtures/linux-http.txt")
fi
echo "Native Linux SDK, self and Windows round trip passed. $n images identical, $count HTTP replies matched."
