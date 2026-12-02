// stress-lifecycle.js — many threads and thousands of calls, for the ASan job.
//
// Drives the two blocking thread-safe-function paths at scale (the host's worker
// pool and TSFN delivery), so the ASan/LSan gate in the napi-asan job proves the
// lifecycle addon exits clean under load. Output is deterministic (fixed
// arithmetic), and a final "done" marks a clean exit for the leak gate.
//
// Usage: threads ticks-per-thread [threads ticks]

const L = globalThis.lifecycle || require('./lifecycle.node');
const log = globalThis.print || console.log;

const THREADS = parseInt(process.argv[2], 10) || 8;
const TICKS = parseInt(process.argv[3], 10) || 256;
const EXPECTED = THREADS * (TICKS * (TICKS + 1)) / 2;

async function main() {
  const total = await new Promise((resolve) => {
    let remaining = THREADS, acc = 0;
    for (let t = 0; t < THREADS; t++) {
      let got = 0;
      L.emitBlocked(TICKS, (v) => {
        acc += v;
        if (++got === TICKS) {
          remaining -= 1;
          if (remaining === 0) resolve(acc);
        }
      });
    }
  });
  if (total !== EXPECTED) {
    log("stress total mismatch", total, EXPECTED);
    process.exit(1);
  }
  log("stress ok", THREADS, TICKS, total);
  log("done");
}

main();
