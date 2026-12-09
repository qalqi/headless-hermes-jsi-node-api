#!/usr/bin/env bash
# Check that a prebuilt archive (scripts/package.sh) is all a user needs: unpack it, run its hermes-jsi-run and
# napi-host, then build a JSI library, hermes-jsi-run itself, a Node-API host and a Node-API addon from nothing but its
# include/ and lib/, and compare each run with expected/.
#   check-archive.sh dist/hermes-<commit12>-<os>-<arch>.tar.gz
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
archive="$1"
work="$(mktemp -d)"
tar -xzf "$archive" -C "$work"
h="$(echo "$work"/hermes-*)"
case "$(uname)" in
  Darwin) shared=(-dynamiclib); so=dylib; exe_flags=(-Wl,-export_dynamic); addon_flags=(-undefined dynamic_lookup) ;;
  *)      shared=(-shared -fPIC); so=so; exe_flags=(-rdynamic); addon_flags=() ;;
esac
CXX="${CXX:-c++}"; CC="${CC:-cc}"
failed=0
expect() {  # expect <name> <expected> <command...>
  local name="$1" exp="$2"; shift 2
  if diff -u "$root/expected/$exp.txt" <("$@" 2>/dev/null); then echo "ok    $name"; else echo "FAIL  $name"; failed=1; fi
}

# The packaged tools, as shipped.
"$CXX" -std=c++17 "${shared[@]}" "$root/jsi-run/example/worker.cpp" -I"$h/include" -L"$h/lib" -lhermesvm -o "$work/libworker.$so"
expect "packaged hermes-jsi-run" jsi-run "$h/bin/hermes-jsi-run" "$root/jsi-run/example/demo.js" "$work/libworker.$so"
"$CC" "${shared[@]}" "${addon_flags[@]}" -I"$h/include" "$root/napi-addons/hello/hello.c" -o "$work/hello.node"
expect "packaged napi-host" napi-hello "$h/bin/napi-host" "$root/napi-addons/hello/demo.js" "$work/hello.node"
expect "packaged napi-host: require" napi-require "$h/bin/napi-host" "$root/napi-host/require-demo/main.js" -- "$work/hello.node"

# hermes-nitro-host, when packaged (Linux): a Nitro module built from the archive alone (include/NitroModules,
# include/jsi, lib/libNitroModules), run by the packaged host.
if [ -x "$h/bin/hermes-nitro-host" ]; then
  "$CXX" -std=c++20 "${shared[@]}" "$root/nitro-host/example/HybridMath.cpp" -I"$h/include/NitroModules" -I"$h/include" \
    -I"$h/include/jsi" -L"$h/lib" -lNitroModules -lhermesvm -Wl,-rpath,"$h/lib" -o "$work/libnitromath.$so"
  expect "packaged hermes-nitro-host, a module built from the archive" nitro-host "$h/bin/hermes-nitro-host" \
    "$root/nitro-host/example/demo.js" "$work/libnitromath.$so"
fi

# Built from the archive alone: hermes-jsi-run (JSI and libhermesvm) ...
embed() { { printf 'R"JSLIB('; cat "$1"; printf ')JSLIB"\n'; } > "$2"; }
embed "$root/jsi-run/jslib.js" "$work/jslib.js.inc"
embed "$root/common/console.js" "$work/console.js.inc"
"$CXX" -std=c++17 "$root/jsi-run/jsi-run.cpp" -I"$h/include" -I"$work" -L"$h/lib" -lhermesvm -lpthread \
  -Wl,-rpath,"$h/lib" -o "$work/hermes-jsi-run"
expect "hermes-jsi-run built from the archive" jsi-run "$work/hermes-jsi-run" "$root/jsi-run/example/demo.js" "$work/libworker.$so"
# ... and a Node-API host (the VM's headers and the static libraries).
L="$h/lib"
static=("$L/libhermesNapi.a" "$L/libhermesvm_a.a" "$L/libLLVHSupport.a" "$L/libLLVHDemangle.a" "$L/libboost_context.a")
if [ "$(uname)" = Darwin ]; then
  link=(-Wl,-force_load,"${static[0]}" "${static[@]:1}" -framework CoreFoundation)
else
  link=(-Wl,--whole-archive "${static[0]}" -Wl,--no-whole-archive "${static[@]:1}" -lpthread -ldl -lm)
fi
embed "$root/napi-host/prelude.js" "$work/prelude.js.inc"
"$CXX" -std=c++17 -DNDEBUG -DNAPI_VERSION=10 "$root/napi-host/napi-host.cpp" -I"$h/include" -I"$work" "${exe_flags[@]}" "${link[@]}" -o "$work/napi-host"
expect "napi-host built from the archive" napi-hello "$work/napi-host" "$root/napi-addons/hello/demo.js" "$work/hello.node"

# find_package(headless_hermes): hermes-jsi-run on headless_hermes::hermesvm, napi-host on headless_hermes::napi and
# the hello addon on headless_hermes::addon, configured from nothing but the archive's lib/cmake.
if command -v cmake >/dev/null; then
  proj="$work/cmake-project"; mkdir -p "$proj"
  cat > "$proj/CMakeLists.txt" <<CML
cmake_minimum_required(VERSION 3.22)
project(uses_headless_hermes C CXX)
find_package(headless_hermes CONFIG REQUIRED)
add_executable(hermes-jsi-run "$root/jsi-run/jsi-run.cpp")
target_include_directories(hermes-jsi-run PRIVATE "$work")
target_link_libraries(hermes-jsi-run PRIVATE headless_hermes::hermesvm)
set_target_properties(hermes-jsi-run PROPERTIES BUILD_RPATH "\${headless_hermes_LIB_DIR}")
add_executable(napi-host "$root/napi-host/napi-host.cpp")
target_include_directories(napi-host PRIVATE "$work")
target_link_libraries(napi-host PRIVATE headless_hermes::napi)
add_library(hello MODULE "$root/napi-addons/hello/hello.c")
set_target_properties(hello PROPERTIES PREFIX "" SUFFIX ".node")
target_link_libraries(hello PRIVATE headless_hermes::addon)
CML
  cmake -S "$proj" -B "$proj/build" -DCMAKE_PREFIX_PATH="$h" -DCMAKE_BUILD_TYPE=Release > /dev/null
  cmake --build "$proj/build" > /dev/null
  expect "find_package: hermes-jsi-run" jsi-run "$proj/build/hermes-jsi-run" "$root/jsi-run/example/demo.js" "$work/libworker.$so"
  expect "find_package: napi-host + addon" napi-hello "$proj/build/napi-host" "$root/napi-addons/hello/demo.js" "$proj/build/hello.node"

  # headless_hermes::nitro: the Nitro example as a user's module, warnings as errors (the bundled headers are system
  # ones, so Nitro's own warnings don't count against the user's code).
  if [ -x "$h/bin/hermes-nitro-host" ]; then
    nproj="$work/cmake-nitro"; mkdir -p "$nproj"
    cat > "$nproj/CMakeLists.txt" <<CML
cmake_minimum_required(VERSION 3.22)
project(nitromath CXX)
find_package(headless_hermes CONFIG REQUIRED)
add_library(nitromath SHARED "$root/nitro-host/example/HybridMath.cpp")
target_compile_options(nitromath PRIVATE -Wall -Wextra -Werror)
target_link_libraries(nitromath PRIVATE headless_hermes::nitro)
CML
    cmake -S "$nproj" -B "$nproj/build" -DCMAKE_PREFIX_PATH="$h" -DCMAKE_BUILD_TYPE=Release > /dev/null
    cmake --build "$nproj/build" > /dev/null
    expect "find_package: headless_hermes::nitro, -Werror" nitro-host "$h/bin/hermes-nitro-host" \
      "$root/nitro-host/example/demo.js" "$nproj/build/libnitromath.$so"
  fi
fi

# pkg-config: the C++ embedding example of the npm README, flags from lib/pkgconfig only.
if command -v pkg-config >/dev/null; then
  cat > "$work/twice.cpp" <<'CPP'
#include <hermes/hermes.h>
#include <iostream>
using namespace facebook;
int main() {
  auto rt = facebook::hermes::makeHermesRuntime();
  auto r = rt->evaluateJavaScript(std::make_shared<jsi::StringBuffer>("[1, 2, 3].map(x => x * 2).join()"), "main.js");
  std::cout << r.getString(*rt).utf8(*rt) << std::endl;
}
CPP
  # shellcheck disable=SC2046
  "$CXX" "$work/twice.cpp" $(PKG_CONFIG_PATH="$h/lib/pkgconfig" pkg-config --cflags --libs headless-hermes) -o "$work/twice"
  if [ "$("$work/twice")" = "2,4,6" ]; then echo "ok    pkg-config"; else echo "FAIL  pkg-config"; failed=1; fi
  if [ -x "$h/bin/hermes-nitro-host" ]; then
    # shellcheck disable=SC2046
    "$CXX" -Wall -Wextra -Werror "${shared[@]}" "$root/nitro-host/example/HybridMath.cpp" \
      $(PKG_CONFIG_PATH="$h/lib/pkgconfig" pkg-config --cflags --libs headless-hermes-nitro) -o "$work/libnitromath-pc.$so"
    expect "pkg-config: headless-hermes-nitro, -Werror" nitro-host "$h/bin/hermes-nitro-host" \
      "$root/nitro-host/example/demo.js" "$work/libnitromath-pc.$so"
  fi
fi
# Sanitizers and coverage (Linux; the npm README's recipe): a user's JSI library built with ASan and coverage, run on
# the stock host with the ASan runtime preloaded. The planted overflow must be reported, the clean build must run
# with no report (leaks included), and coverage must be written.
sanitize() {  # sanitize <name> <compiler> <asan runtime> <coverage flags...>
  local name="$1" cxx="$2" rt="$3"; shift 3
  local d="$work/san-$name"; mkdir -p "$d"
  if ! [ -f "$rt" ]; then echo "skip  $name: no ASan runtime ($rt)"; return; fi
  "$cxx" -std=c++17 -g -DPLANT_OVERFLOW -fsanitize=address -fno-omit-frame-pointer "${shared[@]}" \
    "$root/jsi-run/example/sum.cpp" -isystem "$h/include" -L"$h/lib" -lhermesvm -Wl,-rpath,"$h/lib" -o "$d/libbad.so"
  "$cxx" -std=c++17 -g -fsanitize=address -fno-omit-frame-pointer "$@" "${shared[@]}" \
    "$root/jsi-run/example/sum.cpp" -isystem "$h/include" -L"$h/lib" -lhermesvm -Wl,-rpath,"$h/lib" -o "$d/libsum.so"
  local bad; bad="$( cd "$d" && LD_PRELOAD="$rt" "$h/bin/hermes-jsi-run" "$root/jsi-run/example/sum.js" ./libbad.so 2>&1 )" || true
  if [[ "$bad" == *heap-buffer-overflow* ]]; then echo "ok    $name: ASan reports the planted overflow"
  else echo "FAIL  $name: ASan didn't report the planted overflow"; failed=1; fi
  local out; out="$( cd "$d" && LD_PRELOAD="$rt" LLVM_PROFILE_FILE="$d/sum.profraw" \
    "$h/bin/hermes-jsi-run" "$root/jsi-run/example/sum.js" ./libsum.so 2>&1 )" || true
  if [ "$out" = "sum(4) = 6" ]; then echo "ok    $name: clean build runs with no report"
  else echo "FAIL  $name: clean build: $out"; failed=1; fi
}
if [ "$(uname)" = Linux ]; then
  sanitize "g++ --coverage" "$CXX" "$("$CXX" -print-file-name=libasan.so)" --coverage
  if gcov -n "$work/san-g++ --coverage/libsum.so-sum.gcda" 2>/dev/null | grep -q "Lines executed:100.00%"; then
    echo "ok    g++ --coverage: gcov reads sum.cpp"
  else echo "FAIL  g++ --coverage: no coverage for sum.cpp"; failed=1; fi
  clangxx="$(command -v clang++ || true)"
  v=""
  if [ -n "$clangxx" ]; then v="$("$clangxx" --version | sed -n 's/.*clang version \([0-9]*\).*/\1/p' | head -n1)"; fi
  profdata="$(command -v llvm-profdata || command -v "llvm-profdata-$v" || true)"
  cov="$(command -v llvm-cov || command -v "llvm-cov-$v" || true)"
  if [ -n "$clangxx" ] && [ -n "$profdata" ] && [ -n "$cov" ]; then
    arch="$(uname -m)"
    sanitize "clang++ llvm-cov" "$clangxx" "$("$clangxx" -print-file-name="libclang_rt.asan-$arch.so")" \
      -fprofile-instr-generate -fcoverage-mapping
    d="$work/san-clang++ llvm-cov"
    if "$profdata" merge -o "$d/sum.profdata" "$d/sum.profraw" && \
       "$cov" report "$d/libsum.so" -instr-profile="$d/sum.profdata" | grep -q "sum.cpp"; then
      echo "ok    clang++ llvm-cov: llvm-cov reports sum.cpp"
    else echo "FAIL  clang++ llvm-cov: no coverage for sum.cpp"; failed=1; fi
  else
    echo "skip  clang++ llvm-cov: clang++, llvm-profdata or llvm-cov not found"
  fi
fi
exit $failed
