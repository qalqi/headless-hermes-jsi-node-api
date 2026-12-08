'use strict';
// lib/host.js: `headless-hermes host --engine <engine> --api <api> <script> [<module> ...] [-- <args>]`.
//
// One command for every host: which JavaScript engine runs the script, and which native-module
// API the modules are written against. Hermes has a host per API; Node, Bun, Deno and Electron
// have Node-API of their own (and run emnapi's wasm builds), so for them only napi and wasm apply.
//
//              napi                wasm                         jsi               nitro
//   hermes     hermes-napi-host    hermes-wasm-host (planned)   hermes-jsi-host   hermes-nitro-host
//   node       node                node (emnapi)                -                 -
//   bun        bun                 bun (emnapi)                 -                 -
//   deno       deno                deno (emnapi)                -                 -
//   electron   electron            -                            -                 -
//
// Modules are .node addons (napi), emnapi .mjs builds (wasm), or shared libraries exporting
// headless_hermes_register (jsi, nitro). Every engine sets each addon as a global named after its
// file, as hermes-napi-host does, so one script runs on all of them.

const path = require('path');

const ENGINES = ['hermes', 'node', 'bun', 'deno', 'electron'];
const APIS = ['napi', 'wasm', 'jsi', 'nitro'];

const HERMES_HOST = { napi: 'hermes-napi-host', jsi: 'hermes-jsi-host', nitro: 'hermes-nitro-host' };
// A host binary from an env var instead of the platform package (a local build, or CI's pinned one).
const HERMES_ENV = { napi: 'HH_NAPI_HOST', jsi: 'HH_JSI_HOST', nitro: 'HH_NITRO_HOST' };

// Why a cell doesn't run, or null when it does.
function unsupported(engine, api) {
  if (!ENGINES.includes(engine)) return `unknown engine '${engine}' (one of ${ENGINES.join(', ')})`;
  if (!APIS.includes(api)) return `unknown api '${api}' (one of ${APIS.join(', ')})`;
  if (engine === 'hermes' && api === 'wasm') {
    return 'hermes-wasm-host is planned: Hermes has no WebAssembly, and Polygen (which gives an app one, ahead of time) is outdated; it waits on an updated Polygen. emnapi wasm builds run on --engine node, bun or deno.';
  }
  if (engine !== 'hermes' && (api === 'jsi' || api === 'nitro')) {
    return `${api === 'jsi' ? 'JSI' : 'Nitro Modules'} is React Native's engine interface (Hermes here); ${engine} doesn't have it. Use --engine hermes.`;
  }
  if (engine === 'electron' && api === 'wasm') return 'electron has no wasm row; use --engine node, bun or deno';
  return null;
}

// {bin, args, env} for the cell, or {error}. hh is the package's index (bin()).
function hostCommand(hh, { engine = 'hermes', api = 'napi', script, modules = [], args = [] }) {
  const why = unsupported(engine, api);
  if (why) return { error: why };
  if (!script) return { error: 'no script given' };
  if (engine === 'hermes') {
    const argv = [script, ...modules];
    if (args.length) {
      if (api !== 'napi') return { error: `script arguments (after --) are hermes-napi-host's; ${HERMES_HOST[api]} doesn't take them` };
      argv.push('--', ...args);
    }
    return { bin: process.env[HERMES_ENV[api]] || hh.bin(HERMES_HOST[api]), args: argv, env: process.env, name: HERMES_HOST[api] };
  }
  const { foreignCommand } = require('./engines.js');
  const cell = api === 'wasm' ? `wasm-${engine}` : engine;
  const cmd = foreignCommand(cell, script, {
    addons: api === 'napi' ? modules.map((m) => path.resolve(m)) : [],
    wasmAddons: api === 'wasm' ? modules.map((m) => path.resolve(m)) : [],
    args,
  });
  return Object.assign(cmd, { name: engine });
}

module.exports = { ENGINES, APIS, HERMES_HOST, HERMES_ENV, unsupported, hostCommand };
