# napi-addons/async

A C Node-API addon demonstrating asynchronous worker execution (`napi_create_async_work`, `napi_queue_async_work`, `napi_create_promise`, `napi_resolve_deferred`) and a thread-safe function called from a `pthread` worker (`napi_create_threadsafe_function`, `napi_call_threadsafe_function`, `napi_release_threadsafe_function`).

## Run

```sh
./build/napi-host/napi-host napi-addons/async/demo.js ./build/napi-addons/async/async_addon.node
```

## Leak checking (ASan / Valgrind)

The `napi-asan` CI job exercises this addon's async paths under memory checks,
on the pinned Hermes **as-is** (whole-archived, not re-instrumented). Two
build trees run in the same job:

- **Valgrind (`napi-async` demo, blocking).** A normal build of `hermes-napi-host` +
  this addon runs `demo.js` under `valgrind memcheck`
  (`scripts/valgrind-check.sh`). It fails on any Valgrind error; whole-archived
  Hermes background allocations are out of scope.
- **ASan/LSan (`stress.js`, blocking).** A second build with
  `-DHH_ENABLE_ASAN=ON` instruments `hermes-napi-host` and the C addons with
  AddressSanitizer/LeakSanitizer (the pinned Hermes stays as-is, so the check
  is scoped to the host's and the addons' own allocations, not Hermes' GC heap).
  `scripts/asan-check.sh` runs the multi-threaded `stress.js` under it and
  fails only if a leak or ASan error points at `napi-host.cpp` or an addon's
  source. If the binary fails to launch (a 127 from the loader), the script
  prints `ldd`, `LD_DEBUG=libs` and a `libasan` probe so the missing library
  is identifiable without a second run.

`stress.js` is portable: it resolves the addon via `globalThis.async_addon`
(the host preloads it) or `require('./async_addon.node')` (Node), and prints
via `print` or `console.log`. Output is deterministic and has been verified
identical on Node and the host (`expected/napi-async-stress.txt`), so `test.sh`
diffs it on every regular build.

`-DHH_ENABLE_ASAN` defaults to **OFF**; it only affects `hermes-napi-host`,
`napi_hello` and `napi_async` and the gate scripts. The full Node-API lifecycle
suite (external buffers, finalizers, cleanup hooks, event-loop liveness) is a
follow-up PR, each example verified in CI before joining `test.sh`.
