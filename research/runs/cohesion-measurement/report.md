# Measuring Redundancy, Consistency, and Cohesion Across Lion (Literal and Conceptual)

**Verdict:** Adopt **five gated Stage-1 mechanisms** in `@lionlang/metrics` (zero `@lionlang/core` runtime bloat) — a `verified-kernel` exact-rational quality scoring specification (`specs/metrics/quality-metrics-kernel.lion.json`), a Lion-native Datalog + `graph/*` + `proof/*` 6-cell quality suite (`bun run quality`), functional-LCOM4 + Tarjan SCC cycle + Newman-Girvan package modularity $Q$, deterministic alpha-normalized Type-1/Type-2 AST clone detection across specs and TypeScript, and deterministic symbolic conceptual cohesion — while **deferring** core-embedded floating-point LSI embeddings (`defer (high complexity)`) and naive OOP LCOM4 gating (`defer (breaks composability)`).

Every claim below is derived in Lion's shared research model (`research/steps/106-cc-frame.json`, `107-cc-lion.json`, `108-cc-sources.json`), grounded in 6 primary software engineering sources (`cc-briand-1998`, `cc-hitz-montazeri-1995`, `cc-newman-girvan-2004`, `cc-roy-cordy-2007`, `cc-marcus-2008`, `cc-parnas-1972`) and 2 executable Lion probes (`research/probes/cohesion/run.mjs` and `research/probes/cc-quality-proof.json`), with **0 unquoted figures**, **0 unread claims**, **0 open proof obligations** (`4 / 4` closed), **0 probe contradictions**, and **0 unexamined adoptions**.

---

## Executive Summary & Ranked Adoption Table

| Candidate | Verdict | Global Rank | Stage | Gains / Pubs | Package Placement | Key Caveats & Required Gates |
|---|---|---:|---:|---:|---|---|
| **Lion Datalog 6-cell quality suite & formal proof (`lion-datalog-quality-suite`)** | **Worth adopting** | **8** | 1 | 2 / 1 | `@lionlang/metrics` (`quality.ts`, `quality-model.json`) | *Gateable tradeoff:* full-repo AST/spec/graph/proof scan adds CLI runtime. **Gate:** dedicated opt-in `bun run quality` command with zero `@lionlang/core` runtime overhead. |
| **Functional-LCOM4 + SCC cycles + Newman-Girvan $Q$ (`functional-cohesion-lcom4`)** | **Worth adopting** | **16** | 1 | 1 / 3 | `@lionlang/metrics` | *Gateable tradeoff:* co-consumption edges could mask a god-module imported wholesale by one large caller. **Gate:** pair with file-conceptual-purity (inverse topics per file) and Newman-Girvan modularity $Q$. |
| **Deterministic symbolic conceptual cohesion (`symbolic-conceptual-cohesion`)** | **Worth adopting** | **16** | 1 | 1 / 3 | `@lionlang/metrics` | *Inherent limit:* topic-to-file locality depends on maintaining `message-rules.json` coverage and accurate topic labels. |
| **Verified quality-metrics kernel (`verified-quality-metrics-kernel`)** | **Worth adopting** | **20** | 1 | 1 / 2 | `specs/metrics/quality-metrics-kernel.lion.json` | *Gateable tradeoff:* maintaining grounded universal theorems alongside formulas. **Gate:** keep kernel compact and zero-I/O so `bun run extract --changed` verifies all theorems in < 1 s. |
| **Alpha-normalized AST clone detection (`ast-alpha-clone-detection`)** | **Worth adopting** | **20** | 1 | 1 / 2 | `@lionlang/metrics` | *Gateable tradeoff:* threshold sensitivity and Type-3 near-miss limits. **Gate:** enforce minimum AST node thresholds (`>= 8` spec nodes, `>= 18` TS nodes) in `@lionlang/metrics` only. |
| **Core-embedded LSI/SVD conceptual cohesion (`unstructured-lsi-embedding-cohesion`)** | **Defer (high complexity)** | — | — | — | Rejected for `@lionlang/core` | *Complexity cost:* adds nondeterministic floating-point SVD/ML machinery incompatible with exact rationals and Goal #2. **Alternative:** deterministic symbolic conceptual cohesion over `message-rules.json`, `specs/`, and `docs-model/`. |
| **Naive OOP LCOM4 gate (`naive-oop-lcom4-gate`)** | **Defer (breaks composability)** | — | — | — | Rejected | *Composability break:* falsely scores `94` pure functional `@lionlang/core` specs (including `specs/graph-kernel.lion.json`) at `0.0` because stateless kernels share consumers/theorems rather than mutable class fields. **Alternative:** functional-LCOM4 via `graph/components`. |

---

## Empirical Baseline Audit of Lion (`10` Packages, `252` Specs, `415` Non-Test TS Files)

Running `node research/probes/cohesion/run.mjs` across the entire monorepo uncovered concrete, previously unmeasured issues in every cell of `{Literal, Conceptual} x {Redundancy, Consistency, Cohesion}`:

1. **Literal Redundancy:**
   - **`17` cross-spec alpha-normalized AST clone groups** across `252` `specs/**/*.lion.json` files (`3,699` spec functions), including identical `ui` helpers duplicated across 4 REPL specs (`38` nodes x 4), `str` across 3 UI specs (`46` nodes x 3), `keyOf` (`64` nodes x 2), `parseScalarsetArgs`/`scalarsetSpec` (`52` nodes across `specs/fit.lion.json` and `specs/terms.lion.json`), `parseIntBig`/`toWholeBigInt` (`43` nodes across `specs/certificate.lion.json` and `specs/pdr.lion.json`), and `escapeHtml`/`esc` (`37` nodes).
   - **`36` handwritten TypeScript AST clone groups** across `2,433` non-trivial functions in `163` handwritten non-test files, including `walkTestFiles` (`100` nodes x 2 in policy collectors), `formatSnapshot` (`98` nodes duplicated between `@lionlang/cli` and `@lionlang/history`), `discoverPolicyExtensionFiles`/`listPolicyPluginFiles` (`80` nodes), and `unwrapExpr`/`unwrapExpression` (`36` nodes x 3).
   - **`15` duplicate exported spec function names** across distinct specs (e.g., `tokenizeText` in both `specs/fts.lion.json` and `specs/search-index.lion.json`).
2. **Conceptual Redundancy:**
   - `message-rules.json` records **`544` readings stating `220` rules across `27` topics**, with **`71` rules kept in multiple wordings** and **`1` singular/plural topic split** (`proof` vs `proofs`).
3. **Literal Consistency:**
   - `bun run policy` enforces `25` modular Lion invariants (`12,989` facts, `0` violations); `60.72%` (`252 / 415`) of non-test TS files are spec-extracted (`92.68%` in `@lionlang/core`).
4. **Conceptual Consistency:**
   - Interop grid achieves `2,268 / 2,270` (`99.91%`, `2` documented exceptions, `0` undocumented).
   - **`6` stale dead readings** (`gone`) in `message-rules.json` whose source strings no longer exist.
   - **Stdlib predicate `?` naming asymmetry:** `string/includes` lacks `?` while `array/includes?` and `schema/includes?` use `?`, alongside `7` boolean-returning functions without `?` (`number/greaterThan`, `number/lessThan`, `string/endsWith`, `string/greaterThan`, `string/includes`, `string/lessThan`, `string/startsWith`).
5. **Literal Cohesion:**
   - **`1` giant 40-file circular runtime import SCC** inside `@lionlang/core` (`evaluation/*`, `logic/*`, `modules/value.ts`), while all 9 outer packages have **`0` import cycles**.
   - **Package modularity:** Newman-Girvan $Q = 0.4121$ (`> 0.3` strong modular separation), internal edge ratio `83.22%` (`1,216` undirected runtime import edges).
   - **Why Naive OOP LCOM4 fails on functional specs:** Raw OOP LCOM4 flags **`94` `@lionlang/core` specs** as disconnected (`specs/graph-kernel.lion.json` scores `0.0` with `7` components for `7` functions). Adding co-consumption (shared callers) and co-verification (shared spec theorems) edges via Lion's `graph/components` restores `specs/graph-kernel.lion.json` to **`1` connected component (`cohesion = 1`)**.
6. **Conceptual Cohesion:**
   - **Topic scattering:** `calls` is scattered across `36` core files, `data` across `20`, `proof` across `14`, `solver` across `12`, `library` across `12`.
   - **File topic mixing:** `packages/core/src/errors/evaluation.ts` mixes `11` message topics, `logic/model.ts` mixes `9`, `logic/database.ts` and `special-forms/logic.ts` mix `8` each.

---

## Proof Obligations, Tested Assumptions, and Epistemic Limits

### Formal Proof Obligations (`4 / 4` Closed, `0` Open)
1. **`cc-ob-six-cell-gaps` (`proved`):** Quantified concrete gaps across all 10 packages and 252 specs (`17` cross-spec clones, `36` handwritten clones, `1` 40-file core import SCC, `9` stdlib naming findings).
2. **`cc-ob-functional-vs-oop-lcom4` (`proved`):** Proved naive OOP LCOM4 flags `94` core specs while functional-LCOM4 via `graph/components` collapses `graph-kernel` to `1` component (`cohesion = 1`).
3. **`cc-ob-kernel-soundness` (`proved`):** Proved all `8` universal quality-kernel theorems (3 boundedness, 3 strict monotonicity, clone-addition sensitivity, and 12-variable Pareto health) with `proof/valid? = true`.
4. **`cc-ob-adoption-safety` (`proved`):** Zero unexamined adoptions; `unstructured-lsi-embedding-cohesion` deferred for high complexity and `naive-oop-lcom4-gate` deferred for breaking composability.

### Assumptions Overturned vs Confirmed
- **Overturned (`3`):** `cc-a-core-import-acyclic` (`cc-l6`: 1 giant 40-file core SCC), `cc-a-specs-zero-clones` (`cc-l4`: 17 cross-spec clone groups), `cc-a-stdlib-predicate-uniform` (`cc-l8`: 9 stdlib naming findings).
- **Confirmed (`1`):** `cc-a-kernel-theorems-provable` (`cc-l30`: all 8 universal theorems proved with `proof/valid? = true`).

### Epistemic Limits
- Type-3 (near-miss modified) and Type-4 (syntactically distinct semantic) clones are not caught by linear-time Type-1/Type-2 alpha-normalized AST hashing; combining AST hashing with `message-rules.json` multi-wording and export-name collision catches key semantic overlaps without exponential equivalence search.
- `lion-datalog-quality-suite` is a Lion-specific architecture backed by `Lion probes` as its sole publisher (its constituent techniques — LCOM4, modularity $Q$, AST clones, conceptual cohesion, and Briand axioms — are independently corroborated by 2–3 external academic publishers each).
