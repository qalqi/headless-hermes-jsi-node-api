# @qalqi/headless-hermes

![headless-hermes-jsi-node-api: the Hermes JavaScript engine, headless, with JSI and Node-API](https://raw.githubusercontent.com/qalqi/headless-hermes-jsi-node-api/main/docs/banner.png)

**Hermes, without the app.** The JavaScript engine behind React Native, as a plain command and a C++ library: no
Metro, no simulator, no device. One `npm i`, and Hermes runs on your laptop and in CI.

[![npm](https://img.shields.io/npm/v/@qalqi/headless-hermes)](https://www.npmjs.com/package/@qalqi/headless-hermes)
[![build](https://github.com/qalqi/headless-hermes-jsi-node-api/actions/workflows/build.yml/badge.svg)](https://github.com/qalqi/headless-hermes-jsi-node-api/actions/workflows/build.yml)

```sh
npm i -D @qalqi/headless-hermes      # or
pnpm add -D @qalqi/headless-hermes   # or
yarn add -D @qalqi/headless-hermes
```

The prebuilt engine comes as a platform package that npm, pnpm and Yarn pick for your machine. Yarn's Plug'n'Play
unpacks it (`preferUnplugged`), since native binaries can't run from a zip.

```js
// fib.js
const fib = n => n < 2 ? n : fib(n - 1) + fib(n - 2);
print(`fib(25) = ${fib(25)} on Hermes ${HermesInternal.getRuntimeProperties()["OSS Release Version"]}`);
```

```console
$ npx hermes fib.js
fib(25) = 75025 on Hermes 1.0.0
```

`pnpm exec hermes fib.js` and `yarn hermes fib.js` do the same.

The hosts are named `hermes-<api>-host` from 0.4.0: `hermes-napi-host`, `hermes-jsi-host`, `hermes-nitro-host`. The
names before (`napi-host`, `hermes-jsi-run`) keep working; 0.3.0 and earlier ship only those.

## Does my code run on Hermes?

Node and browsers are not Hermes. Find out on your machine, not on a phone:

```js
// probe.js
const check = (name, f) => { try { f(); print(`  ok   ${name}`); } catch (e) { print(`  no   ${name}: ${e.message}`); } };
check("class private fields", () => { class A { #x = 1; get() { return this.#x; } } new A().get(); });
check("Intl.DateTimeFormat", () => new Intl.DateTimeFormat("en").format(0));
check("with statement", () => new Function("with ({}) {}")());
check("WeakRef", () => new WeakRef({}));
check("structuredClone", () => structuredClone({}));
```

```console
$ npx hermes probe.js
  ok   class private fields
  no   Intl.DateTimeFormat: Property 'Intl' doesn't exist
  no   with statement: 1:14:with statement is not supported
  ok   WeakRef
  no   structuredClone: Property 'structuredClone' doesn't exist
```

The same check in GitHub Actions, no install step:

```yaml
- run: npx -y -p @qalqi/headless-hermes hermes test/hermes-smoke.js
# or: pnpm --package=@qalqi/headless-hermes dlx hermes test/hermes-smoke.js
# or: yarn dlx -p @qalqi/headless-hermes hermes test/hermes-smoke.js
```

## Does it match my app? `headless-hermes doctor`

Checks the installed engine and its tools. In a React Native project, it also compares the bytecode version your
app's `hermesc` writes with this Hermes, and the Node-API versions your addons declare. Precompiled `.hbc` files
only run on a VM with the same bytecode version; plain `.js` always runs. For example, React Native 0.85 with its
default `hermes-compiler`:

```console
$ npx headless-hermes doctor
ok    platform      linux-x64: node_modules/@qalqi/headless-hermes-linux-x64
ok    build         @qalqi/headless-hermes 0.2.1, Hermes static_h 64d47e223980, Node-API 10
ok    tools         hermes runs; HBC bytecode version 100
info  react-native  react-native 0.85.3 in package.json (not installed)
warn  bytecode      the app's hermesc (hermes-compiler 250829098.0.10) writes bytecode 98, this Hermes runs 100: run the .js sources here, not .hbc files, or use a @qalqi/headless-hermes release on bytecode 98
info  node-api      no installed package declares Node-API versions (binary.napi_versions)
```

`--json` prints the same checks as JSON. The exit code is 1 when a check fails; warnings don't fail it.

## Let a coding agent verify it, and CI replay it

`init` adds the headless-hermes MCP server, two skills (verify, port), an `AGENTS.md` and a CI workflow to a project.
It never overwrites a file that exists.

```console
$ cd my-addon && npx headless-hermes init
init: wrote 6 file(s) under /path/to/my-addon
  + .claude/skills/headless-hermes-port/SKILL.md
  + .claude/skills/headless-hermes-verify/SKILL.md
  + .github/workflows/headless-hermes-verify.yml
  + AGENTS.md
  + .mcp.json
  + .headless/verify.json

Ask your agent: "verify my native module on Hermes", or "port my JSI module to Node-API".
Then run it in CI with:  npx hermes-napi-host --verify .headless/verify.json
```

The agent runs the addon on `hermes-napi-host` through the MCP server and records each test, with its golden output, in
`.headless/verify.json`. CI replays the file with no AI: each test runs on `hermes-napi-host` and its output must match.

```json
{
  "engine": { "hermesCommit": "64d47e223980", "bytecode": 100 },
  "tests": [
    { "script": "test/hello.js", "addon": "build/hello.node", "expected": "test/golden/hello.txt" }
  ]
}
```

```console
$ npx hermes-napi-host --verify .headless/verify.json
ok  engine  manifest wants hermes 64d47e223980; the build is 64d47e223980
ok  test/hello.js
```

Until tests are recorded, `--verify` passes with `no tests yet`. The MCP server alone: `npx headless-hermes mcp`.

## Compile to bytecode

`hermesc` ships too. Precompile once, start instantly:

```console
$ npx hermesc -emit-binary -out fib.hbc fib.js
$ npx hermes fib.hbc
fib(25) = 75025 on Hermes 1.0.0
```

## Embed Hermes in C++ in 13 lines

The package carries the JSI headers and the runtime library, so a native host is one compiler call away:

```cpp
// host.cpp
#include <hermes/hermes.h>
#include <iostream>
using namespace facebook;
int main() {
  auto rt = facebook::hermes::makeHermesRuntime();
  rt->global().setProperty(*rt, "twice", jsi::Function::createFromHostFunction(
      *rt, jsi::PropNameID::forAscii(*rt, "twice"), 1,
      [](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t) {
        return jsi::Value(args[0].getNumber() * 2);
      }));
  auto r = rt->evaluateJavaScript(std::make_shared<jsi::StringBuffer>("twice(21)"), "main.js");
  std::cout << "twice(21) = " << r.getNumber() << std::endl;
}
```

```console
$ INC=$(node -p "require('@qalqi/headless-hermes').includeDir()")
$ LIB=$(node -p "require('@qalqi/headless-hermes').libDir()")
$ g++ -std=c++17 host.cpp -I"$INC" -L"$LIB" -lhermesvm -Wl,-rpath,"$LIB" -o host
$ ./host
twice(21) = 42
```

That is how a JSI native module gets tested without React Native: register it on a headless runtime, run its
JavaScript, assert. The [repository](https://github.com/qalqi/headless-hermes-jsi-node-api) has more hosts to copy:
host functions loaded from shared libraries, an event loop with `setTimeout` and microtasks, and a Node-API host that
loads unmodified Node.js addons (C and [napi-rs](https://napi.rs/)) into Hermes.

## Load your JSI library: no host code at all

`hermes-jsi-host` is that host, ready-made: `console`, timers, microtasks, and an event loop your library's threads post
results back to (`headless_hermes.h`, the job React Native's CallInvoker does in an app). Export one function:

```cpp
extern "C" void headless_hermes_register(facebook::jsi::Runtime &rt, const headless_hermes_host *host);
```

```console
$ g++ -std=c++17 -shared -fPIC worker.cpp -I"$INC" -L"$LIB" -lhermesvm -o libworker.so
$ npx hermes-jsi-host demo.js ./libworker.so
add(2, 3) = 5
script done; the loop keeps running while work is pending
microtask before any timer
awaited { a: 2, b: 4 } [ 6 ] Uint8Array(2) [ 2, 4 ]
double(21) resolved on another thread: 42
timer after 50 ms
```

`double()` resolves its Promise from a `std::thread`:
[worker.cpp](https://github.com/qalqi/headless-hermes-jsi-node-api/blob/main/jsi-run/example/worker.cpp),
[demo.js](https://github.com/qalqi/headless-hermes-jsi-node-api/blob/main/jsi-run/example/demo.js).

## Node.js addons, on Hermes

Hermes implements Node-API too. `hermes-napi-host` loads `.node` addons, unmodified (C, C++,
[napi-rs](https://napi.rs/)), through a `require()` that resolves like Node's:

```js
// app.js
const { hello, add } = require("../hello.node");
console.log(hello(), "| add(20, 22) =", add(20, 22));
```

```console
$ npx hermes-napi-host demo/app.js
hello from Node-API | add(20, 22) = 42
```

The host runs the event loop addons need, and they behave as on Node:
- **Async work**, and **Promises** resolved from other threads.
- **Thread-safe functions**: a referenced one keeps the process alive, and after `unref`/`release` it exits.
- **External array buffers**, **finalizers** and **env cleanup hooks**.

`gc()` is always there (Hermes' own), so a test can collect garbage and check that its finalizers ran. Every addon
example in the repository prints the same output on `hermes-napi-host` as on Node.

<!-- facts:sanitizers -->
Memory-checked in CI (the `napi-asan` workflow): the C addon examples (the C addon examples) and their stress variants run under AddressSanitizer/LeakSanitizer and Valgrind. `napi-host` and its C addons are instrumented; the pinned Hermes is whole-archived in and uninstrumented, so a gate fails only when a leak points at this project's source (not the engine's GC heap).
<!-- /facts:sanitizers -->

<!-- facts:conformance -->
`napi-host` exports all 155 functions of Node-API 10; 42 of them are exercised by the examples in `scripts/test.sh`.
Each [release](https://github.com/qalqi/headless-hermes-jsi-node-api/releases) attaches `node-api-conformance.md` and `.json`: for every function, the Node-API version it arrived in, whether `napi-host` exports it, which tested examples call it, and the known differences (external strings are always copied; `napi_adjust_external_memory` only keeps a count).
<!-- /facts:conformance -->

<!-- facts:engines -->
| Engine | Tests | Result | Known differences |
|---|---|---|---|
| `hermes` | 3 | pass | — |
| `node-20` | 3 | pass | — |
| `node-22` | 3 | pass | — |
| `node-24` | 3 | pass | — |
| `bun` | 3 | pass | — |
| `deno` | 3 | pass | — |
| `electron` | 3 | pass, 1 known-diff | `electron-external-buffers-not-allowed` |
| `wasm-node` | 3 | pass | — |
| `wasm-bun` | 3 | pass | — |
| `wasm-deno` | 3 | pass | — |

Each test set (`.headless/verify.json`) runs the *same* `.node` on every listed engine; a row that hits a documented Node-API behavioral difference is **known-difference**, not a failure. See [`docs/engine-matrix.md`](docs/engine-matrix.md) and [`engines/known-differences.json`](npm/headless-hermes/engines/known-differences.json).
<!-- /facts:engines -->

<!-- facts:badge -->
<!-- headless-hermes engine-verification badge (generated; do not hand-edit) -->
**Verified on hermes · node-20 · node-22 · node-24 · bun · deno · wasm-node · wasm-bun · wasm-deno · electron** — electron: 1 known difference(s)

<!-- generated endpoint: `verified | verified on hermes · node-20 · node-22 · node-24 · bun · deno · wasm-node · wasm-bun · wasm-deno · electron (electron known)` (green) -->
A failing engine can never yield a green badge; a pending engine is disclosed, never claimed as verified.
<!-- /facts:badge -->

<!-- facts:rn-node-api -->
Running `react-native-node-api`'s 24 addon examples/tests against this host: 20 pass, 4 known issues, 0 known issues no longer happen, 0 new failures.

| Example / test | Status | Why |
|---|---|---|
| `1-getting-started/7_factory_wrap/node-addon-api` | known: `needs-libuv-7-factory-wrap` | needs-libuv |
| `2-js-to-native-conversion/8_passing_wrapped/node-addon-api` | known: `needs-libuv-8-passing-wrapped` | needs-libuv |
| `react-native-node-api/buffers` | known: `buffer-tostring` | host-semantic-difference |
| `react-native-node-api/threadsafe-function` | known: `tsfn-teardown-hang` | upstream-bug: [meta/hermes#2364](https://github.com/meta/hermes/issues/2364) |

Each run keeps its output in the CI `rn-node-api-compat` artifact: `work/<test>/node.out`, `napi-host.out` and `build.log`.
<!-- /facts:rn-node-api -->

### react-native-node-api's tests, headless, on every commit

[react-native-node-api](https://github.com/callstackincubator/react-native-node-api) (Callstack Incubator) brings Node-API addons to React Native apps on iOS and Android, on Hermes' Node-API. Its
test suite (the nodejs/node-addon-examples it selected, plus four tests of its own) runs inside a React Native app on
a simulator or device. CI here runs the same suite with no app at all: it builds every addon for the machine, runs
the same `.node` file on `hermes-napi-host` and on Node, and compares output and exit code.

- **20 of 24 behave exactly as on Node.** That includes react-native-node-api's own `async` and `module-register`
  tests, and its `threadsafe-function` test except the one part a Hermes bug blocks.
- **The other 4 are explained, each with a reason and a repro:**
  - two examples need libuv (react-native-node-api leaves them out too);
  - `buffers` checks React Native's buffer behaviour (a plain `Uint8Array`), which `hermes-napi-host` passes and Node doesn't;
  - one is a **Hermes bug these runs found**: thread-safe function teardown hangs when a producer is blocked. It is
    reproduced with Hermes alone and reported upstream as
    [meta/hermes#2364](https://github.com/meta/hermes/issues/2364).
- **Pinned and re-checked.** The sources are fetched at fixed commits, and the suite reruns on every Hermes upgrade.
  A known issue that stops happening fails CI, so the list stays true.

For an addon author this means an answer in seconds, on a laptop or in CI: does my addon work on Hermes' Node-API?
No app build, no simulator. The full table is in each CI run's summary.

## What you get

<!-- facts:npm-platforms -->
| Platform | Package (installed for you) |
|---|---|
| Linux x64 | [`@qalqi/headless-hermes-linux-x64`](https://www.npmjs.com/package/@qalqi/headless-hermes-linux-x64) |
| Linux arm64 | [`@qalqi/headless-hermes-linux-arm64`](https://www.npmjs.com/package/@qalqi/headless-hermes-linux-arm64) |
| macOS arm64 | [`@qalqi/headless-hermes-darwin-arm64`](https://www.npmjs.com/package/@qalqi/headless-hermes-darwin-arm64) |

Each has `bin/` (`hermes`, `hermesc`, `hermes-jsi-run`, `napi-host`), `lib/libhermesvm` and `include/` (JSI, Hermes, Node-API, `headless_hermes.h`).
npm picks the one for your machine; you only ever install `@qalqi/headless-hermes`.
<!-- /facts:npm-platforms -->

```js
const hermes = require('@qalqi/headless-hermes');
hermes.includeDir();     // headers
hermes.libDir();         // libhermesvm
hermes.bin('hermes-napi-host'); // path to a tool
hermes.cmakeDir();       // find_package(headless_hermes)
hermes.pkgConfigDir();   // pkg-config headless-hermes
hermes.buildInfo();      // { version, platform, hermes: { commit, bytecodeVersion, … }, nodeApi: { version } }
```

### From CMake or pkg-config

```cmake
find_package(headless_hermes CONFIG REQUIRED)   # -DCMAKE_PREFIX_PATH=$(node -p "require('@qalqi/headless-hermes').cmakeDir()")
add_executable(host host.cpp)
target_link_libraries(host PRIVATE headless_hermes::hermesvm)
```

```sh
export PKG_CONFIG_PATH=$(node -p "require('@qalqi/headless-hermes').pkgConfigDir()")
g++ host.cpp $(pkg-config --cflags --libs headless-hermes) -o host
```

`headless_hermes::addon` builds a Node-API addon. The GitHub Release archives also carry the VM's static libraries,
and with them `headless_hermes::napi`, for a Node-API host of your own.

## Which Hermes?

<!-- facts:hermes -->
Currently pinned to Hermes `static_h` [`64d47e223980`](https://github.com/facebook/hermes/commit/64d47e22398073ca6a5ae65249ddcc65e85df3fd): HBC bytecode version 100.
<!-- /facts:hermes -->

That is ahead of every React Native release so far: an app's JavaScript runs here, but its precompiled `.hbc` files
don't (`headless-hermes doctor` checks a project):

| React Native | Expo SDK | Its Hermes (`hermes-compiler`) | HBC bytecode |
|---|---|---|---|
| 0.83 | 55 | 0.14.1 | 96 |
| 0.84 | | 250829098.0.7 – 0.9 | 98 |
| 0.85 | 56 | 250829098.0.10 | 98 |
| 0.86, 0.87 | 57 (0.86) | 250829098.0.16 – 0.17 | 98 |
| 0.88 | 58 | 260318099.0.4 – 0.5 | 99 |
| 0.89 (RC) | | 260318099.0.9 | 99 |


`buildInfo()` prints the commit; the repository's README maps every release to its Hermes commit. Every version is
built and published by GitHub Actions with [npm provenance](https://docs.npmjs.com/generating-provenance-statements),
so each tarball links to the run and source that built it.

Only need `hermesc` to compile bytecode for a React Native release build? Use Meta's
[`hermes-compiler`](https://www.npmjs.com/package/hermes-compiler). This package is for running and embedding Hermes.

## What's new in 0.4.0

Same Hermes as 0.3.0: `static_h` [`64d47e22`](https://github.com/facebook/hermes/commit/64d47e22398073ca6a5ae65249ddcc65e85df3fd)
(2026-11-30), bytecode 100.

- **Hosts named `hermes-<api>-host`**: `hermes-napi-host`, `hermes-jsi-host`, and the new `hermes-nitro-host`. The old
  names (`napi-host`, `hermes-jsi-run`) keep working.
- **`headless-hermes host --engine <e> --api <a>`**: one command for every host. `--api` is what the module is
  written against (`napi`, `wasm`, `jsi`, `nitro`); `--engine` defaults to `hermes`, and Node, Bun, Deno and
  Electron run the same addon for comparison. `host --list` prints which pairs run.
- **`hermes-nitro-host`**: [Nitro Modules](https://nitro.margelo.com) HybridObjects on headless Hermes, built against
  `react-native-nitro-modules` 0.37 (and 0.36) in CI. Not in the platform packages yet: build it from `nitro-host/`.
- **An engine matrix in CI**: the same addons and scripts on Hermes, Node 20/22/24, Bun, Deno and Electron, and their
  emnapi wasm builds (threads included) on Node, Bun and Deno, against the same expected output. Every engine
  passes; Electron has one documented difference (its V8 memory cage refuses external buffers). Found along the
  way: [denoland/deno#37309](https://github.com/denoland/deno/issues/37309).
- **The React Native module APIs** (JSI, Nitro, Node-API), each with its host, at the top of this README.

## What's new in 0.3.0

Same Hermes as 0.2.1: `static_h` [`64d47e22`](https://github.com/facebook/hermes/commit/64d47e22398073ca6a5ae65249ddcc65e85df3fd)
(2026-11-30), bytecode 100.

- **[react-native-node-api](https://github.com/callstackincubator/react-native-node-api)'s addon tests run in CI** on `hermes-napi-host` and on Node, with the same `.node` files: its
  node-addon-examples list and its own four tests. 20 of 24 match Node; the 4 others are known issues, each with a
  category and a repro. One is a Hermes bug found this way, reported as
  [meta/hermes#2364](https://github.com/meta/hermes/issues/2364).
- **Agent channel.** `npx headless-hermes init` adds an MCP server (`npx headless-hermes mcp`), two skills (verify,
  port) and a CI workflow to a project; `npx hermes-napi-host --verify .headless/verify.json` replays the recorded tests
  against their golden output, with no AI in CI.
- **`headless-hermes doctor`** checks this machine's build against a React Native project: the bytecode version its
  `hermesc` writes, and the Node-API versions its addons declare.
- **`buildInfo()`** returns the build's provenance as an object; CMake `find_package(headless_hermes)` and pkg-config
  files come with each platform package.
- **Exit codes and `--json`** for `hermes-napi-host` and `hermes-jsi-host`: 0 ran, 1 JavaScript error, 2 host error.
  `process.exitCode` sets the exit code, as in Node.
- **`setImmediate` / `clearImmediate`** in `hermes-napi-host`.
- **The Node-API examples run on Node too**, in CI, with the same expected output.

## What's new in 0.2.1

- **Hermes** `static_h` [`64d47e22`](https://github.com/facebook/hermes/commit/64d47e22398073ca6a5ae65249ddcc65e85df3fd)
  (2026-11-30). 0.2.0 was built on `d41288df`.
- **The Node-API lifecycle is tested against Node.** New examples cover:
  - external array buffers;
  - blocking thread-safe functions;
  - event-loop liveness (`ref`/`unref`/`release`);
  - finalizers after `gc()`;
  - env cleanup hooks.

  Each prints the same output on `hermes-napi-host` as on Node.
- **Memory-checked.** The addon examples and their stress variants (8 threads × 256 calls) run under
  AddressSanitizer/LeakSanitizer and Valgrind in CI.
- **A Node-API conformance table** comes with every release: `node-api-conformance.md` and `.json`. All 155 functions
  of Node-API 10 are exported.

## License

Packaging: Apache-2.0. Hermes: MIT, Meta Platforms, Inc. and affiliates (`LICENSE-hermes` in each platform package).
Started from [tmikov/hermes-jsi-demos](https://github.com/tmikov/hermes-jsi-demos).
