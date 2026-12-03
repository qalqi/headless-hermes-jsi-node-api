#!/usr/bin/env bash
# Run every napi-host demo in scripts/test.sh on Node, with the same addons, and compare with the same expected/ files.
# The addons are the ones scripts/build.sh built for napi-host: a .node file resolves napi_* from whichever process
# loads it. Needs Node 22.14 or later (Node-API 10).
#   DEMOS_BUILD_DIR   where the demos were built (default: build)
set -uo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
out="${DEMOS_BUILD_DIR:-$root/build}"
failed=0
while IFS= read -r line; do
  set -- $line
  name="$1"; shift 2   # "<name> <host>"
  script="" addons="" args=()
  seen_sep=0
  for w in "$@"; do
    w="${w//\"/}"; w="${w//\$out/$out}"; w="${w//\$root/$root}"
    if [ "$w" = "--" ]; then seen_sep=1
    elif [ -z "$script" ]; then script="$w"
    elif [ $seen_sep = 1 ]; then args+=("$w")
    else addons="${addons:+$addons:}$w"; fi
  done
  actual="$(cd "$(dirname "$script")" && HH_ADDONS="$addons" node --expose-gc --require "$root/scripts/node-preload.js" "$script" "${args[@]}" 2>/dev/null)"
  if diff -u "$root/expected/$name.txt" <(printf '%s\n' "$actual") > "$out/node-$name.diff"; then
    echo "ok    node $name"
  else
    echo "FAIL  node $name"; cat "$out/node-$name.diff"; failed=1
  fi
done < <(awk '/^check / && /napi-host\/napi-host/ { line = $0; while (line ~ /\\$/ && (getline next_line) > 0) { sub(/\\$/, "", line); line = line " " next_line }; sub(/^check +/, "", line); print line }' "$root/scripts/test.sh")
exit $failed
