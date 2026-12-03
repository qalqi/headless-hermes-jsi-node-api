// A thread-safe function whose producer thread is blocked on a full queue when the env is torn down, and whose
// finalizer joins that thread, as react-native-node-api's and Node's threadsafe-function tests do.
// Node's env teardown closes the function first: the blocked call returns napi_closing, the producer releases and
// ends, and the join returns. The run hangs if teardown calls the finalizer without waking the producer.
#include <node_api.h>
#include <pthread.h>
#include <stdio.h>

static pthread_t producer_thread;
static napi_threadsafe_function fn;

static void *producer(void *arg) {
  (void)arg;
  for (int i = 0; i < 3; i++) {
    napi_status s = napi_call_threadsafe_function(fn, NULL, napi_tsfn_blocking);
    fprintf(stderr, "producer: call %d returned %s\n", i, s == napi_ok ? "napi_ok" : s == napi_closing ? "napi_closing" : "other");
    if (s != napi_ok) break;
  }
  napi_release_threadsafe_function(fn, napi_tsfn_release);
  fprintf(stderr, "producer: released\n");
  return NULL;
}

static void finalize(napi_env env, void *data, void *hint) {
  (void)env; (void)data; (void)hint;
  fprintf(stderr, "finalizer: joining the producer\n");
  pthread_join(producer_thread, NULL);
  fprintf(stderr, "finalizer: joined\n");
}

static void call_js(napi_env env, napi_value cb, void *context, void *data) {
  (void)env; (void)cb; (void)context; (void)data;
}

// start(): a function with a queue of one, unref'd so the host may end while the producer is blocked.
static napi_value start(napi_env env, napi_callback_info info) {
  (void)info;
  napi_value name;
  napi_create_string_utf8(env, "tsfn-teardown", NAPI_AUTO_LENGTH, &name);
  napi_create_threadsafe_function(env, NULL, NULL, name, 1, 1, NULL, finalize, NULL, call_js, &fn);
  napi_unref_threadsafe_function(env, fn);
  pthread_create(&producer_thread, NULL, producer, NULL);
  return NULL;
}

NAPI_MODULE_INIT() {
  napi_value f;
  napi_create_function(env, "start", NAPI_AUTO_LENGTH, start, NULL, &f);
  napi_set_named_property(env, exports, "start", f);
  return exports;
}
