// Benchmark kernels for the wasm2c-on-iOS numbers (docs/wasm-on-ios.md).
//
// The same file is built two ways:
//   - to wasm32 (no libc), then to C with wasm2c, then to arm64 with each bounds-check mode;
//   - straight to arm64 with -DNATIVE, as the reference.
// Every kernel works on linear memory (the static arrays below), so every load and store
// goes through wasm2c's memory checks. Each returns a checksum; all builds must agree.

#include <stdint.h>

#ifdef NATIVE
#define EXPORT(name)
#else
#define EXPORT(name) __attribute__((export_name(name)))
#endif

#define BYTES (4u << 20)   // 4 MiB byte buffer
#define WORDS (1u << 18)   // 256 Ki u32 (1 MiB)
#define MAT 96             // 96x96 float matrices

static uint8_t buf[BYTES];
static uint32_t words[WORDS];
static uint32_t scratch[WORDS];
static float ma[MAT * MAT], mb[MAT * MAT], mc[MAT * MAT];

static uint32_t next(uint32_t *s) {
  uint32_t x = *s;
  x ^= x << 13;
  x ^= x >> 17;
  x ^= x << 5;
  return *s = x;
}

EXPORT("fill") void fill(uint32_t seed) {
  uint32_t s = seed ? seed : 1;
  for (uint32_t i = 0; i < BYTES; i++) buf[i] = (uint8_t)next(&s);
  for (uint32_t i = 0; i < WORDS; i++) words[i] = next(&s);
  for (uint32_t i = 0; i < MAT * MAT; i++) {
    ma[i] = (float)(next(&s) % 1000) / 1000.0f;
    mb[i] = (float)(next(&s) % 1000) / 1000.0f;
  }
}

// Sequential byte scan: counts newlines, like a line splitter.
EXPORT("scan") uint32_t scan(uint32_t iters) {
  uint32_t n = 0;
  for (uint32_t k = 0; k < iters; k++)
    for (uint32_t i = 0; i < BYTES; i++) n += buf[i] == '\n';
  return n;
}

// FNV-1a over the buffer: a byte load per step with a dependent multiply.
EXPORT("hash") uint32_t hash(uint32_t iters) {
  uint32_t h = 2166136261u;
  for (uint32_t k = 0; k < iters; k++)
    for (uint32_t i = 0; i < BYTES; i++) h = (h ^ buf[i]) * 16777619u;
  return h;
}

static void sift(uint32_t *a, uint32_t start, uint32_t end) {
  uint32_t root = start;
  while (2 * root + 1 < end) {
    uint32_t child = 2 * root + 1;
    if (child + 1 < end && a[child] < a[child + 1]) child++;
    if (a[root] >= a[child]) return;
    uint32_t t = a[root]; a[root] = a[child]; a[child] = t;
    root = child;
  }
}

// Heap sort of a copy of the words: scattered loads and stores.
EXPORT("sort") uint32_t sort(uint32_t iters) {
  uint32_t x = 0;
  for (uint32_t k = 0; k < iters; k++) {
    for (uint32_t i = 0; i < WORDS; i++) scratch[i] = words[i] ^ k;
    for (uint32_t i = WORDS / 2; i-- > 0;) sift(scratch, i, WORDS);
    for (uint32_t end = WORDS - 1; end > 0; end--) {
      uint32_t t = scratch[0]; scratch[0] = scratch[end]; scratch[end] = t;
      sift(scratch, 0, end);
    }
    for (uint32_t i = 0; i < WORDS; i += 4099) x = x * 31u + scratch[i];
  }
  return x;
}

// Float matrix multiply: strided loads.
EXPORT("matmul") uint32_t matmul(uint32_t iters) {
  float acc = 0;
  for (uint32_t k = 0; k < iters; k++) {
    for (uint32_t i = 0; i < MAT; i++)
      for (uint32_t j = 0; j < MAT; j++) {
        float s = 0;
        for (uint32_t t = 0; t < MAT; t++) s += ma[i * MAT + t] * mb[t * MAT + j];
        mc[i * MAT + j] = s;
      }
    acc += mc[(k * 7) % (MAT * MAT)];
  }
  return (uint32_t)(acc * 1000.0f);
}
