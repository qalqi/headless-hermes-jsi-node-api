#!/usr/bin/env node
'use strict';
// headless-hermes doctor [--json] [<project dir>]
//
// Is this machine's prebuilt Hermes installed and working, and does it match the React Native project in <project
// dir> (default: the current directory)? Checks: the platform package, the tools, the build's provenance, and against
// the project: its React Native version, the bytecode version its hermesc writes (from the hermes-compiler package)
// and the Node-API versions its addons declare. Exits 1 if a check fails; warnings don't fail.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const hh = require('..');

const NODE_API_VERSION = 10;
const args = process.argv.slice(2);
const command = args.shift();
const json = args.includes('--json');
const projectDir = path.resolve(args.find((a) => !a.startsWith('-')) || '.');

if (command !== 'doctor') {
  console.error('usage: headless-hermes doctor [--json] [<project dir>]');
  process.exit(2);
}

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
