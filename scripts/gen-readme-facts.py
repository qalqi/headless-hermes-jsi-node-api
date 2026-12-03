#!/usr/bin/env python3
"""Generate the README's facts instead of typing them.

Rewrites the marked blocks of README.md and npm/headless-hermes/README.md. A block
is the text between <!-- facts:NAME --> and <!-- /facts:NAME -->; the script owns
that text entirely. Every number the README shows comes from a build artifact or a
repo source, never from a hand edit:

  platforms      the platforms the release really builds, from .github/workflows/release.yml
  hermes         the pinned Hermes commit (HERMES_COMMIT) and the HBC bytecode version the
                 engine's `hermes --version` reports
  conformance    exported / exercised out of N Node-API functions, from
                 out/node-api-conformance.json (the table scripts/conformance.sh builds)
                 falling back to the shipped npm/headless-hermes/conformance.json
  rn-node-api    the react-native-node-api compat results and known issues, from
                 out/rn-node-api/run/rn-node-api-compat.json (present once PR #17 lands)
  sanitizers     exactly what runs under ASan/Valgrind, from .github/workflows/napi-asan.yml
                 (the C addon examples and their stress variants, not node-addon-examples)

Sources are read from the build when available; the flags below override the defaults.
No local Hermes build is required: the bytecode is read from a `hermes` binary (the
prebuilt one, or the CI build), and the conformance table is read, not rebuilt.

Usage:
  python3 scripts/gen-readme-facts.py               # rewrite the blocks
  python3 scripts/gen-readme-facts.py --check       # CI: fail if a README drifted from the build
"""
import argparse
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def read(path):
    p = os.path.join(ROOT, path)
    if not os.path.exists(p):
        return None
    with open(p, encoding="utf-8") as fh:
        return fh.read()


def release_platforms():
    """The `platform:` values in release.yml's build matrix, in order."""
    text = read(".github/workflows/release.yml") or ""
    platforms = re.findall(r"platform:\s*([A-Za-z0-9-]+)", text)
    # de-dup, keep order
    seen, out = set(), []
    for p in platforms:
        if p not in seen:
            seen.add(p)
            out.append(p)
    return out


# release.yml's `platform:` value -> (display label, npm package suffix). macos-arm64 builds
# on GitHub's macos runners but the npm package is published as darwin-arm64, so both spellings
# must map to the same package. A platform with no entry falls back to its own value.
PLATFORM = {
    "linux-x64":    ("Linux x64",   "linux-x64"),
    "linux-arm64":  ("Linux arm64",  "linux-arm64"),
    "macos-arm64":  ("macOS arm64",  "darwin-arm64"),
    "darwin-arm64": ("macOS arm64",  "darwin-arm64"),
    "macos-x64":    ("macOS x64",    "darwin-x64"),
    "darwin-x64":   ("macOS x64",    "darwin-x64"),
    "win32-x64":    ("Windows x64",  "win32-x64"),
}


def _label(p):
    return PLATFORM.get(p, (p, p))[0]


def _npm_suffix(p):
    return PLATFORM.get(p, (p, p))[1]


def _pretty_platforms(platforms):
    """linux-x64, linux-arm64, macos-arm64 -> Linux x64, Linux arm64 and macOS arm64."""
    names = [_label(p) for p in platforms]
    if not names:
        return "(none in release.yml)"
    if len(names) == 1:
        return names[0]
    if len(names) == 2:
        return f"{names[0]} and {names[1]}"
    return ", ".join(names[:-1]) + " and " + names[-1]


def hermes_facts(hermes_bin):
    commit = (read("HERMES_COMMIT") or "").strip() or "unknown"
    short = commit[:12]
    bytecode = None
    if hermes_bin:
        try:
            out = subprocess.run([hermes_bin, "--version"], capture_output=True, text=True, timeout=10)
            m = re.search(r"bytecode version:\s*(\d+)", (out.stdout or "") + (out.stderr or ""), re.I)
            if m:
                bytecode = m.group(1)
        except Exception:
            bytecode = None
    return {"commit": commit, "short": short, "bytecode": bytecode, "bin": hermes_bin}


def conformance_facts(conformance_path):
    d = None
    if conformance_path and os.path.exists(conformance_path):
        d = json.load(open(conformance_path, encoding="utf-8"))
    if d is None:
        p = os.path.join(ROOT, "npm", "headless-hermes", "conformance.json")
        if os.path.exists(p):
            d = json.load(open(p, encoding="utf-8"))
    if not d:
        return None
    total = d.get("functions") or (len(d.get("rows", [])) or len(d.get("functions", [])) or 0)
    exported = d.get("exported")
    if exported is None:  # older shape: count rows with exported=true
        exported = sum(1 for r in d.get("rows", []) if r.get("exported"))
    exercised = d.get("exercised")
    if exercised is None:
        exercised = sum(1 for r in d.get("rows", []) if r.get("exercised_by"))
    return {"total": total, "exported": exported, "exercised": exercised, "napi_version": d.get("napi_version", 10)}


def sanitizer_facts():
    """From napi-asan.yml: which C addon examples and stress variants the two gates run."""
    text = read(".github/workflows/napi-asan.yml") or ""
    # the demo .js files passed to the valgrind-check / asan-check gate scripts
    js = sorted(set(re.findall(r"napi-addons/[\w.-]+/[\w.-]+\.js", text)))
    nodes = sorted(set(re.findall(r"napi-addons/[\w.-]+/[\w.-]+\.node", text)))
    examples = sorted({re.match(r"napi-addons/([^/]+)", p).group(1) for p in js + nodes if re.match(r"napi-addons/([^/]+)", p)})
    return {"js": js, "nodes": nodes, "examples": examples}


def rn_node_api_facts(path):
    """Result + known issues from the react-native-node-api compat run (present after PR #17)."""
    if path and os.path.exists(path):
        try:
            return json.load(open(path, encoding="utf-8"))
        except Exception:
            return None
    return None


# ---------------------------------------------------------------------------
# Block renderers: each returns the block body (no markers, no trailing newline).
# ---------------------------------------------------------------------------
def block_platforms(f):
    return [f"Tested on {_pretty_platforms(f['platforms'])} (no Windows yet; pull requests welcome)."]


def block_release_platforms(f):
    """Just the platform list; the surrounding sentence in the README stays static."""
    return [_pretty_platforms(f["platforms"])]


def block_hermes(f):
    h = f["hermes"]
    bc = f"HBC bytecode version {h['bytecode']}" if h["bytecode"] else "HBC bytecode version: run `hermes --version`"
    return [
        f"Currently pinned to Hermes `static_h` [`{h['short']}`]"
        f"(https://github.com/facebook/hermes/commit/{h['commit']}): {bc}.",
    ]


def block_conformance(f):
    c = f["conformance"]
    if not c:
        return ["Node-API conformance table: not available in this build."]
    all_exported = (c["exported"] == c["total"]) and c["exported"]
    if all_exported:
        exp = f"all {c['total']} functions of Node-API {c['napi_version']}"
    else:
        exp = f"{c['exported']} of {c['total']} functions of Node-API {c['napi_version']}"
    ex = f"{c['exercised']} of them are exercised by the examples in `scripts/test.sh`"
    return [
        f"`napi-host` exports {exp}; {ex}.",
        "Each [release](https://github.com/qalqi/headless-hermes-jsi-node-api/releases) attaches "
        "`node-api-conformance.md` and `.json`: for every function, the Node-API version it arrived in, whether "
        "`napi-host` exports it, which tested examples call it, and the known differences (external strings are "
        "always copied; `napi_adjust_external_memory` only keeps a count).",
    ]


def block_sanitizers(f):
    s = f["sanitizers"]
    ex = ", ".join(f"`napi-addons/{e}`" for e in s["examples"]) or "the C addon examples"
    return [
        f"Memory-checked in CI (the `napi-asan` workflow): the C addon examples ({ex}) and their "
        "stress variants run under AddressSanitizer/LeakSanitizer and Valgrind. `napi-host` and its C "
        "addons are instrumented; the pinned Hermes is whole-archived in and uninstrumented, so a gate "
        "fails only when a leak points at this project's source (not the engine's GC heap)."
    ]


def block_rn_node_api(f):
    r = f["rn-node-api"]
    if not r:
        return [
            "The [`react-native-node-api`](https://github.com/react-native-extensions/react-native-node-api) "
            "compatibility run lands with the next release (its results and any known issues are generated into this "
            "table once it is part of the build)."
        ]
    lines = ["Running the `react-native-node-api` module against this host:", ""]
    lines.append("| Check | Status | Known issues |")
    lines.append("|---|---|---|")
    results = r.get("results") or r.get("checks") or []
    for item in results:
        name = item.get("name", item.get("check", "?"))
        status = item.get("status", item.get("result", "?"))
        issues = item.get("issues") or item.get("known_issues") or r.get("known_issues") or []
        issue_txt = "; ".join(
            f"[{i.get('title', i.get('message','issue'))}]({i['url']})" if i.get("url") else str(i.get("title", i.get("message", "")))
            for i in issues
        ) or "-"
        lines.append(f"| {name} | {status} | {issue_txt} |")
    if not results:
        lines.append("| (see `out/rn-node-api/run/rn-node-api-compat.json`) | | |")
    return lines


# ---------------------------------------------------------------------------
def compute():
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true", help="fail if a README drifted from the build")
    ap.add_argument("--hermes-bin", help="path to a `hermes` binary to read `--version` from")
    ap.add_argument("--conformance", help="path to node-api-conformance.json")
    ap.add_argument("--rn-node-api", help="path to rn-node-api-compat.json")
    ap.add_argument("--files", nargs="*", default=["README.md", "npm/headless-hermes/README.md"])
    a = ap.parse_args()

    # Source discovery: explicit flag > CI build location > shipped fallback.
    hermes_bin = a.hermes_bin
    if not hermes_bin:
        for cand in [".hermes/build/bin/hermes", "build/bin/hermes"]:
            p = os.path.join(ROOT, cand)
            if os.path.exists(p):
                hermes_bin = p
                break
    conf = a.conformance or "out/node-api-conformance.json"
    if not os.path.exists(os.path.join(ROOT, conf)):
        conf = "npm/headless-hermes/conformance.json"
    rn = a.rn_node_api or "out/rn-node-api/run/rn-node-api-compat.json"

    f = {
        "platforms": release_platforms(),
        "hermes": hermes_facts(hermes_bin),
        "conformance": conformance_facts(os.path.join(ROOT, conf)),
        "sanitizers": sanitizer_facts(),
        "rn-node-api": rn_node_api_facts(os.path.join(ROOT, rn)),
    }
    return f, a


def block_npm_platforms(f):
    """The full npm platform table, generated from release.yml's matrix."""
    lines = ["| Platform | Package (installed for you) |", "|---|---|"]
    for p_ in f["platforms"]:
        label, suffix = _label(p_), _npm_suffix(p_)
        lines.append(f"| {label} | [`@qalqi/headless-hermes-{suffix}`](https://www.npmjs.com/package/@qalqi/headless-hermes-{suffix}) |")
    lines.append("")
    lines.append("Each has `bin/` (`hermes`, `hermesc`, `hermes-jsi-run`, `napi-host`), `lib/libhermesvm` and `include/` "
                 "(JSI, Hermes, Node-API, `headless_hermes.h`).")
    lines.append("npm picks the one for your machine; you only ever install `@qalqi/headless-hermes`.")
    return lines


def block_map(f):
    return {
        "platforms": block_platforms(f),
        "release-platforms": block_release_platforms(f),
        "hermes": block_hermes(f),
        "conformance": block_conformance(f),
        "sanitizers": block_sanitizers(f),
        "npm-platforms": block_npm_platforms(f),
        "rn-node-api": block_rn_node_api(f),
    }


def replace_block(text, name, body_lines):
    open_m = f"<!-- facts:{name} -->"
    close_m = f"<!-- /facts:{name} -->"
    i = text.find(open_m)
    j = text.find(close_m)
    if i < 0 or j < 0:
        return None  # this file doesn't manage that fact
    line_open_end = text.find("\n", i) + 1          # just past the open-marker line
    line_close_start = text.rfind("\n", 0, j) + 1    # start of the close-marker line
    body = "\n".join(body_lines)
    new_text = text[:line_open_end] + body + "\n" + text[line_close_start:]
    return new_text, body, text[line_open_end:line_close_start]


def main():
    f, a = compute()
    blocks = block_map(f)
    drift = 0
    for rel in a.files:
        path = os.path.join(ROOT, rel)
        text = open(path, encoding="utf-8").read()
        managed = 0
        for name, lines in blocks.items():
            r = replace_block(text, name, lines)
            if r is None:
                continue
            new_text, expected, current = r
            managed += 1
            if a.check:
                if expected.strip() != current.strip():
                    print(f"DRIFT  {rel}  [{name}]")
                    print(f"  committed: {current.strip()[:120]!r}")
                    print(f"  build:     {expected.strip()[:120]!r}")
                    drift += 1
            else:
                text = new_text
        if not a.check:
            with open(path, "w", encoding="utf-8") as fh:
                fh.write(text)
            print(f"wrote {rel} ({managed} blocks)")
    if a.check:
        if drift:
            print(f"gen-readme-facts: {drift} block(s) drifted from the build; rerun without --check to update.")
            sys.exit(1)
        print("gen-readme-facts: all README blocks match the build.")


if __name__ == "__main__":
    main()
