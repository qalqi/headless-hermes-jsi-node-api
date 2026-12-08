#!/usr/bin/env bash
# Build the three C Node-API addons and the napi-rs one for the engine-matrix, against the Node-API headers the
# published platform package ships (include/hermes/napi/node_api.h). This is the engine-agnostic
# artifact: a .node compiled once, loaded unmodified by every N-API engine (Hermes' napi-host,
# Node, Bun, Electron). No Hermes build is required — the headers come from the npm package.
#
#   scripts/engine-matrix-build.sh [HH_PLATFORM_PKG_DIR]
#
# Outputs build/napi-addons/{hello,async,lifecycle,rust}/<name>.node (the same layout CMake/test.sh
# use, so the committed .headless/verify.json manifest resolves its addon paths on both).
# Exits non-zero if any addon fails to build.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"

pkg="${1:-}"
if [ -z "$pkg" ]; then
  # Resolve an installed @qalqi/headless-hermes platform package's include dir.
  pkg="$(node -e 'try{const p=require.resolve("@qalqi/headless-hermes-linux-x64/package.json");console.log(require("path").dirname(p))}catch{try{const p=require.resolve("@qalqi/headless-hermes/package.json");console.log(require("path").dirname(p))}catch{}}' 2>/dev/null || true)"
fi
if [ -z "$pkg" ] || [ ! -d "$pkg/include" ]; then
  echo "engine-matrix-build: no Node-API headers found. Install a platform package first:"
  echo "  npm i @qalqi/headless-hermes   (or set HH_PLATFORM_PKG_DIR)" >&2
  exit 2
fi
inc="$pkg/include"
[ -f "$inc/hermes/napi/node_api.h" ] || { echo "engine-matrix-build: $inc/hermes/napi/node_api.h missing" >&2; exit 2; }

out="$root/build"
mkdir -p "$out/napi-addons/hello" "$out/napi-addons/async" "$out/napi-addons/lifecycle"
# Node-API 8: the addons use nothing newer, and one .node has to load on every engine. Node 20 (and
# Electron 33, which embeds it) crash with SIGSEGV loading a module that declares version 10.
cflags="-shared -fPIC -O1 -I $inc -DNAPI_VERSION=8"

build() { # $1 relpath-of-.c  $2 out-subdir  $3 out-name  [$4 extra-libs]
  local src="$root/napi-addons/$2/$1" dst="$out/napi-addons/$2/$3.node"
  gcc $cflags "$src" -o "$dst" ${4:+"$4"} 2> "$out/napi-addons/$2/$3.build.log" \
    && echo "built $dst" || { echo "engine-matrix-build: FAILED $2/$3"; cat "$out/napi-addons/$2/$3.build.log"; exit 1; }
}

build hello.c     hello      hello
build async.c     async      async_addon  -lpthread
build lifecycle.c lifecycle  lifecycle    -lpthread

# The napi-rs addon: the same .node from Rust (Cargo.lock pins its crates).
command -v cargo >/dev/null || { echo "engine-matrix-build: cargo not found (the napi-rs addon needs Rust)" >&2; exit 2; }
mkdir -p "$out/napi-addons/rust"
cargo build --release --locked --manifest-path "$root/napi-addons/rust/Cargo.toml" --target-dir "$out/napi-addons/rust/target" \
  2> "$out/napi-addons/rust/rust_addon.build.log" \
  || { echo "engine-matrix-build: FAILED rust/rust_addon"; cat "$out/napi-addons/rust/rust_addon.build.log"; exit 1; }
cp "$out/napi-addons/rust/target/release/librust_addon.so" "$out/napi-addons/rust/rust_addon.node"
echo "built $out/napi-addons/rust/rust_addon.node"

echo "engine-matrix-build: 4 addons built into $out/napi-addons/ (three C, one napi-rs)"
ls -1 "$out/napi-addons/"*/*.node
