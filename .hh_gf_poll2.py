#!/usr/bin/env python3
"""Poll the CI runs on feat/gen-readme-facts until all terminal, then print per-job detail."""
import subprocess, json, time, sys

def gh(*args):
    return subprocess.run(["gh", *args], capture_output=True, text=True).stdout

def run_list():
    out = gh("run", "list", "--branch", "feat/gen-readme-facts", "--limit", "6",
             "--json", "databaseId,status,conclusion,workflowName,headSha")
    return json.loads(out or "[]")

head = subprocess.run(["git", "rev-parse", "--short", "feat/gen-readme-facts"],
                      capture_output=True, text=True).stdout.strip()
print(f"head: {head}")

all_done = False
for i in range(40):
    runs = [r for r in run_list() if r["headSha"].startswith(head)]
    statuses = {r["status"] for r in runs}
    lines = " ".join(f"{r['databaseId']} {r['workflowName']} {r['status']}/{r.get('conclusion')}" for r in runs)
    all_done = runs and all(r["status"] == "completed" for r in runs)
    if i in (0, 2, 4, 6, 8, 10) or all_done:
        print(f"poll {i}: {lines or '(none yet)'}")
    if all_done:
        break
    time.sleep(15)

for r in runs:
    rid, wf = r["databaseId"], r["workflowName"]
    print(f"\n=== {wf} {rid} -> {r.get('conclusion')} ===")
    jobs = gh("api", f"repos/qalqi/headless-hermes-jsi-node-api/actions/runs/{rid}/jobs")
    for j in json.loads(jobs or "{}").get("jobs", []):
        print(f"  {j['name']} -> {j.get('conclusion')}")
        # surface the new gen-readme-facts step line if present
    print(f"  final: {r.get('conclusion')}")
