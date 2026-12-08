#!/usr/bin/env bash
# Package a built Hermes (scripts/build-hermes.sh) as a prebuilt archive: headers, libraries, tools, licenses.
#   HERMES_SRC_DIR / HERMES_BUILD_DIR   as in build-hermes.sh
#   DIST_DIR                            where the archive goes (default: dist)
# Output: dist/hermes-<commit12>-<os>-<arch>.tar.gz and its .sha256
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
src="${HERMES_SRC_DIR:-$root/.hermes/src}"
build="${HERMES_BUILD_DIR:-$root/.hermes/build}"
dist="${DIST_DIR:-$root/dist}"
commit="$(tr -d '[:space:]' < "$root/HERMES_COMMIT")"

case "$(uname -s)" in Linux) os=linux; so=so ;; Darwin) os=macos; so=dylib ;; *) echo "unsupported OS" >&2; exit 1 ;; esac
case "$(uname -m)" in x86_64|amd64) arch=x64 ;; arm64|aarch64) arch=arm64 ;; *) arch="$(uname -m)" ;; esac
name="hermes-${commit:0:12}-$os-$arch"
out="$dist/$name"
rm -rf "$out" && mkdir -p "$out"/{include,lib,bin}

# Headers. JSI and the Hermes JSI runtime (hermes.h, Public/), Node-API (the vendored node_api.h and Hermes' host API),
# hermes-jsi-run's host API (headless_hermes.h); and, for building a Node-API host, which reaches into the VM
# (hermes/VM/Runtime.h): Hermes' internal headers, llvh's (with its generated ones) and the VM's build flags.
mkdir -p "$out/include/jsi" "$out/include/hermes/Public" "$out/include/napi" "$out/include/llvh"
cp "$src"/API/jsi/jsi/*.h "$out/include/jsi/"
cp "$src"/API/hermes/hermes.h "$out/include/hermes/"
cp "$src"/public/hermes/Public/*.h "$out/include/hermes/Public/"
# Copy the header files (.h, .def, .inc) under $1/$2 to include/$2.
headers() { ( cd "$1" && find "$2" -type f \( -name '*.h' -o -name '*.def' -o -name '*.inc' \) | while read -r h; do
  mkdir -p "$out/include/$(dirname "$h")"; cp "$h" "$out/include/$h"; done ); }
headers "$src/include" hermes
cp "$src"/API/napi/hermes_napi.h "$out/include/napi/"
[ -f "$src/API/napi/hermes_napi_compile.h" ] && cp "$src/API/napi/hermes_napi_compile.h" "$out/include/napi/"
headers "$src/external/llvh/include" llvh
headers "$src/external/llvh/include" llvh-c
headers "$src/external/llvh/gen/include" llvh
[ -d "$build/external/llvh/include/llvh" ] && headers "$build/external/llvh/include" llvh
cp "$build/lib/config/libhermesvm-config.h" "$out/include/"
cp "$root/jsi-run/headless_hermes.h" "$out/include/"

# Libraries: the shared JSI runtime and every static library the build produced (the Node-API host links these).
# libhermesvm on Hermes' static_h branch (libhermes on older Hermes).
found_shared=0
while IFS= read -r f; do cp -P "$f" "$out/lib/"; found_shared=1; done < <(find "$build" \( -name "libhermesvm.$so*" -o -name "libhermes.$so*" \) -not -path '*/CMakeFiles/*')
[ "$found_shared" = 1 ] || { echo "neither libhermesvm.$so nor libhermes.$so found under $build" >&2; exit 1; }
find "$build" -name '*.a' -not -path '*/CMakeFiles/*' -exec cp {} "$out/lib/" \;

# Tools: Hermes' own, and this repository's hosts when scripts/build.sh has built them.
demos="${DEMOS_BUILD_DIR:-$root/build}"
for t in hermes hermesc napi-runner; do
  [ -x "$build/bin/$t" ] && cp "$build/bin/$t" "$out/bin/"
done
for t in jsi-run/hermes-jsi-host napi-host/hermes-napi-host nitro-host/hermes-nitro-host; do
  [ -x "$demos/$t" ] && cp "$demos/$t" "$out/bin/"
done
# hermes-nitro-host (Linux for now): Nitro's core as libNitroModules, its headers as <NitroModules/X.hpp> (the layout
# nitrogen's generated code includes) so a module builds against this archive, and Nitro's license (MIT).
if [ -x "$demos/nitro-host/hermes-nitro-host" ]; then
  cp -P "$demos"/nitro-host/libNitroModules.$so* "$out/lib/"
  mkdir -p "$out/include/NitroModules" && cp "$demos"/nitro-host/include/NitroModules/* "$out/include/NitroModules/"
  cp "$demos/nitro-host/LICENSE-nitro-modules" "$out/"
  nitro_version="$(cat "$demos/nitro-host/NITRO_VERSION" 2>/dev/null || echo unknown)"
fi
# The hosts' old names, for scripts and users that run them (hermes-jsi-run, napi-host).
( cd "$out/bin" && { [ -e hermes-jsi-host ] && ln -sf hermes-jsi-host hermes-jsi-run; [ -e hermes-napi-host ] && ln -sf hermes-napi-host napi-host; true; } )

# Licenses and provenance.
cp "$src/LICENSE" "$out/LICENSE-hermes"
cp "$root/LICENSE" "$out/LICENSE"
cat > "$out/BUILD-INFO.txt" <<INFO
Hermes commit: $commit (https://github.com/facebook/hermes/commit/$commit)
Platform:      $os-$arch
Build type:    ${BUILD_TYPE:-Release}
Built by:      headless-hermes-jsi-node-api scripts/build-hermes.sh and scripts/package.sh
Hermes is licensed under MIT (LICENSE-hermes); the packaging scripts under Apache-2.0 (LICENSE).
INFO
[ -n "${nitro_version:-}" ] && echo "Nitro Modules: react-native-nitro-modules $nitro_version (MIT, LICENSE-nitro-modules), for hermes-nitro-host" >> "$out/BUILD-INFO.txt"

"$root/scripts/package-config.sh" "$out" "$os-$arch"

tar -C "$dist" -czf "$dist/$name.tar.gz" "$name"
( cd "$dist" && if command -v sha256sum >/dev/null; then sha256sum "$name.tar.gz"; else shasum -a 256 "$name.tar.gz"; fi > "$name.tar.gz.sha256" )
echo "$dist/$name.tar.gz"
du -sh "$dist/$name.tar.gz"
