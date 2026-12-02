// lifecycle.js — the full Node-API lifecycle, one path each, deterministic output.
//
// In napi-host the addon is preloaded as a global (globalThis.lifecycle); in Node
// it is require()'d. Output is identical on both, so scripts/test.sh diffs it.

const L = globalThis.lifecycle || require('./lifecycle.node');
const log = globalThis.print || console.log;

async function main() {
  // 1. external array buffer (napi_create_external_arraybuffer + finalize)
  const ab = L.ext(8);
  log("ext bytes", ab.byteLength);

  // 2. blocking thread-safe function: one worker pthread emits 1..5
  const sum = await new Promise((resolve) => {
    let n = 0, acc = 0;
    L.emitBlocked(5, (v) => {
      acc += v;
      if (++n === 5) resolve(acc);
    });
  });
  log("tsfn sum", sum);

  // 3. finalizer attach (status only; GC timing is not deterministic)
  log("finalizer", L.attachFinalizer({}));

  // 4. env cleanup hook (status only; it runs at env teardown)
  log("cleanup hook", L.hook());

  log("done");
}

main();
