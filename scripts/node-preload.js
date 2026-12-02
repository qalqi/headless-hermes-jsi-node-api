// Loaded with `node --require` by scripts/test-node.sh: gives a script what napi-host gives it, so the same file runs
// on both. print() as napi-host's; each addon in HH_ADDONS (path-separated) as a global named after its file.
'use strict';
const path = require('path');
globalThis.print = (...args) => console.log(...args);
for (const file of (process.env.HH_ADDONS || '').split(path.delimiter).filter(Boolean)) {
  globalThis[path.basename(file, '.node')] = require(path.resolve(file));
}
