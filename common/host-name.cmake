# hh_host_name(<target> <name> <old name>): the host binary is <name> (hermes-napi-host, hermes-jsi-host, …), with
# <old name> beside it (a symlink; a copy on Windows), so scripts and users that run the old name keep working.
# Licensed under the Apache License 2.0 (see LICENSE).
function(hh_host_name target name old)
    set_target_properties(${target} PROPERTIES OUTPUT_NAME "${name}")
    if (WIN32)
        add_custom_command(TARGET ${target} POST_BUILD
            COMMAND ${CMAKE_COMMAND} -E copy_if_different "$<TARGET_FILE:${target}>" "$<TARGET_FILE_DIR:${target}>/${old}${CMAKE_EXECUTABLE_SUFFIX}")
    else ()
        add_custom_command(TARGET ${target} POST_BUILD
            COMMAND ${CMAKE_COMMAND} -E create_symlink "${name}" "${old}"
            WORKING_DIRECTORY "$<TARGET_FILE_DIR:${target}>")
    endif ()
endfunction()
