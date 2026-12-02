# ASan/LSan instrumentation for the standalone host and the C Node-API addons.
#
# Opt-in via -DHH_ENABLE_ASAN=ON (declared as a cache option in the root CMakeLists.txt).
# Only this host and the addons are instrumented; the pinned Hermes is used as-is from
# the cached build (its static libraries are NOT re-instrumented). That scopes the check
# to the host's and the addons' own allocations, not to Hermes' GC heap.
#
# hh_apply_asan(<target>) adds the AddressSanitizer compile + link flags to <target>.
# On Linux LeakSanitizer is on at exit with the ASan runtime; on macOS only ASan is
# applied (LSan is unavailable there), so the leak gate runs on Linux in CI.

if(NOT DEFINED HH_ENABLE_ASAN)
  # Standalone sub-projects that don't go through the root: default to OFF.
  set(HH_ENABLE_ASAN OFF CACHE BOOL "Instrument napi-host and the C Node-API addons with ASan/LSan")
endif()

function(hh_apply_asan target)
  if(NOT HH_ENABLE_ASAN)
    return()
  endif()
  target_compile_options(${target} PRIVATE -fsanitize=address -fno-omit-frame-pointer)
  target_link_options(${target} PRIVATE -fsanitize=address)
endfunction()
