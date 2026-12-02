# @qalqi/headless-hermes

**Hermes, without the app.** The JavaScript engine behind React Native, as a plain command and a C++ library: no
Metro, no simulator, no device. One `npm i`, and Hermes runs on your laptop and in CI.

[![npm](https://img.shields.io/npm/v/@qalqi/headless-hermes)](https://www.npmjs.com/package/@qalqi/headless-hermes)
[![build](https://github.com/qalqi/headless-hermes-jsi-node-api/actions/workflows/build.yml/badge.svg)](https://github.com/qalqi/headless-hermes-jsi-node-api/actions/workflows/build.yml)

```sh
npm i -D @qalqi/headless-hermes
```

```js
// fib.js
const fib = n => n < 2 ? n : fib(n - 1) + fib(n - 2);
print(`fib(25) = ${fib(25)} on Hermes ${HermesInternal.getRuntimeProperties()["OSS Release Version"]}`);
```

```console
$ npx hermes fib.js
fib(25) = 75025 on Hermes 1.0.0
```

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
```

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
example in the repository prints the same output on `napi-host` as on Node, and CI runs them under AddressSanitizer
and Valgrind.

**Which Node-API functions?** `napi-host` exports all 155 functions of Node-API 10. Each
[release](https://github.com/qalqi/headless-hermes-jsi-node-api/releases) attaches `node-api-conformance.md` and
`.json`, which give for every function:
- the Node-API version it arrived in;
- whether `napi-host` exports it;
- which tested examples call it;
- known differences: external strings are always copied, and `napi_adjust_external_memory` only keeps a count.

## What you get

| Platform | Package (installed for you) |
|---|---|
| Linux x64 | [`@qalqi/headless-hermes-linux-x64`](https://www.npmjs.com/package/@qalqi/headless-hermes-linux-x64) |
| Linux arm64 | [`@qalqi/headless-hermes-linux-arm64`](https://www.npmjs.com/package/@qalqi/headless-hermes-linux-arm64) |
| macOS arm64 | [`@qalqi/headless-hermes-darwin-arm64`](https://www.npmjs.com/package/@qalqi/headless-hermes-darwin-arm64) |

Each has `bin/` (`hermes`, `hermesc`, `hermes-jsi-run`, `napi-host`), `lib/libhermesvm` and `include/` (JSI, Hermes,
Node-API, `headless_hermes.h`). npm picks the one for
your machine; you only ever install `@qalqi/headless-hermes`.

```js
const hermes = require('@qalqi/headless-hermes');
hermes.includeDir();     // headers
hermes.libDir();         // libhermesvm
hermes.bin('napi-host'); // path to a tool
hermes.buildInfo();      // the exact Hermes commit
```

## Which Hermes?

A pinned commit of Hermes' `static_h` branch, the one with JSI and Node-API (it reports itself as Hermes 1.0.0).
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
