#!/usr/bin/env bash
# Build the engine-matrix addons to WebAssembly with emnapi (Node-API on wasm32-emscripten), for the
# wasm-* rows: the same C source as the native .node, run by Node, Bun and Deno through emnapi's runtime.
#
#   scripts/engine-matrix-build-wasm.sh     (emcc on PATH: an activated emsdk; emnapi in node_modules)
#
# Outputs build/wasm-addons/<addon>/<name>.mjs (+ .wasm), an Emscripten factory as an ES module.
# Only the single-threaded addon (hello) is built: async and lifecycle start pthreads and use
# threadsafe functions, which on emnapi need a wasm threads build (shared memory and a worker per
# thread). Their wasm cells report pending until that build lands.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
command -v emcc >/dev/null || { echo "engine-matrix-build-wasm: emcc not on PATH (activate an emsdk)" >&2; exit 2; }
emnapi="$(node -e 'console.log(require("path").dirname(require.resolve("emnapi/package.json")))')"

out="$root/build/wasm-addons"
# The addons include "hermes/napi/node_api.h"; on wasm that header is emnapi's.
shim="$root/build/wasm-include/hermes/napi"
mkdir -p "$shim" "$out/hello"
printf '#include <node_api.h>\n' > "$shim/node_api.h"

build() { # $1 relpath-of-.c  $2 out-subdir  $3 out-name
  emcc -O2 -DNAPI_VERSION=8 \
    -I "$root/build/wasm-include" -I "$emnapi/include/node" \
    -L "$emnapi/lib/wasm32-emscripten" --js-library="$emnapi/dist/library_napi.js" \
    -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME="hh_$3" -sENVIRONMENT=node \
    -sEXPORTED_FUNCTIONS="['_malloc','_free','_napi_register_wasm_v1','_node_api_module_get_api_version_v1']" \
    "$root/napi-addons/$2/$1" -lemnapi -o "$out/$2/$3.mjs"
  echo "built $out/$2/$3.mjs"
}

build hello.c hello hello
