'use strict';
// Paths into the prebuilt Hermes for this platform (installed as an optional dependency).
const fs = require('fs');
const path = require('path');

const supported = ['linux-x64', 'linux-arm64', 'darwin-arm64'];

function platformPackageDir() {
  const key = `${process.platform}-${process.arch}`;
  if (!supported.includes(key)) {
    throw new Error(`@qalqi/headless-hermes has no prebuilt Hermes for ${key} (available: ${supported.join(', ')})`);
  }
  try {
    return path.dirname(require.resolve(`@qalqi/headless-hermes-${key}/package.json`));
  } catch {
    throw new Error(`@qalqi/headless-hermes-${key} is not installed: reinstall without --no-optional / --omit=optional`);
  }
}

/**
 * Where this build came from: { version, platform, hermes: { commit, branch, url, bytecodeVersion },
 * nodeApi: { version, host }, buildType, text }. `text` is BUILD-INFO.txt as shipped.
 */
function buildInfo() {
  const dir = platformPackageDir();
  const text = fs.readFileSync(path.join(dir, 'BUILD-INFO.txt'), 'utf8');
  let info = {};
  try {
    info = JSON.parse(fs.readFileSync(path.join(dir, 'BUILD-INFO.json'), 'utf8'));
  } catch {
    // Before 0.2.2 only BUILD-INFO.txt was shipped.
    const commit = /Hermes commit:\s*([0-9a-f]{40})/.exec(text);
    if (commit) info.hermes = { commit: commit[1] };
  }
  info.hosts = hosts();
  Object.defineProperty(info, 'text', { value: text, enumerable: false });
  info.toString = () => text;
  return info;
}

const dir = () => platformPackageDir();

// The Hermes host per module API, and whether this platform's package ships it. A host can also come from a
// local build through its env var. `hosts()` is the programmatic face of `host --list` and doctor's hosts row:
// an agent can see that a host is source-only here before it plans a run.
const HOSTS = { napi: 'hermes-napi-host', jsi: 'hermes-jsi-host', nitro: 'hermes-nitro-host', wasm: 'hermes-wasm-host' };
const HOST_ENV = { napi: 'HH_NAPI_HOST', jsi: 'HH_JSI_HOST', nitro: 'HH_NITRO_HOST' };
const REPO = 'https://github.com/qalqi/headless-hermes-jsi-node-api';
const HOW = {
  nitro: `build it from nitro-host/ (${REPO}/tree/main/nitro-host) and set HH_NITRO_HOST to the binary`,
  wasm: 'planned: Hermes has no WebAssembly yet; hermes-wasm-host will be built on wasm2c. emnapi wasm builds run on --engine node, bun, deno or electron',
};
const key = () => `${process.platform}-${process.arch}`;

/** { napi, jsi, nitro, wasm }: each { host, status, path?, how? }. status: 'packaged' (in this platform's
 *  package), 'local' (from its env var), 'source-only' (not packaged here: `how` says how to build it), 'planned'. */
function hosts() {
  const out = {};
  for (const [api, host] of Object.entries(HOSTS)) {
    if (api === 'wasm') { out[api] = { host, status: 'planned', how: HOW.wasm }; continue; }
    const env = process.env[HOST_ENV[api]];
    if (env) { out[api] = { host, status: 'local', path: env }; continue; }
    const p = findBin(host);
    out[api] = p ? { host, status: 'packaged', path: p }
      : { host, status: 'source-only', how: HOW[api] || `not in @qalqi/headless-hermes-${key()}` };
  }
  return out;
}
// Each host's other name: the new one for an old, the old one for a new (a package before 0.4 ships only the old).
const HOST_NAMES = {
  'hermes-napi-host': 'napi-host', 'napi-host': 'hermes-napi-host',
  'hermes-jsi-host': 'hermes-jsi-run', 'hermes-jsi-run': 'hermes-jsi-host',
};
function findBin(name) {
  for (const n of [name, ...(HOST_NAMES[name] ? [HOST_NAMES[name]] : [])]) {
    const p = path.join(dir(), 'bin', n);
    if (fs.existsSync(p) || fs.existsSync(p + '.exe')) return p;
  }
  return null;
}

module.exports = {
  platformPackageDir,
  /** Headers: include/jsi, include/hermes (hermes.h, Public/), include/hermes/napi (node_api.h), include/napi (hermes_napi.h), include/headless_hermes.h. */
  includeDir: () => path.join(dir(), 'include'),
  /** The JSI runtime library (libhermesvm). */
  libDir: () => path.join(dir(), 'lib'),
  /** For CMake: find_package(headless_hermes CONFIG REQUIRED PATHS <this>). */
  cmakeDir: () => path.join(dir(), 'lib', 'cmake', 'headless_hermes'),
  /** For pkg-config: PKG_CONFIG_PATH=<this> pkg-config --cflags --libs headless-hermes. */
  pkgConfigDir: () => path.join(dir(), 'lib', 'pkgconfig'),
  /** A bundled tool: 'hermes', 'hermesc', 'hermes-napi-host', 'hermes-jsi-host' or 'hermes-nitro-host'. A host's
   *  new and old names (napi-host, hermes-jsi-run) each resolve to whichever the installed package ships. A host
   *  this platform doesn't ship throws, saying how to get it (see hosts()). */
  bin: (name) => {
    const p = findBin(name);
    if (p) return p;
    const api = Object.keys(HOSTS).find((k) => HOSTS[k] === name);
    if (api) throw new Error(`${name} isn't packaged for ${key()}: ${HOW[api] || 'reinstall @qalqi/headless-hermes'}`);
    return path.join(dir(), 'bin', name);
  },
  buildInfo,
  hosts,
  HOSTS,
  HOST_ENV,
};
