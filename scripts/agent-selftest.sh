#!/usr/bin/env bash
# Agent-integration self-test. No Hermes build required:
#   1. node --check every shipped JS file.
#   2. Boot the MCP server and drive a JSON-RPC session (initialize, tools/list,
#      tools/call for build_info and napi_conformance). These read only JSON, so
#      they run with no platform binary.
#   3. If a napi-host binary is available (HH_NAPI_HOST, or an installed platform
#      package, or a prebuilt build/napi-host/napi-host), do a real `--verify`
#      smoke against a tiny golden manifest. Otherwise print "skip" and pass.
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
  # A trivial golden test: a script that prints a fixed line, no addon.
  printf 'console.log("verify-smoke-ok");' > "$tmp/prog.js"
  printf 'verify-smoke-ok\n' > "$tmp/golden.txt"
  cat > "$tmp/verify.json" <<JSON
{ "engine": {}, "tests": [ { "script": "$tmp/prog.js", "expected": "$tmp/golden.txt" } ] }
JSON
  out="$(HH_NAPI_HOST="$host" "$node" "$pkg/bin/napi-host.js" --verify "$tmp/verify.json" --json)"
  echo "$out"
  echo "$out" | "$node" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);if(j.ok!==true)process.exit(1);if(j.tests[0].ok!==true)process.exit(1);console.log("   ok --verify replay matched the golden output")})'
fi

echo "selftest: PASS"
