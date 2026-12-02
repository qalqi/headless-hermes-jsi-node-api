#!/usr/bin/env bash
# Leak gate for the ASan/LSan prototype.
#
# Runs an ASan/LSan-instrumented napi-host invocation and fails only when a
# reported leak's stack trace points at THIS project's source (napi-host.cpp,
# napi-addons/async/async.c, napi-addons/hello/hello.c). The pinned Hermes
# static libraries are whole-archived in, uninstrumented and Release-built, so
# their GC-heap allocations are out of scope for this check (per the brief:
# "We need leaks in the host and addons caught, not inside Hermes' GC heap").
#
#   scripts/asan-check.sh <napi-host> <script.js> <addon.node> [args...]
#
# The program must print a final "done" line (a successful run) and must not
# attribute any leak to one of this project's source files.

set -uo pipefail
bin="$1"; shift
report="${DEMOS_BUILD_DIR:-$PWD/build}/asan-leak-report"

# The ASan runtime carries LeakSanitizer; leaks are reported to stderr at exit.
"$bin" "$@" > "$report" 2>&1
status=$?

# A clean run ends with the stress demo's "done" line.
if ! grep -qx 'done' "$report"; then
  echo "asan-check: program did not complete (exit $status):"
  cat "$report"
  exit 1
fi

# Fail only if a leak is attributed to this project's source files. LSan
# annotates instrumented frames with "path/file.cpp:line".
if grep -qiE 'leak' "$report" \
   && grep -qE 'napi-host\.cpp|napi-addons/async/async\.c|napi-addons/hello/hello\.c' "$report"; then
  echo "asan-check: leak attributed to this project's source:"
  grep -nE 'LeakSanitizer|Direct leak|Indirect leak|napi-host\.cpp|napi-addons/(async/async|hello/hello)\.c' "$report"
  exit 1
fi

echo "asan-check: clean (exit $status; no leak attributed to the host or addons)"
exit 0
