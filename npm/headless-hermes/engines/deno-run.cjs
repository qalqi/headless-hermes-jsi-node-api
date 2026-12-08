'use strict';
// Deno's entry for the engine matrix: Deno has no `--require`, so this loads the same preload the
// other engines get (print + each addon as a global), then the demo script.
//   deno run -A engines/deno-run.cjs <script>
const path = require('path');
require('./preload.js');
require(path.resolve(process.argv[2]));
