# napi-addons/async

A C Node-API addon demonstrating asynchronous worker execution (`napi_create_async_work`, `napi_queue_async_work`, `napi_create_promise`, `napi_resolve_deferred`) and a thread-safe function called from a `pthread` worker (`napi_create_threadsafe_function`, `napi_call_threadsafe_function`, `napi_release_threadsafe_function`).

## Run

```sh
./build/napi-host/napi-host napi-addons/async/demo.js ./build/napi-addons/async/async_addon.node
```

## Leak checking (ASan / Valgrind)

The `napi-asan` CI job exercises this addon's async paths under memory checks,
on the pinned Hermes **as-is** (whole-archived, not re-instrumented):

- **Valgrind (authoritative, blocking).** A normal build of `napi-host` + this
  addon runs `demo.js` under `valgrind memcheck`
  (`scripts/valgrind-check.sh`). It fails on any Valgrind error; the whole-archived
  Hermes background allocations are reported but out of scope.
- **ASan/LSan (diagnostic, non-blocking).** A second build with
  `-DHH_ENABLE_ASAN=ON` instruments `napi-host` and the C addons with
  AddressSanitizer/LeakSanitizer (the pinned Hermes stays as-is, so the check is
  scoped to the host's and the addons' own allocations, not Hermes' GC heap).
  `scripts/asan-check.sh` runs `demo.js` under it and fails only if a leak points
  at `napi-host.cpp` or an addon's source. ASan is kept non-blocking because an
  ASan-instrumented binary over a whole-archived, uninstrumented Hermes does not
  always launch on every runner; the step records the outcome and the Valgrind
  gate stays authoritative.

`-DHH_ENABLE_ASAN` defaults to **OFF**; it only affects these two targets and the
gate scripts. A deterministic multi-threaded stress example and the full
Node-API lifecycle suite (external buffers, finalizers, cleanup hooks, event-loop
liveness) are a follow-up, verified in CI before they join `test.sh`.
