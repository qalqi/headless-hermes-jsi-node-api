// finalizer.js: do finalizers run? Attach one (napi_add_finalizer) to each of 100 objects, drop them, force a
// collection, and count the finalizers that ran.
//
//   node --expose-gc finalizer.js
//   napi-host finalizer.js lifecycle.node      (Hermes always has gc())
//
// Both run finalizers after the collection, on a later turn of the event loop, so the script collects and then
// waits a few turns before counting. Prints "all", "some" or "none": the exact count may depend on the runtime's
// collector, whether finalizers run doesn't.

const L = globalThis.lifecycle || require('./lifecycle.node');
const log = globalThis.print || console.log;
const N = 100;

if (typeof globalThis.gc !== 'function') {
  log('finalizer: no gc(); on Node, run with --expose-gc');
} else {
  (function attach() {
    for (let i = 0; i < N; i++) L.attachFinalizer({ i });
  })();
  const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
  (async () => {
    for (let i = 0; i < 5 && L.finalizedCount() < N; i++) {
      globalThis.gc();
      await turn();
    }
    const n = L.finalizedCount();
    log('finalizers ran:', n >= N ? 'all' : n > 0 ? 'some' : 'none');
    log('done');
  })();
}
