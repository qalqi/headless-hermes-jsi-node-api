'use strict';
// Cross-engine preload shim, shipped with the package. Loaded ahead of a demo script by the
// engine-agnostic verify orchestrator (lib/engines.js) so the SAME script + .node runs on every
// engine: Node via `node --require`, Bun via `bun --preload`, Electron's main process via
// `ELECTRON_RUN_AS_NODE electron --require`.
//
// It gives the script what napi-host (the headless Hermes runner) gives it:
//   - print(...)     → console.log(...), matching napi-host's stdout.
//   - a global named after each .node in HH_ADDONS (path.delimiter-separated) → require(addon).
//
// The demos are written to prefer the global and fall back to a relative require, so the same
// file runs unmodified on napi-host (Hermes) and on these engines.

const path = require('path');
globalThis.print = (...args) => console.log(...args);
for (const file of (process.env.HH_ADDONS || '').split(path.delimiter).filter(Boolean)) {
  globalThis[path.basename(file, '.node')] = require(path.resolve(file));
}
