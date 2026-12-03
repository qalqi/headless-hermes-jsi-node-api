#!/bin/sh
cd /home/x2/cloud/headless-hermes-jsi-node-api || exit 1
git config --global --add safe.directory /home/x2/cloud/headless-hermes-jsi-node-api 2>/dev/null
rm -f .hh_gf_js.sh
echo "=== .py gone from disk? ==="
ls scripts/gen-readme-facts.py 2>/dev/null && echo "STILL THERE" || echo "(removed)"
echo "=== .js present? ==="
ls -la scripts/gen-readme-facts.js
echo "=== YAML valid? ==="
python3 -c "import yaml; yaml.safe_load(open('.github/workflows/build.yml')); print('build.yml OK')"
echo "=== the CI line now uses node ==="
grep -n "gen-readme-facts" .github/workflows/build.yml
echo
echo "=== stage: delete .py, add .js, modify build.yml ==="
git add -A
git status --short
echo
echo "=== commit + push (forward) ==="
git commit -q -m "README facts generator: use Node instead of Python

scripts/gen-readme-facts.js replaces the Python version: the whole README/packaging
layer is Node (npm-pack.sh, mcp-server.js, lib/verify.js), and demo-linux already has
Node installed before this step. Stdlib only (fs, child_process), no dependencies.
demo-linux now runs 'node scripts/gen-readme-facts.js --check'."
git rev-parse --short HEAD
git push -q origin feat/gen-readme-facts 2>&1 | tail -2
echo "=== final change set vs main ==="
git diff --stat origin/main feat/gen-readme-facts
echo "=== any scratch tracked? ==="
git ls-files | grep -E "\.hh_" || echo "(none)"
