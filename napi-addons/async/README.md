# napi-addons/async

A C Node-API addon demonstrating asynchronous worker execution (`napi_create_async_work`, `napi_queue_async_work`, `napi_create_promise`, `napi_resolve_deferred`) and a thread-safe function called from a `pthread` worker (`napi_create_threadsafe_function`, `napi_call_threadsafe_function`, `napi_release_threadsafe_function`).

## Run

```sh
./build/napi-host/napi-host napi-addons/async/demo.js ./build/napi-addons/async/async_addon.node
```

## Stress and the ASan/LSan leak gate

`stress.js` drives this addon under load: a batch of `asyncAdd` promises resolved
by the host's worker pool, and several `pthread`s each emitting many thread-safe
ticks. The output is deterministic, so `scripts/test.sh` runs it on Linux and macOS
and diffs it against `expected/napi-async-stress.txt`.

The CI `napi-asan` job builds `napi-host`, `napi_hello` and `napi_async` with
`-DHH_ENABLE_ASAN=ON` (AddressSanitizer + LeakSanitizer on the host and the C
addons only; the pinned Hermes stays the cached as-is build, so the leak check is
scoped to this host's and the addons' own allocations, not Hermes' GC heap). It
runs the stress demo and fails only if a reported leak points at `napi-host.cpp`,
`napi-addons/async/async.c` or `napi-addons/hello/hello.c`, and cross-checks with
Valgrind at reduced load.
