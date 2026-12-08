# headless-hermes-jsi-node-api — agent notes

The engine-agnostic out-of-app host for Node-API (`.node`) and JSI modules: it loads a
native module on the headless Hermes engine and runs its Node-API lifecycle, headlessly —
no React Native, no simulator, no Metro. It is the "Node.js of React Native native
modules": a CLI + C++ host you can run in CI or on a desktop.

## What ships
- `hermes-jsi-host` — a JSI host for native libraries (console, timers, async worker, a
  `post_task` thread-safe path).
- `hermes-napi-host` — a standalone Node-API host: `require()` for `.js`/`.json`/`.node`,
  `console`, a worker pool, `post_task`, timers and microtasks. Exit codes 0/1/2 and
  `--json` (see `common/run_report.h`).
- Prebuilt per-platform npm packages (`@qalqi/headless-hermes` + platform pkgs): the
  tools, `libhermesvm`, headers, and the Node-API conformance catalog.

## The agent channel (this repo builds it)
The npm package ships an MCP server (`mcp-server.js`), two skills (`agent/skills/`),
`init`, and a deterministic `.headless/verify.json` replay (`hermes-napi-host --verify`):
- **verify**: prove a `.node` runs on Hermes; leave a replayable manifest. No porting.
- **port**: add a Node-API skin to a JSI module (additive, core untouched), proven by
  golden-output parity between `hermes-jsi-host` and `hermes-napi-host`.
- **CI (no AI)**: `npx hermes-napi-host --verify .headless/verify.json` replays on every PR.

## Repo layout (agent-relevant)
- `npm/headless-hermes/` — the published package: `bin/`, `lib/verify.js`, `mcp-server.js`,
  `agent/` (templates), `conformance.json` (155-fn Node-API 10 catalog, version-stamped).
- `scripts/` — `conformance.sh` (per-build table), `node-api-symbols.json` (155-fn source
  of truth), `gen-conformance.py` (per-build), `gen-shipped-conformance.py` (ships the static
  catalog), `test.sh` (every demo's output must match `expected/`).
- `.github/workflows/` — `build` (Linux), `napi-asan` (ASan+Valgrind leak gates),
  `release` (archives + conformance asset + npm), `hermes-update` (weekly bump).

## Rules for agents working in this repo
- Node-API compliance is the bedrock; Hermes is the beachhead; Node/Bun/Electron are the
  portability proof. No IoT/AOT/custom-ABI targets.
- Every demo's stdout must match `expected/` — the portability check runs it on Node **and**
  the host and requires byte-identical output. Avoid the known-different paths (external
  strings, external memory) in examples; record them in the conformance table instead.
- No local Hermes builds (CI only). No `hermes-*` tag pushes. Work on a branch; keep main green.

## Docs for LLMs
`llms.txt` at the repo root is the context-sized entry point (the five MCP tools, the two
skills, the deterministic replay). Read it first.
