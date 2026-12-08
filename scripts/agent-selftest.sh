#!/usr/bin/env bash
# Agent-integration self-test. No Hermes build required:
#   1. node --check every shipped JS file.
#   2. Boot the MCP server and drive a JSON-RPC session (initialize, tools/list,
#      tools/call for build_info and napi_conformance). These read only JSON, so
#      they run with no platform binary.
#   3. If a napi-host binary is available (HH_NAPI_HOST, or an installed platform
#      package, or a prebuilt build/napi-host/napi-host), replay real manifests:
#      the hello addon against its golden output with the engine pin (the
#      build's commit from HERMES_COMMIT), a wrong pin (must fail) and an empty
#      manifest (passes with a note). Otherwise print "skip" and pass.
#   4. init into an empty project: the files it writes, and a second run keeps
#      a file the user edited.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
pkg="$root/npm/headless-hermes"
node="${NODE:-node}"

echo "1) node --check"
for f in "$pkg/mcp-server.js" "$pkg/lib/verify.js" "$pkg/bin/napi-host.js" "$pkg/bin/headless-hermes.js"; do
  "$node" --check "$f" && echo "   ok $f"
done

echo "2) MCP JSON-RPC round-trip"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
{
  printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"selftest"}}}'
  printf '%s\n' '{"jsonrpc":"2.0","method":"notifications/initialized"}'
  printf '%s\n' '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
  printf '%s\n' '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"build_info","arguments":{}}}'
  printf '%s\n' '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"napi_conformance","arguments":{"filter":["napi_create_external_arraybuffer","napi_adjust_external_memory"]}}}'
  sleep 1
} | "$node" "$pkg/mcp-server.js" > "$tmp/mcp.out" 2>/dev/null || true
cat > "$tmp/expect.js" <<'JS'
const fs = require('fs');
const raw = fs.readFileSync(process.argv[2], 'utf8');
const lines = raw.split(/\r?\n/).filter((l) => l.trim());
const by = {};
for (const m of lines.map((l) => JSON.parse(l))) if (m.id !== undefined) by[m.id] = m;
if (by[1].result.serverInfo.name !== 'headless-hermes') throw new Error('initialize: serverInfo');
const tools = by[2].result.tools.map((t) => t.name);
for (const t of ['hermes_run','napi_run','napi_conformance','build_info','manifest_write'])
  if (!tools.includes(t)) throw new Error('tool missing: ' + t);
const bi = JSON.parse(by[3].result.content[0].text);
if (!('hermes_commit' in bi) || !('napi_version' in bi)) throw new Error('build_info keys: ' + JSON.stringify(bi));
const cf = JSON.parse(by[4].result.content[0].text);
const names = new Set((cf.rows || []).map((r) => r.function || r.name));
for (const f of ['napi_create_external_arraybuffer','napi_adjust_external_memory'])
  if (!names.has(f)) throw new Error('row missing: ' + f);
if (!((cf.known_differences || []).includes('napi_adjust_external_memory'))) throw new Error('known_differences missing adjust');
console.log('   ok initialize + tools/list + build_info + napi_conformance (filter + known_differences)');
JS
"$node" "$tmp/expect.js" "$tmp/mcp.out"

echo "3) --verify smoke (needs a napi-host binary)"
find_host() {
  if [ -n "${HH_NAPI_HOST:-}" ] && [ -x "${HH_NAPI_HOST:-}" ]; then echo "$HH_NAPI_HOST"; return; fi
  for c in "$root/build/napi-host/napi-host" "$root/build-asan/napi-host/napi-host"; do
    [ -x "$c" ] && { echo "$c"; return; }
  done
  # Installed platform package (when run via npx): resolve the main pkg, then its bin/napi-host.
  "$node" -e 'try{const p=require.resolve("@qalqi/headless-hermes/package.json");const d=require("path").dirname(p);const b=require("path").join(d,"bin","napi-host");if(require("fs").existsSync(b))console.log(b)}catch{}' 2>/dev/null || true
}
host="$(find_host || true)"
if [ -z "$host" ]; then
  echo "   skip: no napi-host binary available (set HH_NAPI_HOST or install a platform package)"
else
  hello="$(dirname "$(dirname "$host")")/napi-addons/hello/hello.node"
  commit="$(tr -d '[:space:]' < "$root/HERMES_COMMIT")"
  replay() { HH_NAPI_HOST="$host" HH_HERMES_COMMIT="$commit" "$node" "$pkg/bin/napi-host.js" --verify "$1" --json; }
  field() { "$node" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s)[process.argv[1]]))' "$1"; }
  if [ -f "$hello" ]; then
    cat > "$tmp/verify.json" <<JSON
{ "engine": { "hermesCommit": "${commit:0:12}" },
  "tests": [ { "script": "$root/napi-addons/hello/demo.js", "addon": "$hello", "expected": "$root/expected/napi-hello.txt" } ] }
JSON
    out="$(replay "$tmp/verify.json")" || { echo "$out"; echo "   FAIL --verify with the hello addon"; exit 1; }
    [ "$(echo "$out" | field ok)" = true ] && echo "   ok --verify: hello addon matched its golden output, engine pin ${commit:0:12} matched"
    sed "s/\"${commit:0:12}\"/\"0000000deadbeef\"/" "$tmp/verify.json" > "$tmp/wrong-pin.json"
    if replay "$tmp/wrong-pin.json" > /dev/null; then echo "   FAIL --verify passed with a wrong engine pin"; exit 1; fi
    echo "   ok --verify: a wrong engine pin fails"
  else
    echo "   skip hello addon: $hello not built"
  fi
  printf '{ "engine": {}, "tests": [] }\n' > "$tmp/empty.json"
  out="$(replay "$tmp/empty.json")" || { echo "$out"; echo "   FAIL --verify with no tests"; exit 1; }
  echo "   ok --verify: no tests yet passes ($(echo "$out" | field note | cut -c1-40)...)"
fi

echo "4) init into an empty project"
proj="$tmp/project"; mkdir -p "$proj"
"$node" "$pkg/bin/headless-hermes.js" init "$proj" > "$tmp/init.out"
for f in .claude/skills/headless-hermes-verify/SKILL.md .claude/skills/headless-hermes-port/SKILL.md \
         .github/workflows/headless-hermes-verify.yml AGENTS.md .mcp.json .headless/verify.json; do
  [ -f "$proj/$f" ] || { cat "$tmp/init.out"; echo "   FAIL init did not write $f"; exit 1; }
done
head -2 "$proj/.claude/skills/headless-hermes-verify/SKILL.md" | grep -q '^name: headless-hermes-verify' \
  || { echo "   FAIL the verify skill has no name frontmatter"; exit 1; }
echo "# edited" >> "$proj/.github/workflows/headless-hermes-verify.yml"
"$node" "$pkg/bin/headless-hermes.js" init --dir "$proj" > /dev/null
grep -q '^# edited' "$proj/.github/workflows/headless-hermes-verify.yml" \
  || { echo "   FAIL a second init overwrote an edited workflow"; exit 1; }
echo "   ok init wrote 6 files; a second run kept the edited workflow"

echo "5) the engine-agnostic orchestrator + aggregator (tri-state + badge)"
# A multi-engine manifest: the same hello addon on every engine the local box can run.
# hermes reuses the napi-host binary from section 3; node/bun are on PATH; electron is pending
# (not installed here) so it must surface as pending, never as verified. The aggregator then
# merges two row matrices (as CI does) and recomputes the badge.
rowdir="$tmp/rows"; mkdir -p "$rowdir"
if [ -n "${host:-}" ] && [ -f "$hello" ]; then
  "$node" "$pkg/bin/headless-hermes.js" verify \
    --engine hermes --json "$tmp/rows/hermes.json" >/dev/null 2>&1 || true
fi
# node + bun rows from the real npm/prebuilt env (whatever is available); a missing engine is pending.
if [ -f "$hello" ]; then
  cat > "$rowdir/multi.json" <<JSON
{ "defaultEngines": ["node","bun","electron"],
  "tests": [ { "script": "$root/napi-addons/hello/demo.js", "addon": "$hello", "expected": "$root/expected/napi-hello.txt" } ] }
JSON
  multi="$($node "$pkg/bin/headless-hermes.js" verify --engine node,bun,electron --json "$rowdir/multi.json" 2>/dev/null || true)"
  if echo "$multi" | "$node" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const m=JSON.parse(s);process.exit(m.order.includes("electron")&&m.engines.electron.tally.pending>0?0:1)})'; then
    echo "   ok verify: an unavailable engine reports pending (never verified)"
  else
    echo "   FAIL the electron row did not report pending"; echo "$multi" | head; exit 1;
  fi
fi
# Aggregator: merge two row matrices, recompute the badge. A known-difference row must not fail it.
cat > "$rowdir/a.json" <<'JSON'
{ "ok": true, "order": ["node"], "engines": { "node": { "rows": [ { "name": "x", "status": "pass", "exitCode": 0 } ], "tally": { "pass": 1, "knownDifference": 0, "fail": 0, "pending": 0, "total": 1 } } }, "meta": { "node": { "version": "v22" } } }
JSON
cat > "$rowdir/b.json" <<'JSON'
{ "ok": true, "order": ["bun"], "engines": { "bun": { "rows": [ { "name": "x", "status": "known-difference", "exitCode": 1, "note": "bun-external-arraybuffer-is-shared" } ], "tally": { "pass": 0, "knownDifference": 1, "fail": 0, "pending": 0, "total": 1 } } }, "meta": { "bun": { "version": "1.1.33" } } }
JSON
"$node" "$root/scripts/engine-matrix-aggregate.js" "$rowdir/a.json" "$rowdir/b.json" --out "$rowdir/merged.json" \
  || { echo "   FAIL the engine-matrix aggregator did not run"; exit 1; }
"$node" -e 'const m=require(process.argv[1]);if(!m.badge||m.badge.endpoint.color!=="#4c1")throw new Error("badge not green for pass+known-diff: "+JSON.stringify(m.badge));console.log("   ok aggregator: a pass + known-difference matrix yields a green badge, not a fail",m.badge.endpoint.message)' "$rowdir/merged.json"

echo "selftest: PASS"
