# This is free and unencumbered software released into the public domain.
# For more information, please refer to the LICENSE file in the root directory
# or at <http://unlicense.org/>

cmake_minimum_required(VERSION 3.22)
project(hermes-jsi-demos)

# Instrument napi-host and the C Node-API addons with AddressSanitizer/LeakSanitizer.
# Hermes itself is built as-is (the cached, pinned archive) and is NOT re-instrumented;
# only this host and the addons are. Enable in CI (the napi-asan job) or locally:
#   cmake -DHH_ENABLE_ASAN=ON ...
option(HH_ENABLE_ASAN "Instrument napi-host and the C Node-API addons with ASan/LSan" OFF)

add_subdirectory(hello)
add_subdirectory(runner)
add_subdirectory(host-functions)
add_subdirectory(hf-runner)
add_subdirectory(evloop)
add_subdirectory(jsi-run)
add_subdirectory(napi-host)
add_subdirectory(napi-addons/hello)
add_subdirectory(napi-addons/async)
add_subdirectory(napi-addons/lifecycle)
add_subdirectory(compare)
add_subdirectory(repro/tsfn-teardown)

# A target to build all demos
add_custom_target(demos
        DEPENDS hello runner host-functions hf-runner evloop hermes-jsi-run jsirunworker napi-host napi_hello napi_async napi_lifecycle compare-jsi compare-napi)
