#include "hermes/napi/node_api.h"

#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

// The full Node-API lifecycle for one addon: external arrays, a blocking
// thread-safe function, loop-ref/unref, a finalizer and an env cleanup hook.
//
// Every exported function returns a value or string the demos print, so the
// observable output is deterministic and identical on Node and this host.
// The thread-safe function path mirrors napi-addons/async (a proven pattern):
// a worker pthread drives blocking calls and releases the function itself,
// so the path is leak-free and self-contained.

// ---- external array buffer -------------------------------------------------
// Backed by a heap buffer with a real freeing finalizer, so the external-data
// path (napi_create_external_arraybuffer + finalize) is exercised for real.
static void free_external(napi_env env, void *data, void *hint) {
  (void)env;
  (void)hint;
  free(data);
}

static napi_value ext(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1] = {NULL};
  if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok) {
    return NULL;
  }
  int32_t len = 8;
  if (argc >= 1) {
    napi_get_value_int32(env, argv[0], &len);
    if (len < 0) {
      len = 0;
    }
  }
  void *data = malloc(len ? (size_t)len : 1);
  if (data == NULL) {
    napi_value r;
    napi_create_string_utf8(env, "err", NAPI_AUTO_LENGTH, &r);
    return r;
  }
  memset(data, 0, len ? (size_t)len : 1);
  napi_value ab = NULL;
  napi_status st = napi_create_external_arraybuffer(env, data, len, free_external, NULL, &ab);
  if (st != napi_ok) {
    // Say which status, so a host that refuses external memory (Electron's V8 memory cage:
    // napi_no_external_buffers_allowed, 22) is told apart from a bug.
    free(data);
    char msg[64];
    snprintf(msg, sizeof msg, "napi_create_external_arraybuffer failed (status %d)", (int)st);
    napi_throw_error(env, NULL, msg);
    return NULL;
  }
  return ab;
}

// ---- external buffer -------------------------------------------------------
// napi_create_external_buffer over a heap buffer filled with 1..len, freed by its finalizer. Returns the buffer; the
// demo sums its bytes.
static napi_value extBuffer(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1] = {NULL};
  int32_t len = 4;
  if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) == napi_ok && argc >= 1) {
    napi_get_value_int32(env, argv[0], &len);
  }
  if (len < 1) len = 1;
  unsigned char *data = malloc((size_t)len);
  if (data == NULL) return NULL;
  for (int32_t i = 0; i < len; i++) data[i] = (unsigned char)(i + 1);
  napi_value buf = NULL;
  if (napi_create_external_buffer(env, (size_t)len, data, free_external, NULL, &buf) != napi_ok) {
    free(data);
    return NULL;
  }
  return buf;
}

// ---- thread-safe function (blocking, worker-driven) ------------------------
typedef struct {
  napi_threadsafe_function tsfn;
  int32_t count;
} EmitCtx;

static void emit_cb(napi_env env, napi_value js, void *ctx, void *data) {
  (void)ctx;
  if (env == NULL || js == NULL) {
    return;
  }
  napi_value recv = NULL;
  napi_value arg = NULL;
  if (napi_get_undefined(env, &recv) != napi_ok ||
      napi_create_int32(env, (int32_t)(intptr_t)data, &arg) != napi_ok) {
    return;
  }
  napi_call_function(env, recv, js, 1, &arg, NULL);
}

static void *emit_worker(void *arg) {
  EmitCtx *c = (EmitCtx *)arg;
  for (int32_t i = 1; i <= c->count; ++i) {
    napi_call_threadsafe_function(c->tsfn, (void *)(intptr_t)i, napi_tsfn_blocking);
  }
  napi_release_threadsafe_function(c->tsfn, napi_tsfn_release);
  free(c);
  return NULL;
}

static napi_value emitBlocked(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2] = {NULL, NULL};
  if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok) {
    return NULL;
  }
  int32_t count = 0;
  napi_get_value_int32(env, argv[0], &count);
  if (count < 0) {
    count = 0;
  }
  EmitCtx *c = calloc(1, sizeof(*c));
  if (c == NULL) {
    return NULL;
  }
  c->count = count;
  napi_value resource_name = NULL;
  napi_create_string_utf8(env, "lifecycleEmit", NAPI_AUTO_LENGTH, &resource_name);
  if (napi_create_threadsafe_function(
          env, argv[1], NULL, resource_name, 0, 1, NULL, NULL, NULL, emit_cb, &c->tsfn) != napi_ok) {
    free(c);
    return NULL;
  }
  pthread_t th;
  if (pthread_create(&th, NULL, emit_worker, c) != 0) {
    napi_release_threadsafe_function(c->tsfn, napi_tsfn_abort);
    free(c);
    return NULL;
  }
  pthread_detach(th);
  return NULL;
}

// ---- event-loop liveness ---------------------------------------------------
// A ref'd thread-safe function keeps the host's event loop (and therefore the
// process) alive. createLoop() refs it; pushTick() posts a tick through it;
// unrefLoop() stops it holding the loop; releaseLoop() drops the handle. The
// liveness demo relies on exactly this.
static napi_threadsafe_function g_loop = NULL;

// Forwards the posted tick to the JS callback registered with createLoop().
static void loop_cb(napi_env env, napi_value js, void *ctx, void *data) {
  (void)ctx;
  if (env == NULL || js == NULL) {
    return;
  }
  napi_value recv = NULL;
  napi_value arg = NULL;
  if (napi_get_undefined(env, &recv) != napi_ok ||
      napi_create_int32(env, (int32_t)(intptr_t)data, &arg) != napi_ok) {
    return;
  }
  napi_call_function(env, recv, js, 1, &arg, NULL);
}

static napi_value createLoop(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1] = {NULL};
  if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok) {
    return NULL;
  }
  if (g_loop != NULL) {
    napi_value r;
    napi_create_string_utf8(env, "exists", NAPI_AUTO_LENGTH, &r);
    return r;
  }
  // initial_thread_count = 1: the tsfn starts ref'd, which keeps the host's
  // event loop (and therefore the process) alive. napi_unref_threadsafe_function
  // drops the ref, allowing the loop to exit. This matches the async addon's
  // proven pattern (initial_thread_count=1) and works on both Node and Hermes.
  napi_value resource_name = NULL;
  napi_create_string_utf8(env, "lifecycleLoop", NAPI_AUTO_LENGTH, &resource_name);
  napi_status st = napi_create_threadsafe_function(
      env, argv[0], NULL, resource_name, 0, 1, NULL, NULL, NULL, loop_cb, &g_loop);
  napi_value r;
  napi_create_string_utf8(env, st == napi_ok ? "ok" : "err", NAPI_AUTO_LENGTH, &r);
  return r;
}

// Post a tick through the ref'd loop tsfn (non-blocking; the event loop delivers it).
static napi_value pushTick(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1] = {NULL};
  if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok) {
    return NULL;
  }
  int32_t v = 0;
  napi_get_value_int32(env, argv[0], &v);
  if (g_loop == NULL) {
    return NULL;
  }
  napi_call_threadsafe_function(g_loop, (void *)(intptr_t)v, napi_tsfn_nonblocking);
  return NULL;
}

static napi_value unrefLoop(napi_env env, napi_callback_info info) {
  (void)info;
  if (g_loop != NULL) {
    napi_unref_threadsafe_function(env, g_loop);
  }
  napi_value r;
  napi_create_string_utf8(env, "ok", NAPI_AUTO_LENGTH, &r);
  return r;
}

static napi_value releaseLoop(napi_env env, napi_callback_info info) {
  (void)info;
  if (g_loop != NULL) {
    napi_release_threadsafe_function(g_loop, napi_tsfn_release);
    g_loop = NULL;
  }
  napi_value r;
  napi_create_string_utf8(env, "ok", NAPI_AUTO_LENGTH, &r);
  return r;
}

// ---- finalizer -------------------------------------------------------------
// Counts how many objects were actually finalized. A demo drops its references
// and forces GC, then reads finalizedCount() — so the row records whether this
// runtime really runs finalizers (Node runs them after --expose-gc; whether the
// host does is a genuine conformance data point, not an assertion).
static volatile int g_finalized = 0;

static void mark_finalized(napi_env env, void *data, void *hint) {
  (void)env;
  (void)data;
  (void)hint;
  ++g_finalized;
}

static napi_value attachFinalizer(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1] = {NULL};
  if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok) {
    return NULL;
  }
  napi_ref ref = NULL;
  napi_status st =
      napi_add_finalizer(env, argv[0], argv[0], mark_finalized, NULL, &ref);
  napi_value r;
  napi_create_string_utf8(env, st == napi_ok ? "ok" : "err", NAPI_AUTO_LENGTH, &r);
  return r;
}

static napi_value finalizedCount(napi_env env, napi_callback_info info) {
  (void)env;
  (void)info;
  napi_value r;
  napi_create_int32(env, g_finalized, &r);
  return r;
}

// ---- env cleanup hook ------------------------------------------------------
// Prints (in C, not JS — the env is already tearing down) so a demo's expected
// output proves the hook ran, on whichever runtime runs it. If the host never
// runs it, that line is absent and the table records that gap.
static void cleanup_run(void *arg) {
  (void)arg;
  fprintf(stdout, "cleanup hook ran\n");
  fflush(stdout);
}

static napi_value hook(napi_env env, napi_callback_info info) {
  (void)info;
  napi_status st = napi_add_env_cleanup_hook(env, cleanup_run, NULL);
  napi_value r;
  napi_create_string_utf8(env, st == napi_ok ? "ok" : "err", NAPI_AUTO_LENGTH, &r);
  return r;
}

// A hook added and then removed (napi_remove_env_cleanup_hook) must not run at teardown.
static void removed_run(void *arg) {
  (void)arg;
  fprintf(stdout, "removed cleanup hook ran (it should not)\n");
  fflush(stdout);
}

static napi_value hookRemoved(napi_env env, napi_callback_info info) {
  (void)info;
  napi_status st = napi_add_env_cleanup_hook(env, removed_run, NULL);
  if (st == napi_ok) st = napi_remove_env_cleanup_hook(env, removed_run, NULL);
  napi_value r;
  napi_create_string_utf8(env, st == napi_ok ? "ok" : "err", NAPI_AUTO_LENGTH, &r);
  return r;
}

NAPI_MODULE_INIT() {
  napi_value fn = NULL;
  napi_value r = NULL;

  napi_create_function(env, "ext", NAPI_AUTO_LENGTH, ext, NULL, &fn);
  napi_set_named_property(env, exports, "ext", fn);

  napi_create_function(env, "emitBlocked", NAPI_AUTO_LENGTH, emitBlocked, NULL, &fn);
  napi_set_named_property(env, exports, "emitBlocked", fn);

  napi_create_function(env, "createLoop", NAPI_AUTO_LENGTH, createLoop, NULL, &fn);
  napi_set_named_property(env, exports, "createLoop", fn);
  napi_create_function(env, "pushTick", NAPI_AUTO_LENGTH, pushTick, NULL, &fn);
  napi_set_named_property(env, exports, "pushTick", fn);
  napi_create_function(env, "unrefLoop", NAPI_AUTO_LENGTH, unrefLoop, NULL, &fn);
  napi_set_named_property(env, exports, "unrefLoop", fn);
  napi_create_function(env, "releaseLoop", NAPI_AUTO_LENGTH, releaseLoop, NULL, &fn);
  napi_set_named_property(env, exports, "releaseLoop", fn);

  napi_create_function(env, "attachFinalizer", NAPI_AUTO_LENGTH, attachFinalizer, NULL, &fn);
  napi_set_named_property(env, exports, "attachFinalizer", fn);

  napi_create_function(env, "finalizedCount", NAPI_AUTO_LENGTH, finalizedCount, NULL, &fn);
  napi_set_named_property(env, exports, "finalizedCount", fn);

  napi_create_function(env, "hook", NAPI_AUTO_LENGTH, hook, NULL, &fn);
  napi_set_named_property(env, exports, "hook", fn);

  napi_create_function(env, "hookRemoved", NAPI_AUTO_LENGTH, hookRemoved, NULL, &fn);
  napi_set_named_property(env, exports, "hookRemoved", fn);

  napi_create_function(env, "extBuffer", NAPI_AUTO_LENGTH, extBuffer, NULL, &fn);
  napi_set_named_property(env, exports, "extBuffer", fn);

  (void)r;
  return exports;
}
