---
name: headless-hermes-port
description: Add a Node-API entry point to an existing JSI module without touching its core, and prove parity by running the same test on hermes-jsi-host and napi-host. Use when asked to port a JSI module to Node-API. Additive only; never publishes.
---

# Skill: port a JSI module to Node-API (additive)

Goal: add a Node-API entry point to an existing JSI module **without touching the
core logic**, then prove parity by running the same test on both shipped hosts.
This is the "parallel ABI first, switch later" strategy: keep the JSI install
function, add an N-API skin over the same C++ core, and let the human switch.

## The one rule
**Never modify the core.** The JSI binding layer (`install(jsi::Runtime&)`,
host functions, `jsi::HostObject` getters/setters) is the only code you may
change. All business logic, data structures and algorithms stay byte-for-byte.
You add a new N-API translation unit (e.g. `napi_binding.cpp`) that re-exposes
the same functions. If a Rust core, skip the table and use `#[napi]` via
napi-rs instead.

## JSI → Node-API mapping (the systematic core of the port)
| JSI | Node-API |
|---|---|
| `jsi::Function::createFromHostFunction` | `napi_create_function` + `napi_get_cb_info` |
| `jsi::Value::isNumber` / `getNumber` (and `isString`, `isBool`, …) | `napi_typeof` + `napi_get_value_double` (…`_string_utf8`, `_bool`) |
| `jsi::Value::getString(runtime)` | `napi_get_value_string_utf8` |
| `jsi::ArrayBuffer` | `napi_create_arraybuffer` / `napi_create_external_arraybuffer` |
| `jsi::HostObject` subclass | `napi_wrap` / `napi_unwrap` (or `napi_define_class`) |
| a promise resolved from `std::thread` | `napi_create_threadsafe_function` + `napi_create_promise` |
| async work on a pool | `napi_create_async_work` + `napi_queue_async_work` |
| `jsi::Value::getObject(runtime)` | `napi_typeof` is `napi_object`, then use the `napi_value` (`napi_coerce_to_object` to convert) |
| a `jsi::Value` kept across calls | `napi_create_reference` / `napi_get_reference_value` |
| throw `jsi::JSError` | `napi_throw_error` |

The mapping is systematic — that is why an agent can do this reliably. When a JSI
call has no row above, stop and ask: do not invent the N-API equivalent.

## Steps
1. **Find the seam.** Grep for `install(jsi::Runtime`, `HostObject`,
   `createFromHostFunction`. List the exported functions and which are pure core
   vs. binding. Confirm with the human which functions to port.
2. **Check the target.** Call `build_info` (N-API version, Hermes commit). Call
   `napi_conformance` and confirm every function you will use is `exported`
   (and not in `known_differences`, or note the behaviour gap). `exercised_by`
   lists the CI demos that call it; an empty list means it loads but nothing
   here tests its behaviour, so your parity test is the evidence.
3. **Write the N-API skin.** New file only. Each JSI function gets a
   `napi_callback` that decodes args with `napi_get_cb_info`, calls the same
   core function, and encodes the result. Build against the shipped headers and
   library: `includeDir()` / `libDir()` from the `headless-hermes` index, via
   CMake or node-gyp.
4. **Prove parity (the move nobody else can make).** Run the **same JS test
   file** against both shipped hosts and diff the outputs:
   - JSI path: `hermes-jsi-host` with the JSI addon.
   - N-API path: `hermes-napi-host` (via the MCP `napi_run` tool) with the new `.node`.
   Golden-output parity — identical stdout on both ABIs — is what makes an
   agent-generated port trustworthy enough to merge.
5. **Write the manifest** covering both ABIs, and the CI workflow.
6. **Open a PR.** The human reviews. This skill never auto-publishes.

## Guards
- C/C++/napi-rs only. No Windows. No cloud.
- Additive only: the new N-API file must not `#include`-mutate the JSI core.
- Parity diff is mandatory before the PR.

## Report shape
```
Seam: <n> JSI functions, <m> ported
Conformance: all N functions exported; known-differences used: <list>
Parity: hermes-jsi-host vs hermes-napi-host on <test> → IDENTICAL / <diff>
Artifact: napi_binding.cpp (new), test/golden/<...>, .headless/verify.json
```
