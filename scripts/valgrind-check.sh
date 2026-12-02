#!/usr/bin/env bash
# Valgrind cross-check for napi-host + the async addon stress demo.
#
# Runs a NORMAL (non-ASan) build of napi-host under Valgrind, so the leak check
# does not depend on ASan/LSan working through the whole-archived Hermes static
# libraries. Use it when ASan is too noisy to gate on.
#
#   scripts/valgrind-check.sh <napi-host> <script.js> <addon.node> [args...]
#
# The demo's args (after the addon) are passed straight through; keep the load
# low here (e.g. "-- 2 16") so Valgrind stays tractable.
#
# Fails on Valgrind "definite" errors or a missing final "done" line. It does
# NOT fail on the whole-archived Hermes background leaks (out of scope here).

set -uo pipefail
bin="$1"; shift

if ! command -v valgrind >/dev/null 2>&1; then
  echo "valgrind-check: valgrind not installed (install it, or rely on the ASan job)"
  exit 2
fi

log="$(mktemp)"
valgrind --tool=memcheck --leak-check=full --track-origins=yes \
  --error-exitcode=99 \
  "$bin" "$@" > "$log" 2>&1
rc=$?

# The stress demo must still reach its "done" line under Valgrind.
if ! grep -qx 'done' "$log"; then
  echo "valgrind-check: program did not print 'done' (exit $rc):"
  tail -n 40 "$log"
  exit 1
fi

# Valgrind's own error summary (from the log it wrote).
summary="$(grep -E 'ERROR SUMMARY' "$log" || true)"
echo "$summary"

# rc==99 means Valgrind hit definite/possible/invalid errors (per --error-exitcode).
if [ "$rc" -eq 99 ]; then
  echo "valgrind-check: Valgrind reported errors (see log above)."
  echo "Refine: if every error is a whole-archived Hermes/llvh frame, note it and"
  echo "rely on the ASan source-file gate; otherwise fix the host/addon code."
  exit 1
fi

echo "valgrind-check: clean (exit $rc)"
rm -f "$log"
exit 0
