// Hermes alone, with no event loop: a host whose post_task drops the task, so the queue is never drained. Loads the
// addon, calls start(), waits for the producer to block, then destroys the runtime (and with it the env).
#include <hermes/VM/Runtime.h>
#include <napi/hermes_napi.h>
#include <chrono>
#include <cstdio>
#include <thread>

static void postTask(void *, void *, void (*)(void *)) {}

int main(int argc, char **argv) {
  if (argc < 2) { std::fprintf(stderr, "usage: %s <addon.node>\n", argv[0]); return 2; }
  hermes_napi_host host{};
  host.post_task = &postTask;
  auto runtime = hermes::vm::Runtime::create(hermes::vm::RuntimeConfig::Builder().build());
  napi_env env = hermes_napi_create_env(runtime.get(), &host);
  napi_handle_scope scope;
  napi_open_handle_scope(env, &scope);
  napi_value exports, start, global;
  if (hermes_napi_load_module(env, argv[1], &exports) != napi_ok) { std::fprintf(stderr, "cannot load\n"); return 2; }
  napi_get_named_property(env, exports, "start", &start);
  napi_get_global(env, &global);
  napi_call_function(env, global, start, 0, nullptr, nullptr);
  napi_close_handle_scope(env, scope);
  std::this_thread::sleep_for(std::chrono::milliseconds(200));
  std::fprintf(stderr, "host: destroying the runtime\n");
  runtime.reset();
  std::fprintf(stderr, "host: done\n");
  return 0;
}
