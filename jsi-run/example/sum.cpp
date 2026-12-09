// A JSI library for the sanitizer and coverage recipe (npm README, "Sanitizers and coverage"; scripts/check-archive.sh
// runs it): sum(n) adds 0..n-1. Built with -DPLANT_OVERFLOW it writes one element past its buffer, which ASan reports.
#include <headless_hermes.h>
#include <jsi/jsi.h>

using namespace facebook;

#ifdef PLANT_OVERFLOW
static const int kExtra = 1;
#else
static const int kExtra = 0;
#endif

extern "C" void headless_hermes_register(jsi::Runtime &rt, const headless_hermes_host *) {
  auto sum = [](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) {
    int n = count > 0 ? static_cast<int>(args[0].asNumber()) : 0;
    int *xs = new int[n];
    long total = 0;
    for (int i = 0; i < n + kExtra; i++) total += (xs[i] = i);
    delete[] xs;
    return jsi::Value(static_cast<double>(total));
  };
  rt.global().setProperty(rt, "sum", jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forAscii(rt, "sum"), 1, sum));
}
