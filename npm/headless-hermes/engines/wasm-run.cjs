'use strict';
// The wasm-* rows' entry: each addon in HH_WASM_ADDONS is an Emscripten factory built with emnapi
// (scripts/engine-matrix-build-wasm.sh). It is instantiated, initialised against emnapi's runtime
// context, and set as a global named after the file, as preload.js does for a .node; then the demo
// script runs unchanged.
//   node engines/wasm-run.cjs <script>      bun engines/wasm-run.cjs <script>
//   deno run -A engines/wasm-run.cjs <script>
const path = require('path');
const { getDefaultContext } = require('@emnapi/runtime');

globalThis.print = (...args) => console.log(...args);

(async () => {
  for (const file of (process.env.HH_WASM_ADDONS || '').split(path.delimiter).filter(Boolean)) {
    const factory = require(path.resolve(file));
    const Module = await factory();
    globalThis[path.basename(file, '.js')] = Module.emnapiInit({ context: getDefaultContext() });
  }
  require(path.resolve(process.argv[2]));
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
