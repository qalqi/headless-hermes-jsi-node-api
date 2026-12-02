#!/usr/bin/env python3
"""Write scripts/node-api-symbols.json: every Node-API function up to a version, with the version it arrived in.

The source is `symbols.js` from the `node-api-headers` npm package (maintained by the Node-API team, one list per
Node-API version). It is read as text, never run. To regenerate (pinned version):

  npm pack node-api-headers@1.9.0 && tar xzf node-api-headers-1.9.0.tgz
  python3 scripts/node-api-symbols.py package/symbols.js --package-version 1.9.0 > scripts/node-api-symbols.json
"""
import argparse, json, re, sys

ap = argparse.ArgumentParser()
ap.add_argument("symbols_js")
ap.add_argument("--package-version", required=True)
ap.add_argument("--max-version", type=int, default=10)
args = ap.parse_args()

text = open(args.symbols_js, encoding="utf-8").read()
functions = {}
# Each block: const vN = { js_native_api_symbols: [ ...vM..., 'name', ... ], node_api_symbols: [ ... ] }
for m in re.finditer(r"const v(\d+) = \{(.*?)\n\}", text, re.S):
    version = int(m.group(1))
    if version > args.max_version:
        continue
    for part in re.finditer(r"(js_native_api|node_api)_symbols:\s*\[(.*?)\]", m.group(2), re.S):
        for name in re.findall(r"'([A-Za-z0-9_]+)'", part.group(2)):
            functions.setdefault(name, {"name": name, "since": version, "header": f"{part.group(1)}.h"})

if not functions:
    sys.exit("no symbols found: has symbols.js changed shape?")
rows = sorted(functions.values(), key=lambda r: r["name"])
json.dump(
    {
        "napi_version": args.max_version,
        "source": f"node-api-headers@{args.package_version} symbols.js",
        "count": len(rows),
        "functions": rows,
    },
    sys.stdout,
    indent=1,
)
sys.stdout.write("\n")
