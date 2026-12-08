# hermes-nitro-host: the JSI host with Nitro Modules' core installed (see README.md). Apache License 2.0.
#
#   cmake -S nitro-host -B build/nitro-host -DNITRO_DIR=<react-native-nitro-modules> -DHH_PLATFORM_PKG_DIR=<@qalqi/headless-hermes-<platform>>
#
# NITRO_DIR is the react-native-nitro-modules package (its cpp/ is compiled, nothing else). Hermes comes from the
# published platform package (headers + libhermesvm), or from a Hermes source and build like the other hosts
# (HERMES_SRC_DIR, HERMES_BUILD_DIR).
cmake_minimum_required(VERSION 3.22)
project(nitro-host CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

set(NITRO_DIR "" CACHE PATH "The react-native-nitro-modules package")
set(HH_PLATFORM_PKG_DIR "" CACHE PATH "A @qalqi/headless-hermes platform package")
set(HERMES_SRC_DIR "" CACHE PATH "Path to Hermes source directory")
set(HERMES_BUILD_DIR "" CACHE PATH "Path to Hermes build directory")
if (NOT EXISTS "${NITRO_DIR}/cpp/entrypoint/InstallNitro.hpp" AND NOT EXISTS "${NITRO_DIR}/cpp/core/entrypoint/InstallNitro.hpp")
    message(FATAL_ERROR "NITRO_DIR does not contain Nitro's cpp/ (entrypoint/InstallNitro.hpp, or core/entrypoint/ from 0.37)")
endif ()

if (HH_PLATFORM_PKG_DIR)
    set(HERMES_INCLUDES "${HH_PLATFORM_PKG_DIR}/include" "${HH_PLATFORM_PKG_DIR}/include/jsi" "${HH_PLATFORM_PKG_DIR}/include/hermes")
    find_library(HERMES_RUNTIME_LIB NAMES hermesvm PATHS "${HH_PLATFORM_PKG_DIR}/lib" NO_DEFAULT_PATH REQUIRED)
    set(HERMES_JSI_LIB "")
else ()
    set(HERMES_INCLUDES "${HERMES_SRC_DIR}/API" "${HERMES_SRC_DIR}/API/jsi" "${HERMES_SRC_DIR}/public")
    find_library(HERMES_RUNTIME_LIB NAMES hermesvm hermes
                 PATHS "${HERMES_BUILD_DIR}/lib" "${HERMES_BUILD_DIR}/API/hermes" NO_DEFAULT_PATH REQUIRED)
    find_library(HERMES_JSI_LIB NAMES jsi PATHS "${HERMES_BUILD_DIR}/jsi" NO_DEFAULT_PATH REQUIRED)
endif ()
find_package(Threads REQUIRED)

# Nitro's core: every directory of cpp/ but views/ (React Native's renderer) and threading/CallInvokerDispatcher
# (React Native's CallInvoker; nitro_host.cpp is its headless counterpart).
set(NITRO_CPP "${NITRO_DIR}/cpp")
set(NITRO_DIRS core entrypoint jsi platform prototype registry templates threading utils)
set(NITRO_INCLUDES "")
set(NITRO_SOURCES "")
foreach (d ${NITRO_DIRS})
    if (EXISTS "${NITRO_CPP}/${d}")
        list(APPEND NITRO_INCLUDES "${NITRO_CPP}/${d}")
        file(GLOB s "${NITRO_CPP}/${d}/*.cpp")
        list(APPEND NITRO_SOURCES ${s})
    endif ()
    # 0.37 moved them under cpp/core/
    if (EXISTS "${NITRO_CPP}/core/${d}")
        list(APPEND NITRO_INCLUDES "${NITRO_CPP}/core/${d}")
        file(GLOB s "${NITRO_CPP}/core/${d}/*.cpp")
        list(APPEND NITRO_SOURCES ${s})
    endif ()
endforeach ()

# Modules nitrogen generates include Nitro as <NitroModules/X.hpp>, one flat directory (the iOS framework and the
# Android prefab lay it out so): the same here, for the build and for modules built against it.
set(NITRO_PUBLIC_INCLUDE "${CMAKE_CURRENT_BINARY_DIR}/include")
file(REMOVE_RECURSE "${NITRO_PUBLIC_INCLUDE}/NitroModules")
foreach (d ${NITRO_INCLUDES})
    file(GLOB h "${d}/*.hpp" "${d}/*.h")
    file(COPY ${h} DESTINATION "${NITRO_PUBLIC_INCLUDE}/NitroModules")
endforeach ()

set(HOST_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../jsi-run")

add_library(NitroModules SHARED ${NITRO_SOURCES} nitro_host.cpp)
target_include_directories(NitroModules PUBLIC ${NITRO_INCLUDES} "${NITRO_PUBLIC_INCLUDE}" ${HERMES_INCLUDES} "${HOST_DIR}")
target_link_libraries(NitroModules PUBLIC ${HERMES_RUNTIME_LIB} ${HERMES_JSI_LIB} Threads::Threads)
# Nitro 0.37.2's utils/NitroTypeInfo.cpp uses std::unordered_map without including it (libc++ pulls it in on the way,
# libstdc++ doesn't). Until that's fixed upstream:
if (NOT MSVC)
    target_compile_options(NitroModules PRIVATE -include unordered_map)
endif ()

# The host: hermes-jsi-host's loop with Nitro registered before the script's libraries.
include("${CMAKE_CURRENT_SOURCE_DIR}/../common/embed.cmake")
embed_js("${HOST_DIR}/jslib.js" "${CMAKE_CURRENT_BINARY_DIR}/jslib.js.inc")
embed_js("${CMAKE_CURRENT_SOURCE_DIR}/../common/console.js" "${CMAKE_CURRENT_BINARY_DIR}/console.js.inc")
add_executable(hermes-nitro-host "${HOST_DIR}/jsi-run.cpp")
target_compile_definitions(hermes-nitro-host PRIVATE HH_BUILTIN_REGISTER=headless_hermes_nitro_register)
target_include_directories(hermes-nitro-host PRIVATE ${HERMES_INCLUDES} "${HOST_DIR}" "${CMAKE_CURRENT_BINARY_DIR}")
target_link_libraries(hermes-nitro-host PRIVATE NitroModules ${CMAKE_DL_LIBS})

# The example module.
add_library(nitromath SHARED example/HybridMath.cpp)
target_link_libraries(nitromath PRIVATE NitroModules)

get_filename_component(HERMES_RUNTIME_DIR "${HERMES_RUNTIME_LIB}" DIRECTORY)
foreach (t hermes-nitro-host NitroModules nitromath)
    if (APPLE)
        set_target_properties(${t} PROPERTIES BUILD_RPATH "@loader_path;@loader_path/../lib;${HERMES_RUNTIME_DIR}")
    else ()
        set_target_properties(${t} PROPERTIES BUILD_RPATH "$ORIGIN;$ORIGIN/../lib;${HERMES_RUNTIME_DIR}")
    endif ()
endforeach ()
