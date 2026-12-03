# Skill: verify a native module on headless-hermes

Goal: prove that a Node-API `.node` addon (or a JSI module) builds, loads, and
behaves on Hermes, and leave a deterministic `.headless/verify.json` manifest
behind so CI can replay it with no AI. This skill does **no porting**; it only
proves things work and records the result.

## Tools (from the headless-hermes MCP server)
- `build_info` — engine commit, bytecode, N-API version, RN line.
- `napi_run` — load a `.node` + run a test script on `napi-host`; returns stdout/stderr/exit.
- `napi_conformance` — the 155-function catalog + known differences.
- `manifest_write` — save/update `.headless/verify.json`.

## Steps
1. **Engine pin.** Call `build_info`. Read the project's `package.json` for its
   React Native version. If `build_info.rnLine` doesn't match, say so: the addon
   may need a different Hermes build. Record the commit in the manifest's
   `engine.hermesCommit`.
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
     "engine": { "hermesCommit": "<from build_info>", "rnLine": "<rnLine>" },
     "tests": [
       { "script": "test/parity.js", "addon": "build/Release/mylib.node",
         "args": [], "expected": "test/golden/parity.txt" }
     ]
   }
   ```
7. **Leave the CI workflow.** Confirm `.github/workflows/headless-hermes-verify.yml`
   exists (init creates it). It runs `npx napi-host --verify .headless/verify.json`
   on every PR — deterministic, no AI.

## Report shape
```
Engine: Hermes static_h <commit> (RN <line>), N-API <v>
<name>: PASS/FAIL  (<exit code>, <n> bytes matched)
Conformance: <k> of <total> functions; known differences that this addon uses: <list>
Manifest: .headless/verify.json written (<n> tests)
```

Do **not** build, commit, or publish. Verification only.
