#!/usr/bin/env bash
# Cross-build Hermes, napi-host and hermes-jsi-run for Android arm64 (bionic), and package them with the C addon
# examples as dist/android-arm64-hermes-<commit12>.tar.gz. Runs on a phone with adb push + adb shell: no app.
#   ANDROID_NDK        the NDK (r27 or later)
#   HERMES_SRC_DIR     the Hermes checkout          (default: .hermes/src)
#   HERMES_BUILD_DIR   a host build of the same Hermes, for its compiler (scripts/build-hermes.sh; default .hermes/build)
#   ANDROID_API        minimum Android API level    (default: 26)
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
ndk="${ANDROID_NDK:?set ANDROID_NDK}"
src="${HERMES_SRC_DIR:-$root/.hermes/src}"
host="${HERMES_BUILD_DIR:-$root/.hermes/build}"
abuild="${HERMES_ANDROID_BUILD_DIR:-$root/.hermes/build-android-arm64}"
demos="$root/build-android-arm64"
api="${ANDROID_API:-26}"
dist="${DIST_DIR:-$root/dist}"
commit="$(tr -d '[:space:]' < "$root/HERMES_COMMIT")"
toolchain=(-DCMAKE_TOOLCHAIN_FILE="$ndk/build/cmake/android.toolchain.cmake" -DANDROID_ABI=arm64-v8a
           -DANDROID_PLATFORM="android-$api" -DCMAKE_BUILD_TYPE=Release)

[ -f "$host/ImportHostCompilers.cmake" ] || { echo "no $host/ImportHostCompilers.cmake: run scripts/build-hermes.sh first" >&2; exit 1; }

echo "Cross-building Hermes for android-arm64 (API $api) in $abuild"
cmake -S "$src" -B "$abuild" -G Ninja "${toolchain[@]}" \
  -DIMPORT_HOST_COMPILERS="$host/ImportHostCompilers.cmake" \
  -DHERMES_ENABLE_NAPI=ON -DHERMES_ENABLE_TEST_SUITE=OFF -DHERMES_BUILD_APPLE_FRAMEWORK=OFF \
  -DHERMES_UNICODE_LITE=ON  # Hermes' own Unicode tables: the Android (Java) backend needs fbjni and a JVM
# Only what the hosts and the package use (their link dependencies come with them). Not `all`: Hermes' Node-API
# conformance addons (external/node-api-cts) leave napi_* to the host at load time, and the NDK links shared libraries
# with --no-undefined.
cmake --build "$abuild" --target hermes hermesvm hermesvm_a hermesNapi jsi

echo "Cross-building the hosts and the C addon examples in $demos"
# The NDK toolchain confines find_library/find_path to its sysroot; the Hermes build is outside it. And it links
# shared libraries with --no-undefined, but a Node-API addon leaves napi_* to the host that loads it (as on Linux):
# ANDROID_ALLOW_UNDEFINED_SYMBOLS drops that flag.
cmake -S "$root" -B "$demos" -G Ninja "${toolchain[@]}" -DHERMES_SRC_DIR="$src" -DHERMES_BUILD_DIR="$abuild" \
  -DCMAKE_FIND_ROOT_PATH_MODE_LIBRARY=BOTH -DCMAKE_FIND_ROOT_PATH_MODE_INCLUDE=BOTH -DANDROID_ALLOW_UNDEFINED_SYMBOLS=ON
cmake --build "$demos" --target napi-host hermes-jsi-run jsirunworker napi_hello napi_async napi_lifecycle

name="android-arm64-hermes-${commit:0:12}"
out="$dist/$name"
rm -rf "$out" && mkdir -p "$out"/{bin,lib,examples/expected}
cp "$demos/napi-host/napi-host" "$demos/jsi-run/hermes-jsi-run" "$out/bin/"
[ -x "$abuild/bin/hermes" ] && cp "$abuild/bin/hermes" "$out/bin/"
find "$abuild" -name 'libhermesvm.so' -not -path '*/CMakeFiles/*' -exec cp {} "$out/lib/" \;
"$ndk"/toolchains/llvm/prebuilt/*/bin/llvm-strip "$out"/bin/* "$out"/lib/*.so
cp "$demos/napi-addons/hello/hello.node" "$demos/napi-addons/async/async_addon.node" \
   "$demos/napi-addons/lifecycle/lifecycle.node" "$demos/jsi-run/libjsirunworker.so" "$out/examples/"
cp "$root/napi-addons/hello/demo.js" "$out/examples/hello.js"
cp "$root/napi-addons/async/demo.js" "$out/examples/async.js"
cp "$root/napi-addons/async/stress.js" "$out/examples/async-stress.js"
cp "$root/napi-addons/lifecycle/"{lifecycle,liveness,finalizer,stress-lifecycle}.js "$out/examples/"
cp "$root/jsi-run/example/demo.js" "$out/examples/jsi-run.js"
for e in napi-hello napi-async napi-async-stress napi-lifecycle napi-liveness napi-finalizer napi-lifecycle-stress jsi-run; do
  cp "$root/expected/$e.txt" "$out/examples/expected/"
done
cp "$root/scripts/android-run-examples.sh" "$out/run-examples.sh"
cp "$src/LICENSE" "$out/LICENSE-hermes"
cp "$root/LICENSE" "$out/LICENSE"
cat > "$out/BUILD-INFO.txt" <<INFO
Hermes commit: $commit (https://github.com/facebook/hermes/commit/$commit)
Platform:      android-arm64 (bionic, API $api and later)
Build type:    Release
Built by:      headless-hermes-jsi-node-api scripts/build-android.sh
Hermes is licensed under MIT (LICENSE-hermes); the packaging scripts under Apache-2.0 (LICENSE).
INFO
tar -C "$dist" -czf "$dist/$name.tar.gz" "$name"
( cd "$dist" && sha256sum "$name.tar.gz" > "$name.tar.gz.sha256" )
echo "$dist/$name.tar.gz"
du -sh "$dist/$name.tar.gz"
