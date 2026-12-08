---
name: headless-hermes-verify
description: Prove a Node-API .node addon (or a JSI module) loads and runs on Hermes with headless-hermes, and leave a .headless/verify.json manifest that CI replays with no AI. Use when asked to verify, test or check a native module on Hermes. Does no porting.
---

# Skill: verify a native module on headless-hermes

Goal: prove that a Node-API `.node` addon (or a JSI module) builds, loads, and
behaves on Hermes, and leave a deterministic `.headless/verify.json` manifest
behind so CI can replay it with no AI. This skill does **no porting**; it only
proves things work and records the result.

## Tools (from the headless-hermes MCP server)
- `build_info` — engine commit, the bytecode version its `hermesc` writes, N-API version, and `hosts`: which Hermes host per module API this platform has.
- `napi_run` — load a `.node` + run a test script on `hermes-napi-host`; returns stdout/stderr/exit.
- `napi_conformance` — the 155-function catalog + known differences.
- `manifest_write` — save/update `.headless/verify.json`.

## Steps
1. **Engine pin.** Call `build_info` and record its commit and bytecode version in
   the manifest's `engine`. For a React Native project, run
   `npx headless-hermes doctor` in it: it compares the bytecode version the app's
   `hermesc` writes with this build's and says whether precompiled `.hbc` files
   load. Report a mismatch; don't guess React Native compatibility from a commit.
   Check `hosts` for the module's API before planning runs: a `source-only` host
   (e.g. `hermes-nitro-host` on macOS) has to be built first; say so and give its `how`.
2. **Find the addon + tests.** Locate the built `.node` (search `build/`,
   `out/`, `lib/`, `prebuilds/`) and the project's test entry points
   (`test/`, `__tests__/`, `*.spec.js`, or a script the README names).
3. **Run it on Hermes.** For each test script, call `napi_run` with the addon.
   A passing run is exit code 0.
4. **Conformance.** Call `napi_conformance`. If the addon's source calls any
   function in `known_differences` (external-string latin1/utf16,
   adjust_external_memory), flag it: the symbol loads but behaves differently on
   Hermes than Node.
5. **Capture golden output.** For each passing test, save its stdout to a golden
   file (e.g. `test/golden/<name>.txt`).
6. **Write the manifest.** Call `manifest_write` with:
   ```json
   {
     "engine": { "hermesCommit": "<build_info.hermes_commit>", "bytecode": <build_info.bytecode_version> },
     "tests": [
       { "script": "test/parity.js", "addon": "build/Release/mylib.node",
         "args": [], "expected": "test/golden/parity.txt" }
     ]
   }
   ```
7. **Leave the CI workflow.** Confirm `.github/workflows/headless-hermes-verify.yml`
   exists (init creates it). It runs `npx hermes-napi-host --verify .headless/verify.json`
   on every PR — deterministic, no AI.

## Report shape
```
Engine: Hermes static_h <commit> (bytecode <n>), N-API <v>; doctor: <match / mismatch>
<name>: PASS/FAIL  (<exit code>, <n> bytes matched)
Conformance: <k> of <total> functions; known differences that this addon uses: <list>
Manifest: .headless/verify.json written (<n> tests)
```

Do **not** build, commit, or publish. Verification only.
