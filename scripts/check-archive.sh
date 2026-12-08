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
fi
exit $failed
