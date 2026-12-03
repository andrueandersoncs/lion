# Full-Repo Lion Specification Extraction: Generating TypeScript Across All Packages

**Question:** *Should Lion generate all TypeScript files across all packages from declarative Lion specifications (`specs/` → `bun run extract`), would this structurally solve handwritten TypeScript barrel/registry merge conflicts and AST policy scanners, and what architecture best fits Lion's goals and constraints?*

**Lion baseline:** `@lionlang/core@0.25.0` / `@lionlang/cli@0.24.0` at commit `956fbe64` (154 Lion specs: 49 `verified-kernel`, 105 `compiled-module`, 225 kernel-checked theorems; 152 of 162 non-test files generated in `@lionlang/core`, 2 of 229 across the 9 outer packages).

**Sources:** Five verbatim external primary sources (`se-cakeml-home`, `se-compcert-overview`, `se-rocq-extraction`, `se-vite-features`, `se-tanstack-file-routing`) across five independent publishers (`CakeML`, `CompCert`, `Rocq Prover`, `Vite`, `TanStack`), plus an empirical TypeScript-AST monorepo audit across all 10 packages (`research/probes/full-repo-spec-extraction/run.mjs` → `research/sources/lion-host-se-2026-12-03.txt`) and a kernel-verified formal Lion probe (`research/probes/se-bounds-and-bootstrap.json` → `research/sources/lion-probes-se-2026-12-03.txt`).

---

## Executive Verdict

**Yes — generating pure TypeScript modules and deterministic TypeScript barrels from Lion specifications across all packages structurally solves the handwritten TS registry/barrel conflict class (and replaces bespoke TypeScript AST policy scanners), provided Lion retains an explicit, ratcheted thin host boundary for React JSX and raw I/O/framework adapters rather than stuffing unchecked JSX/FFI strings into JSON specs.**

Specifically, Lion's live research model (`research/steps/96-se-frame.json` to `98-se-sources.json`) derives:

1. **Why runtime directory auto-discovery is not enough:** Only **2 of 10** Lion workspace packages (`history`, `metrics` = **20%**) run directly under Bun; **8 of 10** packages (`agent`, `cli`, `core`, `examples`, `repl`, `site-runtime`, `typesafe-ai`, `ui` = **80%**) are statically bundled (`tsdown`, `vite`, `bun build`). As Vite's documentation confirms, dynamic `import(variable)` / `import.meta.glob` cannot take arbitrary runtime expressions — meaning top-level-await directory auto-discovery (as used in `packages/metrics/src/policy/extensions.ts`) cannot solve the registry/barrel problem for 80% of the monorepo.
2. **Why declarative barrel synthesis + multi-package extraction solves the whole class:** Extending `bun run extract` so Lion specs declare registry/barrel membership and emit static ESM TypeScript barrels (matching TanStack Router's checked-in `routeTree.gen.ts` precedent) works across **all 10 packages** (100% bundler-compatible), eliminates handwritten conflicts across the **30** outer-package registry/array files via `merge=lion-generated`, and removes any need for a fragile custom TypeScript AST 3-way merge driver.
3. **Why "100% generated `.ts`/`.tsx`" is an anti-goal (proved via kernel-verified bounds and Rocq/CompCert/CakeML precedents):** Across all **391** non-test `.ts`/`.tsx` files in the monorepo, **154 (39.39%)** are already spec-generated (`152 / 162 = 93.83%` in `@lionlang/core`, only `2 / 229 = 0.87%` across the 9 outer packages).
   - Extracting the **38** zero-I/O pure outer-package modules lifts monorepo coverage to **`192 / 391` (`49.1%`)** and outer-package coverage 20× (`0.87% → 17.47%`) with zero host-FFI compromises (`proof/valid? = true`).
   - Even if every non-JSX outer module is extracted (`compiled-module` + `verified-kernel`), the clean non-JSX ceiling is **`319 / 391` (`81.59%`)**, leaving an irreducible **`72 / 391` (`18.41%`)** floor consisting of **61** React `.tsx` UI files (`@lionlang/repl`), `routeTree.gen.ts` (1), `@lionlang/core`'s Effect/service host boundary (9), and the Stage-0 compiler seed `extract-ts-core.ts` (1).
   - As Rocq Prover's Extraction Manual warns (`Extract Constant` ML code *"is currently not checked at all by extraction, even for syntax errors"*), wrapping JSX and raw host I/O inside opaque `runtimeOnly` JSON string blobs adds complexity and degrades IDE diagnostics with zero formal verification gain. Lion's model therefore automatically defers **`wrap-all-jsx-and-ffi-in-json-specs`** and **`generic-ts-ast-barrel-merge-driver`** under Goal #2 (`defer (high complexity)`).

---

## Live Monorepo Inventory (`956fbe64`)

| Package | Bundled? | Total non-test | Spec-generated | Pure zero-I/O extractable | Host I/O / Framework | TS-AST Tooling | UI `.tsx` | External Gen |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `@lionlang/core` | Yes (`tsdown`) | 162 | 152 (93.83%) | 1 | 9 | 0 | 0 | 0 |
| `@lionlang/metrics` | No (Bun) | 89 | 1 | 14 | 62 | 12 (7 policy) | 0 | 0 |
| `@lionlang/repl` | Yes (`vite`) | 74 | 0 | 7 | 5 | 0 | 61 | 1 (`routeTree.gen.ts`) |
| `@lionlang/ui` | Yes (`tsdown`) | 17 | 1 | 9 | 7 | 0 | 0 | 0 |
| `@lionlang/site-runtime` | Yes (`bun build`) | 14 | 0 | 6 | 8 | 0 | 0 | 0 |
| `@lionlang/cli` | Yes (`tsdown`) | 13 | 0 | 1 | 12 | 0 | 0 | 0 |
| `@lionlang/history` | No (Bun) | 13 | 0 | 1 | 11 | 1 | 0 | 0 |
| `@lionlang/examples` | Yes (`bun build`) | 5 | 0 | 0 | 5 | 0 | 0 | 0 |
| `@lionlang/agent` | Yes (`bun build`) | 3 | 0 | 0 | 3 | 0 | 0 | 0 |
| `@lionlang/typesafe-ai` | Yes (`tsdown`) | 1 | 0 | 0 | 1 | 0 | 0 | 0 |
| **Total (10 packages)** | **8 / 10 (80%)** | **391** | **154 (39.39%)** | **39 (38 outer)** | **123** | **13** | **61** | **1** |

### Five Confirmed Toolchain Gaps (`lion-host-se-2026-12-03`)
1. `extractBatchRecursesSubdirs: false` — `listSpecFiles` in `packages/metrics/src/extract-batch.ts` reads only flat `specs/*.lion.json`, not `specs/<pkg>/**/*.lion.json`.
2. `extractCoreSupportsDeclarativeBarrelSynthesis: false` — `LionModuleSpec` has no declarative barrel/registry synthesis construct.
3. `biomeHasManualNonCoreSpecExclusions: true` — every non-core extracted target (`lion-compiler.ts`, `vdom-kernel.ts`) must be hand-excluded in `biome.jsonc`.
4. `gitattributesMarksSpecGeneratedTs: false` — `.gitattributes` does not mark spec-generated `.ts` targets as `merge=lion-generated`, so parallel spec edits can still produce raw git conflicts on generated `.ts` targets.
5. `policyHasOuterPackageHostBoundaryRatchet: false` — no Lion policy invariant classifies or ratchets outer-package host boundaries.

---

## Formal Proof Obligations (All 3 Closed, 0 Open)

| Obligation | Status | Kernel-Verified Verdict (`lion-probes-se-2026-12-03`) |
|---|---|---|
| `se-ob-coverage-bounds` | **bounded** | `proof/valid? = true`: pure-only outer wave lifts monorepo coverage from `39.39%` (`154/391`) to **`49.1%`** (`192/391`; outer `0.87% → 17.47%`); non-JSX ceiling is **`81.59%`** (`319/391`); irreducible JSX + Stage-0 + core-host floor is **`18.41%`** (`72/391`). |
| `se-ob-bootstrap-acyclicity` | **proved** | `graph/cycles` proves **`0` cycles** under staged bootstrap (`core` → `stage0-extract-ts-core` → `lion-compiler` → `extract-ts` → outer specs) vs **`1` cycle** if `extract-ts` imports an extracted `metrics` target that itself requires `extract-ts`. |
| `se-ob-bundler-scope` | **proved** | **`8 / 10` (`80%`)** workspace packages are statically bundled (`tsdown`/`vite`/`bun build`), limiting runtime dynamic `import()` auto-discovery to at most **`2 / 10` (`20%`)** of packages. |

---

## Candidates Weighed, Verdicts, and Staged Roadmap

All 8 candidates were judged by Lion's shared frame (`unjudged = []`, `unexamined_adoption = []`):

| Stage | Candidate | Verdict | Global Rank (Gains / Pubs) | Precedent | Builds On |
|---|---|---|---|---|---|
| **Stage 1** | **`declarative-barrel-synthesis`** | **Worth adopting** | Rank 14 (3 gains, 1 pub) | TanStack Router | — |
| **Stage 1** | **`per-package-host-boundary-ratchet`** | **Worth adopting** | Rank 23 (2 gains, 3 pubs) | CompCert | — |
| **Stage 1** | **`recursive-multi-package-spec-discovery`** | **Worth adopting** | Rank 27 (2 gains, 2 pubs) | TanStack Router | — |
| **Stage 2** | **`outer-package-pure-kernel-extraction`** | **Worth adopting in part** | Staged (2 gains, 2 pubs) | CakeML | `recursive-multi-package-spec-discovery`, `per-package-host-boundary-ratchet` |
| **Stage 2** | **`spec-native-policy-queries`** | **Worth adopting in part** | Staged (1 gain, 1 pub) | — | `recursive-multi-package-spec-discovery` |
| **Existing** | **`runtime-directory-auto-discovery`** | **Lion does this already** | — | — | — (`inherent_limit`: Bun-only 20%) |
| **Deferred (Goal #2)** | **`wrap-all-jsx-and-ffi-in-json-specs`** | **Defer (high complexity)** | `passed_over` | — | Alternative: verified-kernel pure extraction + ratcheted thin TS/JSX host boundary |
| **Deferred (Goal #2)** | **`generic-ts-ast-barrel-merge-driver`** | **Defer (high complexity)** | `passed_over` | — | Alternative: `declarative-barrel-synthesis` + `merge=lion-generated` |

---

## Concrete Caveats, Tradeoffs, and Required Gates (Goal #8)

Every recommended adoption carries explicit caveats and concrete Lion-impact gates (`unexamined_adoption = 0`):

| Candidate | Caveat (`concern_meta`) | Concrete Lion Impact & Required Gate (`needs_gate`) |
|---|---|---|
| `declarative-barrel-synthesis` | `gateable_tradeoff` (`always_on`): Compiler & bootstrap complexity in `specs/lion-compiler.lion.json` + `extract-ts-core.ts` | Keep Stage-0 `extract-ts-core.ts` outside spec self-dependency (`0` cycles via `graph/cycles`), enforce `Stage 1 === Stage 2 === Stage 0` via `bun run extract --bootstrap`, and keep all outer specs strictly outside `@lionlang/core` (zero `@lionlang/core` spec bloat or runtime impact). |
| `declarative-barrel-synthesis`, `recursive-multi-package-spec-discovery`, `outer-package-pure-kernel-extraction`, `spec-native-policy-queries` | `gateable_tradeoff` (`always_on`): Extraction latency & paired `.lion.json`/`.ts` git diff footprint as spec count grows past 154 | Keep incremental `bun run extract --changed` in `.husky/pre-commit`, auto-manage `merge=lion-generated` in `.gitattributes` and Biome exclusions from a single generated manifest (`policy/generated-artifacts.json`), and never break lazy `Prolly` / `LsmSpine` / `assuming` / `why` / `proof/*` / `excise` / `CALM` invariants in `@lionlang/core`. |
| `per-package-host-boundary-ratchet` | `gateable_tradeoff` (`always_on`): Bootstrap stratification discipline | Enforce strict acyclic stratification (`core` → `stage0-extract-ts-core` → `lion-compiler` → `extract-ts` → outer packages) in `policy/invariants/`. |
| `outer-package-pure-kernel-extraction` | `gateable_tradeoff` (`always_on`): Host FFI boundary hazards (numeric precision, strict evaluation, untrusted inputs — per Rocq Prover) | Extract pure zero-I/O modules as `verified-kernel` with `kernel-differential.test.ts` parity tests, validate untrusted external inputs at thin Effect/Node/JSX host boundaries, and preserve `@lionlang/core` exact arithmetic and composability. |
| `runtime-directory-auto-discovery` | `inherent_limit` (`always_on`): Dynamic `import(pathToFileURL(...))` fails static bundler analysis (Vite/tsdown/bun build) | Keep strictly scoped to Bun-executed tooling plugins (`@lionlang/metrics`, `@lionlang/history`); never rely on it for the 8 bundled packages. |

---

## Assumptions Tested Against Evidence

- **Overturned (`violated`, 3 of 5):**
  1. `se-a-subdirs-supported` (witness `se-l4`): `extract-batch.ts` does **not** yet recurse into `specs/<pkg>/**/*.lion.json` (`extractBatchRecursesSubdirs: false`).
  2. `se-a-gitattributes-covers-specs` (witness `se-l5`): `.gitattributes` does **not** yet mark spec-generated `.ts` targets as `merge=lion-generated` (`gitattributesMarksSpecGeneratedTs: false`).
  3. `se-a-runtime-autodiscovery-universal` (witnesses `se-l33`, `se-s9`): Runtime dynamic `import()` auto-discovery fails static bundling across **80% (8/10)** of Lion packages.
- **Confirmed (`confirmed`, 2 of 5):**
  1. `se-a-core-mostly-extracted`: `@lionlang/core` already generates **152 / 162 (`93.83%`)** of non-test files from Lion specs.
  2. `se-a-staged-bootstrap-acyclic`: Keeping `@lionlang/core` and Stage-0 `extract-ts-core.ts` stratified below `lion-compiler` and outer specs has **0 bootstrap cycles**.

---

## Recommended Implementation Order (Next Milestone)

1. **Stage 1A — Recursive multi-package spec discovery & generated-target plumbing (`recursive-multi-package-spec-discovery`):**
   - Recursively discover `specs/**/*.lion.json` in `extract-batch.ts` and `policy.ts`.
   - Drive `.gitattributes` (`merge=lion-generated`) and `biome.jsonc` generated exclusions from one manifest so every extracted `.ts` file across any package auto-resolves on merge and never needs manual Biome edits.
2. **Stage 1B — Declarative barrel/registry synthesis (`declarative-barrel-synthesis`):**
   - Extend `LionModuleSpec` (`extract-ts-core.ts` + `specs/lion-compiler.lion.json`, verified with `bun run extract --bootstrap`) so specs declare registry/barrel targets (or a barrel spec collects matching specs) and emit deterministic static-ESM `.ts` barrels across all 10 packages.
3. **Stage 1C — Per-package host-boundary ratchet (`per-package-host-boundary-ratchet`):**
   - Add a modular `policy/invariants/outer-host-boundary.json` ratchet classifying each package's thin host boundary (`ui-jsx`, `host-io`, `stage0-seed`) and monotonically ratcheting the 38 pure zero-I/O outer `.ts` files toward `0` as they migrate into `specs/<pkg>/*.lion.json`.
4. **Stage 2 — Pure outer-package kernel wave (`outer-package-pure-kernel-extraction`) + spec-native policy queries (`spec-native-policy-queries`):**
   - Start with high-value pure modules: `packages/ui/src/{dom,artifact,vdom,lower-ui,lower-proof,craft-rules}.ts` (9 pure files), `packages/site-runtime/src/{site-catalog,render-index,render-ui-html,llms-txt}.ts` (6 pure files), and `packages/metrics/src/{vitest-failures,reach-health,bayesian-posterior,codelet-credit,probe-ast}.ts` (14 pure files), then replace redundant TS-AST policy scanners with direct Datalog queries over `specs/**/*.lion.json`.

---

## Model Integrity & Limits

- **Quote verification:** `check-quotes.mjs` verified **2,510 / 2,510** claims across **130** steps (`0` missing quotes, `0` missing sources).
- **Epistemic checks on `se-*`:** `0` unquoted numbers, `0` disputed claims, `0` unread credited sources, `0` unread claims, `0` unsettled assumptions, `0` open obligations, `0` unexamined adoptions.
- **Single-publisher limits:** `declarative-barrel-synthesis` currently draws its external precedent from `TanStack` (1 external publisher alongside `Lion probes`); `spec-native-policy-queries` rests on `Lion probes` alone (internal architecture finding). Both are explicitly flagged in `explorer.html`'s trust view.
