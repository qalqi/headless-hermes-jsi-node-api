#!/usr/bin/env node
'use strict';
// hermes-jsi-host (hermes-jsi-run is its old name, kept).
const { spawnSync } = require('child_process');
const help = require('../lib/help.js');
if (help.isHelp(process.argv.slice(2))) process.exit(help.printHelp(require('..').bin('hermes-jsi-host')));
const r = spawnSync(require('..').bin('hermes-jsi-host'), process.argv.slice(2), { stdio: 'inherit' });
if (r.error) { console.error(r.error.message); process.exit(1); }
process.exit(r.status === null ? 1 : r.status);
