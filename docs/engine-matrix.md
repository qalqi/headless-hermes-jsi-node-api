# The engine matrix and the verification badge

One page on how the "runs on the native engines, not just on Hermes" claim is *verified* and
*linked*, instead of asserted. The manifest is generalized, not forked: the same test set runs on
every native N-API engine that can load a `.node` today, and the results feed a generated badge.

## The engines

The matrix covers the engines that load a Node-API addon: natively (a `.node`), or as wasm through
emnapi. One CI row per engine and version, keyed by row name (`node-20`, `node-22`, `node-24` are three
columns):

| Engine | How the orchestrator runs it | Notes |
|---|---|---|
| `hermes` | the installed/prebuilt `hermes-napi-host` (`lib/verify.js` `runTest`, unchanged) | the beachhead; a Hermes-only manifest is a byte-identical special case |
| `node` | `node --require <engines/preload.js> <script>` | the Node.js reference; rows for Node 20, 22 and 24 |
| `bun` | `bun --preload <engines/preload.js> <script>` | the "gate": run first, record any N-API gap, never overclaim |
| `deno` | `deno run -A <engines/deno-run.cjs> <script>` | Deno 2; it has no `--require`, so the entry loads the preload |
| `electron` | `ELECTRON_RUN_AS_NODE=1 electron --require <engines/preload.js> <script>` | **main process only**; renderer / `contextIsolation` are out of scope |
| `wasm-node`, `wasm-bun`, `wasm-deno`, `wasm-electron` | the host runs `<engines/wasm-run.cjs> <script>` (Electron as `ELECTRON_RUN_AS_NODE=1`) | the same C source built to wasm32-emscripten with emnapi (`scripts/engine-matrix-build-wasm.sh`, a test's `wasmAddon`); the threaded addons (async, lifecycle) are a wasm threads build: `-pthread`, emnapi's `libemnapi-mt`, one worker per pthread; a test with no wasm build is `pending` there (`wasmPending` says why) |

The addons: three in C (hello, async, lifecycle) and one in Rust with [napi-rs](https://napi.rs/)
(`napi-addons/rust`, crates pinned by its `Cargo.lock`), the same `.node` on every native engine; the Rust one
has no wasm build yet. The addons are built at Node-API 8 (`scripts/engine-matrix-build.sh`): they use nothing newer, and one
`.node` has to load everywhere. Built at 10, Node 20.20 dies with SIGSEGV at `require` instead of refusing
the newer module, and Electron 33 (Node 20.18) hangs there and dies.

`engines/preload.js` is the shipped cross-engine shim: it gives a script what `hermes-napi-host` gives it —
`print()` and a global per `.node` in `HH_ADDONS`. The demos are written to prefer the global and fall
back to a relative `require`, so the *same file* runs on every engine.

## The manifest is generalized, not forked

`.headless/verify.json` keeps its current shape for legacy consumers, and adds an optional
`engines` declaration that selects which engines a test runs on:

```jsonc
{
  "engine": { "hermesCommit": "64d47e223980", "bytecode": 100 },  // the Hermes pin (unchanged)
  "defaultEngines": ["hermes", "node", "bun", "deno", "electron"], // top-level default (optional)
  "tests": [
    // per-test `engines` wins over the default:
    { "engines": ["hermes", "node", "bun"], "script": "test/parity.js",
      "addon": "build/Release/mylib.node", "expected": "test/golden/parity.txt" }
  ]
}
```

- **A test lists the engines it runs on** (`"engines": [...]`), or inherits the manifest's
  `defaultEngines`.
- **A manifest with no `engines` at all is the legacy Hermes-only form** — `hermes-napi-host --verify` keeps
  working byte-for-byte, and the orchestrator treats it as `["hermes"]`. Backward compatibility is
  the default, not a migration.
- The `engine.hermesCommit` pin is unchanged and only binds the `hermes` row.

The single runner stays `hermes-napi-host --verify` for Hermes. The **thin orchestrator** is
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
