#!/usr/bin/env bash
# Build the engine-matrix addons to WebAssembly with emnapi (Node-API on wasm32-emscripten), for the
# wasm-* rows: the same C source as the native .node, run by Node, Bun and Deno through emnapi's runtime.
#
#   scripts/engine-matrix-build-wasm.sh     (emcc on PATH: an activated emsdk; emnapi in node_modules)
#
# Outputs build/wasm-addons/<addon>/<name>.mjs (+ .wasm), an Emscripten factory as an ES module.
# hello is single-threaded. async and lifecycle start pthreads and use async work and threadsafe
# functions, so they are a wasm threads build: -pthread with emnapi's multithreaded library
# (libemnapi-mt), shared memory, and one worker_threads Worker per pthread, started on demand
# (PTHREAD_POOL_SIZE=0, so loading the module does not wait on workers). scripts/wasm/bun-pthread-pre.js
# lets the pthread workers receive their messages on Bun.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
command -v emcc >/dev/null || { echo "engine-matrix-build-wasm: emcc not on PATH (activate an emsdk)" >&2; exit 2; }
emnapi="$(node -e 'console.log(require("path").dirname(require.resolve("emnapi/package.json")))')"

out="$root/build/wasm-addons"
# The addons include "hermes/napi/node_api.h"; on wasm that header is emnapi's.
shim="$root/build/wasm-include/hermes/napi"
mkdir -p "$shim" "$out/hello" "$out/async" "$out/lifecycle"
printf '#include <node_api.h>\n' > "$shim/node_api.h"

build() { # $1 relpath-of-.c  $2 out-subdir  $3 out-name  [$4 threads]
  local lib=emnapi threads=()
  if [ "${4:-}" = threads ]; then
    lib=emnapi-mt
    threads=(-pthread -sPTHREAD_POOL_SIZE=0 --pre-js "$root/scripts/wasm/bun-pthread-pre.js")
  fi
  emcc -O2 -DNAPI_VERSION=8 "${threads[@]}" \
    -I "$root/build/wasm-include" -I "$emnapi/include/node" \
    -L "$emnapi/lib/wasm32-emscripten" --js-library="$emnapi/dist/library_napi.js" \
    -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME="hh_$3" -sENVIRONMENT=node,worker \
    -sEXPORTED_FUNCTIONS="['_malloc','_free','_napi_register_wasm_v1','_node_api_module_get_api_version_v1']" \
    "$root/napi-addons/$2/$1" -l"$lib" -o "$out/$2/$3.mjs"
  echo "built $out/$2/$3.mjs"
}

build hello.c hello hello
build async.c async async_addon threads
build lifecycle.c lifecycle lifecycle threads
