#!/usr/bin/env python3
"""Extract the full Node-API 10 function list from Node's C headers.
Produces scripts/napi10-functions.json — the source of truth for the
conformance table. CI reads this file + `nm` of the built host to emit
the JSON + Markdown release asset.

Run once locally (or in a dev environment with node-gyp headers) to
refresh the function list; it is then committed and used in CI.
"""
import json, re, os, sys

NODE_INC = os.path.expanduser("~/.cache/node-gyp/20.18.0/include/node")
HEADER_FILES = [
    os.path.join(NODE_INC, "node_api.h"),
    os.path.join(NODE_INC, "js_native_api.h"),
]

# A function declaration is any line whose collapsed form matches:
#   ... napi_something (
# where the token is preceded by a type keyword (napi_status, int32_t,
# napi_ref, napi_value, void, bool) or NAPI_EXTERN/NAPI_CDECL.
# Types (structs, typedefs, enums) do NOT have `(` after the name.

def extract_from_text(src: str) -> set:
    """Find every `napi_<name> (` token that is a function call/decl."""
    # Remove comments so we don't match examples
    src = re.sub(r'/\*.*?\*/', '', src, flags=re.DOTALL)
    src = re.sub(r'//.*', '', src)
    # Collapse whitespace
    collapsed = re.sub(r'\s+', ' ', src)
    # Match: a type token, then napi_name, then '('
    # Type keywords that precede a function declaration
    type_re = r'(?:napi_status|int32_t|napi_ref|napi_value|void|bool|napi_threadsafe_function|napi_async_cleanup_hook_handle|napi_node_version|napi_module)'
    pat = re.compile(rf'{type_re}\s*(napi_[a-z_0-9]+)\s*\(')
    found = set()
    for m in pat.finditer(collapsed):
        found.add(m.group(1))
    # Also: NAPI_EXTERN directly before the name (some decls put NAPI_EXTERN on the same line)
    pat2 = re.compile(r'NAPI_EXTERN\s*(?:napi_status|int32_t|napi_ref|napi_value|void|bool)?\s*(?:NAPI_CDECL\s+)?(napi_[a-z_0-9]+)\s*\(')
    for m in pat2.finditer(collapsed):
        found.add(m.group(1))
    return found

all_funcs = set()
for h in HEADER_FILES:
    if not os.path.exists(h):
        print(f"WARNING: {h} not found", file=sys.stderr)
        continue
    with open(h) as f:
        all_funcs |= extract_from_text(f.read())

# Remove obvious type/typedef names that leaked in
TYPE_BLACKLIST = {
    "napi_env", "napi_value", "napi_ref", "napi_status", "napi_module",
    "napi_deferred", "napi_handle_scope", "napi_callback", "napi_callback_info",
    "napi_threadsafe_function", "napi_async_work", "napi_cleanup_hook",
    "napi_finalize", "napi_valuetype", "napi_typedarray_type",
    "napi_type_tag", "napi_node_version", "napi_extended_error_info",
    "napi_property_descriptor", "napi_async_execute_callback",
    "napi_async_complete_callback", "napi_async_cleanup_hook",
    "napi_async_cleanup_hook_handle", "napi_threadsafe_function_call_js",
    "napi_threadsafe_function_call_mode", "napi_threadsafe_function_release_mode",
    "napi_callbacks", "napi_key_collection_mode", "napi_key_conversion",
    "napi_key_filter", "napi_escapable_handle_scope", "napi_callback_scope",
    "napi_register_module_v", "napi_register_wasm_v",
    "napi_async_context", "napi_addon_register_func",
    "napi_threadsafe_function_call_js",
}

# Known Node-API 10 functions that may not match the pattern (add explicitly)
KNOWN = {
    "napi_create_bigint_int64", "napi_create_bigint_uint64", "napi_create_bigint_words",
    "napi_get_value_bigint_int64", "napi_get_value_bigint_uint64", "napi_get_value_bigint_words",
    "napi_create_external_buffer", "napi_get_buffer_info", "napi_is_buffer",
    "napi_create_date", "napi_get_date_value", "napi_is_date",
    "napi_create_dataview", "napi_get_dataview_info", "napi_is_dataview",
    "napi_create_detached_arraybuffer",
    "napi_get_all_property_names",
    "napi_check_object_type_tag",
}

funcs = sorted((all_funcs | KNOWN) - TYPE_BLACKLIST)
print(f"Found {len(funcs)} Node-API 10 functions", file=sys.stderr)

out = "scripts/napi10-functions.json"
with open(out, "w") as f:
    json.dump({
        "napi_version": 10,
        "source": "node_api.h + js_native_api.h (Node 20.18.0 headers)",
        "count": len(funcs),
        "functions": funcs,
    }, f, indent=2)
    f.write("\n")
print(f"Wrote {out} ({len(funcs)} functions)", file=sys.stderr)
