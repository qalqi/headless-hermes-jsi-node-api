#!/usr/bin/env node
'use strict';
// headless-hermes <doctor|init|verify|mcp> [options]
//
// doctor [--json] [<project dir>]   (or --dir <project dir>) Is this machine's prebuilt Hermes installed and working, and does it match
//                                    the React Native project? (checks platform pkg, tools, provenance, RN, bytecode,
//                                    Node-API versions). Exits 1 on a failed check; warnings don't fail.
// init [<project dir>]              (or --dir <project dir>) Scaffold the agent integration into a project: the MCP
//                                    server registration, the two skills (.claude/skills/headless-hermes-{verify,port}),
//                                    an AGENTS.md, a starter .headless/verify.json and the CI workflow that replays it.
//                                    No build; it only writes files, and never overwrites one that exists.
// verify [manifest] [--engine e1,e2] [--json] [--badge]   Run the SAME test set from the manifest through each native
//                                    N-API engine and report a per-engine pass / known-difference / fail matrix.
//                                    `napi-host --verify` stays the Hermes-only runner; this is the thin orchestrator
//                                    for the multi-engine claim. --badge writes the generated shields.io JSON + SVG +
//                                    markdown under <manifest dir>/badge/ (a failing engine can never yield a green badge).
// mcp                               Start the headless-hermes MCP server on stdio (JSON-RPC). Used by MCP clients.
// host [--engine e] [--api a] [--dry-run] <script> [<module> ...] [-- <args>]   Run a script on one engine (hermes,
//                                    node, bun, deno, electron; default hermes) with modules written against one API
//                                    (napi, wasm, jsi, nitro; default napi). `host --list` prints which pairs run.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const hh = require('..');

const NODE_API_VERSION = 10;
const args = process.argv.slice(2);
const command = args.shift();
const json = args.includes('--json');

function optValue(name, def) {
  const i = args.indexOf(name);
  return i !== -1 && args[i + 1] && !args[i + 1].startsWith('-') ? args[i + 1] : def;
}
// The project dir: --dir <dir>, or the first argument that isn't an option (as doctor took it in 0.2.1).
function projectArg() {
  const i = args.indexOf('--dir');
  return optValue('--dir', null) || args.find((a, j) => !a.startsWith('-') && (i === -1 || j !== i + 1)) || '.';
}

if (command === 'mcp') {
  // Run the MCP server in-process (stdio JSON-RPC).
  require(path.join(__dirname, '..', 'mcp-server.js'));
  return;
}

if (command === 'init') {
  runInit(projectArg());
  return;
}

if (command === 'verify') {
  runVerify();
  return;
}

if (command === 'host') {
  runHost();
  return;
}

if (command !== 'doctor') {
  console.error('usage: headless-hermes <doctor [--json] [<project dir>] | init [--dir <project dir>] | verify [manifest] [--engine e1,e2] [--json] [--badge] | host [--engine e] [--api a] <script> [<module> ...] [-- <args>] | mcp>');
  process.exit(2);
}

// ---------------------------------------------------------------------------
// host: one script on one engine, with modules written against one API (lib/host.js).
// ---------------------------------------------------------------------------
function runHost() {
  const host = require(path.join(__dirname, '..', 'lib', 'host.js'));
  const dash = args.indexOf('--');
  const own = dash === -1 ? args : args.slice(0, dash);
  const scriptArgs = dash === -1 ? [] : args.slice(dash + 1);
  const opt = (name, def) => { const i = own.indexOf(name); return i !== -1 && own[i + 1] ? own[i + 1] : def; };
  const valueAt = new Set(['--engine', '--api'].map((n) => own.indexOf(n) + 1).filter((i) => i > 0));
  const positional = own.filter((a, i) => !a.startsWith('--') && !valueAt.has(i));

  if (own.includes('--list')) {
    let here = null;
    try { here = hh.hosts(); } catch { /* no platform package: list the grid without this machine's status */ }
    for (const engine of host.ENGINES) {
      for (const api of host.APIS) {
        let why = host.unsupported(engine, api);
        const h = here && here[api];
        if (!why && engine === 'hermes' && h && h.status === 'source-only') {
          why = `${h.host} isn't packaged for ${process.platform}-${process.arch}: ${h.how}`;
        }
        const what = engine === 'hermes' && !why ? host.HERMES_HOST[api] + (h && h.status === 'local' ? ` (local: ${h.path})` : '') : api === 'wasm' ? `${engine} (emnapi)` : engine;
        console.log(`${engine.padEnd(9)} ${api.padEnd(6)} ${why ? `no: ${why}` : what}`);
      }
    }
    return;
  }
  const cell = { engine: opt('--engine', 'hermes'), api: opt('--api', 'napi'), script: positional[0], modules: positional.slice(1), args: scriptArgs };
  let cmd;
  try { cmd = host.hostCommand(hh, cell); }
  catch (e) { cmd = { error: e.message }; }
  if (cmd.error) {
    console.error(`host: ${cmd.error}`);
    process.exit(2);
  }
  if (own.includes('--dry-run')) {
    const envNote = ['HH_ADDONS', 'HH_WASM_ADDONS', 'ELECTRON_RUN_AS_NODE'].filter((k) => cmd.env[k] && cmd.env[k] !== process.env[k]).map((k) => `${k}=${cmd.env[k]} `).join('');
    console.log(`${envNote}${[cmd.bin, ...cmd.args].join(' ')}`);
    return;
  }
  const r = spawnSync(cmd.bin, cmd.args, { stdio: 'inherit', env: cmd.env });
  if (r.error) {
    console.error(r.error.code === 'ENOENT' ? `host: ${cmd.name} not found (${cmd.bin})` : `host: ${r.error.message}`);
    process.exit(2);
  }
  process.exit(r.status === null ? 1 : r.status);
}

// ---------------------------------------------------------------------------
// verify: the engine-agnostic orchestrator. Runs each test from the manifest
// through every requested engine and aggregates a per-engine tri-state matrix.
// ---------------------------------------------------------------------------
function runVerify() {
  const engines = (optValue('--engine', '') || '').split(',').map((s) => s.trim()).filter(Boolean);
  const withBadge = args.includes('--badge');
  // The manifest is the first positional that is not an option's value (--engine <list> consumes one).
  const engineIdx = args.indexOf('--engine');
  const manifestPath = args.find((a, j) => !a.startsWith('-') && (engineIdx === -1 || j !== engineIdx + 1))
    || path.join(process.cwd(), '.headless', 'verify.json');

  let verify, enginesMod;
  try { verify = require('../lib/verify.js'); } catch { verify = require(path.join(__dirname, '..', 'lib', 'verify.js')); }
  try { enginesMod = require('../lib/engines.js'); } catch { enginesMod = require(path.join(__dirname, '..', 'lib', 'engines.js')); }

  let manifest;
  try { manifest = verify.loadManifest(path.resolve(manifestPath)); }
  catch (e) {
    if (json) console.log(JSON.stringify({ ok: false, error: `manifest: ${e.message}` }));
    else console.error(`verify: ${e.message}`);
    process.exit(2);
  }

  // Test paths in the manifest are relative to where the command runs (the repo root in CI, the
  // project dir for a user), exactly as `napi-host --verify` resolves them. The badge writes
  // next to the manifest.
  const baseDir = process.cwd();
  const manifestDir = path.dirname(path.resolve(manifestPath));
  const badgeDir = path.join(manifestDir, 'badge');
  const matrix = enginesMod.runMatrix(manifest, baseDir, { engines, manifestPath: path.resolve(manifestPath) });
  const badge = enginesMod.badge(matrix, 'verified');

  if (withBadge) {
    fs.mkdirSync(badgeDir, { recursive: true });
    fs.writeFileSync(path.join(badgeDir, 'badge.json'), JSON.stringify(badge.endpoint, null, 2) + '\n');
    fs.writeFileSync(path.join(badgeDir, 'badge.svg'), badge.svg + '\n');
    fs.writeFileSync(path.join(badgeDir, 'badge.md'), badge.markdown + '\n');
    fs.writeFileSync(path.join(badgeDir, 'matrix.json'), JSON.stringify(matrix, null, 2) + '\n');
  }

  if (json) {
    // The full canonical matrix (tallies, meta versions, known-difference catalog, badge) — this is
    // what CI commits to out/engine-matrix.json and what gen-readme-facts.js renders.
    console.log(JSON.stringify(matrix, null, 1));
  } else {
    for (const eng of matrix.order) {
      const e = matrix.engines[eng];
      const t = e.tally;
      const mark = t.fail ? 'FAIL' : (t.pending ? 'PEND' : 'ok  ');
      console.log(`${mark} ${eng.padEnd(8)} ${t.total} test(s): ${t.pass} pass, ${t.knownDifference} known-diff, ${t.fail} fail${t.pending ? `, ${t.pending} pending` : ''}`);
      for (const r of e.rows) {
        if (r.status !== 'pass') console.log(`     ${r.status.padEnd(16)} ${r.name}${r.note ? `  (${r.note})` : ''}`);
      }
    }
    console.log('');
    if (badge.green) {
      const known = badge.counts.known;
      const suffix = known.length ? ` \u2014 ${known.map((e) => `${e}: ${matrix.engines[e].tally.knownDifference} known diff`).join('; ')}` : '';
      console.log(`badge: Verified on ${[...badge.counts.clean, ...known].join(' \u00b7 ') || 'n/a'}${suffix}${badge.counts.pending.length ? ` (${badge.counts.pending.join(', ')} pending \u2014 not run here)` : ''}`);
    } else {
      console.log(`badge: NOT VERIFIED \u2014 ${badge.counts.failed.join(', ')} failing${badge.counts.pending.length ? `; ${badge.counts.pending.join(', ')} pending` : ''}`);
      console.log(`     a failing engine can never produce a green badge.`);
    }
    if (withBadge) console.log(`badge written under ${path.relative(baseDir, badgeDir) || badgeDir}/ (badge.json, badge.svg, badge.md, matrix.json)`);
  }
  process.exit(matrix.ok ? 0 : 1);
}

const projectDir = path.resolve(projectArg());

// ---------------------------------------------------------------------------
// init: scaffold the agent integration into a project (templates live in the
// package's agent/ directory; placeholders are filled with this build's provenance).
// ---------------------------------------------------------------------------
function runInit(targetDir) {
  const target = path.resolve(targetDir);
  const pkgRoot = path.join(__dirname, '..');
  const tpl = path.join(pkgRoot, 'agent');
  if (!fs.existsSync(tpl)) {
    console.error('init: agent templates not found in the installed package (this is a source checkout without agent/).');
    process.exit(2);
  }

  let build = {};
  try {
    build = hh.buildInfo();
    build.version = build.version || require('../package.json').version;
    build.hermesCommit = (build.hermes && build.hermes.commit || '').slice(0, 12);
    build.bytecode = (build.hermes && build.hermes.bytecodeVersion) || null;
  } catch (e) {
    build = { version: require('../package.json').version, hermesCommit: '', bytecode: null };
  }
  const values = {
    '{{NAPI_HOST_VERSION}}': build.version,
    '{{HERMES_COMMIT}}': build.hermesCommit || '(not installed on this machine)',
    '{{NODE_API_VERSION}}': String(NODE_API_VERSION),
  };

  const out = [];
  const kept = [];
  const copyTree = (srcDir, dstDir) => {
    fs.mkdirSync(dstDir, { recursive: true });
    for (const e of fs.readdirSync(srcDir, { withFileTypes: true })) {
      const s = path.join(srcDir, e.name);
      const d = path.join(dstDir, e.name);
      if (e.isDirectory()) { copyTree(s, d); continue; }
      if (fs.existsSync(d)) { kept.push(path.relative(target, d)); continue; }
      fs.writeFileSync(d, fill(s));
      out.push(path.relative(target, d));
    }
  };

  // .claude/skills/ + AGENTS.md + .mcp.json + .github/workflows/
  copyTree(path.join(tpl, 'skills'), path.join(target, '.claude', 'skills'));
  copyTree(path.join(tpl, 'github'), path.join(target, '.github'));
  const writeIfAbsent = (rel, content) => {
    const p = path.join(target, rel);
    if (!fs.existsSync(p)) { fs.writeFileSync(p, content); out.push(rel); } else kept.push(rel);
  };
  writeIfAbsent('AGENTS.md', fill(path.join(tpl, 'AGENTS.md')));
  writeIfAbsent('.mcp.json', fill(path.join(tpl, '.mcp.json')));

  // Starter manifest, pinned to this build when its provenance is known. No tests yet: --verify passes with a note
  // until the agent (or you) adds them.
  const manifest = {
    engine: build.hermesCommit ? { hermesCommit: build.hermesCommit, bytecode: build.bytecode } : {},
    tests: [],
  };
  const manifestPath = path.join(target, '.headless', 'verify.json');
  if (!fs.existsSync(manifestPath)) {
    fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    out.push('.headless/verify.json');
  } else kept.push('.headless/verify.json');

  function fill(p) {
    let t = fs.readFileSync(p, 'utf8');
    for (const [k, v] of Object.entries(values)) t = t.split(k).join(v);
    return t;
  }

  console.log(`init: wrote ${out.length} file(s) under ${target}`);
  for (const f of out) console.log(`  + ${f}`);
  for (const f of kept) console.log(`  = ${f} (exists, kept)`);
  console.log('\nAsk your agent: "verify my native module on Hermes", or "port my JSI module to Node-API".');
  console.log('Then run it in CI with:  npx napi-host --verify .headless/verify.json');
  process.exit(0);
}

// ---------------------------------------------------------------------------
// doctor: unchanged from 0.2.1.
// ---------------------------------------------------------------------------
const checks = [];
const add = (status, name, message) => checks.push({ status, name, message });

function bytecodeOf(binary) {
  const r = spawnSync(binary, ['--version'], { encoding: 'utf8' });
  const m = /HBC bytecode version:\s*(\d+)/.exec(`${r.stdout || ''}${r.stderr || ''}`);
  return m ? Number(m[1]) : null;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

// Resolves <name>/package.json as Node would from the project, or from react-native (pnpm keeps transitive
// dependencies out of the project's node_modules). Returns its directory, or null.
function resolvePackage(name, from) {
  try {
    return path.dirname(require.resolve(`${name}/package.json`, { paths: from }));
  } catch {
    return null;
  }
}

function findFile(dir, name, depth = 4) {
  if (depth < 0 || !fs.existsSync(dir)) return null;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isFile() && e.name === name) return p;
    if (e.isDirectory()) {
      const found = findFile(p, name, depth - 1);
      if (found) return found;
    }
  }
  return null;
}

// 1. This machine's prebuilt.
let info = null;
let ourBytecode = null;
try {
  info = hh.buildInfo();
  const where = path.relative(process.cwd(), hh.platformPackageDir());
  add('ok', 'platform', `${process.platform}-${process.arch}: ${where.startsWith('..') ? hh.platformPackageDir() : where}`);
} catch (e) {
  add('fail', 'platform', e.message);
}
if (info) {
  const commit = info.hermes && info.hermes.commit;
  ourBytecode = (info.hermes && info.hermes.bytecodeVersion) || null;
  add('ok', 'build', `@qalqi/headless-hermes ${info.version || require('../package.json').version}, Hermes static_h ${commit ? commit.slice(0, 12) : 'unknown'}, Node-API ${NODE_API_VERSION}`);
  const hermes = hh.bin('hermes');
  const bc = fs.existsSync(hermes) ? bytecodeOf(hermes) : null;
  if (bc === null) {
    add('fail', 'tools', `${hermes} doesn't run (or doesn't report its bytecode version)`);
  } else {
    ourBytecode = bc;
    add('ok', 'tools', `hermes runs; HBC bytecode version ${bc}`);
  }
  // Which Hermes hosts this platform has (hh.hosts(), the same as host --list).
  const hs = hh.hosts();
  const here = `${process.platform}-${process.arch}`;
  const label = (h) => (h.status === 'packaged' ? 'ok' : h.status === 'local' ? `local (${h.path})` : h.status);
  const notes = Object.values(hs).filter((h) => h.status === 'source-only').map((h) => `; ${h.host} isn't packaged for ${here}: ${h.how}`);
  const coreMissing = hs.napi.status === 'source-only' || hs.jsi.status === 'source-only';
  add(coreMissing ? 'fail' : 'ok', 'hosts', Object.entries(hs).map(([api, h]) => `${api} ${label(h)}`).join(' · ') + notes.join(''));
}

// 2. The project.
const pkg = readJson(path.join(projectDir, 'package.json'));
if (!pkg) {
  add('info', 'project', `no package.json in ${projectDir}: project checks skipped`);
} else {
  const deps = { ...pkg.devDependencies, ...pkg.dependencies };
  const rnDir = resolvePackage('react-native', [projectDir]);
  const rnPkg = rnDir && readJson(path.join(rnDir, 'package.json'));
  if (rnPkg) add('info', 'react-native', `react-native ${rnPkg.version} installed`);
  else if (deps['react-native']) add('info', 'react-native', `react-native ${deps['react-native']} in package.json (not installed)`);
  else add('info', 'react-native', 'no react-native dependency');

  // The bytecode the app's hermesc writes: precompiled .hbc runs only on a VM with the same bytecode version.
  const hcDir = resolvePackage('hermes-compiler', [projectDir, ...(rnDir ? [rnDir] : [])]);
  const hc = hcDir && readJson(path.join(hcDir, 'package.json'));
  if (!hc) {
    add('info', 'bytecode', 'hermes-compiler not installed: no app bytecode to compare (plain .js always runs)');
  } else {
    const hermesc = findFile(hcDir, process.platform === 'win32' ? 'hermesc.exe' : 'hermesc');
    const appBytecode = hermesc ? bytecodeOf(hermesc) : null;
    if (appBytecode === null) {
      add('warn', 'bytecode', `hermes-compiler ${hc.version}: couldn't run its hermesc to read the bytecode version`);
    } else if (ourBytecode === null) {
      add('warn', 'bytecode', `the app's hermesc (hermes-compiler ${hc.version}) writes bytecode ${appBytecode}; this build's version is unknown`);
    } else if (appBytecode === ourBytecode) {
      add('ok', 'bytecode', `the app's hermesc (hermes-compiler ${hc.version}) and this Hermes both use bytecode ${appBytecode}: its .hbc files run here`);
    } else {
      add('warn', 'bytecode', `the app's hermesc (hermes-compiler ${hc.version}) writes bytecode ${appBytecode}, this Hermes runs ${ourBytecode}: run the .js sources here, not .hbc files, or use a @qalqi/headless-hermes release on bytecode ${appBytecode}`);
    }
  }

  // Node-API versions the project's addons declare (node-pre-gyp / prebuild: "binary": { "napi_versions": [...] }).
  const nodeModules = path.join(projectDir, 'node_modules');
  const needs = [];
  const scan = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith('.')) continue;
      if (name.startsWith('@')) { scan(path.join(dir, name)); continue; }
      const p = readJson(path.join(dir, name, 'package.json'));
      const versions = p && p.binary && p.binary.napi_versions;
      if (Array.isArray(versions) && versions.length) needs.push({ name: p.name, min: Math.min(...versions) });
    }
  };
  scan(nodeModules);
  const tooNew = needs.filter((n) => n.min > NODE_API_VERSION);
  if (tooNew.length) {
    add('warn', 'node-api', `needs Node-API above ${NODE_API_VERSION}: ${tooNew.map((n) => `${n.name} (${n.min})`).join(', ')}`);
  } else if (needs.length) {
    add('ok', 'node-api', `${needs.length} addon package(s) declare Node-API versions; all within ${NODE_API_VERSION}`);
  } else {
    add('info', 'node-api', 'no installed package declares Node-API versions (binary.napi_versions)');
  }
}

const failed = checks.some((c) => c.status === 'fail');
if (json) {
  console.log(JSON.stringify({ ok: !failed, checks }, null, 1));
} else {
  for (const c of checks) console.log(`${c.status.padEnd(5)} ${c.name.padEnd(13)} ${c.message}`);
}
process.exit(failed ? 1 : 0);
