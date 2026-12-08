#!/usr/bin/env node
'use strict';
// The Nitro Modules host on Hermes: hermes-jsi-host with Nitro's core installed (nitro-host/README.md).
const fs = require('fs');
const { spawnSync } = require('child_process');
const bin = require('..').bin('hermes-nitro-host');
if (!fs.existsSync(bin)) {
  console.error('hermes-nitro-host is packaged for Linux (x64, arm64) only so far; on this platform build it from nitro-host/ (see its README)');
  process.exit(2);
}
const r = spawnSync(bin, process.argv.slice(2), { stdio: 'inherit' });
if (r.error) { console.error(r.error.message); process.exit(1); }
process.exit(r.status === null ? 1 : r.status);
