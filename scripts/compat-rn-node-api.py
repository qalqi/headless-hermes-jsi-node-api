#!/usr/bin/env python3
"""Run react-native-node-api's addon test suite on napi-host and on Node, and compare.

react-native-node-api (callstackincubator) tests its in-app Node-API host with a list of nodejs/node-addon-examples and
four tests of its own (packages/node-addon-examples), built for iOS and Android and run in a React Native test app.
This builds the same sources for the machine it runs on, runs each on napi-host and on Node with the same .node file,
and writes a table: built, ran on Node, ran on napi-host, same output.

  compat-rn-node-api.py --napi-host <bin> --napi-include <dir with node_api.h> --node-addon-api <dir with napi.h>
                        --examples <node-addon-examples checkout> --rn-tests <react-native-node-api checkout>
                        --out <dir>
The sources are fetched at pinned commits by scripts/compat-rn-node-api.sh.
"""
import argparse, ast, json, os, re, shutil, subprocess, sys

# The examples react-native-node-api runs (packages/node-addon-examples/scripts/copy-examples.mts, ALLOW_LIST), and
# the ones it leaves out with its reason, which run here too: a headless host has process.argv and the like.
EXAMPLES = [
    "1-getting-started/1_hello_world/napi",
    "1-getting-started/1_hello_world/node-addon-api",
    "1-getting-started/1_hello_world/node-addon-api-addon-class",
    "1-getting-started/2_function_arguments/napi",
    "1-getting-started/2_function_arguments/node-addon-api",
    "1-getting-started/3_callbacks/napi",
    "1-getting-started/3_callbacks/node-addon-api",
    "1-getting-started/4_object_factory/napi",
    "1-getting-started/4_object_factory/node-addon-api",
    "1-getting-started/5_function_factory/napi",
    "1-getting-started/5_function_factory/node-addon-api",
    "1-getting-started/6_object_wrap/napi",
    "1-getting-started/6_object_wrap/node-addon-api",
    "1-getting-started/7_factory_wrap/napi",
    "1-getting-started/7_factory_wrap/node-addon-api",
    "2-js-to-native-conversion/8_passing_wrapped/napi",
    "2-js-to-native-conversion/8_passing_wrapped/node-addon-api",
    "5-async-work/async_work_promise/napi",
    "5-async-work/async_work_thread_safe_function/napi",
]
# In react-native-node-api's list (the rest are extra here).
RN_LIST = set(EXAMPLES[:11] + [EXAMPLES[11], EXAMPLES[13], EXAMPLES[15], EXAMPLES[18]])
RN_TESTS = ["async", "buffers", "module-register", "threadsafe-function"]

# Known issues, tri-state with pass and fail: each has a category, the Hermes commit it was seen on, a repro and when to
# re-test. A known issue does not fail the run; a new difference does, and so does a known issue that stops happening
# (status "resolved": take it out of this list, so the list stays true). Categories:
#   needs-libuv                 the source includes uv.h; a host without libuv cannot build it
#   host-semantic-difference    the test asserts one host's behaviour, and each host is right by its own contract
#   upstream-bug                Hermes' Node-API, isolated by a repro with no napi-host code in it
KNOWN = {
    "1-getting-started/7_factory_wrap/node-addon-api": {
        "id": "needs-libuv-7-factory-wrap", "category": "needs-libuv",
        "note": "includes libuv's uv.h; react-native-node-api leaves it out of its list too"},
    "2-js-to-native-conversion/8_passing_wrapped/node-addon-api": {
        "id": "needs-libuv-8-passing-wrapped", "category": "needs-libuv",
        "note": "includes libuv's uv.h; react-native-node-api leaves it out of its list too"},
    "react-native-node-api/buffers": {
        "id": "buffer-tostring", "category": "host-semantic-difference",
        "note": "the test decodes a buffer by splitting toString() on commas, which is %TypedArray%.prototype.toString: "
                "right where a Node-API buffer is a plain Uint8Array (React Native's host, napi-host). Node's Buffer "
                "subclass overrides toString() to decode UTF-8, so the test fails on Node. Both hosts follow their "
                "contract; the outputs per host are in the json (node_stdout, napi_host_stdout)"},
    "react-native-node-api/threadsafe-function": {
        "id": "tsfn-teardown-hang", "category": "upstream-bug",
        "note": "testRefUnref unrefs the function, which (as on Node) lets the loop end while the producer thread is "
                "blocked on a full queue. Node then crashes (SIGSEGV) in its own teardown. Hermes' env teardown "
                "(hermes_napi_cleanup_tsfns) calls the finalizer, which joins the producer, without first closing the "
                "function and waking the blocked call, so the run hangs. Reproduced with Hermes alone and no event loop; Node "
                "closes the function first (the blocked call returns napi_closing and the join returns)",
        "repro": "repro/tsfn-teardown", "upstreamIssue": "https://github.com/meta/hermes/issues/2364",
        "workaround": "the same test without testRefUnref (next row) matches Node", "retestOn": "pin-bump",
        "timeoutSeconds": 30},
}
# Variants: a test with one part left out, to run the rest of it. (name, test, text removed from addon.js)
VARIANTS = [("react-native-node-api/threadsafe-function, without testRefUnref", "threadsafe-function",
             "    .then(() => testRefUnref())\n")]

ASSERT_SHIM = r"""
// A small assert for hosts without Node's built-in one (napi-host). Node uses its own.
'use strict';
function fail(message, actual, expected, op) {
  const e = new Error(message || `${JSON.stringify(actual)} ${op} ${JSON.stringify(expected)}`);
  e.name = 'AssertionError'; e.actual = actual; e.expected = expected; throw e;
}
function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => deepEqual(a[k], b[k]));
}
const assert = (v, m) => { if (!v) fail(m, v, true, '=='); };
assert.ok = assert;
assert.equal = (a, b, m) => { if (a != b) fail(m, a, b, '=='); };
assert.strictEqual = (a, b, m) => { if (!Object.is(a, b)) fail(m, a, b, '==='); };
assert.notStrictEqual = (a, b, m) => { if (Object.is(a, b)) fail(m, a, b, '!=='); };
assert.deepEqual = assert.deepStrictEqual = (a, b, m) => { if (!deepEqual(a, b)) fail(m, a, b, 'deepStrictEqual'); };
assert.throws = (f, expected, m) => {
  try { f(); } catch (e) {
    if (expected instanceof RegExp && !expected.test(String(e && e.message))) fail(m, e, expected, 'throws');
    if (typeof expected === 'function' && expected.prototype !== undefined && !(e instanceof expected)) fail(m, e, expected, 'throws');
    return;
  }
  fail(m || 'Missing expected exception', undefined, expected, 'throws');
};
assert.match = (s, re, m) => { if (!re.test(s)) fail(m, s, re, 'match'); };
assert.fail = (m) => fail(m || 'Failed');
module.exports = assert;
module.exports.strict = assert;
"""

# react-native-node-api's own tests export a function (run by mocha in its app); this calls it and reports.
TEST_RUNNER = r"""
const test = require('./addon.js');
Promise.resolve()
  .then(() => test())
  .then(() => console.log('passed'), (e) => { console.log('failed:', e && e.message); process.exitCode = 1; });
"""


def gyp_target(path):
    text = re.sub(r"#.*", "", open(path).read())
    return ast.literal_eval(text)["targets"][0]


def cmake_target(path):
    """The one add_library(... SHARED <sources>) of a CMakeLists.txt, built as cmake-rn does: build/RelWithDebInfo/
    <OUTPUT_NAME>.node (module-register has no binding.gyp)."""
    text = open(path).read()
    m = re.search(r"add_library\(\s*(\S+)\s+SHARED\s+([^)]*)\)", text)
    name = re.search(r"OUTPUT_NAME\s+(\S+)", text)
    return {"target_name": name.group(1) if name else m.group(1), "sources": m.group(2).split(),
            "out_dir": os.path.join("build", "RelWithDebInfo")}


def build(src_dir, work, inc, naa):
    """Compiles the first target of binding.gyp to <work>/build/Release/<target>.node. Returns (ok, log)."""
    gyp = os.path.join(src_dir, "binding.gyp")
    t = gyp_target(gyp) if os.path.exists(gyp) else cmake_target(os.path.join(src_dir, "CMakeLists.txt"))
    sources = [os.path.join(work, s) for s in t["sources"] if not s.endswith(".h")]
    cpp = any(s.endswith((".cc", ".cpp")) for s in sources)
    defines = [f"-D{d}" for d in t.get("defines", [])]
    out = os.path.join(work, t.get("out_dir", os.path.join("build", "Release")), f"{t['target_name']}.node")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    flags = ["-shared", "-fPIC", "-O1", f"-I{inc}", f"-I{work}", f"-I{naa}", *defines]
    if cpp:
        cmd = ["c++", "-std=c++17", "-fexceptions", *flags, *sources, "-o", out]
    else:
        # Some examples pass finalizers written for the older napi_finalize signature (napi_env, not
        # node_api_basic_env). GCC 14 made that mismatch an error; it stays the warning it was before, as when the
        # examples were written. It doesn't change the code.
        cmd = ["cc", "-Wno-error=incompatible-pointer-types", *flags, *sources, "-o", out]
    r = subprocess.run(cmd, capture_output=True, text=True)
    open(os.path.join(work, "build.log"), "w").write(" ".join(cmd) + "\n" + (r.stderr or ""))
    return r.returncode == 0, r.stderr or "", t["target_name"]


def shims(work, target):
    nm = os.path.join(work, "node_modules")
    os.makedirs(os.path.join(nm, "bindings"), exist_ok=True)
    os.makedirs(os.path.join(nm, "assert"), exist_ok=True)
    # bindings('<name>') loads build/Release/<name>.node from the example's folder, as the npm package does.
    with open(os.path.join(nm, "bindings", "index.js"), "w") as f:
        f.write("module.exports = (name) => require(__dirname + '/../../build/Release/' + "
                "String(name).replace(/\\.node$/, '') + '.node');\n")
    with open(os.path.join(nm, "assert", "index.js"), "w") as f:
        f.write(ASSERT_SHIM)


def run(cmd, cwd, timeout):
    try:
        r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=timeout)
        return r.returncode, r.stdout, r.stderr
    except subprocess.TimeoutExpired:
        return "timeout", "", f"timeout after {timeout} s"


def main():
    ap = argparse.ArgumentParser()
    for a in ("--napi-host", "--napi-include", "--node-addon-api", "--examples", "--rn-tests", "--out"):
        ap.add_argument(a, required=True)
    ap.add_argument("--node", default="node")
    ap.add_argument("--hermes-commit", default="", help="the Hermes commit napi-host was built from (HERMES_COMMIT)")
    ap.add_argument("--timeout", type=int, default=300, help="seconds per run (Node takes ~90 s on the slowest)")
    args = ap.parse_args()
    out = os.path.abspath(args.out)
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(out)

    rn_dir = os.path.join(args.rn_tests, "packages/node-addon-examples/tests")
    cases = [(e, os.path.join(args.examples, "src", e), "example", None) for e in EXAMPLES]
    cases += [(f"react-native-node-api/{t}", os.path.join(rn_dir, t), "rn-test", None) for t in RN_TESTS]
    cases += [(name, os.path.join(rn_dir, t), "rn-test", cut) for name, t, cut in VARIANTS]
    rows = []
    for name, src, kind, cut in cases:
        work = os.path.join(out, "work", name.replace("/", "__"))
        shutil.copytree(src, work)
        if cut:
            js = open(os.path.join(work, "addon.js")).read()
            assert js.count(cut) == 1, f"{name}: the part to leave out is not in addon.js"
            open(os.path.join(work, "addon.js"), "w").write(js.replace(cut, ""))
        if kind == "rn-test":
            shutil.copy(os.path.join(args.rn_tests, "packages/node-addon-examples/tests/RuntimeNodeApiTestsCommon.h"),
                        os.path.dirname(work))
        ok, log, target = build(src, work, args.napi_include, args.node_addon_api)
        known = KNOWN.get(name)
        row = {"name": name, "in_rn_list": kind == "rn-test" or name in RN_LIST, "built": ok,
               "known": dict(known, engineCommit=args.hermes_commit[:12] or None) if known else None}
        if not ok:
            errors = [l for l in log.splitlines() if "error:" in l] or log.strip().splitlines()[-1:]
            row.update(node=None, napi_host=None, same=None, log=errors[:2])
            rows.append(row)
            continue
        shims(work, target)
        if kind == "rn-test":
            entry = "run-test.js"
            open(os.path.join(work, entry), "w").write(TEST_RUNNER)
        else:
            entry = json.load(open(os.path.join(work, "package.json"))).get("main") or "index.js"
        # A known hang does not need the full timeout to be seen.
        limit = (row["known"] or {}).get("timeoutSeconds", args.timeout)
        n = run([args.node, entry], work, limit)
        h = run([args.napi_host, entry], work, limit)
        row.update(node=n[0], napi_host=h[0], same=(n[0], n[1]) == (h[0], h[1]))
        if row["known"] and not row["same"]:
            row.update(node_stdout=n[1][-2000:], napi_host_stdout=h[1][-2000:])
        for side, r in (("node", n), ("napi-host", h)):
            open(os.path.join(work, f"{side}.out"), "w").write(f"exit {r[0]}\n--- stdout\n{r[1]}--- stderr\n{r[2]}")
        rows.append(row)

    for r in rows:
        if r["same"]:
            r["status"] = "resolved" if r["known"] else "pass"
        else:
            r["status"] = "known-issue" if r["known"] else "fail"
    same = sum(1 for r in rows if r["same"])
    unexplained = [r for r in rows if r["status"] == "fail"]
    resolved = [r for r in rows if r["status"] == "resolved"]
    cc = subprocess.run(["cc", "--version"], capture_output=True, text=True).stdout.splitlines()[:1]
    node_v = subprocess.run([args.node, "--version"], capture_output=True, text=True).stdout.strip()
    md = ["# react-native-node-api's addon tests on napi-host", "",
          f"Built with {cc[0] if cc else 'cc'}; Node {node_v}.", "",
          f"{same} of {len(rows)} run with the same output and exit code on napi-host as on Node; "
          f"{sum(r['status'] == 'known-issue' for r in rows)} are known issues (below); {len(unexplained)} fail; "
          f"{len(resolved)} known issues no longer happen. Sources: nodejs/node-addon-examples and callstackincubator/react-native-node-api at the commits in "
          f"scripts/compat-rn-node-api.sh; \"RN list\" marks the ones react-native-node-api runs in its own app.", "",
          "| Test | RN list | Built | Node exit | napi-host exit | Status |", "|---|---|---|---|---|---|"]
    mark = lambda v: "-" if v is None else ("yes" if v is True else ("**no**" if v is False else str(v)))
    for r in rows:
        status = {"pass": "pass", "fail": "**fail**", "resolved": "**resolved**"}.get(r["status"])
        status = status or f"known: {r['known']['category']} (`{r['known']['id']}`)"
        md.append(f"| `{r['name']}` | {'yes' if r['in_rn_list'] else ''} | {mark(r['built'])} | {mark(r['node'])} | "
                  f"{mark(r['napi_host'])} | {status} |")
    notes = [r for r in rows if r["status"] == "known-issue"]
    if notes:
        md += ["", "Known issues:", ""]
        for r in notes:
            k = r["known"]
            extra = "".join(f" {label}: {k[key]}." for key, label in (("repro", "Repro"), ("upstreamIssue", "Upstream"),
                            ("workaround", "Workaround"), ("retestOn", "Re-test on")) if k.get(key))
            md.append(f"- `{k['id']}` ({k['category']}, Hermes {k['engineCommit'] or '?'}): {k['note']}.{extra}")
    if resolved:
        md += ["", "Known issues that no longer happen (take them out of KNOWN in scripts/compat-rn-node-api.py):", ""]
        md += [f"- `{r['known']['id']}` on `{r['name']}`" for r in resolved]
    if unexplained:
        md += ["", "New differences (see work/<test>/build.log, node.out and napi-host.out):", ""]
        md += [f"- `{r['name']}`" + (f": {' '.join(r['log'])}" if r.get("log") else "") for r in unexplained]
    open(os.path.join(out, "rn-node-api-compat.md"), "w").write("\n".join(md) + "\n")
    json.dump(rows, open(os.path.join(out, "rn-node-api-compat.json"), "w"), indent=1)
    print("\n".join(md))
    sys.exit(0 if not unexplained and not resolved else 1)


if __name__ == "__main__":
    main()
