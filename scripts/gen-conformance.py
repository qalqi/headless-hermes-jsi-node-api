#!/usr/bin/env python3
"""Generate the Node-API conformance table (JSON + Markdown) for one napi-host build.

Inputs:
  scripts/node-api-symbols.json   every Node-API 10 function and the version it arrived in (scripts/node-api-symbols.py)
  --exports FILE                  `nm -D` of napi-host: the functions the host exports to addons
  --imports FILE                  lines "<demo>\t<symbol>": what each tested demo's addon imports (`nm -D -u`),
                                  written by scripts/conformance.sh from scripts/test.sh

Columns:
  exported      the host exports the symbol, so an addon that calls it loads. It says nothing about behaviour.
  exercised by  the demos in scripts/test.sh whose addon imports it; their output matches Node's (expected/).
  note          known differences in behaviour (KNOWN below) and gaps found by the demos.

Writes <out>/node-api-conformance.json and <out>/node-api-conformance.md.
"""
import argparse, json, os, sys
from collections import defaultdict

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Behaviour that differs from Node although the symbol is exported. Add a row when a demo or a reading of Hermes'
# implementation shows it; remove it when fixed.
KNOWN = {
    "node_api_create_external_string_latin1": "Always copies the string; `copied` is set to true.",
    "node_api_create_external_string_utf16": "Always copies the string; `copied` is set to true.",
    "napi_adjust_external_memory": "Keeps a counter only; it doesn't change when Hermes collects garbage.",
}


def exported_symbols(path):
    syms = set()
    for line in open(path):
        parts = line.split()
        # nm -D: "<addr> T name" for definitions; "U name" for imports (ignored here).
        if len(parts) >= 3 and parts[-2] in ("T", "W", "i"):
            syms.add(parts[-1].split("@")[0])
    return syms


def imports_by_symbol(path):
    users = defaultdict(set)
    if path and os.path.exists(path):
        for line in open(path):
            demo, _, sym = line.strip().partition("\t")
            if sym:
                users[sym].add(demo)
    return users


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--exports", required=True)
    ap.add_argument("--imports")
    ap.add_argument("--napi-host-version", required=True)
    ap.add_argument("--hermes-commit", required=True)
    ap.add_argument("--out", default="out")
    args = ap.parse_args()

    spec = json.load(open(os.path.join(root, "scripts", "node-api-symbols.json")))
    exported = exported_symbols(args.exports)
    users = imports_by_symbol(args.imports)

    rows = []
    for f in spec["functions"]:
        name = f["name"]
        rows.append({
            "function": name,
            "since": f["since"],
            "exported": name in exported,
            "exercised_by": sorted(users.get(name, ())),
            "note": KNOWN.get(name, ""),
        })

    total = len(rows)
    n_exported = sum(r["exported"] for r in rows)
    n_exercised = sum(bool(r["exercised_by"]) for r in rows)
    table = {
        "napi_host_version": args.napi_host_version,
        "hermes_commit": args.hermes_commit,
        "napi_version": spec["napi_version"],
        "function_list": spec["source"],
        "functions": total,
        "exported": n_exported,
        "exercised": n_exercised,
        "known_differences": sorted(KNOWN),
        "rows": rows,
    }
    os.makedirs(args.out, exist_ok=True)
    with open(os.path.join(args.out, "node-api-conformance.json"), "w") as fh:
        json.dump(table, fh, indent=1)
        fh.write("\n")

    md = [
        f"# Node-API {spec['napi_version']} on napi-host {args.napi_host_version}",
        "",
        f"Hermes `static_h` [`{args.hermes_commit[:12]}`](https://github.com/facebook/hermes/commit/{args.hermes_commit}).",
        f"Function list: {spec['source']} ({total} functions).",
        "",
        f"- **Exported**: {n_exported} of {total}. The host exports the symbol, so an addon that calls it loads;"
        " this alone says nothing about behaviour.",
        f"- **Exercised**: {n_exercised} of {total}. A demo in `scripts/test.sh` imports it and its output matches"
        " Node's.",
        f"- **Known differences**: {len(KNOWN)} (in the notes).",
        "",
        "| Function | Since | Exported | Exercised by | Note |",
        "|---|---|---|---|---|",
    ]
    for r in rows:
        md.append(
            f"| `{r['function']}` | {r['since']} | {'yes' if r['exported'] else '**no**'} | "
            f"{', '.join(r['exercised_by']) or '-'} | {r['note']} |"
        )
    with open(os.path.join(args.out, "node-api-conformance.md"), "w") as fh:
        fh.write("\n".join(md) + "\n")

    missing = [r["function"] for r in rows if not r["exported"]]
    print(f"{total} functions: {n_exported} exported, {n_exercised} exercised by demos; not exported: "
          f"{', '.join(missing) or 'none'}", file=sys.stderr)


if __name__ == "__main__":
    main()
