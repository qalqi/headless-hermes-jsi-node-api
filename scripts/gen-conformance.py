#!/usr/bin/env python3
"""Generate the Node-API 10 conformance table (JSON + Markdown).

Reads:
  scripts/napi10-functions.json   – canonical function list (committed)
  nm -D build/napi-host/napi-host – exported symbols from the CI build

Writes:
  out/  node-api-conformance.json  – machine-readable release asset
  out/  node-api-conformance.md    – human-readable release asset

Symbol matching:
  Hermes exports most Node-API entry points under the `napi_` prefix, but a few
  (the external-string functions) are exported under `node_api_`. A function is
  counted as implemented if EITHER `napi_<name>` OR the Hermes alias
  `node_api_<rest>` is present in the export list.

Usage (CI):
  nm -D build/napi-host/napi-host > out/exports.txt
  python3 scripts/gen-conformance.py \
      --exports out/exports.txt \
      --napi-host-version 0.2.1 \
      --hermes-commit "$(cat HERMES_COMMIT)" \
      --out out/
"""
import argparse, json, sys, os

# Known-partial entries. Authoritative: even if a symbol IS exported, these are
# recorded as "partial" with the reason (from the brief's COMPATIBILITY notes).
KNOWN_PARTIALS = {
    "napi_create_external_string_latin1":
        "Always copies; no zero-copy external-string backing on this Hermes build.",
    "napi_create_external_string_utf16":
        "Always copies; no zero-copy external-string backing on this build.",
    "napi_adjust_external_memory":
        "Counter only; does not trigger a Hermes GC. A real adjustment needs a host-side hook (item 5).",
}

# Functions that are part of Node-API 10 but only exported under the node_api_
# alias in Hermes (external-string). They are NOT in the napi_ header list, so
# they are enumerated here explicitly and added to the table.
ALIAS_ONLY = [
    "napi_create_external_string_latin1",
    "napi_create_external_string_utf16",
]

# Test-exercise map: function name -> (demo name(s) in test.sh, description)
EXERCISE_MAP = {
    "napi_create_external_arraybuffer":  ("napi-lifecycle", "lifecycle.js: ext(8) -> ArrayBuffer.byteLength"),
    "napi_create_threadsafe_function":    ("napi-async,napi-lifecycle", "async demo + lifecycle stress (8 threads x 256 calls)"),
    "napi_call_threadsafe_function":      ("napi-async,napi-lifecycle", "emitBlocked + stress-lifecycle"),
    "napi_release_threadsafe_function":   ("napi-async,napi-lifecycle", "worker thread releases after final tick"),
    "napi_ref_threadsafe_function":       ("napi-liveness", "liveness.js: createLoop refs the event loop"),
    "napi_unref_threadsafe_function":     ("napi-liveness", "liveness.js: unrefLoop lets the process exit"),
    "napi_acquire_threadsafe_function":   ("napi-lifecycle", "exported by the host; no dedicated demo yet"),
    "napi_add_finalizer":                 ("napi-lifecycle", "lifecycle.js: attachFinalizer({}) -> finalizedCount()"),
    "napi_add_env_cleanup_hook":          ("napi-lifecycle", "lifecycle.js: hook() -> 'cleanup hook ran' at teardown"),
    "napi_remove_env_cleanup_hook":       (None, "Not exercised by a demo yet."),
    "napi_create_async_work":             ("napi-async", "async demo: asyncAdd resolves a promise via the worker pool"),
    "napi_queue_async_work":              ("napi-async", "async demo: asyncAdd queues on the host event loop"),
    "napi_cancel_async_work":             (None, "Not exercised by a demo yet."),
    "napi_delete_async_work":            ("napi-async", "async demo: asyncAdd_complete calls napi_delete_async_work"),
    "napi_create_promise":               ("napi-async", "async demo: asyncAdd resolves a napi_promise"),
    "napi_resolve_deferred":             ("napi-async", "async demo: asyncAdd_complete resolves the promise"),
    "napi_reject_deferred":             (None, "Not exercised by a demo yet."),
    "napi_create_external":              (None, "Not exercised by a demo yet."),
}


def parse_exports(path):
    """Read an `nm -D` export; return every exported napi_*/node_api_* symbol."""
    syms = set()
    with open(path) as f:
        for line in f:
            for tok in line.split():
                if tok.startswith("napi_") or tok.startswith("node_api_"):
                    syms.add(tok)
                    break
    return syms


def implemented(name, exported):
    """True if the `napi_` symbol OR the Hermes `node_api_` alias is exported."""
    if name in exported:
        return True
    return name.replace("napi_", "node_api_", 1) in exported


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--exports", required=True)
    ap.add_argument("--napi-host-version", default="0.2.0")
    ap.add_argument("--hermes-commit", default="unknown")
    ap.add_argument("--out", default="out")
    args = ap.parse_args()

    with open("scripts/napi10-functions.json") as f:
        spec = json.load(f)
    funcs = list(spec["functions"])
    for a in ALIAS_ONLY:
        if a not in funcs:
            funcs.append(a)
    funcs.sort()

    exported = parse_exports(args.exports)

    rows = []
    for name in funcs:
        if implemented(name, exported):
            if name in KNOWN_PARTIALS:
                status, note = "partial", KNOWN_PARTIALS[name]
            else:
                status, note = "yes", ""
        else:
            status, note = "no", "Symbol not exported by the host binary."
        ex = EXERCISE_MAP.get(name)
        rows.append({
            "function": name,
            "status": status,
            "note": note,
            "exercised_by": ex[0] if ex else None,
            "exercise_desc": ex[1] if ex else None,
        })

    counts = {"yes": 0, "partial": 0, "no": 0}
    for r in rows:
        counts[r["status"]] += 1

    table = {
        "title": "headless-hermes Node-API 10 conformance table",
        "napi_host_version": args.napi_host_version,
        "hermes_commit": args.hermes_commit,
        "napi_version": spec["napi_version"],
        "source": spec["source"],
        "total_functions": len(funcs),
        "counts": counts,
        "rows": rows,
    }

    os.makedirs(args.out, exist_ok=True)
    with open(os.path.join(args.out, "node-api-conformance.json"), "w") as f:
        json.dump(table, f, indent=2)
        f.write("\n")

    md = []
    md.append("# Node-API 10 Conformance - headless-hermes")
    md.append("")
    md.append("| | |")
    md.append("|---|---|")
    md.append(f"| napi-host version | `{args.napi_host_version}` |")
    md.append(f"| Hermes commit | `{args.hermes_commit}` |")
    md.append(f"| Node-API version | {spec['napi_version']} |")
    md.append(f"| Source | {spec['source']} |")
    md.append(f"| Total functions | {len(funcs)} |")
    md.append(f"| yes / partial / no | {counts['yes']} / {counts['partial']} / {counts['no']} |")
    md.append("")
    md.append("| Function | Status | Note | Exercised by |")
    md.append("|---|---|---|---|")
    for r in rows:
        ex = r["exercised_by"] if r["exercised_by"] else "-"
        md.append(f"| `{r['function']}` | {r['status']} | {r['note']} | {ex} |")
    md.append("")

    with open(os.path.join(args.out, "node-api-conformance.md"), "w") as f:
        f.write("\n".join(md) + "\n")

    print(f"Wrote {args.out}/node-api-conformance.json and .md "
          f"({len(funcs)} functions: {counts['yes']} yes, "
          f"{counts['partial']} partial, {counts['no']} no)", file=sys.stderr)


if __name__ == "__main__":
    main()
