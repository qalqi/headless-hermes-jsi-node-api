// Emscripten's pthread worker on Node-like hosts listens on globalThis.onmessage when the host
// already has a global postMessage (it skips wiring worker_threads' parentPort then). Bun has the
// global postMessage, but delivers the main thread's worker.postMessage only to parentPort, so
// the worker never gets its start command and the pthread never runs. Forward parentPort to
// onmessage there. Deno's node:worker_threads workers are web workers too.
if ((typeof Bun !== 'undefined' || typeof Deno !== 'undefined') && ENVIRONMENT_IS_PTHREAD) {
  worker_threads.parentPort.on('message', (data) => globalThis.onmessage && globalThis.onmessage({ data }));
}
