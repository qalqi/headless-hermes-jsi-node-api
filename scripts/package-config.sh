#!/usr/bin/env bash
# Add provenance and build configs to an unpacked prebuilt (scripts/package.sh calls it):
#   BUILD-INFO.json                                  Hermes commit, bytecode version, Node-API version, host version
#   lib/cmake/headless_hermes/headless_hermesConfig.cmake (+ ConfigVersion)   find_package(headless_hermes)
#   lib/pkgconfig/headless-hermes.pc                 pkg-config --cflags --libs headless-hermes
#   package-config.sh <dir> <platform>
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
dir="$1"; platform="$2"
commit="$(tr -d '[:space:]' < "$root/HERMES_COMMIT")"
version="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$root/npm/headless-hermes/package.json" | head -n1)"
bytecode=null
if [ -x "$dir/bin/hermes" ] && v="$("$dir/bin/hermes" --version 2>/dev/null)"; then
  bytecode="$(printf '%s\n' "$v" | sed -n 's/.*HBC bytecode version: *\([0-9]*\).*/\1/p' | head -n1)"
  [ -n "$bytecode" ] || bytecode=null
fi
cat > "$dir/BUILD-INFO.json" <<JSON
{
  "version": "$version",
  "platform": "$platform",
  "hermes": {
    "commit": "$commit",
    "branch": "static_h",
    "url": "https://github.com/facebook/hermes/commit/$commit",
    "bytecodeVersion": $bytecode
  },
  "nodeApi": { "version": 10, "host": "napi-host" },
  "buildType": "${BUILD_TYPE:-Release}"
}
JSON
[ "$bytecode" = null ] || printf 'HBC bytecode:  %s\n' "$bytecode" >> "$dir/BUILD-INFO.txt"
printf 'Node-API:      10 (napi-host)\nVersion:       %s\n' "$version" >> "$dir/BUILD-INFO.txt"

mkdir -p "$dir/lib/cmake/headless_hermes" "$dir/lib/pkgconfig"
cat > "$dir/lib/cmake/headless_hermes/headless_hermesConfig.cmake" <<'CMAKE'
# find_package(headless_hermes CONFIG REQUIRED PATHS <this prebuilt>)
#   headless_hermes::hermesvm   the JSI runtime (libhermesvm, shared): JSI hosts and libraries, hermes.h, jsi/
#   headless_hermes::napi       a Node-API host on the VM (static libraries, whole-archive), as napi-host is built;
#                               GitHub Release archives only (the npm packages don't carry the static libraries)
#   headless_hermes::addon      a Node-API addon: node_api.h; its napi_* symbols resolve from the host at load time
#   headless_hermes::nitro      a Nitro module for hermes-nitro-host: libNitroModules, <NitroModules/X.hpp>, C++20;
#                               archives that carry hermes-nitro-host only (Linux today)
# Every bundled include directory is a system one (-isystem): warnings in Hermes', JSI's or Nitro's headers don't
# fail a project built with -Werror.
get_filename_component(_hh_root "${CMAKE_CURRENT_LIST_DIR}/../../.." ABSOLUTE)
set(headless_hermes_INCLUDE_DIR "${_hh_root}/include")
set(headless_hermes_LIB_DIR "${_hh_root}/lib")

if(NOT TARGET headless_hermes::hermesvm)
  add_library(headless_hermes::hermesvm SHARED IMPORTED)
  if(APPLE)
    set(_hh_vm "${_hh_root}/lib/libhermesvm.dylib")
  else()
    set(_hh_vm "${_hh_root}/lib/libhermesvm.so")
  endif()
  set_target_properties(headless_hermes::hermesvm PROPERTIES
    IMPORTED_LOCATION "${_hh_vm}"
    INTERFACE_INCLUDE_DIRECTORIES "${_hh_root}/include"
    INTERFACE_SYSTEM_INCLUDE_DIRECTORIES "${_hh_root}/include"
    INTERFACE_COMPILE_FEATURES cxx_std_17)
endif()
if(NOT TARGET headless_hermes::addon)
  add_library(headless_hermes::addon INTERFACE IMPORTED)
  set_target_properties(headless_hermes::addon PROPERTIES
    INTERFACE_INCLUDE_DIRECTORIES "${_hh_root}/include"
    INTERFACE_SYSTEM_INCLUDE_DIRECTORIES "${_hh_root}/include")
  if(APPLE)
    set_target_properties(headless_hermes::addon PROPERTIES INTERFACE_LINK_OPTIONS "-undefined;dynamic_lookup")
  endif()
endif()
# The npm packages carry libhermesvm only; the GitHub Release archives also carry the VM's static libraries.
if(NOT TARGET headless_hermes::napi AND EXISTS "${_hh_root}/lib/libhermesNapi.a")
  find_package(Threads REQUIRED)
  set(_hh_static
    "${_hh_root}/lib/libhermesvm_a.a" "${_hh_root}/lib/libLLVHSupport.a"
    "${_hh_root}/lib/libLLVHDemangle.a" "${_hh_root}/lib/libboost_context.a")
  add_library(headless_hermes::napi INTERFACE IMPORTED)
  if(APPLE)
    set(_hh_link "-Wl,-force_load,${_hh_root}/lib/libhermesNapi.a" ${_hh_static} "-framework CoreFoundation")
    set(_hh_export "-Wl,-export_dynamic")
  else()
    set(_hh_link "-Wl,--whole-archive" "${_hh_root}/lib/libhermesNapi.a" "-Wl,--no-whole-archive" ${_hh_static} ${CMAKE_DL_LIBS} m)
    set(_hh_export "-rdynamic")
  endif()
  set_target_properties(headless_hermes::napi PROPERTIES
    INTERFACE_INCLUDE_DIRECTORIES "${_hh_root}/include"
    INTERFACE_SYSTEM_INCLUDE_DIRECTORIES "${_hh_root}/include"
    # The VM's headers must see the flags the VM was built with (a Release build: NDEBUG).
    INTERFACE_COMPILE_DEFINITIONS "NDEBUG;NAPI_VERSION=10"
    INTERFACE_COMPILE_FEATURES cxx_std_17
    INTERFACE_LINK_LIBRARIES "${_hh_link};Threads::Threads"
    INTERFACE_LINK_OPTIONS "${_hh_export}")
endif()
# Nitro's core and headers, as hermes-nitro-host loads them. Nitro's generated code includes <NitroModules/X.hpp> and
# the core its headers flat (<HybridObject.hpp>), so both directories are on the path; jsi/ for <jsi/jsi.h>'s users.
if(NOT TARGET headless_hermes::nitro AND EXISTS "${_hh_root}/include/NitroModules")
  if(APPLE)
    set(_hh_nitro "${_hh_root}/lib/libNitroModules.dylib")
  else()
    set(_hh_nitro "${_hh_root}/lib/libNitroModules.so")
  endif()
  add_library(headless_hermes::nitro SHARED IMPORTED)
  set(_hh_nitro_inc "${_hh_root}/include;${_hh_root}/include/NitroModules;${_hh_root}/include/jsi")
  set_target_properties(headless_hermes::nitro PROPERTIES
    IMPORTED_LOCATION "${_hh_nitro}"
    INTERFACE_INCLUDE_DIRECTORIES "${_hh_nitro_inc}"
    INTERFACE_SYSTEM_INCLUDE_DIRECTORIES "${_hh_nitro_inc}"
    INTERFACE_COMPILE_FEATURES cxx_std_20
    INTERFACE_LINK_LIBRARIES headless_hermes::hermesvm)
endif()
set(headless_hermes_FOUND TRUE)
CMAKE
cat > "$dir/lib/cmake/headless_hermes/headless_hermesConfigVersion.cmake" <<CMAKE
set(PACKAGE_VERSION "$version")
if(PACKAGE_FIND_VERSION VERSION_GREATER PACKAGE_VERSION)
  set(PACKAGE_VERSION_COMPATIBLE FALSE)
else()
  set(PACKAGE_VERSION_COMPATIBLE TRUE)
  if(PACKAGE_FIND_VERSION VERSION_EQUAL PACKAGE_VERSION)
    set(PACKAGE_VERSION_EXACT TRUE)
  endif()
endif()
CMAKE
cat > "$dir/lib/pkgconfig/headless-hermes.pc" <<PC
prefix=\${pcfiledir}/../..
includedir=\${prefix}/include
libdir=\${prefix}/lib

Name: headless-hermes
Description: Hermes JavaScript engine (JSI runtime library and headers), static_h $commit
Version: $version
Cflags: -isystem \${includedir} -std=c++17
Libs: -L\${libdir} -lhermesvm -Wl,-rpath,\${libdir}
PC
# A Nitro module for hermes-nitro-host: pkg-config --cflags --libs headless-hermes-nitro (archives with Nitro only).
# Self-contained, no Requires: headless-hermes, whose -std=c++17 would come after this file's -std=c++20 and win.
if [ -d "$dir/include/NitroModules" ]; then
  cat > "$dir/lib/pkgconfig/headless-hermes-nitro.pc" <<PC
prefix=\${pcfiledir}/../..
includedir=\${prefix}/include
libdir=\${prefix}/lib

Name: headless-hermes-nitro
Description: Nitro Modules' core (libNitroModules) on headless Hermes, for hermes-nitro-host modules
Version: $version
Cflags: -isystem \${includedir} -isystem \${includedir}/NitroModules -isystem \${includedir}/jsi -std=c++20
Libs: -L\${libdir} -lNitroModules -lhermesvm -Wl,-rpath,\${libdir}
PC
fi
