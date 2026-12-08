'use strict';
// .headless/verify.json — the deterministic CI replay manifest (the "checkout.yaml" of this stack).
//
// An agent produces it once (expensive, one-time); `npx napi-host --verify` replays it on every
// PR with no AI in the loop. Each test is one napi-host invocation; `expected` is an exact
// stdout comparison.
//
// {
//   "engine": { "hermesCommit": "64d47e223980", "bytecode": 100 },   // the build the golden files were cut on
//   "tests": [
//     { "script": "test/parity.js", "addon": "build/Release/mylib.node", "args": [], "expected": "test/golden/parity.txt" }
//   ]
// }
//
// replay() runs every test through the installed napi-host, compares stdout to `expected`,
// and (optionally) checks the engine pin. Exit status: 0 all pass, 1 any fail / host error.
// A manifest with no tests yet (as `headless-hermes init` writes it) passes, with a note.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

function hh() {
  try { return require('..'); }
  catch { return require(path.join(__dirname, '..', 'index.js')); }
}

// The napi-host binary: env override first (CI points it at a freshly built host, and then gives
// its Hermes commit in HH_HERMES_COMMIT), then the installed platform package.
function napiHostBin() {
  if (process.env.HH_NAPI_HOST) return process.env.HH_NAPI_HOST;
  return hh().bin('hermes-napi-host');
}

function loadManifest(p) {
  if (!p) throw new Error('no manifest path given (default .headless/verify.json)');
  const abs = path.resolve(p);
  if (!fs.existsSync(abs)) throw new Error(`manifest not found: ${abs}`);
  const m = JSON.parse(fs.readFileSync(abs, 'utf8'));
  if (!Array.isArray(m.tests)) {
    throw new Error(`manifest ${abs} has no "tests" array`);
  }
  return m;
}

// Run one test on the installed napi-host; return { ok, stdout, stderr, exitCode, reason }.
function runTest(t, baseDir) {
  const bin = napiHostBin();
  const args = [t.script, ...(t.addon ? [t.addon] : [])];
  if (t.args && t.args.length) args.push('--', ...t.args);
  const timeoutMs = t.timeoutMs || 120000;
  const r = spawnSync(bin, args, { encoding: 'utf8', timeout: timeoutMs, cwd: baseDir });
  if (r.error && r.error.code === 'ETIMEDOUT') {
    return { ok: false, reason: `timed out after ${timeoutMs / 1000} s (set "timeoutMs" on the test to change it)`,
             exitCode: null, stdout: r.stdout || '', stderr: r.stderr || '' };
  }
  if (r.error) return { ok: false, reason: `napi-host failed to start (${bin}): ${r.error.message}`, exitCode: 2 };

  let ok = r.status === 0;
  let reason = '';
  if (t.expected && ok) {
    const exp = path.isAbsolute(t.expected) ? t.expected : path.join(baseDir, t.expected);
    const got = (r.stdout || '').replace(/\r\n/g, '\n');
    let want = '';
    try { want = fs.readFileSync(exp, 'utf8').replace(/\r\n/g, '\n'); }
    catch { return { ok: false, reason: `golden file not found: ${exp}`, exitCode: 2, stdout: got }; }
    if (got !== want) {
      ok = false;
      reason = `output differs from ${t.expected}\n--- got ---\n${got}\n--- expected ---\n${want}`;
    }
  } else if (!ok) {
    reason = `napi-host exited ${r.status}: ${r.stderr || r.stdout}`;
  }
  return { ok, reason, exitCode: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

// The engine pin the manifest was cut against, vs. the installed build.
function enginePin(manifest, baseDir) {
  const want = manifest.engine && manifest.engine.hermesCommit;
  if (!want) return { ok: true, note: 'no engine pin in manifest' };
  let have = process.env.HH_NAPI_HOST ? (process.env.HH_HERMES_COMMIT || '') : '';
  if (!have) {
    try { const info = hh().buildInfo(); have = (info.hermes && info.hermes.commit) || ''; }
    catch (e) { return { ok: false, note: `manifest wants hermes ${want}; the build's commit is unknown: ${e.message}` }; }
  }
  const n = Math.min(want.length, have.length);
  const ok = n >= 7 && want.slice(0, n) === have.slice(0, n);
  return { ok, note: `manifest wants hermes ${want}; the build is ${have ? have.slice(0, 12) : 'unknown'}` };
}

function replay(manifestPath, baseDir) {
  const m = loadManifest(manifestPath);
  const cwd = baseDir || process.cwd();
  const results = m.tests.map((t) => ({ name: t.script, ...runTest(t, cwd) }));
  const pin = enginePin(m, cwd);
  const allOk = pin.ok && results.every((r) => r.ok);
  const note = m.tests.length ? undefined
    : 'no tests yet: ask your agent to verify the addon, or add {script, addon, expected} entries';
  return { ok: allOk, engine: pin, tests: results, note };
}

module.exports = { loadManifest, replay, runTest, enginePin };
