#!/usr/bin/env node
// Summarize wasm-ios/build.sh output as Markdown (for $GITHUB_STEP_SUMMARY) and fail when a
// wasm2c build's checksum differs from native.
//   node wasm-ios/summarize.js <out-dir>...
'use strict';
const fs = require('fs');
const path = require('path');

const dirs = process.argv.slice(2);
const pct = (a, b) => `${a >= b ? '+' : ''}${(((a - b) / b) * 100).toFixed(1)}%`;
const lines = [];
let bad = 0;

lines.push('## wasm2c on iOS: binary size and bounds-check cost', '');
lines.push('Memory: 8 MiB initial, 16 MiB declared max; `bounds` = mmap + explicit bounds checks (the app mode),',
  '`guard` = mmap + 8 GiB guard reservation and signal handlers (wasm2c\'s default). See `docs/wasm-on-ios.md`.', '');

for (const dir of dirs) {
  const sizesFile = path.join(dir, 'sizes.txt');
  if (!fs.existsSync(sizesFile)) continue;
  const sizes = {};
  let target = '';
  for (const l of fs.readFileSync(sizesFile, 'utf8').trim().split('\n')) {
    const [, t, what, n] = l.split(' ');
    target = t;
    sizes[what] = Number(n);
  }
  lines.push(`### ${target}: size (arm64 unless host)`, '');
  lines.push('| | native | w2c bounds | w2c guard |', '|---|---|---|---|');
  const nm = sizes['native-module-text'];
  lines.push(`| module code (text) | ${nm} | ${sizes['w2c-bounds-module-text']} (${pct(sizes['w2c-bounds-module-text'], nm)}) | ${sizes['w2c-guard-module-text']} (${pct(sizes['w2c-guard-module-text'], nm)}) |`);
  lines.push(`| wasm2c runtime (text) | — | ${sizes['w2c-bounds-runtime-text']} | ${sizes['w2c-guard-runtime-text']} |`);
  const ne = sizes['exe-native-stripped'];
  lines.push(`| whole stripped binary | ${ne} | ${sizes['exe-bounds-stripped']} (${sizes['exe-bounds-stripped'] - ne >= 0 ? '+' : ''}${sizes['exe-bounds-stripped'] - ne} B) | ${sizes['exe-guard-stripped']} (${sizes['exe-guard-stripped'] - ne >= 0 ? '+' : ''}${sizes['exe-guard-stripped'] - ne} B) |`, '');

  const runsFile = path.join(dir, 'runs.txt');
  if (!fs.existsSync(runsFile)) continue;
  const runs = {};
  for (const l of fs.readFileSync(runsFile, 'utf8').trim().split('\n')) {
    const [variant, kernel, ns, sum] = l.split(' ');
    (runs[kernel] ||= {})[variant] = { ns: Number(ns), sum };
  }
  lines.push(`### ${target}: time (best of 5)`, '');
  lines.push('| kernel | native ms | w2c guard ms | w2c bounds ms | bounds vs guard | bounds vs native | checksums |', '|---|---|---|---|---|---|---|');
  for (const [k, v] of Object.entries(runs)) {
    const ms = (x) => (x.ns / 1e6).toFixed(1);
    const same = v.native.sum === v['w2c-bounds'].sum && v.native.sum === v['w2c-guard'].sum;
    if (!same) bad++;
    lines.push(`| ${k} | ${ms(v.native)} | ${ms(v['w2c-guard'])} | ${ms(v['w2c-bounds'])} | ${pct(v['w2c-bounds'].ns, v['w2c-guard'].ns)} | ${pct(v['w2c-bounds'].ns, v.native.ns)} | ${same ? 'match' : `DIFFER ${v.native.sum}/${v['w2c-guard'].sum}/${v['w2c-bounds'].sum}`} |`);
  }
  lines.push('');
}

console.log(lines.join('\n'));
if (bad) {
  console.error(`${bad} kernel(s) gave different checksums across builds`);
  process.exit(1);
}
