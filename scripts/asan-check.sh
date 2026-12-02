#!/usr/bin/env bash
# ASan/LSan leak gate for napi-host + the C Node-API addons.
#
# Runs an ASan/LSan-instrumented napi-host and gates on leaks attributed to THIS
# project's source. The pinned Hermes is whole-archived in, uninstrumented and
# Release-built, so its GC-heap allocations are out of scope: a leak only fails
# the gate when a frame is napi-host.cpp / napi-addons/async/async.c /
# napi-addons/hello/hello.c.
#
#   scripts/asan-check.sh <napi-host> <script.js> <addon.node> [args...]
#
# Exit codes:
#   0  clean: the run completed and no leak/error is attributed to our source.
#   1  an ASan error or a leak is attributed to this project's source (a real bug).
#   3  the instrumented binary could not LAUNCH (loader/runtime failure), not a leak.
#      Loader diagnostics are printed so a 127 names the missing library
#      (libasan / libhermesvm / the .node addon) for a one-line link/RPATH fix.

set -uo pipefail
bin="$1"; shift

# The .node addon passed on the command line (for ldd), if any.
addon=""
for a in "$@"; do case "$a" in *.node|*/*node) addon="$a"; break;; esac; done

report="${DEMOS_BUILD_DIR:-$PWD/build}/asan-report.log"

if [ ! -x "$bin" ]; then
  echo "asan-check: $bin missing or not executable (did the ASan build produce it?)"
  exit 3
fi

"$bin" "$@" > "$report" 2>&1
status=$?

# A shell 127 means the loader could not start the instrumented binary. That is a
# link/RPATH problem (a missing shared library), not a leak: print enough to name
# the missing lib, then hand the gate to Valgrind.
if [ "$status" -eq 127 ]; then
  echo "asan-check: instrumented binary did not launch (exit 127). Loader diagnostics:"
  echo "--- file($bin) ---"; file "$bin" 2>/dev/null || true
  echo "--- ldd($bin) : not-found / asan / hermes ---"
  ldd "$bin" 2>&1 | grep -iE "not found|asan|hermes" || echo "(no not-found/asan/hermes lines)"
  [ -n "$addon" ] && { echo "--- ldd($addon) ---"; ldd "$addon" 2>&1 | grep -iE "not found|asan|=>" || true; }
  echo "--- libasan on the system? ---"
  (ldconfig -p 2>/dev/null | grep -i asan || echo "(libasan not in the ld cache)")
  echo "--- LD_DEBUG=libs probe (first asan/hermes lines) ---"
  LD_DEBUG=libs "$bin" "$@" 2>&1 | grep -iE "asan|hermes|cannot|error" | head -20 || true
  echo "--- last report lines ---"; tail -n 20 "$report" 2>/dev/null || true
  echo "asan-check: reporting as a launch failure (exit 3); fix the library path or the -fsanitize link flags."
  exit 3
fi

# A successful run ends with a completion line ("done" / "4. done").
if [ "$status" -ne 0 ] && ! grep -q 'done' "$report"; then
  echo "asan-check: program exited $status without completing:"
  tail -n 40 "$report"
  exit "$status"
fi

# Gate leaks only when a frame is this project's source (whole-archived Hermes is background).
if grep -qiE 'leak|ERROR: AddressSanitizer' "$report" \
   && grep -qE 'napi-host\.cpp|napi-addons/async/async\.c|napi-addons/hello/hello\.c|napi-addons/lifecycle/lifecycle\.c' "$report"; then
  echo "asan-check: leak/error attributed to this project's source:"
  grep -nE 'LeakSanitizer|AddressSanitizer|Direct leak|Indirect leak|napi-host\.cpp|napi-addons/(async/async|hello/hello|lifecycle/lifecycle)\.c' "$report"
  exit 1
fi

echo "asan-check: clean (exit $status; no ASan error and no leak attributed to the host or addons)"
exit 0
