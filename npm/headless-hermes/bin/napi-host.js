#!/usr/bin/env node
'use strict';
// hermes-napi-host (napi-host is its old name, kept). Two modes:
//   npx hermes-napi-host <script.js> [addons] [-- args]   (default: the native host)
//   npx hermes-napi-host --verify [manifest] [--json]       (deterministic .headless/verify.json replay, no AI)
//
// --verify runs the installed hermes-napi-host once per test and diffs stdout against the golden files
// in the manifest; it is the cheap CI replay. The manifest is written once by an agent.

const { spawnSync } = require('child_process');
const path = require('path');

const args = process.argv.slice(2);
if (args[0] === '--verify') {
  const manifestPath = args.find((a) => !a.startsWith('--')) || path.join(process.cwd(), '.headless', 'verify.json');
  let verify;
  try { verify = require('../lib/verify.js'); }
  catch { verify = require(path.join(__dirname, '..', 'lib', 'verify.js')); }

  let report;
  try {
    report = verify.replay(path.resolve(manifestPath), process.cwd());
  } catch (e) {
    console.error(`verify: ${e.message}`);
    process.exit(2);
  }
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ ok: report.ok, engine: report.engine, tests: report.tests, note: report.note }, null, 1));
  } else {
    const pin = report.engine;
    console.log(`${pin.ok ? 'ok ' : 'FAIL'} engine  ${pin.note}`);
    if (report.note) console.log(`ok   ${report.note}`);
    for (const t of report.tests) {
      console.log(`${t.ok ? 'ok ' : 'FAIL'} ${t.name}`);
      if (!t.ok && t.reason) console.log(`     ${t.reason.split('\n').join('\n     ')}`);
    }
  }
  process.exit(report.ok ? 0 : 1);
}

const help = require('../lib/help.js');
if (help.isHelp(args)) process.exit(help.printHelp(require('..').bin('hermes-napi-host')));
const r = spawnSync(require('..').bin('hermes-napi-host'), args, { stdio: 'inherit' });
if (r.error) { console.error(r.error.message); process.exit(1); }
process.exit(r.status === null ? 1 : r.status);
