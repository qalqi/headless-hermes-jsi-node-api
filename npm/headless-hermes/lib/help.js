'use strict';
// -h / --help for the host launchers: the native host's own usage, with <include> and <lib> replaced by this
// install's paths, so the build lines it prints can be pasted as they are.
const { spawnSync } = require('child_process');

function isHelp(args) {
  return args.length === 1 && (args[0] === '--help' || args[0] === '-h');
}

function printHelp(bin) {
  const hh = require('..');
  const r = spawnSync(bin, ['--help'], { encoding: 'utf8' });
  if (r.error) { console.error(r.error.message); return 1; }
  process.stdout.write(r.stdout.split('<include>').join(hh.includeDir()).split('<lib>').join(hh.libDir()));
  if (r.stderr) process.stderr.write(r.stderr);
  return r.status === null ? 1 : r.status;
}

module.exports = { isHelp, printHelp };
