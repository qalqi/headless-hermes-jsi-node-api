// stress.js — deterministic multi-threaded load on the async addon.
//
// In napi-host the addon is preloaded as a global:
//   ./napi-host stress.js ./async_addon.node [threads ticks]
// In Node, load it via require (async_addon.node in the same dir):
//   node stress.js [threads ticks]
//
// Defaults: 8 threads × 128 ticks; 500 async-work promises.
// Output is deterministic (integers + fixed labels) on both runtimes, so the
// same demo can be diffed between Node and this host.

const async_addon = globalThis.async_addon || require('./async_addon.node');
const log = globalThis.print || console.log;

const THREADS = parseInt(process.argv[2], 10) || 8;
const TICKS   = parseInt(process.argv[3], 10) || 128;
const BATCH   = 500;

async function main() {
  // 1) async work: BATCH queued napi_create_async_work promises, all
  //    resolved on the host's worker pool and awaited together.
  const jobs = [];
  for (let i = 0; i < BATCH; i++) jobs.push(async_addon.asyncAdd(3, 4));
  const asyncSum = (await Promise.all(jobs)).reduce((a, b) => a + b, 0);
  log("async", BATCH, asyncSum);

  // 2) thread-safe functions: THREADS pthreads × TICKS blocking TSFN calls.
  //    Each thread emits ticks 1..TICKS in order; the total is
  //    independent of thread scheduling, so it is reproducible.
  const total = await new Promise((resolve) => {
    let remaining = THREADS, acc = 0;
    for (let t = 0; t < THREADS; t++) {
      let got = 0;
      async_addon.emitFromThread(TICKS, (v) => {
        acc += v; got += 1;
        if (got === TICKS) {
          remaining -= 1;
          if (remaining === 0) resolve(acc);
        }
      });
    }
  });
  log("tsfn", THREADS * TICKS, total);
  log("done");
}
main();
