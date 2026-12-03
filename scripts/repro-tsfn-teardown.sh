#!/usr/bin/env bash
# Build and run repro/tsfn-teardown against the pinned Hermes, on Hermes and on Node. Prints one JSON line:
#   {"id":"tsfn-teardown-hang","hermes":"reproduced"|"fixed","node":"clean"|"<exit>"}
# Exit 0 while the bug reproduces (a known issue), 1 once it no longer does: then take tsfn-teardown-hang out of
# KNOWN in scripts/compat-rn-node-api.py and say which Hermes commit fixed it.
#   scripts/repro-tsfn-teardown.sh [<demos build dir, default build>]
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
out="${1:-$root/build}"
cmake --build "$out" --target tsfn_teardown_repro tsfn_teardown_addon >/dev/null
dir="$out/repro/tsfn-teardown"
addon="$dir/tsfn_teardown.node"

set +e
timeout 15 "$dir/tsfn_teardown_repro" "$addon" > "$dir/hermes.log" 2>&1; h=$?
n=skipped
if command -v node >/dev/null; then
  timeout 15 node "$root/repro/tsfn-teardown/node.js" "$addon" > "$dir/node.log" 2>&1; n=$?
fi
set -e
echo "--- Hermes (exit $h)"; cat "$dir/hermes.log"
[ "$n" = skipped ] || { echo "--- Node (exit $n)"; cat "$dir/node.log"; }
hermes=$([ "$h" = 124 ] && echo reproduced || echo fixed)
node_state=$([ "$n" = 0 ] && echo clean || echo "$n")
echo "{\"id\":\"tsfn-teardown-hang\",\"hermes\":\"$hermes\",\"node\":\"$node_state\"}"
[ "$hermes" = reproduced ]
