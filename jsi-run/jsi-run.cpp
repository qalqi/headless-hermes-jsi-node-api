// hermes-jsi-run: run a script on Hermes with native JSI libraries loaded into the runtime, timers, `console`, and an
// event loop that native code on other threads can post back to (headless_hermes.h).
//
//   hermes-jsi-run [--json | --json=<file>] <script.js> [<library> ...]
//
// Each library exports `headless_hermes_register(jsi::Runtime &, const headless_hermes_host *)` or
// `registerNatives(jsi::Runtime &)`; both are called, in the order given, before the script runs. The process exits
// when no timers, posted tasks or refs remain: 0; 1 after an uncaught exception; 2 when the host fails (arguments, a
// script that can't be read, a library that doesn't load). --json: common/run_report.h.
//
// Started from tmikov/hermes-jsi-demos' evloop and hf-runner (public domain); licensed under the Apache License 2.0.

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdio>
#include <deque>
#include <fstream>
#include <iostream>
#include <mutex>
#include <optional>
#include <sstream>
#include <string>
#include <utility>

#ifndef _WIN32
#include <dlfcn.h>
#endif

#include <hermes/hermes.h>

#include "../common/run_report.h"

#include "headless_hermes.h"

using namespace facebook;

static const char *kConsole =
#include "console.js.inc"
    ;
static const char *kJslib =
#include "jslib.js.inc"
    ;

// The loop's queue of tasks posted from any thread, and its refs.
static std::mutex gMutex;
static std::condition_variable gWake;
static std::deque<std::pair<headless_hermes_task, void *>> gPosted;
static std::atomic<int> gRefs{0};

static void hostPost(headless_hermes_task task, void *data) {
  {
    std::lock_guard<std::mutex> lock(gMutex);
    gPosted.emplace_back(task, data);
  }
  gWake.notify_one();
}
static void hostRef() { gRefs++; }
static void hostUnref() {
  gRefs--;
  gWake.notify_one();
}
static const headless_hermes_host kHost = {1, hostPost, hostRef, hostUnref};

static double nowMs() {
  return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count();
}

static std::optional<std::string> readFile(const char *path) {
  std::ifstream in(path, std::ios::binary);
  if (!in) return std::nullopt;
  std::stringstream s;
  s << in.rdbuf();
  return s.str();
}

// A host built with a library linked in (hermes-nitro-host: Nitro's core) registers it before the script's libraries.
#ifdef HH_BUILTIN_REGISTER
extern "C" void HH_BUILTIN_REGISTER(facebook::jsi::Runtime &rt, const headless_hermes_host *host);
#endif

using RegisterHost = void (*)(jsi::Runtime &, const headless_hermes_host *);
using RegisterNatives = void (*)(jsi::Runtime &);

static bool loadLibrary(jsi::Runtime &rt, const char *path) {
#ifndef _WIN32
  void *lib = dlopen(path, RTLD_NOW | RTLD_LOCAL);
  if (!lib) {
    headless_hermes::report().error(headless_hermes::RunError::Host,
        std::string("hermes-jsi-run: cannot load ") + path + ": " + dlerror());
    return false;
  }
  if (auto f = reinterpret_cast<RegisterHost>(dlsym(lib, "headless_hermes_register"))) {
    f(rt, &kHost);
    return true;
  }
  if (auto f = reinterpret_cast<RegisterNatives>(dlsym(lib, "registerNatives"))) {
    f(rt);
    return true;
  }
  headless_hermes::report().error(headless_hermes::RunError::Host,
      std::string("hermes-jsi-run: ") + path + " exports neither headless_hermes_register nor registerNatives");
  return false;
#else
  headless_hermes::report().error(headless_hermes::RunError::Host,
      "hermes-jsi-run: loading libraries isn't supported on Windows yet");
  return false;
#endif
}

// -h / --help: usage on stdout, exit 0. The npm launchers print the same with this install's include and lib paths.
static const char kHelp[] =
#ifdef HH_BUILTIN_REGISTER
    "usage: hermes-nitro-host [--json | --json=<file>] <script.js> [<module library> ...]\n"
    "\n"
    "Runs <script.js> on Hermes with Nitro Modules' core installed (NitroModulesProxy). Each module library is\n"
    "loaded first and registers its HybridObjects, as the module's Android OnLoad does, from:\n"
    "  extern \"C\" void headless_hermes_register(facebook::jsi::Runtime &, const headless_hermes_host *);\n"
    "\n"
    "Build a module against this archive (C++20; the bundled headers as system ones, so -Werror holds):\n"
    "  c++ -std=c++20 -shared -fPIC module.cpp -isystem <include> -isystem <include>/NitroModules \\\n"
    "      -isystem <include>/jsi -L<lib> -lNitroModules -lhermesvm -Wl,-rpath,<lib> -o libmodule.so\n"
    "  CMake: find_package(headless_hermes CONFIG REQUIRED), then link headless_hermes::nitro\n"
#else
    "usage: hermes-jsi-host [--json | --json=<file>] <script.js> [<library> ...]\n"
    "\n"
    "Runs <script.js> on Hermes with each JSI library loaded first, in the order given. A library exports\n"
    "  extern \"C\" void headless_hermes_register(facebook::jsi::Runtime &, const headless_hermes_host *);\n"
    "  (headless_hermes.h: timers and posting back to the JS thread), or registerNatives(facebook::jsi::Runtime &).\n"
    "\n"
    "Build a library against this archive:\n"
    "  c++ -std=c++17 -shared -fPIC lib.cpp -isystem <include> -L<lib> -lhermesvm -Wl,-rpath,<lib> -o liblib.so\n"
    "  CMake: find_package(headless_hermes CONFIG REQUIRED), then link headless_hermes::hermesvm\n"
#endif
    "\n"
    "Exit: 0 when no timers, posted tasks or refs remain; 1 after an uncaught exception; 2 when the host fails.\n"
    "--json: a run report (common/run_report.h). npx headless-hermes doctor: what this install has.\n";

int main(int argc, char **argv) {
  using headless_hermes::report;
  using headless_hermes::RunError;
  if (argc == 2 && (std::string(argv[1]) == "--help" || std::string(argv[1]) == "-h")) {
    fputs(kHelp, stdout);
    return 0;
  }
  if (!report().takeOptions(argc, argv) || argc < 2) {
    report().error(RunError::Host, std::string("usage: ") + argv[0] + " [--json | --json=<file>] <script.js> [<library> ...]");
    return report().finish();
  }
  const char *script = argv[1];
  auto code = readFile(script);
  if (!code) {
    report().error(RunError::Host, std::string("hermes-jsi-run: cannot read ") + script);
    return report().finish();
  }

  auto config = ::hermes::vm::RuntimeConfig::Builder().withMicrotaskQueue(true).build();
  auto runtime = facebook::hermes::makeHermesRuntime(config);
  jsi::Runtime &rt = *runtime;

  try {
    auto write = jsi::Function::createFromHostFunction(
        rt, jsi::PropNameID::forAscii(rt, "write"), 2,
        [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
          if (count < 2) return jsi::Value::undefined();
          std::string text = args[1].toString(rt).utf8(rt);
          FILE *f = args[0].asNumber() == 2 ? stderr : stdout;
          fwrite(text.data(), 1, text.size(), f);
          return jsi::Value::undefined();
        });
    rt.evaluateJavaScript(std::make_shared<jsi::StringBuffer>(kConsole), "hermes-jsi-run:console.js")
        .asObject(rt)
        .asFunction(rt)
        .call(rt, std::move(write));
    auto loop = rt.evaluateJavaScript(std::make_shared<jsi::StringBuffer>(kJslib), "hermes-jsi-run:jslib.js")
                    .asObject(rt)
                    .asFunction(rt)
                    .call(rt)
                    .asObject(rt);
    auto peek = loop.getPropertyAsFunction(rt, "peek");
    auto run = loop.getPropertyAsFunction(rt, "run");
    run.call(rt, nowMs());

#ifdef HH_BUILTIN_REGISTER
    HH_BUILTIN_REGISTER(rt, &kHost);
#endif
    for (int i = 2; i < argc; i++)
      if (!loadLibrary(rt, argv[i])) return report().finish();

    rt.evaluateJavaScript(std::make_shared<jsi::StringBuffer>(std::move(*code)), script);
    rt.drainMicrotasks();

    for (;;) {
      // Tasks posted from other threads first, each followed by its microtasks.
      std::deque<std::pair<headless_hermes_task, void *>> posted;
      {
        std::lock_guard<std::mutex> lock(gMutex);
        posted.swap(gPosted);
      }
      for (auto &[task, data] : posted) {
        task(&rt, data);
        rt.drainMicrotasks();
      }
      if (!posted.empty()) {
        fflush(stdout);
        continue;
      }

      double next = peek.call(rt).getNumber();
      double now = nowMs();
      if (next >= 0 && next <= now) {
        run.call(rt, now);
        rt.drainMicrotasks();
        continue;
      }

      std::unique_lock<std::mutex> lock(gMutex);
      if (!gPosted.empty()) continue;
      if (next < 0) {
        if (gRefs.load() <= 0) break;
        gWake.wait(lock, [] { return !gPosted.empty() || gRefs.load() <= 0; });
      } else {
        auto until = std::chrono::steady_clock::now() + std::chrono::duration<double, std::milli>(next - now);
        gWake.wait_until(lock, std::chrono::time_point_cast<std::chrono::steady_clock::duration>(until),
                         [] { return !gPosted.empty(); });
      }
    }
  } catch (jsi::JSError &e) {
    fflush(stdout);
    report().error(RunError::JS, "Uncaught " + e.getStack());
  } catch (jsi::JSIException &e) {
    fflush(stdout);
    report().error(RunError::Host, std::string("hermes-jsi-run: ") + e.what());
  }
  fflush(stdout);
  return report().finish();
}
