#!/usr/bin/env node
'use strict';
// headless-hermes <doctor|init|mcp> [options]
//
// doctor [--json] [<project dir>]   (or --dir <project dir>) Is this machine's prebuilt Hermes installed and working, and does it match
//                                    the React Native project? (checks platform pkg, tools, provenance, RN, bytecode,
//                                    Node-API versions). Exits 1 on a failed check; warnings don't fail.
// init [<project dir>]              (or --dir <project dir>) Scaffold the agent integration into a project: the MCP
//                                    server registration, the two skills (.claude/skills/headless-hermes-{verify,port}),
//                                    an AGENTS.md, a starter .headless/verify.json and the CI workflow that replays it.
//                                    No build; it only writes files, and never overwrites one that exists.
// mcp                               Start the headless-hermes MCP server on stdio (JSON-RPC). Used by MCP clients.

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

if (command !== 'doctor') {
  console.error('usage: headless-hermes <doctor [--json] [<project dir>] | init [--dir <project dir>] | mcp>');
  process.exit(2);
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
