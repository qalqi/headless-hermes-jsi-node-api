// lifecycle.js — the full Node-API lifecycle, one path each, deterministic output.
//
// In napi-host the addon is preloaded as a global (globalThis.lifecycle); in Node
// it is require()'d. Output is identical on both, so scripts/test.sh diffs it.
//
// Finalizer observability: drop the finalizable object and, if a runtime exposes
// gc() (Node with --expose-gc), force a collection, then read finalizedCount().
// The env cleanup hook prints "cleanup hook ran" from C at teardown. Both feed
// the conformance table; a hook that never runs on a runtime is a real row.

const L = globalThis.lifecycle || require('./lifecycle.node');
const log = globalThis.print || console.log;

async function main() {
  // 1. external array buffer (napi_create_external_arraybuffer + finalize)
  const ab = L.ext(8);
  log("ext bytes", ab.byteLength);

  // 1b. external buffer (napi_create_external_buffer + finalize): bytes 1..4
  const buf = L.extBuffer(4);
  let bufSum = 0;
  for (let i = 0; i < buf.length; i++) bufSum += buf[i];
  log("ext buffer", buf.length, bufSum);

  // 2. blocking thread-safe function: one worker pthread emits 1..5
  const sum = await new Promise((resolve) => {
    let n = 0, acc = 0;
    L.emitBlocked(5, (v) => {
      acc += v;
      if (++n === 5) resolve(acc);
    });
  });
  log("tsfn sum", sum);

  // 3. finalizer: attach one to an object, drop the reference, force GC if the
  //    runtime offers it (Node with --expose-gc), then read how many ran.
  //    Finalizers run on a later turn, so both print 0 here; finalizer.js collects and waits.
  (function attachAndDrop() {
    const finalizable = {};
    L.attachFinalizer(finalizable);
    // finalizable goes out of scope here with no remaining reference.
  })();
  if (typeof globalThis.gc === "function") {
    globalThis.gc();
  }
  log("finalized", L.finalizedCount());

  // 4. env cleanup hook: runs at env teardown and prints "cleanup hook ran" from C.
  log("cleanup hook", L.hook());
  // 4b. a hook removed again (napi_remove_env_cleanup_hook) doesn't run at teardown.
  log("removed hook", L.hookRemoved());

  log("done");
}

main();
