# napi-addons/lifecycle

A C Node-API addon that exercises the full Node-API lifecycle one path at a time,
so each can be verified under memory checks and diffed between Node and this host:

- `ext(len)` — `napi_create_external_arraybuffer` over a heap buffer with a real
  freeing finalizer (`napi_create_external_arraybuffer` + finalize).
- `extBuffer(len)` — `napi_create_external_buffer` over a heap buffer holding 1..len, freed by its finalizer.
- `emitBlocked(count, cb)` — a blocking `napi_create_threadsafe_function` driven by
  a `pthread` worker (`napi_call_threadsafe_function` + `napi_release_threadsafe_function`).
- `createLoop(cb)` / `pushTick(v)` / `unrefLoop()` / `releaseLoop()` — the event-loop
  liveness pair: a ref'd thread-safe function keeps the host's event loop (and process)
  alive; `napi_unref_threadsafe_function` + release let it exit.
- `attachFinalizer(obj)` / `finalizedCount()` — `napi_add_finalizer`, and how many finalizers have run.
- `hook()` — `napi_add_env_cleanup_hook`; the hook prints `cleanup hook ran` at teardown.
- `hookRemoved()` — a hook added and removed again (`napi_remove_env_cleanup_hook`): it must not run.

## Run

```sh
./build/napi-host/napi-host napi-addons/lifecycle/lifecycle.js ./build/napi-addons/lifecycle/lifecycle.node
./build/napi-host/napi-host napi-addons/lifecycle/liveness.js  ./build/napi-addons/lifecycle/lifecycle.node
./build/napi-host/napi-host napi-addons/lifecycle/finalizer.js ./build/napi-addons/lifecycle/lifecycle.node
```

`finalizer.js` drops 100 objects with finalizers, calls `gc()` and waits a few turns of the event loop. On Node, run
it with `node --expose-gc`; Hermes always has `gc()`. Both print:

```console
finalizers ran: all
done
```

Each demo's output is deterministic (arithmetic + fixed labels) and identical on Node
and this host, so `scripts/test.sh` diffs it against `expected/napi-lifecycle.txt`
`expected/napi-liveness.txt` and `expected/napi-finalizer.txt`. `stress-lifecycle.js` (many threads, thousands of
blocking TSFN calls) is the ASan job's under-load leak gate.
