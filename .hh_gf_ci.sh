#!/bin/sh
cd /home/x2/cloud/headless-hermes-jsi-node-api || exit 1
git config --global --add safe.directory /home/x2/cloud/headless-hermes-jsi-node-api 2>/dev/null
echo "=== PR #19 current CI state (before the port commit) ==="
for r in $(gh run list --branch feat/gen-readme-facts --limit 4 --json databaseId,workflowName,status,conclusion 2>/dev/null | python3 -c 'import sys,json; [print(r["databaseId"]) for r in json.load(sys.stdin)]' 2>/dev/null); do
  echo "-- run $r --"
  gh run view "$r" --json workflowName,status,conclusion,headSha --jq '"\(.workflowName) \(.status)/\(.conclusion // "pending") \(.headSha)"' 2>/dev/null
done
echo
echo "=== prebuilt hermes for local verify still present? ==="
ls -la /tmp/hhghf/package/bin/hermes 2>/dev/null || echo "gone - will refetch"
echo
echo "=== node available ==="
/home/x2/.nvm/versions/node/v22.20.0/bin/node --version 2>/dev/null || echo "nvm node missing"
