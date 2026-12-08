# tsfn-teardown: Hermes' env teardown hangs on a producer blocked on a full queue

Reported upstream: [meta/hermes#2364](https://github.com/meta/hermes/issues/2364) (open). Re-test on every Hermes pin
bump: `scripts/repro-tsfn-teardown.sh` exits 1 once it no longer reproduces.

A thread-safe function with a queue of one, a producer thread that calls it in blocking mode, and a finalizer that
joins the producer: the shape of Node's and react-native-node-api's threadsafe-function tests. The env is torn down
while the producer is blocked (in `main.cpp` nothing drains the queue; in hermes-napi-host the loop ends because the
function was unref'd).

- Node closes the function first: the blocked call returns `napi_closing`, the producer releases and ends, the
  finalizer's join returns.
- Hermes (`hermes_napi_cleanup_tsfns` in `API/napi/hermes_napi_tsfn.cpp`) drains the queue and calls the finalizer
  without setting the function's closing state or waking the blocked call, so the join never returns.

`main.cpp` uses only Hermes' own API (`hermes_napi_create_env`, `hermes_napi_load_module`) and a host whose
`post_task` drops the task; no hermes-napi-host code. Built and run by `scripts/repro-tsfn-teardown.sh <build dir>`.

On Node 22.23.2:

```
$ node repro/tsfn-teardown/node.js build/repro/tsfn-teardown/tsfn_teardown.node
producer: call 0 returned napi_ok
producer: call 1 returned napi_ok
producer: call 2 returned napi_closing
finalizer: joining the producer
producer: released
finalizer: joined
```

On Hermes 64d47e22398073ca6a5ae65249ddcc65e85df3fd (killed after 10 s):

```
$ build/repro/tsfn-teardown/tsfn_teardown_repro build/repro/tsfn-teardown/tsfn_teardown.node
producer: call 0 returned napi_ok
host: destroying the runtime
finalizer: joining the producer
```
