#!/usr/bin/env bash
# Build the Node-API conformance table for napi-host from a finished build (scripts/build.sh, then scripts/test.sh).
#   DEMOS_BUILD_DIR   where the demos were built (default: build)
#   OUT_DIR           where node-api-conformance.json/.md go (default: out)
#   VERSION           the napi-host version (default: npm/headless-hermes/package.json's)
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
build="${DEMOS_BUILD_DIR:-$root/build}"
out="${OUT_DIR:-$root/out}"
version="${VERSION:-$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$root/npm/headless-hermes/package.json" | head -n1)}"
mkdir -p "$out"

nm -D "$build/napi-host/napi-host" > "$out/exports.txt"

# Every napi-host demo in test.sh and the addons it loads: "<demo> <addon.node>…" per line.
: > "$out/imports.tsv"
awk '/^check/ && /napi-host\/napi-host/ { line = $0; while (line ~ /\\$/ && (getline next_line) > 0) { sub(/\\$/, "", line); line = line " " next_line }; print line }' \
  "$root/scripts/test.sh" |
while read -r _ demo rest; do
  for word in $rest; do
    case "$word" in
      *.node\"|*.node)
        addon="${word//\"/}"
        addon="${addon//\$out/$build}"
        addon="${addon//\$root/$root}"
        [ -f "$addon" ] || { echo "conformance: $demo: $addon not built" >&2; exit 1; }
        nm -D --undefined-only "$addon" | awk -v d="$demo" '$NF ~ /^(napi_|node_api_)/ { sub(/@.*/, "", $NF); print d "\t" $NF }' >> "$out/imports.tsv"
        ;;
    esac
  done
done
sort -u -o "$out/imports.tsv" "$out/imports.tsv"

python3 "$root/scripts/gen-conformance.py" \
  --exports "$out/exports.txt" \
  --imports "$out/imports.tsv" \
  --napi-host-version "$version" \
  --hermes-commit "$(tr -d '[:space:]' < "$root/HERMES_COMMIT")" \
  --out "$out"
