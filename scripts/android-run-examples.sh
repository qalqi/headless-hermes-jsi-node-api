#!/system/bin/sh
# Run on the phone (adb shell): every example, its output compared with examples/expected/.
#   adb push android-arm64-hermes-<commit12> /data/local/tmp/hh
#   adb shell sh /data/local/tmp/hh/run-examples.sh
cd "$(dirname "$0")" || exit 2
export LD_LIBRARY_PATH="$PWD/lib"
chmod 755 bin/* 2>/dev/null
failed=0
check() {  # check <expected> <command...>
  name="$1"; shift
  "$@" > "examples/$name.out" 2>/dev/null
  if diff "examples/expected/$name.txt" "examples/$name.out" > /dev/null; then
    echo "ok    $name"
  else
    echo "FAIL  $name"; diff "examples/expected/$name.txt" "examples/$name.out"; failed=1
  fi
}
e=examples
check napi-hello            bin/napi-host $e/hello.js $e/hello.node
check napi-async            bin/napi-host $e/async.js $e/async_addon.node
check napi-async-stress     bin/napi-host $e/async-stress.js $e/async_addon.node
check napi-lifecycle        bin/napi-host $e/lifecycle.js $e/lifecycle.node
check napi-liveness         bin/napi-host $e/liveness.js $e/lifecycle.node
check napi-finalizer        bin/napi-host $e/finalizer.js $e/lifecycle.node
check napi-lifecycle-stress bin/napi-host $e/stress-lifecycle.js $e/lifecycle.node
check jsi-run               bin/hermes-jsi-run $e/jsi-run.js $e/libjsirunworker.so
exit $failed
