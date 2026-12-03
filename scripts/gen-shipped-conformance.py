#!/usr/bin/env python3
"""Generate the SHIPPED conformance catalog (npm/headless-hermes/conformance.json).

Unlike scripts/gen-conformance.py (which builds a per-build table from `nm -D` of a
finished napi-host), this emits a static, version-stamped catalog that ships inside
the npm package so the agent's napi_conformance tool works with no build step:
every Node-API 10 function (from scripts/node-api-symbols.json), the N-API version it
arrived in, the header it is declared in, and the known behaviour differences. It is
re-stamped on every run (Hermes commit + napi-host version + date).

  gen-shipped-conformance.py [--out <file>] [<node-api-conformance.json>]
With a per-build table (scripts/conformance.sh writes out/node-api-conformance.json; every release attaches one),
each row also gets `exported` (the host exports the symbol, so an addon that calls it loads) and `exercised_by` (the
demos that call it in CI), and the header counts them. Without one those fields are left out, never guessed.
"""
import argparse, json, os, sys, datetime

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Same authoritative behaviour-differences as scripts/gen-conformance.py.
KNOWN = {
    "napi_create_external_string_latin1": "Always copies the string; `copied` is set to true (exported under the node_api_ alias).",
    "napi_create_external_string_utf16": "Always copies the string; `copied` is set to true (exported under the node_api_ alias).",
    "napi_adjust_external_memory": "Keeps a counter only; it does not change when Hermes collects garbage.",
}

def hermes_commit():
    p = os.path.join(root, "HERMES_COMMIT")
    try:
        return open(p).read().strip().replace(" ", "")
    except Exception:
        return ""

def npm_version():
    p = os.path.join(root, "npm", "headless-hermes", "package.json")
    try:
        return json.load(open(p))["version"]
    except Exception:
        return ""

spec = json.load(open(os.path.join(root, "scripts", "node-api-symbols.json")))
ap = argparse.ArgumentParser()
ap.add_argument("table", nargs="?", help="a per-build node-api-conformance.json")
ap.add_argument("--out", default=os.path.join(root, "npm", "headless-hermes", "conformance.json"))
args = ap.parse_args()
table = None
if args.table:
    table = {r["function"]: r for r in json.load(open(args.table))["rows"]}
rows = []
for f in spec["functions"]:
    name = f["name"]
    row = {
        "function": name,
        "since": f.get("since"),
        "header": f.get("header", ""),
        "note": KNOWN.get(name, ""),
    }
    if table is not None:
        row["exported"] = bool(table.get(name, {}).get("exported"))
        row["exercised_by"] = table.get(name, {}).get("exercised_by", [])
    rows.append(row)

data = {
    "napi_version": spec["napi_version"],
    "source": spec["source"],
    "hermes_commit": hermes_commit(),
    "napi_host_version": npm_version(),
    "functions": len(rows),
    "known_differences": sorted(KNOWN.keys()),
    **({"exported": sum(r["exported"] for r in rows), "exercised": sum(bool(r["exercised_by"]) for r in rows)}
       if table is not None else {}),
    "generated": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "rows": rows,
}

out = args.out
with open(out, "w") as fh:
    json.dump(data, fh, indent=1)
    fh.write("\n")
print(f"wrote {out} ({len(rows)} functions, {len(KNOWN)} known differences)", file=sys.stderr)
