# WebAssembly on iOS, through wasm2c

Hermes has no `WebAssembly`. The plan for `hermes-wasm-host` (headless) and, later, for wasm in a React Native
app is the same generated code: `wasm2c` turns each `.wasm` into C, a generated JSI binding exposes its exports,
and the C is compiled with the host (headless) or with the app (iOS, Android). Nothing is compiled at runtime on a
phone: iOS doesn't allow generating or loading unsigned code, so the app path is ahead-of-time by construction.

This page is the iOS study: what `wasm2c` does by default on Apple platforms, why that default doesn't suit an
app, the mode we use instead, and how it's measured.

## What wasm2c does by default

From wabt's runtime ([`wasm2c/wasm-rt.h`](https://github.com/WebAssembly/wabt/blob/main/wasm2c/wasm-rt.h),
`wasm-rt-mem-impl.c`, `wasm-rt-impl.c`), on a 64-bit platform built with clang (an iPhone included):

- `WASM_RT_USE_MMAP` defaults to 1, and with it `WASM_RT_GUARD_PAGES_SUPPORTED`, so the default memory check
  is **guard pages**.
- Guard pages reserve **8 GiB of address space per wasm memory** (`get_mmap_size_for_memory32`) and catch
  out-of-bounds accesses with `SIGSEGV`/`SIGBUS` handlers on an alternate signal stack.
- Traps unwind with `sigsetjmp`/`siglongjmp`; the header works around an XNU bug with nested jumps and
  alternate stacks.

## Why not in an app

- **Address space.** An iOS app gets a small virtual address space unless it is signed with
  `com.apple.developer.kernel.extended-virtual-addressing`, which free (Personal Team) accounts can't sign.
  V8 aborts on iPhone because it can't reserve its address space
  ([report](https://github.com/tlockney/ganymede-ui/issues/755)), and a team moved to JavaScriptCore on iOS
  for that reason ([tetherto/qvac#5751](https://github.com/tetherto/qvac/pull/5751)). An 8 GiB reservation
  per module would very likely fail the same way. (Inferred from those reports; not yet run on a device.)
- **Signal handlers.** Crash reporters (Sentry, Crashlytics) and the app's own runtime install `SIGSEGV`/`SIGBUS`
  handlers too; whoever installs last wins. A debugger also stops on the fault before the handler runs.

## The mode we use

**`mmap` + explicit bounds checks + a declared maximum memory:**

```sh
cc -DWASM_RT_USE_MMAP=1 -DWASM_RT_MEMCHECK_BOUNDS_CHECK=1 …
```

- With bounds checks, `mmap` reserves only the module's declared maximum (`max_pages × 64 KiB`), not 8 GiB.
  With no maximum declared it reserves 4 GiB, so every module must declare one (below).
- No signal handlers, no alternate stack, no entitlement.
- The memory's base address never moves when it grows (`mmap` reserves the maximum up front and commits as it
  grows). With `malloc`/`realloc` (`WASM_RT_USE_MMAP=0`) growth may move the memory and leave every JS view over
  it pointing at freed memory, so that mode is out.
- The output is ordinary C compiled into the app: no JIT, no downloaded code, nothing App Review treats
  differently from any C library.

The cost is a compare on each memory access. That, and how much native code a module adds, are what the
`wasm-ios` workflow measures.

## Guardrails

1. **Declare a maximum per module, sized to the module.** 32–64 MB is plenty for a small crate; don't default
   every module to 256 MB. Each live instance reserves its whole maximum, and several instances at 256 MB each
   would eat into iOS's address-space limit long before they use the memory. Set it where the `.wasm` is built
   (`-sMAXIMUM_MEMORY=` with emscripten, `--max-memory=` with `wasm-ld`); the generator will refuse a module
   with no maximum.
2. **Refresh JS views when memory grows.** `mmap` keeps the base pointer fixed, but a JS `ArrayBuffer` made over
   the memory (JSI `createArrayBuffer` with a `MutableBuffer`) has a fixed `byteLength`, and so do the
   `TypedArray`s made from it. After `memory.grow`, `memory.buffer` must hand out a new `ArrayBuffer` of the new
   size, and code holding old views must re-take them (emscripten's glue does this in `updateMemoryViews`). Old
   views stay safe to read, since they cover a prefix that is still mapped, but they're short. The spec detaches
   the old buffer; JSI can't detach an `ArrayBuffer`, so this is a documented difference. For small modules,
   making the initial memory equal to the maximum avoids growth altogether.

## What runs where

- **This repository's CI (`.github/workflows/wasm-ios.yml`, `macos-latest`):** compiles `wasm-ios/bench.c` to
  wasm32 (emsdk's clang), to C (`wasm2c`, wabt pinned by hash), then to arm64 three ways: native, `wasm2c` with
  bounds checks, `wasm2c` with guard pages. It builds for the device (sizes only) and the simulator (sizes and
  times), plus macOS as a reference, and fails if any build's checksums differ. Times are the median and p25–p75
  of every sample: each kernel runs once untimed as a warm-up, and the three builds run in interleaved rounds
  (`ROUNDS`, default 7), so a slow stretch of the shared runner hits all of them. A difference whose p25–p75 ranges
  overlap is marked as noise. The simulator runs under macOS's
  limits, so it measures code size and the cost of the checks, not iOS's address-space or signal behavior.
- **A real iPhone:** the confirmation run, on a Mac with the phone attached, once the CI numbers look good.
  Bounds-check mode needs no special entitlement, so a free Apple account can sign it.

## Not covered

- **Threads.** Hermes has no `SharedArrayBuffer` or `Atomics`, so wasm threads stay on Node, Bun and Deno.
- **Android.** The same generated C; Android allows larger reservations, but the app mode stays the same so both
  platforms run one configuration.
