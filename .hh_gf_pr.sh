#!/bin/sh
cd /home/x2/cloud/headless-hermes-jsi-node-api || exit 1
git config --global --add safe.directory /home/x2/cloud/headless-hermes-jsi-node-api 2>/dev/null
git add -A
git commit -q -m "README: generate the facts from the build instead of typing them

scripts/gen-readme-facts.py rewrites the <!-- facts:NAME --> blocks of README.md and
npm/headless-hermes/README.md from build artifacts and repo sources:
  - platforms: the platforms release.yml's matrix actually builds (Linux x64, Linux arm64,
    macOS arm64; no Windows)
  - hermes: the pinned commit (HERMES_COMMIT) and the HBC bytecode version the engine's
    hermes --version reports
  - conformance: exported / exercised out of N Node-API functions, from
    out/node-api-conformance.json (falling back to the shipped catalog)
  - sanitizers: exactly which C addon examples and stress variants the napi-asan
    workflow runs under ASan/Valgrind
  - rn-node-api: the react-native-node-api results + known issues, from
    out/rn-node-api/run/rn-node-api-compat.json (a pending note until that lands)

demo-linux runs it with --check after the conformance step, so CI fails if a README
drifts from the build. No hand-typed number the script can read."
git rev-parse --short HEAD
echo "=== push + open PR ==="
git push -q -u origin feat/gen-readme-facts 2>&1 | tail -2
gh pr create --base main --head feat/gen-readme-facts \
  --title "README: generate the facts from the build (gen-readme-facts.py)" \
  --body "$(cat <<'EOF'
Generates the README's facts instead of typing them, and makes CI fail when they drift.

**New:** `scripts/gen-readme-facts.py` rewrites the `<!-- facts:NAME -->` blocks in `README.md`
and `npm/headless-hermes/README.md` from build artifacts and repo sources:
- **platforms** — from `.github/workflows/release.yml`'s matrix (Linux x64, Linux arm64, macOS arm64; no Windows)
- **hermes** — the pinned commit from `HERMES_COMMIT` + the HBC bytecode version from `hermes --version` (100 today)
- **conformance** — exported / exercised out of 155 from `out/node-api-conformance.json`
- **sanitizers** — the exact C addon examples + stress variants the `napi-asan` workflow runs under ASan/Valgrind
- **rn-node-api** — the `react-native-node-api` results + known issues from `out/rn-node-api/run/rn-node-api-compat.json`; renders a pending note until that source lands

No hand-typed number the script can read.

**CI:** `demo-linux` runs `python3 scripts/gen-readme-facts.py --hermes-bin "$HERMES_BUILD_DIR/bin/hermes" --check`
right after the conformance step. A `--check` run reads the build's own `hermes` and `out/node-api-conformance.json`
and fails if any README block has drifted from the build.

**Notes:**
- The `rn-node-api` block reads `out/rn-node-api/run/rn-node-api-compat.json` once PR #17 adds that step to `demo-linux`;
  until then the script renders the deterministic pending note, so `--check` passes either way.
- The bytecode fact comes from running `hermes --version`, not from a local Hermes build (CI uses the build's binary;
  locally a prebuilt `hermes` is used to test).
EOF
)"
