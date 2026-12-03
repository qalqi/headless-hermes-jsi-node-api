#!/usr/bin/env bash
# react-native-node-api's addon tests on napi-host, compared with Node: fetches the sources at pinned commits and runs
# scripts/compat-rn-node-api.py. Writes <out>/rn-node-api-compat.{md,json}; exits 1 on a new difference or on a known
# issue that no longer happens.
#   scripts/compat-rn-node-api.sh <napi-host> <dir with node_api.h> <out dir>
# Needs git, npm, node, cc and c++.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
host="$1"; include="$2"; out="$3"

# nodejs/node-addon-examples: the commit react-native-node-api copies its examples from
# (packages/node-addon-examples/scripts/copy-examples.mts).
EXAMPLES_REPO=https://github.com/nodejs/node-addon-examples.git
EXAMPLES_SHA=4b7dd86a85644610e6de80154df9acac9329b509
# callstackincubator/react-native-node-api, branch next: its own tests (packages/node-addon-examples/tests).
RN_REPO=https://github.com/callstackincubator/react-native-node-api.git
RN_SHA=b9dd5c54d56464c909dfd3f09ad2886b7ab72942
NODE_ADDON_API=8.9.2
NODE_ADDON_API_SHA1=db7ac94a13ffd9b55e6cb04584bd5ef8e1d74b18

src="$out/src"
mkdir -p "$src"
fetch() { # <repo> <sha> <dir> [<sparse path>]
  if [ "$(git -C "$3" rev-parse HEAD 2>/dev/null)" = "$2" ]; then return; fi
  rm -rf "$3"; git init -q "$3"
  if [ -n "${4:-}" ]; then git -C "$3" sparse-checkout set --no-cone "$4"; fi
  git -C "$3" fetch -q --depth 1 --filter=blob:none "$1" "$2"
  git -C "$3" checkout -q FETCH_HEAD
}
fetch "$EXAMPLES_REPO" "$EXAMPLES_SHA" "$src/node-addon-examples" /src/
fetch "$RN_REPO" "$RN_SHA" "$src/react-native-node-api" /packages/node-addon-examples/tests/

if [ ! -f "$src/node-addon-api/package/napi.h" ]; then
  rm -rf "$src/node-addon-api"; mkdir -p "$src/node-addon-api"
  tgz="$(cd "$src/node-addon-api" && npm pack --silent "node-addon-api@$NODE_ADDON_API")"
  echo "$NODE_ADDON_API_SHA1  $src/node-addon-api/$tgz" | sha1sum -c --quiet
  tar -xzf "$src/node-addon-api/$tgz" -C "$src/node-addon-api"
fi

python3 -I "$root/scripts/compat-rn-node-api.py" --napi-host "$host" --napi-include "$include" \
  --node-addon-api "$src/node-addon-api/package" --examples "$src/node-addon-examples" \
  --rn-tests "$src/react-native-node-api" --hermes-commit "$(tr -d '[:space:]' < "$root/HERMES_COMMIT")" \
  --out "$out/run"
