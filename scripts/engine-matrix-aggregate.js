#!/usr/bin/env node
'use strict';
// Merge the per-engine matrix JSONs the CI `matrix` job uploads into one canonical
// out/engine-matrix.json, and recompute its badge. Each row ran the orchestrator on the same
// committed .headless/verify.json but restricted to one engine, so the union of their
// `engines` maps (in the SUPPORTED order) is the full matrix.
//
//   node scripts/engine-matrix-aggregate.js <row.json> [<row.json> ...] [--out out/engine-matrix.json]
//
// A row that couldn't run an engine records it as `pending`; the badge never claims a pending
// or failing engine as verified.

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
let enginesMod;
try { enginesMod = require(path.join(ROOT, 'npm', 'headless-hermes', 'lib', 'engines.js')); }
catch { enginesMod = require(path.join(__dirname, '..', 'npm', 'headless-hermes', 'lib', 'engines.js')); }

const args = process.argv.slice(2);
const out = (() => { const i = args.indexOf('--out'); return i >= 0 ? args[i + 1] : path.join(ROOT, 'out', 'engine-matrix.json'); })();
const inputs = args.filter((a) => a !== '--out' && a !== (out) && !a.startsWith('--'));

if (inputs.length === 0) {
  console.error('usage: node scripts/engine-matrix-aggregate.js <row.json>... [--out out/engine-matrix.json]');
  process.exit(2);
}

const merged = { engines: {}, meta: {}, knownDifferences: [], order: [] };
let knownDiffSeen = false;
for (const rel of inputs) {
  const p = path.isAbsolute(rel) ? rel : path.resolve(rel);
  if (!fs.existsSync(p)) { console.error(`aggregate: missing row file ${p}`); process.exit(1); }
  const row = JSON.parse(fs.readFileSync(p, 'utf8'));
  const order = Array.isArray(row.order) && row.order.length ? row.order : Object.keys(row.engines || {});
  // A one-engine row file (engine-matrix-<row>.json) is keyed by its row name, so two versions of one
  // engine (node-20, node-22, node-24) stay two columns instead of the last overwriting the others.
  const rowName = (/engine-matrix-(.+)\.json$/.exec(path.basename(p)) || [])[1];
  for (const eng of order) {
    const key = order.length === 1 && rowName ? rowName : eng;
    if (row.engines && row.engines[eng]) merged.engines[key] = row.engines[eng];
    if (row.meta && row.meta[eng]) merged.meta[key] = row.meta[eng];
  }
  if (Array.isArray(row.knownDifferences) && row.knownDifferences.length) {
    merged.knownDifferences = row.knownDifferences; knownDiffSeen = true;
  }
}
if (!knownDiffSeen && enginesMod.knownDifferences && enginesMod.knownDifferences.entries) {
  merged.knownDifferences = enginesMod.knownDifferences.entries;
}

// Canonical engine order: SUPPORTED, filtered to what actually ran (or is pending).
const SUPPORTED = enginesMod.SUPPORTED || ['hermes', 'node', 'bun', 'deno', 'electron'];
// A row name's engine is its first part (node-22 -> node); unknown engines go last.
const rank = (k) => { let i = SUPPORTED.indexOf(k); if (i < 0) i = SUPPORTED.indexOf(k.split('-')[0]); return i < 0 ? SUPPORTED.length : i; };
merged.order = Object.keys(merged.engines).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'en', { numeric: true }));

merged.ok = merged.order.every((e) => merged.engines[e].tally.fail === 0);
merged.badge = enginesMod.badge(merged, 'verified');
merged.generated = new Date().toISOString();
merged.source = inputs.map((i) => path.isAbsolute(i) ? path.relative(ROOT, i) : i);

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(merged, null, 2) + '\n');

// Human summary.
for (const e of merged.order) {
  const t = merged.engines[e].tally;
  console.log(`${e.padEnd(8)} ${t.pass} pass, ${t.knownDifference} known-diff, ${t.fail} fail${t.pending ? `, ${t.pending} pending` : ''}`);
}
console.log(`\nbadge: ${merged.badge.green ? 'green' : 'RED'} — ${merged.badge.endpoint.message}`);
console.log(`wrote ${path.relative(ROOT, out)}`);
process.exit(merged.ok ? 0 : 1);
