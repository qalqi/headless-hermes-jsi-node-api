# The tsfn-teardown repro: Hermes' Node-API on its own, with no event loop and none of napi-host's code. main.cpp is
# compiled and linked as napi-host is (the same include directories, definitions and libraries), addon.c as the
# Node-API addons are. Not part of `demos`: scripts/repro-tsfn-teardown.sh builds and runs it.
add_executable(tsfn_teardown_repro main.cpp)
target_include_directories(tsfn_teardown_repro PRIVATE $<TARGET_PROPERTY:napi-host,INCLUDE_DIRECTORIES>)
target_compile_definitions(tsfn_teardown_repro PRIVATE $<TARGET_PROPERTY:napi-host,COMPILE_DEFINITIONS>)
target_link_libraries(tsfn_teardown_repro PRIVATE $<TARGET_PROPERTY:napi-host,LINK_LIBRARIES>)
target_link_options(tsfn_teardown_repro PRIVATE $<TARGET_PROPERTY:napi-host,LINK_OPTIONS>)

add_library(tsfn_teardown_addon SHARED addon.c)
target_include_directories(tsfn_teardown_addon PRIVATE "${HERMES_SRC_DIR}/include/hermes/napi")
target_compile_definitions(tsfn_teardown_addon PRIVATE NAPI_VERSION=10)
find_package(Threads REQUIRED)
target_link_libraries(tsfn_teardown_addon PRIVATE Threads::Threads)
set_target_properties(tsfn_teardown_addon PROPERTIES OUTPUT_NAME "tsfn_teardown" PREFIX "" SUFFIX ".node")
if (APPLE)
    target_link_options(tsfn_teardown_addon PRIVATE -undefined dynamic_lookup)
endif ()
