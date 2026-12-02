// liveness.js — the event loop stays alive while a thread-safe function is
// referenced, and exits after it is unref'd + released.
//
// createLoop(cb) creates a ref'd thread-safe function that refs the host's event
// loop. Ticks posted with pushTick are delivered while it is ref'd, even after
// the main body has finished. On the last tick we unref() + release() it, so
// nothing keeps the loop alive and the process exits. Output is deterministic
// (the delivered total is a fixed arithmetic sum) on both Node and this host.

const L = globalThis.lifecycle || require('./lifecycle.node');
const log = globalThis.print || console.log;

const N = parseInt(process.argv[2], 10) || 5;
const EXPECTED = (N * (N + 1)) / 2;

async function main() {
  let delivered = 0;
  const ref = L.createLoop((v) => {
    delivered += v;
    if (delivered === EXPECTED) {
      // All ticks delivered; now release the loop refs so the process can exit.
      L.unrefLoop();
      L.releaseLoop();
      log("liveness delivered", delivered);
      log("done");
    }
  });
  log("liveness ref", ref);
  for (let i = 1; i <= N; i++) L.pushTick(i);
}

main();
