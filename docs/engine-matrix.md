# The engine matrix and the verification badge

One page on how the "runs on the native engines, not just on Hermes" claim is *verified* and
*linked*, instead of asserted. The manifest is generalized, not forked: the same test set runs on
every native N-API engine that can load a `.node` today, and the results feed a generated badge.

## The engines

The matrix is bounded to **native N-API engines that run a `.node` today** — no wasm, no ESP32, no
new runtimes:

| Engine | How the orchestrator runs it | Notes |
|---|---|---|
| `hermes` | the installed/prebuilt `napi-host` (`lib/verify.js` `runTest`, unchanged) | the beachhead; a Hermes-only manifest is a byte-identical special case |
| `node` | `node --require <engines/preload.js> <script>` | the Node.js reference |
| `bun` | `bun --preload <engines/preload.js> <script>` | the "gate": run first, record any N-API gap, never overclaim |
| `electron` | `ELECTRON_RUN_AS_NODE=1 electron --require <engines/preload.js> <script>` | **main process only**; renderer / `contextIsolation` are out of scope |

`engines/preload.js` is the shipped cross-engine shim: it gives a script what `napi-host` gives it —
`print()` and a global per `.node` in `HH_ADDONS`. The demos are written to prefer the global and fall
back to a relative `require`, so the *same file* runs on every engine.

## The manifest is generalized, not forked

`.headless/verify.json` keeps its current shape for legacy consumers, and adds an optional
`engines` declaration that selects which engines a test runs on:

```jsonc
{
  "engine": { "hermesCommit": "64d47e223980", "bytecode": 100 },  // the Hermes pin (unchanged)
  "defaultEngines": ["hermes", "node", "bun", "electron"],        // top-level default (optional)
  "tests": [
    // per-test `engines` wins over the default:
    { "engines": ["hermes", "node", "bun"], "script": "test/parity.js",
      "addon": "build/Release/mylib.node", "expected": "test/golden/parity.txt" }
  ]
}
```

- **A test lists the engines it runs on** (`"engines": [...]`), or inherits the manifest's
  `defaultEngines`.
- **A manifest with no `engines` at all is the legacy Hermes-only form** — `napi-host --verify` keeps
  working byte-for-byte, and the orchestrator treats it as `["hermes"]`. Backward compatibility is
  the default, not a migration.
- The `engine.hermesCommit` pin is unchanged and only binds the `hermes` row.

The single runner stays `napi-host --verify` for Hermes. The **thin orchestrator** is
`headless-hermes verify`:

```sh
npx @qalqi/headless-hermes verify .headless/verify.json            # every engine the manifest declares
npx @qalqi/headless-hermes verify .headless/verify.json \
  --engine hermes,node,bun --json                                   # a subset, machine-readable
npx @qalqi/headless-hermes verify .headless/verify.json --badge    # also write the badge under .headless/badge/
```

## Tri-state, driven by the conformance catalog

Each `(engine, test)` row is one of:

- **pass** — the engine's stdout matches the golden (or the exit code, when no golden).
- **known-difference** — the output differs *and* matches a documented Node-API behavioral difference
  in `engines/known-differences.json`. This is the honest third state: a legit engine gap is recorded,
  not waved through. The per-build conformance table uses the same tri-state.
- **fail** — everything else. A fail red-lights the row and the workflow.

An engine that **could not run** (binary absent) is **pending** and is disclosed in the badge, never
counted as verified. This is what keeps a Bun N-API immaturity from blocking the claim: the gap
becomes a `known-difference` (with a repro in the catalog), or the engine ships as pending — the badge
only goes green for engines that actually ran.

## The CI matrix

[`.github/workflows/engine-matrix.yml`](../.github/workflows/engine-matrix.yml) runs one job per row —
`hermes`, `node-22`, `node-24`, `bun`, `electron` — building the same three `.node` files once
(`scripts/engine-matrix-build.sh`) and loading them, unmodified, by each engine. Each row uploads its
per-engine matrix JSON; an `aggregate` job merges them into `out/engine-matrix.json`, recomputes the
badge, regenerates the README's engine-matrix facts from it, and fails if any engine genuinely failed
(a known-difference is not a failure).

## The generated badge

The badge is generated from the actual matrix — **never hand-written** (same discipline as the
README-facts blocks). `headless-hermes verify --badge` writes `.headless/badge/`:

- `badge.json` — a self-contained shields.io endpoint object (`label`, `message`, `color`),
- `badge.svg` — an inline SVG,
- `badge.md` — the markdown snippet,
- `matrix.json` — the full matrix the badge was computed from.

A green badge means **no engine failed and none is merely pending**. Engines that passed with
documented known-differences are listed, with those differences disclosed. A failing engine makes the
badge red and says so. The README's `<!-- facts:badge -->` and `<!-- facts:engines -->` blocks are
regenerated from the same matrix by `scripts/gen-readme-facts.js` (`--engines out/engine-matrix.json`),
and `--check` keeps them in sync in CI.

## Honesty guards

- **Known-difference, not a silent pass.** The Bun `napi_create_external_arraybuffer` case
  (`SharedArrayBuffer` where Node gives `ArrayBuffer`) is exactly this: it is in
  `engines/known-differences.json` with a repro, and the matrix reports it as a known-difference.
- **Pending is disclosed.** An engine that didn't run is never claimed as verified.
- **Electron is main-process.** Renderer isolation is out of scope and is said so, not papered over.
- **The badge is a generated artifact.** It is committed as a build fact, regenerated each run, and
  gated by `--check` — the same way the platforms / conformance / sanitizers facts already are.
