// hermes-nitro-host's Nitro glue: what React Native gives Nitro Modules in an app, given by the headless host instead.
//
//   - Nitro's platform hooks for Linux (ThreadUtils, Logger), which Nitro implements per platform for iOS and Android;
//   - a Dispatcher on the JavaScript thread, posting through headless_hermes.h, as CallInvoker does in an app;
//   - the event loop kept alive while a Promise Nitro created is pending, as Node keeps it for a native addon's work.
//
// Built into libNitroModules.so with Nitro's core, so the host and every module library share one HybridObjectRegistry.
// It exports only `headless_hermes_nitro_register` (the host calls it): a module library exports its own
// `headless_hermes_register`, which registers its HybridObjects, as a module's OnLoad does on Android. (Were this
// library to export `headless_hermes_register`, a module library without one would find it through dlsym and install
// Nitro twice.)
//
// Licensed under the Apache License 2.0 (see LICENSE). Nitro Modules: MIT, Marc Rousavy / Margelo.

#include <jsi/jsi.h>

#include <cstdio>
#include <future>
#include <memory>
#include <pthread.h>
#include <string>
#include <thread>

#include "CommonGlobals.hpp"
#include "Dispatcher.hpp"
#include "InstallNitro.hpp"
#include "NitroLogger.hpp"
#include "ThreadUtils.hpp"
#include "headless_hermes.h"

using namespace facebook;

namespace {

const headless_hermes_host *gHost = nullptr;
std::thread::id gJsThread;

// Runs work on the JavaScript thread: async through the host's queue; sync directly when already there, else posted and
// waited for (an exception it throws is rethrown to the caller).
class HeadlessDispatcher final : public margelo::nitro::Dispatcher {
 public:
  void runAsync(std::function<void()> &&function) override {
    headless_hermes::post(gHost, [function = std::move(function)](jsi::Runtime &) mutable { function(); });
  }
  void runSync(std::function<void()> &&function) override {
    if (std::this_thread::get_id() == gJsThread) {
      function();
      return;
    }
    std::promise<void> done;
    auto result = done.get_future();
    headless_hermes::post(gHost, [&function, &done](jsi::Runtime &) {
      try {
        function();
        done.set_value();
      } catch (...) {
        done.set_exception(std::current_exception());
      }
    });
    result.get();
  }
};

std::shared_ptr<HeadlessDispatcher> gDispatcher;

// A Promise subclass Nitro uses for the Promises it creates (and only those): it refs the loop until settled. Its
// species is the original Promise, and `instanceof` answers for any Promise, so JavaScript sees ordinary Promises.
const char *kNitroPromise = R"JS((function (Original, ref, unref) {
  class NitroPromise extends Original {
    constructor(executor) {
      ref();
      let settled = false;
      const done = () => { if (!settled) { settled = true; unref(); } };
      super((resolve, reject) => {
        try {
          executor((v) => { done(); resolve(v); }, (e) => { done(); reject(e); });
        } catch (e) {
          done();
          throw e;
        }
      });
    }
    static get [Symbol.species]() { return Original; }
    static [Symbol.hasInstance](v) { return v instanceof Original; }
  }
  return NitroPromise;
}))JS";

void keepAliveWhilePending(jsi::Runtime &rt) {
  auto global = rt.global();
  jsi::Value original = global.getProperty(rt, "Promise");
  auto ref = jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forAscii(rt, "ref"), 0,
      [](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) { gHost->ref(); return jsi::Value::undefined(); });
  auto unref = jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forAscii(rt, "unref"), 0,
      [](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) { gHost->unref(); return jsi::Value::undefined(); });
  jsi::Value subclass = rt.evaluateJavaScript(std::make_shared<jsi::StringBuffer>(kNitroPromise), "hermes-nitro-host:promise.js")
                            .asObject(rt)
                            .asFunction(rt)
                            .call(rt, original, ref, unref);
  // Nitro reads `global.Promise` once, on first use, and keeps it: let it read the subclass, then put the original back.
  global.setProperty(rt, "Promise", subclass);
  margelo::nitro::CommonGlobals::Promise::callConstructor(
      rt, [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t) {
        args[0].asObject(rt).asFunction(rt).call(rt);  // settle it, so its ref is released
        return jsi::Value::undefined();
      });
  global.setProperty(rt, "Promise", original);
}

}  // namespace

namespace margelo::nitro {

std::string ThreadUtils::getThreadName() {
  char name[16] = {0};
  pthread_getname_np(pthread_self(), name, sizeof name);
  return name;
}

void ThreadUtils::setThreadName(const std::string &name) {
  pthread_setname_np(pthread_self(), name.substr(0, 15).c_str());  // Linux allows 15 characters
}

// There's no UI thread headless: the JavaScript thread plays its part.
bool ThreadUtils::isUIThread() { return std::this_thread::get_id() == gJsThread; }

std::shared_ptr<Dispatcher> ThreadUtils::createUIThreadDispatcher() { return gDispatcher; }

void Logger::nativeLog(LogLevel level, const char *tag, const std::string &message) {
  static const char *names[] = {"debug", "info", "warning", "error"};
  fprintf(stderr, "[nitro %s] %s: %s\n", names[static_cast<int>(level)], tag, message.c_str());
}

}  // namespace margelo::nitro

extern "C" __attribute__((visibility("default"))) void headless_hermes_nitro_register(jsi::Runtime &rt,
                                                                                      const headless_hermes_host *host) {
  gHost = host;
  gJsThread = std::this_thread::get_id();
  gDispatcher = std::make_shared<HeadlessDispatcher>();
  margelo::nitro::install(rt, gDispatcher);
  keepAliveWhilePending(rt);
}

