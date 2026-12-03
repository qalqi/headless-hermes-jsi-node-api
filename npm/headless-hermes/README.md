# @qalqi/headless-hermes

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

`hermes-jsi-run` is that host, ready-made: `console`, timers, microtasks, and an event loop your library's threads post
results back to (`headless_hermes.h`, the job React Native's CallInvoker does in an app). Export one function:

```cpp
extern "C" void headless_hermes_register(facebook::jsi::Runtime &rt, const headless_hermes_host *host);
```

```console
$ g++ -std=c++17 -shared -fPIC worker.cpp -I"$INC" -L"$LIB" -lhermesvm -o libworker.so
$ npx hermes-jsi-run demo.js ./libworker.so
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

Hermes implements Node-API too. `napi-host` loads `.node` addons, unmodified (C, C++,
[napi-rs](https://napi.rs/)), through a `require()` that resolves like Node's:

```js
// app.js
const { hello, add } = require("../hello.node");
console.log(hello(), "| add(20, 22) =", add(20, 22));
```

```console
$ npx napi-host demo/app.js
hello from Node-API | add(20, 22) = 42
```

The host runs the event loop addons need, and they behave as on Node:
- **Async work**, and **Promises** resolved from other threads.
- **Thread-safe functions**: a referenced one keeps the process alive, and after `unref`/`release` it exits.
- **External array buffers**, **finalizers** and **env cleanup hooks**.

`gc()` is always there (Hermes' own), so a test can collect garbage and check that its finalizers ran. Every addon
example in the repository prints the same output on `napi-host` as on Node.

<!-- facts:sanitizers -->
Memory-checked in CI (the `napi-asan` workflow): the C addon examples (`napi-addons/async`, `napi-addons/lifecycle`) and their stress variants run under AddressSanitizer/LeakSanitizer and Valgrind. `napi-host` and its C addons are instrumented; the pinned Hermes is whole-archived in and uninstrumented, so a gate fails only when a leak points at this project's source (not the engine's GC heap).
<!-- /facts:sanitizers -->

<!-- facts:conformance -->
`napi-host` exports all 155 functions of Node-API 10; 40 of them are exercised by the examples in `scripts/test.sh`.
Each [release](https://github.com/qalqi/headless-hermes-jsi-node-api/releases) attaches `node-api-conformance.md` and `.json`: for every function, the Node-API version it arrived in, whether `napi-host` exports it, which tested examples call it, and the known differences (external strings are always copied; `napi_adjust_external_memory` only keeps a count).
<!-- /facts:conformance -->

<!-- facts:rn-node-api -->
The [`react-native-node-api`](https://github.com/react-native-extensions/react-native-node-api) compatibility run lands with the next release (its results and any known issues are generated into this table once it is part of the build).
<!-- /facts:rn-node-api -->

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
hermes.bin('napi-host'); // path to a tool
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

## What's new in 0.2.1

- **Hermes** `static_h` [`64d47e22`](https://github.com/facebook/hermes/commit/64d47e22398073ca6a5ae65249ddcc65e85df3fd)
  (2026-11-30). 0.2.0 was built on `d41288df`.
- **The Node-API lifecycle is tested against Node.** New examples cover:
  - external array buffers;
  - blocking thread-safe functions;
  - event-loop liveness (`ref`/`unref`/`release`);
  - finalizers after `gc()`;
  - env cleanup hooks.

  Each prints the same output on `napi-host` as on Node.
- **Memory-checked.** The addon examples and their stress variants (8 threads × 256 calls) run under
  AddressSanitizer/LeakSanitizer and Valgrind in CI.
- **A Node-API conformance table** comes with every release: `node-api-conformance.md` and `.json`. All 155 functions
  of Node-API 10 are exported.

## License

Packaging: Apache-2.0. Hermes: MIT, Meta Platforms, Inc. and affiliates (`LICENSE-hermes` in each platform package).
Started from [tmikov/hermes-jsi-demos](https://github.com/tmikov/hermes-jsi-demos).
