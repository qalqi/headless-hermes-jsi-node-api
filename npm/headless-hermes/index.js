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
  Object.defineProperty(info, 'text', { value: text, enumerable: false });
  info.toString = () => text;
  return info;
}

const dir = () => platformPackageDir();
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
  /** A bundled tool: 'hermes', 'hermesc', 'hermes-jsi-run' or 'napi-host'. */
  bin: (name) => path.join(dir(), 'bin', name),
  buildInfo,
};
