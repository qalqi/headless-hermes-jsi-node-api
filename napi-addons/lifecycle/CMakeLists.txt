cmake_minimum_required(VERSION 3.22)
project(napi-addon-lifecycle C)

set(HERMES_SRC_DIR "" CACHE PATH "Path to Hermes source directory")
set(HERMES_BUILD_DIR "" CACHE PATH "Path to Hermes build directory")

if (NOT HERMES_SRC_DIR)
    message(FATAL_ERROR "Please specify HERMES_SRC_DIR")
endif ()
if (NOT EXISTS "${HERMES_SRC_DIR}/include/hermes/napi/node_api.h")
    message(FATAL_ERROR "HERMES_SRC_DIR does not contain include/hermes/napi/node_api.h")
endif ()

find_package(Threads REQUIRED)

add_library(napi_lifecycle SHARED lifecycle.c)
include("${CMAKE_CURRENT_SOURCE_DIR}/../../common/asan.cmake")
hh_apply_asan(napi_lifecycle)
target_include_directories(napi_lifecycle PRIVATE "${HERMES_SRC_DIR}/include")
target_compile_definitions(napi_lifecycle PRIVATE NAPI_VERSION=10)
target_link_libraries(napi_lifecycle PRIVATE Threads::Threads)
set_target_properties(napi_lifecycle PROPERTIES
    OUTPUT_NAME "lifecycle"
    PREFIX ""
    SUFFIX ".node"
)
if (APPLE)
    target_link_options(napi_lifecycle PRIVATE -undefined dynamic_lookup)
endif ()
