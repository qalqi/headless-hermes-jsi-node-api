# headless-hermes-jsi-node-api

![headless-hermes-jsi-node-api: the Hermes JavaScript engine, headless, with JSI and Node-API](docs/banner.png)

[![build](https://github.com/qalqi/headless-hermes-jsi-node-api/actions/workflows/build.yml/badge.svg)](https://github.com/qalqi/headless-hermes-jsi-node-api/actions/workflows/build.yml)
[![npm](https://img.shields.io/npm/v/@qalqi/headless-hermes)](https://www.npmjs.com/package/@qalqi/headless-hermes)

**Test your native module on Hermes without waiting for a simulator.** Build your JSI library or Node-API addon,
and run it on the real [Hermes](https://github.com/facebook/hermes) engine, locally or in CI, in seconds: no React
Native app, no Metro, no device. The same check that takes an app build and a simulator boot runs here as one
command, on every commit.

Two ready-made hosts do it: `hermes-jsi-host` loads a **JSI** library (the C++ API React Native modules use), and
`hermes-napi-host` loads a **Node-API** addon, unmodified, and prints the same output it prints on Node.

**Take your native library from React Native to the whole npm ecosystem.** A JSI module runs in React Native only.
The same code behind Node-API, the ABI-stable C API that Node.js addons are written against, is one binary per
platform for React Native (on Hermes, through
[react-native-node-api](https://github.com/callstackincubator/react-native-node-api)), Node, Electron, and Bun and
Deno, which implement Node-API too. ABI-stable means future-ready: an addon built against Node-API keeps loading on
later Node and Hermes releases without a rebuild. `hermes-napi-host` is where you prove it: the same `.node` file, the same
output, on Hermes and on Node.

The examples around the hosts show, step by step, how Hermes is embedded, and are a starting point for your own host.

Every example is an independent CMake project you can copy out and adapt; they also build and test together.

New to JSI? The [unofficial JSI docs](https://incubator.callstack.com/unofficial-jsi-docs/index.html) (Callstack
Incubator) explain the API these examples use: runtimes, values, host functions and host objects.

## Tested with react-native-node-api's suite

[react-native-node-api](https://github.com/callstackincubator/react-native-node-api) (Callstack Incubator) brings Node-API addons to React Native apps on iOS and Android, on Hermes' Node-API, and
tests them inside an app on a simulator or device. This repository runs that suite headless on every commit: each
addon (react-native-node-api's selection of nodejs/node-addon-examples and its own four tests) is built for the
machine, and the same `.node` file runs on `hermes-napi-host` and on Node.

**20 of 24 behave exactly as on Node; the other 4 are known, with a reason and a repro each**: two need libuv,
`buffers` checks React Native's `Uint8Array` behaviour (which `hermes-napi-host` shares and Node doesn't), and one is a
Hermes bug these runs found and reported upstream:
[meta/hermes#2364](https://github.com/meta/hermes/issues/2364) (repro in [`repro/tsfn-teardown`](repro/tsfn-teardown)).
A known issue that stops happening fails CI, so the list stays true. Run it yourself:
[`scripts/compat-rn-node-api.sh`](scripts/compat-rn-node-api.sh).

## Verified across native engines

The portability claim is checked, not asserted: the same three C Node-API addons are built once and
loaded unmodified by each native N-API engine that can run a `.node` today, in the
[engine-matrix workflow](.github/workflows/engine-matrix.yml). Each row reports pass /
known-difference / fail; a documented Node-API behavioral difference is a **known-difference**, not a
failure, and a failing engine can never yield a green badge. This table and the badge below are
regenerated from the CI aggregate (`out/engine-matrix.json`), so they stay true.

<!-- facts:engines -->
| Engine | Tests | Result | Known differences |
|---|---|---|---|
| `hermes` | 3 | pass | — |
| `node-20` | 3 | pass | — |
| `node-22` | 3 | pass | — |
| `node-24` | 3 | pass | — |
| `bun` | 3 | pass, 1 known-diff | `bun-external-arraybuffer-is-shared` |
| `deno` | 3 | pass | — |
| `electron` | 3 | pass, 1 known-diff | `electron-external-buffers-not-allowed` |
| `wasm-node` | 3 | 1 pass, 2 pending (uses pthreads and threadsafe functions: needs an emnapi wasm threads build) | — |
| `wasm-bun` | 3 | 1 pass, 2 pending (uses pthreads and threadsafe functions: needs an emnapi wasm threads build) | — |
| `wasm-deno` | 3 | 1 pass, 2 pending (uses pthreads and threadsafe functions: needs an emnapi wasm threads build) | — |

Each test set (`.headless/verify.json`) runs the *same* `.node` on every listed engine; a row that hits a documented Node-API behavioral difference is **known-difference**, not a failure. See [`docs/engine-matrix.md`](docs/engine-matrix.md) and [`engines/known-differences.json`](npm/headless-hermes/engines/known-differences.json).
<!-- /facts:engines -->

<!-- facts:badge -->
<!-- headless-hermes engine-verification badge (generated; do not hand-edit) -->
**Verified on hermes · node-20 · node-22 · node-24 · deno · bun · electron** — bun: 1 known difference(s); electron: 1 known difference(s) (wasm-node: 2 of 3 pending; wasm-bun: 2 of 3 pending; wasm-deno: 2 of 3 pending)

<!-- generated endpoint: `verified | verified on hermes · node-20 · node-22 · node-24 · deno · bun · electron (bun known, electron known)` (green) -->
A failing engine can never yield a green badge; a pending engine is disclosed, never claimed as verified.
<!-- /facts:badge -->

## Quick start

```sh
git clone https://github.com/qalqi/headless-hermes-jsi-node-api.git
cd headless-hermes-jsi-node-api
scripts/build.sh   # builds Hermes at the pinned commit (first run only), then every example
scripts/test.sh    # runs every example and checks its output
scripts/test-node.sh  # runs the Node-API examples on Node (22.14+) against the same expected output
```

Requirements: CMake 3.22 or later, Ninja, a C++17 compiler and git. <!-- facts:platforms -->
Tested on Linux x64, Linux arm64 and macOS arm64 (no Windows yet; pull requests welcome).
<!-- /facts:platforms --> The first build compiles Hermes and takes a while; later builds reuse it.

## Examples

In order of increasing complexity:

| Example | API | What it shows |
|---|---|---|
| [hello](./hello) | JSI | runs a script embedded in C++ |
| [runner](./runner) | JSI | runs a script from a file, reports JS exceptions |
| [host-functions](./host-functions) | JSI | registers C++ host functions in the global object |
| [hf-runner](./hf-runner) | JSI | loads host functions from shared libraries given on the command line |
| [evloop](./evloop) | JSI | a small event loop: `setTimeout`, `setImmediate`, microtasks, `WeakRef` |
| [hermes-jsi-host](./jsi-run) | JSI | `hermes-jsi-host` (formerly `hermes-jsi-run`): a ready-made JSI host for your native libraries, with `console`, timers and an event loop other threads post results to (React Native's CallInvoker, headless) |
| [hermes-napi-host](./napi-host) | Node-API | `hermes-napi-host` (formerly `napi-host`): standalone Node-API host: `require()` for `.js`, `.json` and `.node`, `console`, worker pool, `post_task`, timers and microtasks |
| [hermes-nitro-host](./nitro-host) | JSI (Nitro) | `hermes-nitro-host`: Nitro Modules without React Native, `hermes-jsi-host` with Nitro's C++ core installed; a nitrogen-generated module's C++ loads as it is |
| [napi-addons/hello](./napi-addons/hello) | Node-API | C addon (headers only) exporting `hello()` and `add(a, b)` |
| [napi-addons/async](./napi-addons/async) | Node-API | C addon using async work (`Promise`) and a thread-safe function from `pthread` |
| [napi-addons/rust](./napi-addons/rust) | Node-API | minimal [napi-rs](https://napi.rs/) addon (`sum` and `Counter` class) loaded unmodified |
| [compare](./compare) | JSI / Node-API | the same `add` host function implemented with JSI and with Node-API |

Building `napi-addons/rust` also requires Rust (`cargo`); all other examples only need CMake, Ninja and a C++17 compiler.

## Hermes version

Hermes is built from the commit in [`HERMES_COMMIT`](HERMES_COMMIT), on Hermes' `static_h` branch, which carries both
JSI and Node-API (`API/napi`, Node-API version 10). CI rebuilds it weekly, and the [hermes-update](.github/workflows/hermes-update.yml) workflow proposes a newer `static_h` commit as a pull request once it builds and every example passes. To use a Hermes you already built, point
the scripts at it:

<!-- facts:hermes -->
Currently pinned to Hermes `static_h` [`64d47e223980`](https://github.com/facebook/hermes/commit/64d47e22398073ca6a5ae65249ddcc65e85df3fd): HBC bytecode version: run `hermes --version`.
<!-- /facts:hermes -->

```sh
HERMES_SRC_DIR=/path/to/hermes HERMES_BUILD_DIR=/path/to/hermes-build scripts/build.sh
```

Or build the examples by hand with CMake (`HERMES_SRC_DIR` is the Hermes checkout, `HERMES_BUILD_DIR` its build
directory):

```sh
cmake -S . -B build -G Ninja -DHERMES_SRC_DIR=<hermes-checkout> -DHERMES_BUILD_DIR=<hermes-build>
cmake --build build --target demos
```

On macOS, build Hermes with `-DHERMES_BUILD_APPLE_FRAMEWORK=OFF` (the scripts do).

Hermes' Node-API is new; its known differences from Node.js (external strings are copied, external memory is not
reported to the GC, async work and thread-safe functions need an event loop from the host) are listed in Hermes'
[COMPATIBILITY.md](https://github.com/facebook/hermes/blob/static_h/API/napi/COMPATIBILITY.md).

## Prebuilt Hermes

The [prebuilt workflow](.github/workflows/release.yml) packages the pinned Hermes for <!-- facts:release-platforms -->
Linux x64, Linux arm64 and macOS arm64
<!-- /facts:release-platforms -->: headers (JSI, Hermes, Node-API, and the VM headers a Node-API host builds against), the shared runtime
(`libhermesvm`), the static libraries a Node-API host links, the `hermes-jsi-host` and `hermes-napi-host` hosts, the
`hermes` and `hermesc` tools, Hermes' license and the exact commit, with a SHA-256 checksum. Releases are published
under [Releases](https://github.com/qalqi/headless-hermes-jsi-node-api/releases).

### Android arm64

The [android workflow](.github/workflows/android.yml) cross-builds Hermes and both hosts for Android arm64 with the
pinned NDK (`scripts/build-android.sh`) and uploads them as the `android-arm64` artifact of the run: the same
examples, with their expected output and a `run-examples.sh` that checks them on the phone. It is a CI artifact, not
yet a release or an npm package. On a phone over `adb`:

```bash
adb push android-arm64-hermes-64d47e223980 /data/local/tmp/hh
```

```bash
adb shell sh /data/local/tmp/hh/run-examples.sh
```

On a Xiaomi 2109119DI (Android 14, aarch64), with the artifact of the run that built `64d47e22`:

```
ok    napi-hello
ok    napi-async
ok    napi-async-stress
ok    napi-lifecycle
ok    napi-liveness
ok    napi-finalizer
ok    napi-lifecycle-stress
ok    jsi-run
```

### npm

[`@qalqi/headless-hermes`](https://www.npmjs.com/package/@qalqi/headless-hermes) installs the runtime library, the
`hermes` and `hermesc` tools and the headers for your platform (the static libraries stay in the release archives):

```sh
npm i -D @qalqi/headless-hermes
npx hermes script.js
npx hermes-jsi-host script.js ./libmymodule.so    # your JSI library loaded into the runtime
npx hermes-napi-host script.js                     # require() Node-API addons, unmodified
```

The hosts are named `hermes-<api>-host` from 0.4.0: `hermes-napi-host`, `hermes-jsi-host`, `hermes-nitro-host`.
The names before (`napi-host`, `hermes-jsi-run`) keep working; 0.3.0 and earlier ship only those.

```js
const hermes = require('@qalqi/headless-hermes');
hermes.includeDir();   // headers (JSI, Hermes, Node-API) for building your own host
hermes.libDir();       // libhermesvm
hermes.bin('hermes');  // path to a tool
hermes.buildInfo();    // the exact Hermes commit
```

| Package | Contents |
|---|---|
| [`@qalqi/headless-hermes`](https://www.npmjs.com/package/@qalqi/headless-hermes) | the one to install: the `hermes`, `hermesc`, `hermes-jsi-host` and `hermes-napi-host` commands and the paths above; pulls in your platform's package |
| [`@qalqi/headless-hermes-linux-x64`](https://www.npmjs.com/package/@qalqi/headless-hermes-linux-x64) | Linux x64: `include/`, `lib/libhermesvm.so`, `bin/` |
| [`@qalqi/headless-hermes-linux-arm64`](https://www.npmjs.com/package/@qalqi/headless-hermes-linux-arm64) | Linux arm64: the same |
| [`@qalqi/headless-hermes-darwin-arm64`](https://www.npmjs.com/package/@qalqi/headless-hermes-darwin-arm64) | macOS arm64: `include/`, `lib/libhermesvm.dylib`, `bin/` |

The platform packages are optional dependencies with `os` and `cpu` set, so npm installs only the one for your
machine. Every version is published from the [release workflow](.github/workflows/release.yml) with npm provenance,
which links each package to the run and commit that built it.

Only need `hermesc` to compile bytecode for a React Native build? That's Meta's
[`hermes-compiler`](https://www.npmjs.com/package/hermes-compiler); these packages are for running and embedding
Hermes outside React Native.

### Versions

Releases carry this repository's own version (`0.1.2`, `0.2.0`, …), not Hermes' version: the scripts, examples and
packaging change between releases even when Hermes doesn't. Each release names the exact Hermes it was built from:

| Release | Hermes (`static_h`) | HBC bytecode |
|---|---|---|
| 0.3.0 | [`64d47e22`](https://github.com/facebook/hermes/commit/64d47e22398073ca6a5ae65249ddcc65e85df3fd) (2026-11-30) | 100 |
| 0.2.1 | [`64d47e22`](https://github.com/facebook/hermes/commit/64d47e22398073ca6a5ae65249ddcc65e85df3fd) (2026-11-30) | 100 |
| 0.2.0 | [`d41288df`](https://github.com/facebook/hermes/commit/d41288df5432666c832abc2b2d8d53a14c1ec3de) (2026-11-26) | 100 |
| 0.1.2 | [`d41288df`](https://github.com/facebook/hermes/commit/d41288df5432666c832abc2b2d8d53a14c1ec3de) (2026-11-26) | 100 |

#### React Native and Expo

A React Native app's precompiled bytecode (`.hbc`) runs only on a Hermes with the same bytecode version; its
JavaScript runs on any. These are the Hermes versions React Native and Expo ship (each React Native release's
`hermes-compiler` dependency, each Expo SDK's React Native from its `bundledNativeModules.json`, and the bytecode
version in Hermes' `BytecodeVersion.h` at that release's tag):

| React Native | Expo SDK | Its Hermes (`hermes-compiler`) | HBC bytecode |
|---|---|---|---|
| 0.83 | 55 | 0.14.1 | 96 |
| 0.84 | | 250829098.0.7 – 0.9 | 98 |
| 0.85 | 56 | 250829098.0.10 | 98 |
| 0.86, 0.87 | 57 (0.86) | 250829098.0.16 – 0.17 | 98 |
| 0.88 | 58 | 260318099.0.4 – 0.5 | 99 |
| 0.89 (RC) | | 260318099.0.9 | 99 |

Hermes' `static_h` branch is ahead of all of them (bytecode 100), so test an app's JavaScript here, not its `.hbc`
files. `npx headless-hermes doctor` checks a project.

The same commit is in [`HERMES_COMMIT`](HERMES_COMMIT) at the release's tag, in `BUILD-INFO.txt` inside every archive,
and in the `hermes.commit` field of the npm package's `package.json`. Release tags here are `hermes-<version>`
(for example `hermes-0.1.2`); Hermes' own releases are tagged `hermes-v<number>` upstream and published to npm as
[`hermes-compiler`](https://www.npmjs.com/package/hermes-compiler).

## Contributing

Issues and pull requests are welcome: new examples, fixes, Windows support, other Hermes versions. Every pull request
and the weekly scheduled build run the full build and every example's output check on **Linux**. macOS is built and
tested on **release tags only** (`hermes-*`), since the GitHub macOS runner queue can stall day-to-day development;
to run it on every PR, set the `if:` on the macOS matrix entry in `build.yml` to `true`.

## License

Apache License 2.0: see [LICENSE](LICENSE). Files that came from the original demos (credited below) keep their
public-domain notice. Hermes is fetched at build time, not copied into this repository, and is licensed under MIT.

## Credits

- **Original demos**: [tmikov/hermes-jsi-demos](https://github.com/tmikov/hermes-jsi-demos) by Tzvetan Mikov,
  released into the public domain under the [Unlicense](https://github.com/tmikov/hermes-jsi-demos/blob/master/LICENSE).
  The `hello`, `runner`, `host-functions`, `hf-runner` and `evloop` examples and the original build instructions
  come from there.
- **Hermes**: [facebook/hermes](https://github.com/facebook/hermes) (MIT, Meta Platforms, Inc. and affiliates): the
  engine, its JSI API, and its Node-API implementation (`API/napi`, on the `static_h` branch).
- **JSI**: the JavaScript Interface from [React Native](https://github.com/facebook/react-native) (MIT), as vendored in Hermes;
  documented in the [unofficial JSI docs](https://incubator.callstack.com/unofficial-jsi-docs/index.html) by Callstack Incubator.
- **Node-API**: the [Node.js](https://github.com/nodejs/node) ABI-stable addon API (MIT), whose headers Hermes vendors.
