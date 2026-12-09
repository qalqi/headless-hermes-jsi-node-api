// Runs bench.c's kernels and prints one line per timed sample:
//   <variant> <kernel> <ns> <checksum>
// Each kernel runs once untimed first (a warm-up: caches, page faults, branch predictors), then REPS times.
// build.sh runs this several times, rotating native/bounds/guard, and summarize.js takes the median.
// Built three ways by build.sh: native (-DNATIVE), and wasm2c with each memory-check mode.

#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <time.h>

#ifdef NATIVE
void fill(uint32_t);
uint32_t scan(uint32_t), hash(uint32_t), sort(uint32_t), matmul(uint32_t);
#define CALL(f, x) f(x)
#define VARIANT "native"
#else
#include "bench_w2c.h"
#include "wasm-rt.h"
static w2c_bench inst;
#define CALL(f, x) w2c_bench_##f(&inst, x)
#if WASM_RT_MEMCHECK_GUARD_PAGES
#define VARIANT "w2c-guard"
#else
#define VARIANT "w2c-bounds"
#endif
#endif

#define REPS 3

static uint64_t now_ns(void) {
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return (uint64_t)ts.tv_sec * 1000000000u + (uint64_t)ts.tv_nsec;
}

#define RUN(name, iters)                                         \
  do {                                                           \
    uint32_t sum = CALL(name, iters); /* warm-up, untimed */     \
    for (int r = 0; r < REPS; r++) {                             \
      uint64_t t0 = now_ns();                                    \
      sum = CALL(name, iters);                                   \
      uint64_t dt = now_ns() - t0;                               \
      printf("%s %s %llu %u\n", VARIANT, #name,                 \
             (unsigned long long)dt, sum);                       \
    }                                                            \
  } while (0)

int main(void) {
#ifndef NATIVE
  wasm_rt_init();
  wasm2c_bench_instantiate(&inst);
  fprintf(stderr, "%s: linear memory %llu bytes, max %llu pages\n", VARIANT,
          (unsigned long long)w2c_bench_memory(&inst)->size,
          (unsigned long long)w2c_bench_memory(&inst)->max_pages);
#endif
  CALL(fill, 12345);
  RUN(scan, 8);
  RUN(hash, 8);
  RUN(sort, 2);
  RUN(matmul, 40);
#ifndef NATIVE
  wasm2c_bench_free(&inst);
  wasm_rt_free();
#endif
  return 0;
}
