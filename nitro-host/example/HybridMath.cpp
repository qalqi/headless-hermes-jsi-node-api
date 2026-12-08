// An example Nitro module, run by hermes-nitro-host: what nitrogen generates (the spec, HybridMathSpec) and what a
// module author writes (HybridMath), plus the registration a module's OnLoad does on Android.
//
//   hermes-nitro-host example/demo.js libnitromath.so
//
// Licensed under the Apache License 2.0 (see LICENSE).

#include <jsi/jsi.h>

#include <chrono>
#include <memory>
#include <string>
#include <thread>

#include "HybridObject.hpp"
#include "HybridObjectRegistry.hpp"
#include "Promise.hpp"
#include "headless_hermes.h"

namespace margelo::nitro::example {

// The spec, as nitrogen writes it for
//   interface Math extends HybridObject<{ ios: 'c++', android: 'c++' }> {
//     readonly pi: number
//     add(a: number, b: number): number
//     greet(name: string): string
//     slowSquare(x: number, ms: number): Promise<number>
//     each(count: number, callback: (i: number) => void): void
//   }
class HybridMathSpec : public virtual HybridObject {
 public:
  HybridMathSpec() : HybridObject(TAG) {}
  ~HybridMathSpec() override = default;

  virtual double getPi() = 0;
  virtual double add(double a, double b) = 0;
  virtual std::string greet(const std::string &name) = 0;
  virtual std::shared_ptr<Promise<double>> slowSquare(double x, double ms) = 0;
  virtual void each(double count, const std::function<void(double)> &callback) = 0;

 protected:
  void loadHybridMethods() override {
    HybridObject::loadHybridMethods();
    registerHybrids(this, [](Prototype &prototype) {
      prototype.registerHybridGetter("pi", &HybridMathSpec::getPi);
      prototype.registerHybridMethod("add", &HybridMathSpec::add);
      prototype.registerHybridMethod("greet", &HybridMathSpec::greet);
      prototype.registerHybridMethod("slowSquare", &HybridMathSpec::slowSquare);
      prototype.registerHybridMethod("each", &HybridMathSpec::each);
    });
  }

 public:
  static constexpr auto TAG = "Math";
};

// The implementation, as the module author writes it.
class HybridMath : public HybridMathSpec {
 public:
  // HybridObject is a virtual base: the most-derived class constructs it.
  HybridMath() : HybridObject(TAG) {}
  double getPi() override { return 3.141592653589793; }
  double add(double a, double b) override { return a + b; }
  std::string greet(const std::string &name) override { return "hello, " + name + ", from Nitro"; }
  // Resolved on Nitro's thread pool: the host keeps running until it settles.
  std::shared_ptr<Promise<double>> slowSquare(double x, double ms) override {
    return Promise<double>::async([x, ms]() {
      std::this_thread::sleep_for(std::chrono::milliseconds(static_cast<long>(ms)));
      return x * x;
    });
  }
  void each(double count, const std::function<void(double)> &callback) override {
    for (int i = 0; i < static_cast<int>(count); i++) callback(i);
  }
};

}  // namespace margelo::nitro::example

extern "C" __attribute__((visibility("default"))) void headless_hermes_register(facebook::jsi::Runtime &,
                                                                                const headless_hermes_host *) {
  using namespace margelo::nitro;
  HybridObjectRegistry::registerHybridObjectConstructor(
      "Math", []() -> std::shared_ptr<HybridObject> { return std::make_shared<example::HybridMath>(); });
}
