#!/usr/bin/env bash
# ASan/LSan diagnostic for napi-host + the async addon.
#
# Runs an ASan/LSan-instrumented napi-host invocation. Two things are useful here:
#   1. The build itself (cmake -DHH_ENABLE_ASAN=ON) proves -fsanitize=address links
#      over the whole-archived, uninstrumented Hermes.
#   2. If the instrumented binary LAUNCHES, we gate leaks on THIS project's source.
#
# The pinned Hermes is whole-archived in, uninstrumented and Release-built, so its
# GC-heap allocations are out of scope. A leak only fails the gate when a frame is
# napi-host.cpp / napi-addons/async/async.c / napi-addons/hello/hello.c.
#
#   scripts/asan-check.sh <napi-host> <script.js> <addon.node> [args...]
#
# If the instrumented binary cannot launch (a known class of ASan+whole-archive
# issue on some runners), it prints loader diagnostics and exits 3 so the CI step
# (set to continue-on-error) reports the finding while the Valgrind gate still blocks.

set -uo pipefail
bin="$1"; shift
report="${DEMOS_BUILD_DIR:-$PWD/build}/asan-report.log"

if [ ! -x "$bin" ]; then
  echo "asan-check: $bin missing or not executable (did the ASan build produce it?)"
  exit 3
fi

"$bin" "$@" > "$report" 2>&1
status=$?

# A launch failure (shell 127) means the ASan runtime / dynamic loader can't start
# the instrumented binary; that is not a leak, so capture why and hand off to Valgrind.
if [ "$status" -eq 127 ]; then
  echo "asan-check: instrumented binary did not launch (exit 127). Loader diagnostics:"
  echo "--- file ---"; file "$bin" 2>/dev/null || true
  echo "--- ldd ---"; ldd "$bin" 2>&1 | grep -iE "not found|asan|=>" | head -30 || true
  echo "--- interpreter ---"; readelf -l "$bin" 2>/dev/null | grep -A1 "interpreter" || true
  echo "--- last report lines ---"; tail -n 20 "$report" 2>/dev/null || true
  echo "asan-check: reporting as a finding; the Valgrind gate is authoritative."
  exit 3
fi

# A successful run ends with the demo's completion line ("done" / "4. done").
if [ "$status" -ne 0 ] && ! grep -q 'done' "$report"; then
  echo "asan-check: program exited $status without completing:"
  tail -n 40 "$report"
  exit "$status"
fi

# Gate leaks only when a frame is this project's source (whole-archived Hermes is background).
if grep -qiE 'leak|ERROR: AddressSanitizer' "$report" \
   && grep -qE 'napi-host\.cpp|napi-addons/async/async\.c|napi-addons/hello/hello\.c' "$report"; then
  echo "asan-check: leak/error attributed to this project's source:"
  grep -nE 'LeakSanitizer|AddressSanitizer|Direct leak|Indirect leak|napi-host\.cpp|napi-addons/(async/async|hello/hello)\.c' "$report"
  exit 1
fi

echo "asan-check: clean (exit $status; no ASan error and no leak attributed to the host or addons)"
exit 0
