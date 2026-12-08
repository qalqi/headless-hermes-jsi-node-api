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
  // Every timed sample: "<variant> <kernel> <ns> <checksum>", from interleaved rounds (build.sh).
  const runs = {};
  for (const l of fs.readFileSync(runsFile, 'utf8').trim().split('\n')) {
    const [variant, kernel, ns, sum] = l.split(' ');
    const v = ((runs[kernel] ||= {})[variant] ||= { ns: [], sums: new Set() });
    v.ns.push(Number(ns));
    v.sums.add(sum);
  }
  const q = (xs, p) => {
    const s = [...xs].sort((a, b) => a - b);
    const i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
    return s[lo] + (s[hi] - s[lo]) * (i - lo);
  };
  const stat = (v) => ({ med: q(v.ns, 0.5), p25: q(v.ns, 0.25), p75: q(v.ns, 0.75), n: v.ns.length });
  const ms = (x) => (x / 1e6).toFixed(1);
  const cell = (st) => `${ms(st.med)} (${ms(st.p25)}–${ms(st.p75)})`;
  // A difference whose middle halves overlap is within the runner's noise.
  const versus = (a, b) => `${pct(a.med, b.med)}${a.p25 <= b.p75 && b.p25 <= a.p75 ? ' (noise)' : ''}`;
  const n = Object.values(Object.values(runs)[0] || {})[0]?.ns.length ?? 0;
  lines.push(`### ${target}: time, median ms (p25–p75) of ${n} runs each, interleaved, after a warm-up`, '');
  lines.push('| kernel | native | w2c guard | w2c bounds | bounds vs guard | bounds vs native | checksums |', '|---|---|---|---|---|---|---|');
  for (const [k, v] of Object.entries(runs)) {
    const [nat, grd, bnd] = [v.native, v['w2c-guard'], v['w2c-bounds']].map(stat);
    const all = new Set([...v.native.sums, ...v['w2c-guard'].sums, ...v['w2c-bounds'].sums]);
    const same = all.size === 1;
    if (!same) bad++;
    lines.push(`| ${k} | ${cell(nat)} | ${cell(grd)} | ${cell(bnd)} | ${versus(bnd, grd)} | ${versus(bnd, nat)} | ${same ? 'match' : `DIFFER ${[...all].join('/')}`} |`);
  }
  lines.push('', '`(noise)`: the two builds\' p25–p75 ranges overlap, so the difference is within the runner\'s jitter.');
  lines.push('');
}

console.log(lines.join('\n'));
if (bad) {
  console.error(`${bad} kernel(s) gave different checksums across builds`);
  process.exit(1);
}
