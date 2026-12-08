#!/usr/bin/env bash
# Build (and, where it can, run) the wasm2c bounds-check benchmark for one target.
#
#   wasm-ios/build.sh <target> <out-dir>
#     target: host | iphonesimulator | iphoneos
#
# Environment:
#   WASM_CLANG  a clang with the wasm32 target (emsdk's upstream/bin/clang)
#   WASM2C      the wasm2c binary (wabt)
#   WASM2C_RT   the folder holding wasm2c's runtime (wasm-rt.h, wasm-rt-impl.c, …) of the same wabt
#   SIM_UDID    iphonesimulator only: the booted simulator to run on
#   ROUNDS      how many times each build runs (default 7), the order rotated each round
#
# Writes <out-dir>/sizes.txt ("size <target> <what> <bytes>") and, for host and iphonesimulator,
# <out-dir>/runs.txt (the harness lines, one per timed sample: "<variant> <kernel> <ns> <checksum>").
# See docs/wasm-on-ios.md for what the numbers are for.
set -euo pipefail

target="$1"; out="$2"
here="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$out"; out="$(cd "$out" && pwd)"

# The module declares its memory: 8 MiB initial, 16 MiB max (docs/wasm-on-ios.md, guardrail 1).
# With mmap + bounds checks, wasm2c reserves only the max, not 8 GiB.
"$WASM_CLANG" --target=wasm32 -nostdlib -O2 -ffp-contract=off \
  -Wl,--no-entry -Wl,--initial-memory=8388608 -Wl,--max-memory=16777216 -Wl,-z,stack-size=65536 \
  -o "$out/bench.wasm" "$here/bench.c"
"$WASM2C" "$out/bench.wasm" -n bench -o "$out/bench_w2c.c"

case "$target" in
  host)            cc=(cc) ;;
  iphonesimulator) cc=(xcrun -sdk iphonesimulator clang -arch arm64 -mios-simulator-version-min=16.0) ;;
  iphoneos)        cc=(xcrun -sdk iphoneos clang -arch arm64 -miphoneos-version-min=16.0) ;;
  *) echo "unknown target: $target" >&2; exit 2 ;;
esac
common=(-O2 -ffp-contract=off)
# macOS ships bash 3.2: no namerefs, so the mode's flags come from a function.
mode_flags() {
  case "$1" in
    bounds) echo -DWASM_RT_USE_MMAP=1 -DWASM_RT_MEMCHECK_BOUNDS_CHECK=1 ;;
    guard)  echo -DWASM_RT_USE_MMAP=1 -DWASM_RT_MEMCHECK_GUARD_PAGES=1 ;;
  esac
}
rt=("$WASM2C_RT/wasm-rt-impl.c" "$WASM2C_RT/wasm-rt-mem-impl.c")

bytes() { wc -c < "$1" | tr -d ' '; }
# First column of `size`: text on ELF, __TEXT on Mach-O (code and constants).
text() { size "$1" | awk 'NR==2 {print $1}'; }

: > "$out/sizes.txt"
note() { echo "size $target $1 $2" | tee -a "$out/sizes.txt"; }

# Objects: the module's code alone, each way.
"${cc[@]}" "${common[@]}" -DNATIVE -c "$here/bench.c" -o "$out/native-bench.o"
note native-module-text "$(text "$out/native-bench.o")"
for mode in bounds guard; do
  flags=($(mode_flags "$mode"))
  "${cc[@]}" "${common[@]}" "${flags[@]}" -I"$WASM2C_RT" -c "$out/bench_w2c.c" -o "$out/$mode-bench.o"
  note "w2c-$mode-module-text" "$(text "$out/$mode-bench.o")"
  rtsize=0
  for f in "${rt[@]}"; do
    o="$out/$mode-$(basename "$f" .c).o"
    "${cc[@]}" "${common[@]}" "${flags[@]}" -I"$WASM2C_RT" -c "$f" -o "$o"
    rtsize=$((rtsize + $(text "$o")))
  done
  note "w2c-$mode-runtime-text" "$rtsize"
done

# Executables: the harness with each, stripped, for the whole-binary delta.
"${cc[@]}" "${common[@]}" -DNATIVE "$here/harness.c" "$here/bench.c" -o "$out/bench-native"
for mode in bounds guard; do
  flags=($(mode_flags "$mode"))
  "${cc[@]}" "${common[@]}" "${flags[@]}" -I"$WASM2C_RT" -I"$out" \
    "$here/harness.c" "$out/bench_w2c.c" "${rt[@]}" -lm -o "$out/bench-$mode"
done
for exe in native bounds guard; do
  cp "$out/bench-$exe" "$out/bench-$exe.stripped"
  if [ "$target" = host ]; then strip "$out/bench-$exe.stripped"; else xcrun strip "$out/bench-$exe.stripped"; fi
  note "exe-$exe-stripped" "$(bytes "$out/bench-$exe.stripped")"
done

# Runs. iphoneos binaries can't run here (a device needs signing); host and the simulator can.
case "$target" in
  host)            run=() ;;
  iphonesimulator) run=(xcrun simctl spawn "${SIM_UDID:?SIM_UDID is the booted simulator}") ;;
  iphoneos)        exit 0 ;;
esac
: > "$out/runs.txt"
# Interleaved: each round runs all three builds, starting from a different one, so a slow stretch of the shared
# runner lands on every build alike instead of on whichever ran last.
order=(native bounds guard)
for round in $(seq 1 "${ROUNDS:-7}"); do
  for i in 0 1 2; do
    exe="${order[$(( (i + round) % 3 ))]}"
    ${run[@]+"${run[@]}"} "$out/bench-$exe" >> "$out/runs.txt"
  done
done
echo "runs: $(wc -l < "$out/runs.txt" | tr -d ' ') samples in $out/runs.txt"
