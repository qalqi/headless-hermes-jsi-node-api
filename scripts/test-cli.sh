#!/usr/bin/env bash
# Exit codes and --json of hermes-jsi-run and napi-host (common/run_report.h): 0 ran, 1 JavaScript error, 2 host error.
#   DEMOS_BUILD_DIR   where the demos were built (default: build)
set -uo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
out="${DEMOS_BUILD_DIR:-$root/build}"
failed=0
cd "$root/cli"
expect() {  # expect <exit code> <json prefix or -> <command...>
  local code="$1" json="$2"; shift 2
  local err rc
  err="$("$@" 2>&1 >/dev/null)"; rc=$?
  local last="${err##*$'\n'}"
  if [ "$rc" = "$code" ] && { [ "$json" = - ] || [[ "$last" == "$json"* ]]; }; then
    echo "ok    cli $code: $*"
  else
    echo "FAIL  cli: $* (exit $rc, wanted $code)"; echo "$err" | tail -3; failed=1
  fi
}
for host in "$out/jsi-run/hermes-jsi-run" "$out/napi-host/napi-host"; do
  expect 0 - "$host" ok.js
  expect 1 - "$host" throw.js
  expect 1 - "$host" late.js
  expect 2 - "$host" missing.js
  expect 2 - "$host" ok.js ./missing.node
  expect 2 - "$host"
  expect 0 '{"ok":true,"exitCode":0}' "$host" --json ok.js
  expect 1 '{"ok":false,"exitCode":1,"error":{"kind":"js","message":"' "$host" --json throw.js
  expect 2 '{"ok":false,"exitCode":2,"error":{"kind":"host","message":"' "$host" --json missing.js
done
# process.exitCode (napi-host, which has Node's process object).
expect 3 - "$out/napi-host/napi-host" exit-code.js
expect 3 '{"ok":true,"exitCode":3}' "$out/napi-host/napi-host" --json exit-code.js
exit $failed
