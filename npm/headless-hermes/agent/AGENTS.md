# headless-hermes: agent integration

This project verifies its native modules on **headless Hermes** (Node-API on
the Hermes engine, no React Native, no simulator). A coding agent operates it
through the headless-hermes MCP server.

## Engine
- Hermes `static_h` {{HERMES_COMMIT}} · hermes-napi-host {{NAPI_HOST_VERSION}} ·
  Node-API {{NODE_API_VERSION}} · bytecode pinned in `.headless/verify.json`.

## Tools (headless-hermes MCP server)
- `hermes_run` — run JS on Hermes.
- `napi_run` — load a `.node` + test on napi-host.
- `napi_conformance` — the 155-function Node-API catalog + known differences.
- `build_info` — engine commit / the bytecode version its `hermesc` writes / N-API.
- `manifest_write` — update `.headless/verify.json`.

## The two workflows
- **verify** (`.claude/skills/headless-hermes-verify/`): prove the addon runs on Hermes; leave
  a replayable manifest. No porting.
- **port** (`.claude/skills/headless-hermes-port/`): add a Node-API skin to a JSI module,
  additive only, proven by golden-output parity between `hermes-jsi-host` and
  `hermes-napi-host`.

## CI (no AI)
`.github/workflows/headless-hermes-verify.yml` replays `.headless/verify.json`
on every PR: `npx hermes-napi-host --verify .headless/verify.json`. The agent writes
the manifest once; CI replays it forever.

Ask your agent: "verify my native module on Hermes."
