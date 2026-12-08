'use strict';
// Deno's entry for the engine matrix. Deno has no `--require`, and it reads a `.js` file as an ES
// module (so preload.js, which uses require, can't be loaded from here): this file does what the
// preload does (print, each .node in HH_ADDONS as a global), then imports the demo script.
//   deno run -A engines/deno-run.cjs <script>
const path = require('path');
const { pathToFileURL } = require('url');

globalThis.print = (...args) => console.log(...args);
for (const file of (process.env.HH_ADDONS || '').split(path.delimiter).filter(Boolean)) {
  globalThis[path.basename(file, '.node')] = require(path.resolve(file));
}
import(pathToFileURL(path.resolve(process.argv[2])).href).catch((e) => { console.error(e && e.stack || e); process.exit(1); });
