'use strict';
// lib/engines.js — the engine-agnostic verify orchestrator.
//
// Runs the SAME {script, addon, args, expected} set from a .headless/verify.json manifest
// through each native N-API engine that can load a .node today, and aggregates a per-engine
// tri-state: pass / known-difference / fail. The per-test engines are declared on the manifest
// (per test, or a top-level default); a legacy manifest with no engine declaration runs
// Hermes only, byte-for-byte as before.
//
// The engines:
//   hermes   -> the installed/prebuilt napi-host (lib/verify.js runTest; unchanged behavior)
//   node     -> `node --require <engines/preload.js> <script>`
//   bun      -> `bun  --preload <engines/preload.js> <script>`
//   electron -> `ELECTRON_RUN_AS_NODE=1 electron --require <engines/preload.js> <script>`
//   deno     -> `deno run -A <engines/deno-run.cjs> <script>` (Deno has no --require; the entry loads the preload)
//   wasm-<h> -> host h (node, bun, deno, electron) runs <engines/wasm-run.cjs> <script>: the addon built to wasm with emnapi
//               (a test's `wasmAddon`); a test with no wasm build is pending on these rows
//                (main process only; renderer / contextIsolation are out of scope)
//
// A row that misses the golden is reclassified to known-difference only when it matches a
// documented Node-API behavioral difference in engines/known-differences.json — the same
// honest tri-state the per-build conformance table uses. A failing engine never yields a
// green badge; an engine that could not run (binary absent) is pending and is disclosed,
// never counted as verified.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

let verify;
try { verify = require('./verify.js'); }
catch { verify = require(path.join(__dirname, 'verify.js')); }

const ROOT = path.join(__dirname, '..');

function loadKnownDifferences() {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'engines', 'known-differences.json'), 'utf8')); }
  catch { return { entries: [] }; }
}

function preloadPath() { return path.join(ROOT, 'engines', 'preload.js'); }

// An engine binary: env override first (CI points each at a pinned build), else on PATH.
function engineBin(engine) {
  const o = { hermes: 'HH_NAPI_HOST', node: 'HH_NODE', bun: 'HH_BUN', deno: 'HH_DENO', electron: 'HH_ELECTRON' };
  if (o[engine] && process.env[o[engine]]) return process.env[o[engine]];
  return engine === 'electron' ? 'electron' : engine === 'node' ? 'node' : engine;
}

// The version a matrix report should stamp: best-effort, never fatal. Hermes is special:
// napi-host treats `--version` as a script path, so its identity comes from the env pin or
// the installed platform package's BUILD-INFO, not from running the binary.
function engineVersion(engine) {
  if (engine.startsWith('wasm-')) { const v = engineVersion(engine.slice('wasm-'.length)); return v ? `emnapi on ${v}` : null; }
  if (engine === 'hermes') {
    if (process.env.HH_HERMES_COMMIT) return process.env.HH_HERMES_COMMIT.slice(0, 12);
    try {
      let hh;
      try { hh = require('..'); } catch { hh = require(path.join(ROOT, 'index.js')); }
      const info = hh.buildInfo();
      const c = info.hermes && info.hermes.commit;
      if (c) return c.slice(0, 12);
      const t = String(info.text || '');
      const m = /Hermes commit:\s*([0-9a-f]{40})/.exec(t);
      if (m) return m[1].slice(0, 12);
      return null;
    } catch { return null; }
  }
  try {
    // Electron prints its version as Node does only in Node mode; otherwise it starts Chromium.
    const env = engine === 'electron' ? Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' }) : process.env;
    const r = spawnSync(engineBin(engine), ['--version'], { encoding: 'utf8', timeout: 15000, env });
    const out = `${r.stdout || ''}\n${r.stderr || ''}`.trim();
    return out ? out.split('\n')[0] : null;
  } catch { return null; }
}

// Which engines a test runs on. Explicit per-test wins; then the manifest default; a manifest
// with no engine information at all is the legacy Hermes-only form.
function testEngines(test, manifest) {
  if (Array.isArray(test.engines) && test.engines.length) return test.engines.slice();
  if (test.engine) return [test.engine];
  if (Array.isArray(manifest.engines) && manifest.engines.length) return manifest.engines.slice();
  if (Array.isArray(manifest.defaultEngines) && manifest.defaultEngines.length) return manifest.defaultEngines.slice();
  return ['hermes'];
}

function normalize(s) { return String(s || '').replace(/\r\n/g, '\n'); }

function matchKnown(known, engine, text) {
  return (known.entries || []).filter((e) => e.engine === engine && e.signal && text.includes(e.signal));
}

// The golden a test diffs against. Returns { p, want } where want is null when the file is
// missing (a missing golden is a hard fail, reported by the caller — never a crash).
function goldenOf(t, cwd) {
  if (!t.expected) return null;
  const p = path.isAbsolute(t.expected) ? t.expected : path.join(cwd, t.expected);
  let want = null;
  if (fs.existsSync(p)) { try { want = normalize(fs.readFileSync(p, 'utf8')); } catch { want = null; } }
  return { p, want };
}

// The command that runs <script> on a non-Hermes engine (node, bun, deno, electron, wasm-<host>), with
// `addons` (.node) or `wasmAddons` (emnapi .mjs) set as globals named after each file, as the Hermes
// hosts do. Shared by verify (runForeign) and `headless-hermes host`.
function foreignCommand(engine, script, { addons = [], wasmAddons = [], args: scriptArgs = [], gc = false } = {}) {
  const wasm = engine.startsWith('wasm-');
  const host = wasm ? engine.slice('wasm-'.length) : engine;
  const bin = engineBin(host);
  const args = [];
  if (wasm) {
    const entry = path.join(ROOT, 'engines', 'wasm-run.cjs');
    if (host === 'deno') args.push('run', '-A', entry, script);
    else args.push(entry, script);
  } else if (engine === 'bun') args.push('--preload', preloadPath(), script);
  else if (engine === 'deno') args.push('run', '-A', path.join(ROOT, 'engines', 'deno-run.cjs'), script);
  else args.push('--require', preloadPath(), script);
  if (scriptArgs && scriptArgs.length) args.push('--', ...scriptArgs);
  const env = Object.assign({}, process.env, wasm
    ? { HH_WASM_ADDONS: wasmAddons.join(path.delimiter) }
    : { HH_ADDONS: addons.join(path.delimiter) });
  if (engine === 'node' && gc) env.NODE_OPTIONS = `${env.NODE_OPTIONS || ''} --expose-gc`.trim();
  if (host === 'electron') env.ELECTRON_RUN_AS_NODE = '1';
  return { bin, args, env };
}

// One (engine, test) run on a non-Hermes engine. Returns {status, stdout, stderr, exitCode, note}.
function runForeign(engine, t, cwd, known) {
  const wasm = engine.startsWith('wasm-');
  if (wasm && !t.wasmAddon) {
    return { status: 'pending', exitCode: null, stdout: '', stderr: '', note: t.wasmPending || 'no wasm build of this addon yet' };
  }
  const { bin, args, env } = foreignCommand(engine, t.script, {
    addons: wasm ? [] : (t.addon ? [t.addon] : []),
    wasmAddons: wasm ? [t.wasmAddon] : [],
    args: t.args,
    gc: t.gc,
  });
  const r = spawnSync(bin, args, {
    encoding: 'utf8',
    cwd: t.cwd || cwd,
    timeout: t.timeoutMs || 120000,
    env,
  });
  if (r.error) {
    if (r.error.code === 'ETIMEDOUT') return { status: 'fail', exitCode: null, stdout: r.stdout || '', stderr: `timed out`, note: `timed out after ${(t.timeoutMs || 120000) / 1000} s` };
    if (r.error.code === 'ENOENT') return { status: 'pending', exitCode: null, stdout: '', stderr: `engine not found: ${bin}`, note: `${engine} binary '${bin}' not available here` };
    return { status: 'fail', exitCode: 2, stdout: r.stdout || '', stderr: r.error.message, note: `spawn ${engine} failed` };
  }
  const stdout = r.stdout || '';
  const stderr = r.stderr || '';
  const g = goldenOf(t, t.cwd || cwd);
  let status = 'pass';
  let note = '';
  if (g && g.want === null) {
    status = 'fail'; note = `golden file not found: ${g.p}`;
  } else if (r.status !== 0) {
    const m = matchKnown(known, engine, `${stdout}\n${stderr}`);
    if (m.length) { status = 'known-difference'; note = m.map((e) => e.id).join(', '); }
    else { status = 'fail'; note = r.status === null ? `${engine} killed by ${r.signal}` : `${engine} exited ${r.status}`; }
  } else if (g) {
    if (normalize(stdout) !== g.want) {
      const m = matchKnown(known, engine, `${stdout}\n${stderr}`);
      if (m.length) { status = 'known-difference'; note = m.map((e) => e.id).join(', '); }
      else { status = 'fail'; note = `output differs from ${t.expected}`; }
    }
  }
  return { status, exitCode: r.status, stdout, stderr, note };
}

// One (engine, test) run, across all engines. hermes reuses verify.runTest so its behavior is
// byte-identical to `napi-host --verify`.
function runOnEngine(engine, t, cwd, known) {
  if (engine === 'hermes') {
    const r = verify.runTest(t, cwd);
    let status = r.ok ? 'pass' : 'fail';
    let note = r.ok ? '' : r.reason || '';
    if (!r.ok) {
      const m = matchKnown(known, 'hermes', `${r.stdout}\n${r.stderr}`);
      if (m.length) { status = 'known-difference'; note = m.map((e) => e.id).join(', '); }
    }
    return { status, exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, note };
  }
  return runForeign(engine, t, cwd, known);
}

// Run the whole manifest on the given engines (default: every engine the manifest declares;
// a legacy manifest defaults to hermes only). Returns the aggregated matrix, including its
// generated badge (a failing engine can never yield a green badge).
function runMatrix(manifest, cwd, opts = {}) {
  const known = loadKnownDifferences();
  const manifestPath = opts.manifestPath || null;
  const engines = (opts.engines && opts.engines.length) ? opts.engines.slice() : defaultEngines(manifest);
  const meta = {};
  for (const eng of engines) {
    meta[eng] = { version: engineVersion(eng) };
  }
  const perEngine = {};
  for (const eng of engines) {
    const rows = [];
    for (const t of manifest.tests) {
      const forTest = testEngines(t, manifest).includes(eng) ? runOnEngine(eng, t, cwd, known) : null;
      if (forTest) rows.push({ name: t.script, ...forTest, engines: testEngines(t, manifest) });
    }
    perEngine[eng] = { rows, tally: tally(rows) };
  }
  const ok = Object.keys(perEngine).every((e) => perEngine[e].tally.fail === 0);
  const matrix = {
    ok,
    engines: perEngine,
    meta,
    order: engines,
    knownDifferences: known.entries || [],
    note: manifest.tests.length ? undefined : 'no tests yet in the manifest',
    manifestPath,
    generated: new Date().toISOString(),
  };
  matrix.badge = badge(matrix, 'verified');
  return matrix;
}

function defaultEngines(manifest) {
  if (Array.isArray(manifest.engines) && manifest.engines.length) return manifest.engines.slice();
  if (Array.isArray(manifest.defaultEngines) && manifest.defaultEngines.length) return manifest.defaultEngines.slice();
  return ['hermes'];
}

function tally(rows) {
  const t = { pass: 0, knownDifference: 0, fail: 0, pending: 0, total: rows.length };
  for (const r of rows) {
    if (r.status === 'pass') t.pass++;
    else if (r.status === 'known-difference') t.knownDifference++;
    else if (r.status === 'pending') t.pending++;
    else t.fail++;
  }
  return t;
}

// Badge: a self-contained shields.io endpoint JSON + an inline SVG + a markdown snippet, all
// generated from the actual matrix. Any engine with a fail makes the badge red; engines that
// only show known-differences are listed but their differences are disclosed; engines that
// could not run (pending) are never claimed as verified.
function badge(matrix, label) {
  const clean = matrix.order.filter((e) => matrix.engines[e].tally.fail === 0 && matrix.engines[e].tally.pending === 0 && matrix.engines[e].tally.knownDifference === 0);
  const known = matrix.order.filter((e) => matrix.engines[e].tally.fail === 0 && matrix.engines[e].tally.pending === 0 && matrix.engines[e].tally.knownDifference > 0);
  const failed = matrix.order.filter((e) => matrix.engines[e].tally.fail > 0);
  const pending = matrix.order.filter((e) => matrix.engines[e].tally.pending > 0);
  const green = failed.length === 0;
  const verified = [...clean, ...known];
  const color = green ? '#4c1' : '#e05d44';
  const knownNote = known.length ? ` (${known.map((e) => `${e} known`).join(', ')})` : '';
  const message = green
    ? `verified on ${verified.join(' \u00b7 ') || 'n/a'}${knownNote}`
    : `${failed.length} engine(s) failing`;
  return {
    endpoint: { schemaVersion: 1, label: label || 'verified', message, color },
    svg: svgBadge(label || 'verified', message, green ? '#4c1' : '#e05d44'),
    markdown: svgMarkdown(matrix, clean, known, failed, pending, green),
    counts: { clean, known, failed, pending },
    green,
  };
}

function svgBadge(labelText, msgText, color) {
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const w = 12 + msgText.length * 6;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w + 60}" height="20">` +
    `<rect width="${w + 60}" height="20" rx="3" fill="#555"/>` +
    `<rect x="${w}" width="${60}" height="20" rx="3" fill="${color}"/>` +
    `<g fill="#fff" font-family="Verdana,Arial,sans-serif" font-size="11">` +
    `<text x="6" y="14">${esc(labelText)}</text>` +
    `<text x="${w + 6}" y="14">${esc(msgText)}</text></g></svg>`;
}

function svgMarkdown(matrix, clean, known, failed, pending, green) {
  const lines = [
    `<!-- headless-hermes engine-verification badge (generated; do not hand-edit) -->`,
  ];
  if (green) {
    const list = [...clean, ...known].join(' \u00b7 ') || 'n/a';
    let body = `**Verified on ${list}**`;
    if (known.length) body += ` \u2014 ${known.map((e) => `${e}: ${matrix.engines[e].tally.knownDifference} known difference(s)`).join('; ')}`;
    // An engine that ran some tests and has others pending is not the same as one that couldn't run at all.
    const part = (e) => { const t = matrix.engines[e].tally; return t.pass + t.knownDifference > 0 ? `${e}: ${t.pending} of ${t.total} pending` : `${e} pending \u2014 not run here`; };
    if (pending.length) body += ` (${pending.map(part).join('; ')})`;
    lines.push(body);
  } else {
    let body = `**Unverified** \u2014 ${failed.map((e) => `${e} failing`).join('; ')}`;
    if (pending.length) body += `; ${pending.join(', ')} pending`;
    lines.push(body);
  }
  return lines.join('\n');
}

module.exports = {
  foreignCommand,
  SUPPORTED: ['hermes', 'node', 'bun', 'deno', 'electron', 'wasm-node', 'wasm-bun', 'wasm-deno', 'wasm-electron'],
  testEngines, runMatrix, runOnEngine, badge, engineBin, engineVersion, knownDifferences: loadKnownDifferences,
};
