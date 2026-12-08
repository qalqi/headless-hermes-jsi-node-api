#!/usr/bin/env node
'use strict';
// Generate the README's facts instead of typing them.
//
// Rewrites the marked blocks of README.md and npm/headless-hermes/README.md. A block is the
// text between <!-- facts:NAME --> and <!-- /facts:NAME -->; this script owns that text
// entirely. Every number the README shows comes from a build artifact or a repo source, never
// from a hand edit:
//
//   platforms      the platforms the release really builds, from .github/workflows/release.yml
//   hermes         the pinned Hermes commit (HERMES_COMMIT) and the HBC bytecode version the
//                  engine's `hermes --version` reports
//   conformance    exported / exercised out of N Node-API functions, from
//                  out/node-api-conformance.json (the table scripts/conformance.sh builds),
//                  falling back to the shipped npm/headless-hermes/conformance.json
//   rn-node-api    the react-native-node-api compat results and known issues, from
//                  out/rn-node-api/run/rn-node-api-compat.json (present once that lands)
//   sanitizers     exactly what runs under ASan/Valgrind, from .github/workflows/napi-asan.yml
//                  (the C addon examples and their stress variants, not node-addon-examples)
//   engines        the multi-engine verification matrix (hermes / node / bun / electron), from
//                  out/engine-matrix.json (the engine-matrix workflow's aggregate) when given
//                  via --engines, else the committed npm/headless-hermes/engines/matrix.json
//   badge          the generated engine-verification badge (a failing engine can never yield a
//                  green one), from the same engine-matrix source
//
// No local Hermes build is required: the bytecode is read from a `hermes` binary (the prebuilt
// one locally, the CI build's binary in CI), and the conformance table is read, not rebuilt.
//
// Usage:
//   node scripts/gen-readme-facts.js                 # rewrite the blocks
//   node scripts/gen-readme-facts.js --check          # CI: fail if a README drifted from the build
//   node scripts/gen-readme-facts.js --engines out/engine-matrix.json   # point the engines/badge
//                                                             blocks at a specific matrix (CI does this)

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

function read(rel) {
  const p = path.join(ROOT, rel);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
}

// ---------------------------------------------------------------------------
// platforms (from release.yml's matrix)
// ---------------------------------------------------------------------------
const PLATFORM = {
  'linux-x64':    ['Linux x64',   'linux-x64'],
  'linux-arm64':  ['Linux arm64',  'linux-arm64'],
  'macos-arm64':  ['macOS arm64',  'darwin-arm64'],
  'darwin-arm64': ['macOS arm64',  'darwin-arm64'],
  'macos-x64':    ['macOS x64',    'darwin-x64'],
  'darwin-x64':   ['macOS x64',    'darwin-x64'],
  'win32-x64':    ['Windows x64',  'win32-x64'],
};
const label = (p) => (PLATFORM[p] ? PLATFORM[p][0] : p);
const npmSuffix = (p) => (PLATFORM[p] ? PLATFORM[p][1] : p.replace(/-/g, ''));

function pretty(platforms) {
  const names = platforms.map(label);
  if (!names.length) return '(none in release.yml)';
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function releasePlatforms() {
  const text = read('.github/workflows/release.yml') || '';
  const found = [...text.matchAll(/platform:\s*([A-Za-z0-9-]+)/g)].map((m) => m[1]);
  const seen = new Set();
  const out = [];
  for (const p of found) if (!seen.has(p)) { seen.add(p); out.push(p); }
  return out;
}

// ---------------------------------------------------------------------------
// hermes (pinned commit + bytecode version from `hermes --version`)
// ---------------------------------------------------------------------------
function hermesFacts(hermesBin) {
  const commit = ((read('HERMES_COMMIT') || '') + '').trim() || 'unknown';
  const short = commit.slice(0, 12);
  let bytecode = null;
  if (hermesBin) {
    try {
      const r = spawnSync(hermesBin, ['--version'], { encoding: 'utf8', timeout: 10000 });
      const m = /bytecode version:\s*(\d+)/i.exec((r.stdout || '') + (r.stderr || ''));
      if (m) bytecode = m[1];
    } catch (e) { bytecode = null; }
  }
  return { commit, short, bytecode, bin: hermesBin };
}

// ---------------------------------------------------------------------------
// conformance (exported / exercised out of N Node-API functions)
// ---------------------------------------------------------------------------
function conformanceFacts(conformancePath) {
  let d = null;
  if (conformancePath && fs.existsSync(conformancePath)) {
    try { d = JSON.parse(fs.readFileSync(conformancePath, 'utf8')); } catch (e) { d = null; }
  }
  if (!d) {
    const p = path.join(ROOT, 'npm', 'headless-hermes', 'conformance.json');
    if (fs.existsSync(p)) { try { d = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { d = null; } }
  }
  if (!d) return null;
  const rows = Array.isArray(d.rows) ? d.rows : (Array.isArray(d.functions) ? d.functions : []);
  let total = d.functions;
  if (!total) total = rows.length;
  let exported = d.exported;
  if (exported === undefined || exported === null) exported = rows.filter((r) => r.exported).length;
  let exercised = d.exercised;
  if (exercised === undefined || exercised === null) exercised = rows.filter((r) => r.exercised_by && r.exercised_by.length).length;
  return { total, exported, exercised, napi_version: d.napi_version || 10 };
}

// ---------------------------------------------------------------------------
// sanitizers (from napi-asan.yml: which C addon examples + stress variants run under ASan/Valgrind)
// ---------------------------------------------------------------------------
function sanitizerFacts() {
  const text = read('.github/workflows/napi-asan.yml') || '';
  const jsSet = new Set([...text.matchAll(/napi-[\w.-]+\/[\w.-]+\.js/g)].map((m) => m[0]));
  const nodeSet = new Set([...text.matchAll(/napi-[\w.-]+\/[\w.-]+\.node/g)].map((m) => m[0]));
  const js = [...jsSet].sort();
  const nodes = [...nodeSet].sort();
  const examples = new Set();
  for (const p of [...jsSet, ...nodeSet]) {
    const m = /^napi-[\w.-]+\/([^\/]+)/.exec(p);
    if (m) examples.add(m[1]);
  }
  return { js, nodes, examples: [...examples].sort() };
}

// ---------------------------------------------------------------------------
// react-native-node-api (results + known issues; present once that lands)
// ---------------------------------------------------------------------------
function rnNodeApiFacts(p) {
  if (p && fs.existsSync(p)) {
    try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; }
  }
  return null;
}

// ---------------------------------------------------------------------------
// engine matrix (multi-engine verification + badge; the portability proof)
// ---------------------------------------------------------------------------
// Deterministic source resolution so two jobs never disagree: an explicit --engines path wins
// (CI passes out/engine-matrix.json); otherwise the committed baseline
// npm/headless-hermes/engines/matrix.json. A missing/unparseable file degrades to a pending
// sentinel, never a crash.
function engineMatrixFacts(enginesPath) {
  const candidates = enginesPath
    ? [enginesPath, path.join(ROOT, 'npm', 'headless-hermes', 'engines', 'matrix.json')]
    : [path.join(ROOT, 'npm', 'headless-hermes', 'engines', 'matrix.json')];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) {
      try {
        const d = JSON.parse(fs.readFileSync(p, 'utf8'));
        if (d && (Array.isArray(d.order) || d.engines)) return d;
      } catch (e) { /* keep looking */ }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Block renderers: each returns the block body (no markers) as an array of lines.
// ---------------------------------------------------------------------------
function blockPlatforms(f) {
  return [`Tested on ${pretty(f.platforms)} (no Windows yet; pull requests welcome).`];
}

function blockReleasePlatforms(f) {
  return [pretty(f.platforms)];
}

function blockHermes(f) {
  const h = f.hermes;
  const bc = h.bytecode ? `HBC bytecode version ${h.bytecode}` : 'HBC bytecode version: run `hermes --version`';
  return [`Currently pinned to Hermes \`static_h\` [\`${h.short}\`](https://github.com/facebook/hermes/commit/${h.commit}): ${bc}.`];
}

function blockConformance(f) {
  const c = f.conformance;
  if (!c) return ['Node-API conformance table: not available in this build.'];
  const allExported = c.exported === c.total && c.exported;
  const exp = allExported
    ? `all ${c.total} functions of Node-API ${c.napi_version}`
    : `${c.exported} of ${c.total} functions of Node-API ${c.napi_version}`;
  const ex = `${c.exercised} of them are exercised by the examples in \`scripts/test.sh\``;
  return [
    `\`hermes-napi-host\` exports ${exp}; ${ex}.`,
    'Each [release](https://github.com/qalqi/headless-hermes-jsi-node-api/releases) attaches ' +
    '`node-api-conformance.md` and `.json`: for every function, the Node-API version it arrived in, whether ' +
    '`hermes-napi-host` exports it, which tested examples call it, and the known differences (external strings are ' +
    'always copied; `napi_adjust_external_memory` only keeps a count).',
  ];
}

function blockSanitizers(f) {
  const s = f.sanitizers;
  const ex = s.examples.map((e) => `\`napi-addons/${e}\``).join(', ');
  return [
    `Memory-checked in CI (the \`napi-asan\` workflow): the C addon examples${ex ? ` (${ex})` : ''} and their ` +
    'stress variants run under AddressSanitizer/LeakSanitizer and Valgrind. `hermes-napi-host` and its C ' +
    'addons are instrumented; the pinned Hermes is whole-archived in and uninstrumented, so a gate ' +
    "fails only when a leak points at this project's source (not the engine's GC heap).",
  ];
}

// The react-native-node-api compat table is a top-level JSON list (one row per
// example/test): { name, status, known }. status is pass | fail | known-issue |
// resolved. A known-issue row's `known` carries the category and, for upstream
// bugs, an `upstreamIssue` link. When the source JSON doesn't exist (a local run
// without a Hermes build), the block renders this pending sentinel; --check skips
// a block still at the sentinel (bootstrap) so the first CI run passes, and the
// block arms itself once a maintainer regenerates the README with the JSON.
const RN_PENDING =
  'The `react-native-node-api` compatibility results and known issues are generated into this table ' +
  'from `out/rn-node-api/run/rn-node-api-compat.json` (built in CI); regenerate the README after a build to populate it.';

function blockRnNodeApi(f) {
  const r = f['rn-node-api'];
  if (!Array.isArray(r) || r.length === 0) return [RN_PENDING];
  const statusOf = (row) => {
    switch (row.status) {
      case 'fail': return '**fail**';
      case 'resolved': return 'resolved (no longer happens)';
      case 'known-issue': return `known: \`${(row.known && (row.known.id || row.known.category)) || 'known issue'}\``;
      default: return row.status || 'pass';
    }
  };
  const issueLink = (row) => {
    const k = row.known || {};
    const cat = k.category || '-';
    if (!k.upstreamIssue) return cat;
    const m = /github\.com\/([^/]+\/[^/]+)\/issues\/(\d+)/.exec(k.upstreamIssue);
    return `${cat}: [${m ? `${m[1]}#${m[2]}` : 'upstream issue'}](${k.upstreamIssue})`;
  };
  const rows = r;
  const byStatus = (s) => rows.filter((x) => x.status === s);
  const summary =
    `Running \`react-native-node-api\`'s ${rows.length} addon examples/tests against this host: ` +
    `${rows.length - byStatus('fail').length - byStatus('known-issue').length - byStatus('resolved').length} pass, ` +
    `${byStatus('known-issue').length} known issue${byStatus('known-issue').length === 1 ? '' : 's'}, ` +
    `${byStatus('resolved').length} known issue${byStatus('resolved').length === 1 ? '' : 's'} no longer happen` +
    `${byStatus('resolved').length === 1 ? 's' : ''}, ` +
    `${byStatus('fail').length} new fail${byStatus('fail').length === 1 ? 'ure' : 'ures'}.`;
  const lines = [summary, ''];
  const interesting = rows.filter((x) => x.status && x.status !== 'pass');
  if (interesting.length) {
    lines.push('| Example / test | Status | Why |');
    lines.push('|---|---|---|');
    for (const row of interesting) lines.push(`| \`${row.name}\` | ${statusOf(row)} | ${issueLink(row)} |`);
  } else {
    lines.push('All examples and tests pass on both hosts; no known issues.');
  }
  lines.push('');
  lines.push('Each run keeps its output in the CI `rn-node-api-compat` artifact: `work/<test>/node.out`, `napi-host.out` and `build.log`.');
  return lines;
}

function blockNpmPlatforms(f) {
  const lines = ['| Platform | Package (installed for you) |', '|---|---|'];
  for (const p of f.platforms) {
    lines.push(`| ${label(p)} | [\`@qalqi/headless-hermes-${npmSuffix(p)}\`](https://www.npmjs.com/package/@qalqi/headless-hermes-${npmSuffix(p)}) |`);
  }
  lines.push('');
  lines.push('Each has `bin/` (`hermes`, `hermesc`, `hermes-napi-host`, `hermes-jsi-host`, and on Linux `hermes-nitro-host`), `lib/libhermesvm` and `include/` ' +
    '(JSI, Hermes, Node-API, `headless_hermes.h`); on Linux also `lib/libNitroModules` and `include/NitroModules/`.');
  lines.push('npm picks the one for your machine; you only ever install `@qalqi/headless-hermes`.');
  return lines;
}

// Engine-matrix pending sentinel: rendered when no matrix is available in this build; --check
// skips a block still at the sentinel (bootstrap) so the first CI run passes, and the block arms
// itself once a maintainer regenerates the README with the aggregate present.
const ENGINES_PENDING =
  'The multi-engine verification matrix is generated from `out/engine-matrix.json` ' +
  "(the `engine-matrix` workflow's aggregate, or `npm/headless-hermes/engines/matrix.json` as a baseline); " +
  'regenerate the README after a build to populate it.';

function blockEngines(f) {
  const m = f.engines;
  if (!m || !m.order || !m.order.length) return [ENGINES_PENDING];
  const lines = [];
  lines.push('| Engine | Tests | Result | Known differences |');
  lines.push('|---|---|---|---|');
  for (const eng of m.order) {
    const e = m.engines[eng];
    const t = e.tally;
    let result;
    if (t.fail > 0) result = `**fail** (${t.fail})`;
    else if (t.pending > 0 && t.pass + t.knownDifference === 0) result = `pending (${t.pending}) \u2014 not run here`;
    else if (t.pending > 0) {
      // Ran, with some tests it can't run yet: say what passed, and why the rest wait (the rows' own note).
      const why = [...new Set(e.rows.filter((r) => r.status === 'pending' && r.note).map((r) => r.note))];
      result = `${t.pass} pass${t.knownDifference ? `, ${t.knownDifference} known-diff` : ''}, ${t.pending} pending${why.length === 1 ? ` (${why[0]})` : ''}`;
    }
    else if (t.knownDifference > 0) result = `pass, ${t.knownDifference} known-diff`;
    else result = 'pass';
    // Stable ids only (from engines/known-differences.json), deduped; the human-readable reasons
    // live in that catalog, so a reworded note never flips --check.
    const kd = [];
    for (const r of e.rows) {
      if (r.status === 'known-difference' && r.note) {
        for (const id of r.note.split(',').map((s) => s.trim()).filter(Boolean)) {
          if (!kd.includes(id)) kd.push(id);
        }
      }
    }
    lines.push(`| \`${eng}\` | ${t.total} | ${result} | ${kd.length ? kd.map((id) => `\`${id}\``).join(', ') : '\u2014'} |`);
  }
  lines.push('');
  lines.push('Each test set (`.headless/verify.json`) runs the *same* `.node` on every listed engine; ' +
    'a row that hits a documented Node-API behavioral difference is **known-difference**, not a failure. ' +
    'See [`docs/engine-matrix.md`](docs/engine-matrix.md) and ' +
    '[`engines/known-differences.json`](npm/headless-hermes/engines/known-differences.json).');
  return lines;
}

function blockBadge(f) {
  const m = f.engines;
  if (!m || !m.badge || !m.badge.markdown) return [ENGINES_PENDING];
  // The badge is generated from the matrix; render its markdown (which carries its own
  // "do not hand-edit" comment) and its endpoint JSON.
  const lines = m.badge.markdown.split('\n');
  const ep = m.badge.endpoint || {};
  lines.push('');
  lines.push(`<!-- generated endpoint: \`${ep.label} | ${ep.message}\` (${ep.color === '#4c1' ? 'green' : 'red'}) -->`);
  lines.push('A failing engine can never yield a green badge; a pending engine is disclosed, never claimed as verified.');
  return lines;
}

function blockMap(f) {
  return {
    'platforms': blockPlatforms(f),
    'release-platforms': blockReleasePlatforms(f),
    'hermes': blockHermes(f),
    'conformance': blockConformance(f),
    'sanitizers': blockSanitizers(f),
    'rn-node-api': blockRnNodeApi(f),
    'npm-platforms': blockNpmPlatforms(f),
    'engines': blockEngines(f),
    'badge': blockBadge(f),
  };
}

// The bootstrap sentinels: a block still at one of these is not yet armed (its source JSON
// hasn't landed), so --check reports a note instead of drift.
const PENDING_SENTINELS = new Set([RN_PENDING, ENGINES_PENDING]);

// ---------------------------------------------------------------------------
function replaceBlock(text, name, bodyLines) {
  const openM = `<!-- facts:${name} -->`;
  const closeM = `<!-- /facts:${name} -->`;
  const i = text.indexOf(openM);
  const j = text.indexOf(closeM);
  if (i < 0 || j < 0) return null; // this file doesn't manage that fact
  const lineOpenEnd = text.indexOf('\n', i) + 1;      // just past the open-marker line
  const lineCloseStart = text.lastIndexOf('\n', j - 1) + 1; // start of the close-marker line
  const body = bodyLines.join('\n');
  const newText = text.slice(0, lineOpenEnd) + body + '\n' + text.slice(lineCloseStart);
  return { newText, expected: body, current: text.slice(lineOpenEnd, lineCloseStart) };
}

function compute(argv) {
  const args = argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
  const check = args.includes('--check');

  let hermesBin = opt('--hermes-bin');
  if (!hermesBin) {
    for (const cand of ['.hermes/build/bin/hermes', 'build/bin/hermes']) {
      const p = path.join(ROOT, cand);
      if (fs.existsSync(p)) { hermesBin = p; break; }
    }
  }
  let conf = opt('--conformance') || 'out/node-api-conformance.json';
  if (!fs.existsSync(path.resolve(ROOT, conf))) conf = 'npm/headless-hermes/conformance.json';
  const rn = opt('--rn-node-api') || 'out/rn-node-api/run/rn-node-api-compat.json';
  const enginesPath = opt('--engines'); // out/engine-matrix.json in CI; falls back to the baseline
  // --only a,b,c: restrict to just these blocks (for a targeted regeneration that must not touch the
  // populated blocks another job owns). No --only = every block, as before.
  const onlyRaw = opt('--only');
  const only = onlyRaw ? new Set(onlyRaw.split(',').map((s) => s.trim()).filter(Boolean)) : null;

  const files = (() => {
    const fi = args.indexOf('--files');
    return fi >= 0 ? args.slice(fi + 1) : ['README.md', 'npm/headless-hermes/README.md'];
  })();

  const f = {
    platforms: releasePlatforms(),
    hermes: hermesFacts(hermesBin),
    conformance: conformanceFacts(path.resolve(ROOT, conf)),
    sanitizers: sanitizerFacts(),
    'rn-node-api': rnNodeApiFacts(path.resolve(ROOT, rn)),
    engines: engineMatrixFacts(enginesPath ? path.resolve(ROOT, enginesPath) : null),
  };
  return { f, check, files, only };
}

function main() {
  const { f, check, files, only } = compute(process.argv);
  const allBlocks = blockMap(f);
  const blocks = only ? Object.fromEntries(Object.entries(allBlocks).filter(([k]) => only.has(k))) : allBlocks;
  let drift = 0;
  for (const rel of files) {
    const p = path.join(ROOT, rel);
    let text = fs.readFileSync(p, 'utf8');
    let managed = 0;
    for (const [name, lines] of Object.entries(blocks)) {
      const r = replaceBlock(text, name, lines);
      if (!r) continue;
      managed += 1;
      if (check) {
        const c = r.current.trim();
        const e = r.expected.trim();
        if (PENDING_SENTINELS.has(c)) {
          // Bootstrap: the block is still at a pending sentinel (its source JSON hasn't landed
          // or a build isn't available). Don't gate it yet; it arms itself once a maintainer
          // regenerates the README with the source present.
          if (e !== c) console.log(`note   ${rel}  [${name}]  still at the pending sentinel; the build has data to populate it`);
        } else if (e !== c) {
          console.log(`DRIFT  ${rel}  [${name}]`);
          console.log(`  committed: ${JSON.stringify(c.slice(0, 120))}`);
          console.log(`  build:     ${JSON.stringify(e.slice(0, 120))}`);
          drift += 1;
        }
      } else {
        text = r.newText;
      }
    }
    if (!check) {
      fs.writeFileSync(p, text);
      console.log(`wrote ${rel} (${managed} blocks)`);
    }
  }
  if (check) {
    if (drift) {
      console.log(`gen-readme-facts: ${drift} block(s) drifted from the build; rerun without --check to update.`);
      process.exit(1);
    }
    console.log('gen-readme-facts: all README blocks match the build.');
  }
}

if (require.main === module) main();
module.exports = { compute, blockMap, replaceBlock, main, RN_PENDING, ENGINES_PENDING };
