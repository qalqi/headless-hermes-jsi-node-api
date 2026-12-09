#!/usr/bin/env node
'use strict';
// The Nitro Modules host on Hermes: hermes-jsi-host with Nitro's core installed (nitro-host/README.md).
const { spawnSync } = require('child_process');
let bin = process.env.HH_NITRO_HOST;
if (!bin) {
  try { bin = require('..').bin('hermes-nitro-host'); }
  catch (e) { console.error(e.message); process.exit(2); }
}
const help = require('../lib/help.js');
if (help.isHelp(process.argv.slice(2))) process.exit(help.printHelp(bin));
const r = spawnSync(bin, process.argv.slice(2), { stdio: 'inherit' });
if (r.error) { console.error(r.error.message); process.exit(1); }
process.exit(r.status === null ? 1 : r.status);
