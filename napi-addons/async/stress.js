#!/usr/bin/env bash
# Deterministic multi-threaded stress for napi-host, built on the napi-addons/async addon.
#
# It drives the two asynchronous paths the host owns at scale, so an ASan/LSan
# CI job can prove the host's worker pool and the addon's thread-safe-function
# path exit without leaks under load:
#   - napi_create_async_work:          a batch of promises resolved from the worker pool
#   - napi_create_threadsafe_function: several pthreads, each emitting `per` ticks
#
# The observable output is platform-stable (only integers and a fixed label),
# so the same demo can be run on Node and on this host and diffed:
#   ./napi-host napi-addons/async/stress.js build/napi-addons/async/async_addon.node
# and, scaled down for Valgrind:
#   ./napi-host napi-addons/async/stress.js ... -- 2 16
#
# `threads` and `ticks` come from the script arguments (after "--"); the
# defaults keep expected/ reproducible. Each thread emits ticks 1..`ticks` in
# order, so the accumulated total is independent of scheduling.

const THREADS = parseInt(process.argv[2], 10) || 8;   // concurrent pthreads
const TICKS = parseInt(process.argv[3], 10) || 128;   // thread-safe ticks per thread
const BATCH = 500;                                      // queued async-work promises

async function main() {
  // 1) async work: BATCH queued napi_create_async_work promises, all resolved
  //    on the host's worker pool and awaited together.
  const jobs = [];
  for (let i = 0; i < BATCH; i++) jobs.push(async_addon.asyncAdd(3, 4));
  const asyncSum = (await Promise.all(jobs)).reduce((a, b) => a + b, 0);
  print("async", BATCH, asyncSum);

  // 2) thread-safe functions: THREADS pthreads x TICKS blocking TSFN calls.
  const total = await new Promise((resolve) => {
    let remaining = THREADS;
    let acc = 0;
    for (let t = 0; t < THREADS; t++) {
      let got = 0;
      async_addon.emitFromThread(TICKS, (v) => {
        acc += v;
        got += 1;
        if (got === TICKS) {
          remaining -= 1;
          if (remaining === 0) resolve(acc);
        }
      });
    }
  });
  print("tsfn", THREADS * TICKS, total);

  print("done");
}

main();
