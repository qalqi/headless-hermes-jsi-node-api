'use strict';
// The wasm-* rows' entry: each addon in HH_WASM_ADDONS is an Emscripten factory built with emnapi
// (scripts/engine-matrix-build-wasm.sh). It is instantiated, initialised against emnapi's runtime
// context, and set as a global named after the file, as preload.js does for a .node; then the demo
// script runs unchanged.
//   node engines/wasm-run.cjs <script>      bun engines/wasm-run.cjs <script>
//   deno run -A engines/wasm-run.cjs <script>
const path = require('path');
const { pathToFileURL } = require('url');
const { getDefaultContext } = require('@emnapi/runtime');

globalThis.print = (...args) => console.log(...args);

(async () => {
  for (const file of (process.env.HH_WASM_ADDONS || '').split(path.delimiter).filter(Boolean)) {
    // An ES module (EXPORT_ES6), so every host loads it the same way: Deno reads a CommonJS .js as ESM.
    const { default: factory } = await import(pathToFileURL(path.resolve(file)).href);
    const Module = await factory();
    globalThis[path.basename(file, '.mjs')] = Module.emnapiInit({ context: getDefaultContext() });
  }
  await import(pathToFileURL(path.resolve(process.argv[2])).href);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
