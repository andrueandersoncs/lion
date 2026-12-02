# What Features and Architecture Ideas Can Lion Adopt from `everystate`?

**Run:** `everystate` (steps `86-es-frame`, `87-es-lion`, `88-es-sources`; also upgraded the shared research ontology in `01-frame.src.json` and `checks.json`)  
**Target analyzed:** [`mattzcarey/everystate`](https://github.com/mattzcarey/everystate) at commit `c4f6d607b4d45bc2e7deae64b5d0911162d201ee` (v0.4.6+, ~30.2k LOC Rust + WASM/Node launcher + agent skill)  
**Lion version probed:** `@lionlang/core` `0.25.0` / `@lionlang/cli` `0.24.0` at commit `3e40cdf`  
**Sources:** 12 verbatim primary source extracts from `everystate` (`es-readme`, `es-architecture`, `es-benchmark`, `es-conformance`, `es-skill`, `es-rfd0001`, `es-rfd0002`, `es-conform-rs`, `es-stepmemo-rs`, `es-simulate-rs`, `es-engine-diff`, `es-fuzz-specs`) + 4 executable Lion probes (`research/probes/es-*.json`, saved in `research/sources/lion-probes-es-2026-12-02.txt`) + explicit-state BFS benchmark (`research/probes/everystate/bench.mjs`, saved in `research/sources/lion-bench-es-bfs-2026-12-02.txt`).

---

## Executive Answer

`everystate` is a single-binary + WebAssembly TLA+ model checker matching Java TLC on `122/122` `tlaplus/Examples` models (`389/414` TLC `test-model`, `33/33` statecharts byte-identical) while running **1.2×–11.3× faster** than Java TLC on one worker and **3.9× faster** on actor models after its ID-native step-cache redesign (`RFD0001`/`RFD0002`).

Meanwhile, Lion `0.25.0` **already surpasses `everystate`** in foundational verification dimensions — proved by `es-baseline-strengths.json`:
- General LTL (`formula`) + `WF`/`SF` fairness + symmetry soundness guard (`proof/liveness`),
- Stuttering-invariant finite & symbolic refinement (`proof/refines`),
- Unbounded symbolic inductive invariants with `k`-induction + IC3/PDR-lite strengthening (`proof/invariant`) and symbolic bounded model checking (`proof/bmc`),
- Exact rational/integer SMT solving (`proof/prove`, `proof/bounds`, `proof/optimize`) and zero-solver **kernel-checked proof certificates** (`proof/valid?`), which neither `everystate` nor TLC emits.

Where `everystate` shines — and where our Lion probes exposed concrete gaps in `packages/core/src/logic/trace.ts` (`proof/trace`), `packages/core/src/logic/temporal.ts` (`proof/liveness`), `@lionlang/cli`, and `skills/` — is **explicit-state model-checking engineering, runtime trace conformance, large-state simulation, differential verification gates, and coding-agent ergonomics**.

### Shared Ontology Upgrade (`01-frame.src.json`)
During this run we also fixed a structural blind spot in Lion's shared research ontology (`research/steps/01-frame.src.json`): previously, `caveat` was purely decorative and ignored by `verdict`, `standing`, and `to_build`, conflating harmless mathematical boundaries with severe architectural regressions. `01-frame.src.json` now operationalizes Lion's `AGENTS.md` Goal #1 (*deep integration*) and Goal #2 (*reduce complexity*) directly:
- **`concern_meta(feature, kind, scope)`**: classifies caveats into `inherent_limit` (informational only), `gateable_tradeoff` (surfaces `needs_gate` with explicit `mitigation`), `complexity_cost`, or `composability_break`, with scope `always_on` | `opt_in_mode` | `threshold_gated`.
- **`disables(capability, by, scope)` → `breaks_composability`**: automatically derives `verdict = "defer (breaks composability)"` and excludes the candidate from `to_build` (`passed_over`).
- **`duplicates(what, by)` → `unmitigated_complexity`**: automatically derives `verdict = "defer (high complexity)"` and excludes unmitigated dual-path engine rewrites from `to_build` (`passed_over`).
- **`alternative_in_lion(candidate, pillar)`**: records existing Lion pillars (symbolic SMT/PDR, lean safety, Prolly storage) covering the same underlying problem.

Weighing **12 mechanisms** under this upgraded ontology yields **8 clean `worth adopting` candidates (all Stage 1)**, **2 automatically deferred candidates** (one for dual-path complexity, one for breaking composability), **1 already-native baseline**, and **1 rejected guarantee conflict**:

| Tier / Global Rank | Candidate | Gains | Derived Verdict | Caveat Kind / Gate |
|---|---|---:|---|---|
| **Tier 1 (Rank 4, tie)** | **`partial-trace-conformance`** — Frontier-tracking partial-observation trace conformance (`hidden` steps, strict action matching, 3-valued certainty, `nearest`/`enabled`/`hints` diagnostics) | 3 | **Worth adopting** (Stage 1) | None (fixes live bug in `proof/trace`) |
| **Tier 1 (Rank 4, tie)** | **`lean-bfs-and-onfly-liveness`** — On-the-fly invariant/deadlock/safety-temporal checking, lean safety state release + `rebuild_trace`, deterministic state-count periodic liveness | 3 | **Worth adopting** (Stage 1) | `inherent_limit` (`opt_in_mode`): full graph still needed for general LTL / DOT export |
| **Tier 1 (Rank 4, tie)** | **`model-check-views-constraints`** — Explicit-state `actionProperty` (`[][A]_v`) + `StepMemo` read memoization, `constraint`/`actionConstraint`, `view` projection, and `alias` | 3 | **Worth adopting** (Stage 1) | `inherent_limit` (`always_on`): opaque/high-cardinality predicates fall back to per-step check |
| **Tier 2 (Rank 13, tie)** | **`hash-consed-incremental-fingerprints`** — Unified epoch-tagged hash-consed value IDs (immediate scalars) + additive incremental fingerprinting replacing `valueKey` | 2 | **Worth adopting** (Stage 1) | None (clean single-path core of RFD0001/RFD0002) |
| **Tier 2 (Rank 13, tie)** | **`seeded-trace-simulation`** — Deterministic seeded random trace simulation (`splitmix64`) checking invariants, action properties, true deadlocks, & replay | 2 | **Worth adopting** (Stage 1) | `inherent_limit` (`opt_in_mode`): covers generated traces only, not an exhaustive proof |
| **Tier 2 (Rank 13, tie)** | **`differential-verifier-fuzzing`** — Differential multi-mode verifier gate (`engine-diff`) + randomized concurrent-spec fuzzer (`fuzz-specs`) + delta/replay self-checks | 2 | **Worth adopting** (Stage 1) | None |
| **Tier 2 (Rank 13, tie)** | **`formal-verification-agent-skill`** — Dedicated `skills/lion-verify` skill (promise modeling, "see it fail" mutation check, `observe`→`conform`) + `lion verify`/`conform` exit codes + DOT export | 2 | **Worth adopting** (Stage 1) | None |
| **Tier 2 (Rank 13, tie)** | **`deterministic-parallel-bfs`** — Level-synchronized multi-worker BFS with segmented level-order claiming & sequential fallback on violations/impure ops | 2 | **Worth adopting** (Stage 1) | `gateable_tradeoff` (`threshold_gated`) → **Gate:** spawn workers lazily only when frontier ≥ 4,096 states or ≥ 50 ms elapsed |
| **Deferred (Goal #2)** | **`dual-path-step-cache`** — Dual-path ID action skeleton compiler + bounded dynamic-read step cache (`RFD0002`) | — | **Defer (high complexity)** (`passed_over`) | `complexity_cost`: duplicates action evaluators, successor loops, & parallel loops; Lion has symbolic SMT/PDR + unified hash-consing |
| **Deferred (Goal #1)** | **`chunked-state-store`** — Minimal 2-method checksummed SQLite / Durable Object SQL state store | — | **Defer (breaks composability)** (`passed_over`) | `composability_break` (`opt_in_mode`): disables value-ID step cache & parallel workers (~4×–10× slower) while fingerprints stay in RAM; lean safety already achieves 5× RAM cut at 0% slowdown |
| Baseline | **`explicit-liveness-refinement-and-symbolic`** — `WF`/`SF` LTL, symmetry soundness guard, stuttering refinement, symbolic `proof/invariant`+`proof/bmc`, `proof/valid?` | — | **Lion does this already** | — |
| Rejected | **`tla-plus-syntax-frontend`** — Native `.tla`/PlusCal text parser & TLC JVM string-intern ordering | — | **Conflicts with what Lion guarantees** (`passed_over`) | Violates `"every program is valid JSON"`; JVM interning leaks process order into `CHOOSE` |

---

## What Lion Probes Proved at `3e40cdf`

### 1. Concrete Bugs & Gaps in `proof/trace` (`es-trace-partial-gap.json`)
- **Complete traces work**: `full_ok` returned `valid: true` with `proof/valid?: true`.
- **Silent action-label mismatch bug**: Passing `{"action": "Handle", "state": {"sent": 1, "inFlight": 1, "charges": 0}}` (where only `Send` matches) returned `"wrong action label accepted": true` with `"matchedActions": ["Send"]`! Because `packages/core/src/logic/trace.ts` (`matchNamedActions`) only uses `hintAction` to *reorder* the candidate list instead of enforcing it, a logged wrong action silently passes.
- **No partial-observation frontier**: Passing `{"charges": 0}` (omitting `sent` and `inFlight`) threw `"There is no key \"sent\" in {\"charges\":0}."`. Real distributed systems rarely log every variable atomically from a single global snapshot.
- **No hidden/unlogged steps**: Passing `"hidden": 2` with an intermediate `Send` omitted returned `"hidden step accepted": false`.
- **Sparse mismatch output**: On a double-charge failure (`charges: 2`), `proof/trace` returned only `["failedAt", "nextState", "proved", "reason", "state", "valid"]` — with no closest-allowed-step variable diff (`nearest`), no list of `enabled` actions, and no recovery hints (`-hidden`/`-stutter`).

### 2. Concrete Gaps in Explicit-State `proof/liveness` (`es-safety-onfly-gap.json`, `lion-bench-es-bfs-2026-12-02.txt`)
- **No on-the-fly invariant/deadlock checking**: On a 50-state counter with invariant `x < 2` (violated at depth 2, state #3!) and `maxStates: 10`, `proof/liveness` threw `"proof/liveness exceeded maxStates (10) during state-space exploration."` because `exploreReachable` completes the entire BFS before `checkSafetyInvariant` ever runs.
- **Silently ignored `actionProperty`**: On a `1 -> 0` drop with `actionProperty: (s1, s2) => s2 >= s1`, `proof/liveness` returned `"actionProperty holds despite 1->0 drop": true` (`checkedStates: 2`) — unlike `proof/invariant`, `proof/bmc`, and `proof/trace`, `proof/liveness` ignores `actionProperty`.
- **No `constraint` / `actionConstraint` or `view`**: Passing `constraint: x <= 3` on an unbounded counter or `view: s => s.x` on a `{x, tick}` state with monotonic `tick` both hit `maxStates (10)` error.
- **No lean safety mode (full graph retained & serialized)**: On a pure safety-only 3-counter check (`N=20`: `8,000` distinct states, `24,000` transitions, no liveness formula), Lion took `2,200.2 ms` (`~3,636 states/sec`) and retained + returned **all `24,000` edges** (`returnedEdges=24000`, >1.1 MB of JSON output, which initially triggered `ENOBUFS` on default `execFileSync`). By contrast, `everystate`'s `Checker::lean` releases expanded states immediately (`MCLamportMutex` `605 MB → 121 MB`, `Detlefs` `1,004 MB → 142 MB`, `14.2M` states in `732 MB`) and replays counterexamples via `rebuild_trace`.

### 3. No Seeded Random Trace Simulation (`es-simulate-gap.json`)
- On a 1,000-state 3-counter model with `maxStates: 50` and `simulate: { traces: 20, depth: 15, seed: 42 }`, `proof/liveness` ignored `simulate` and errored with `maxStates (50)`. Lion currently offers no bridge between finite exhaustive BFS (`DEFAULT_MAX_STATES = 10_000`) and unbounded symbolic SMT (`proof/invariant`/`proof/bmc`).

### 4. Confirmed Lion Baseline Strengths (`es-baseline-strengths.json`)
- General LTL (`["leads-to", "idle", "done"]`) under `wf: ["work"]` proved with `proof/valid?: true`.
- Symmetry + liveness properly rejected with TLC's soundness rule (`"proof/liveness cannot combine symmetry reduction with temporal liveness checking (symmetry is sound for safety invariants only)."`).
- Unbounded symbolic `proof/invariant` + `actionProperty` and `proof/bmc` + `actionProperty` both proved with `proof/valid?: true`.

---

## Detailed Feature & Idea Breakdown

### Adopt Now (8 Clean / Cleanly-Gated Stage-1 Candidates)

1. **`partial-trace-conformance`** (`specs/trace.lion.json`, `packages/cli`)
   - Frontier tracking of all consistent spec states across omitted variables and wildcard partial records (capped by `limit`, default `100_000`).
   - Strict `action`/`params` filtering (fixes the silent wrong-action bug in `proof/trace`), bounded `hidden: N` unlogged steps, and explicit `stutter: boolean` snapshots.
   - Three-valued certainty for invariants and `[][A]_v` action properties across ambiguous frontiers (report violation only when *every* consistent path violates; emit an ambiguity note when only some do, plus a note listing unchecked finite-trace liveness properties).
   - Rich `diagnose` output: `nearest` allowed steps scored by differing variables, `enabled` actions + observed outputs, and recovery `hints` (`hidden`, `stutter`, `constraints: false`).

2. **`lean-bfs-and-onfly-liveness`** (`specs/temporal.lion.json`, `specs/ltl.lion.json`)
   - Check each initial state as generated and check `invariant` + `deadlockFree` on the fly during BFS so shallow violations terminate immediately.
   - Release expanded state payloads and omit edge lists on safety-only checks (reconstructing counterexamples via parent-pointer replay `rebuild_trace` and emitting a compact safety certificate instead of returning >1 MB of `edges`).
   - Add on-the-fly empty-particle reachability (`Onfly`) for safety-shaped temporal formulas (`[](P => []Q)`) and deterministic geometric state-count periodic liveness checkpoints (`LNCHECK_FIRST`, `LNCHECK_GROWTH = 4`) caching atom evaluations across checks.

3. **`model-check-views-constraints`** (`specs/temporal.lion.json`, `specs/compile.lion.json`)
   - Enforce two-state `actionProperty` (`[][A]_v`) on every explicit-state transition, accelerated by static variable-read memoization (`StepMemo` with adaptive `WINDOW = 8192` backoff if hit rate `< 1/8`; 2.44× speedup in `everystate`).
   - Add `constraint`/`actionConstraint` search bounds (without false boundary deadlocks), `view` state-projection deduplication, and `alias` diagnostic enrichment on counterexample traces.

4. **`hash-consed-incremental-fingerprints`** (`specs/terms.lion.json`, `specs/temporal.lion.json`)
   - The **clean, single-path core** of `everystate`'s `RFD0001`/`RFD0002`: epoch-tagged hash-consed value IDs with immediate small-integer/boolean IDs (`O(1)` equality, compact state rows) and additive incremental composite hashing (`value_word`, `delta_fingerprint`) probing seen states before allocating full successor objects, replacing full `valueKey` stringification.
   - Additional clean micro-optimizations from `everystate`: orbit-size-first symmetry canonicalization + bounded `(hash, perm)` memo (`Paxos` 4.2×), combinatorial set-size guards, and fairness disjunction folding ($\bigvee \square\Diamond P_i \equiv \square\Diamond(\bigvee P_i)$).

5. **`seeded-trace-simulation`** (`specs/temporal.lion.json`)
   - Portable `splitmix64` seeded random trace simulation (`simulate: { traces, depth, seed }`) with prime-stride action fallback, true deadlock checking (excluding `constraint` cuts), Welford length stats, and replay self-verification (`EVERYSTATE_SIM_REPLAY=1`). Returns `mode: "simulate"` (distinct from `proved: true`).

6. **`differential-verifier-fuzzing`** (`packages/metrics`)
   - Automated `engine-diff` gate requiring bit-identical verdicts, counts, and counterexamples across Lion verifier modes (lean vs full BFS, compiled vs interpreted, `view`/symmetry, periodic vs final, explicit BFS vs symbolic BMC/invariant, trace replay) plus a randomized concurrent-spec fuzzer (`fuzz-specs`) and opt-in delta/replay self-check hooks.

7. **`formal-verification-agent-skill`** (`skills/lion-verify/`, `packages/cli`)
   - Dedicated `skills/lion-verify/SKILL.md` teaching coding agents the 7-step promise-modeling workflow, mandatory **"see it fail"** mutation sanity check, and runtime `observe()` → `conform` log checking.
   - `lion verify` / `lion conform` CLI subcommands with TLC-style semantic exit codes (`0/10/11/12/13/20/21/22`) and Graphviz DOT state-graph export (`--dot`).

8. **`deterministic-parallel-bfs`** (`packages/cli`)
   - Level-synchronized multi-worker BFS with frozen read-only seen-set expansion, segmented level-order fingerprint claiming (bit-identical counts, depth, and traces as 1 worker), and sequential fallback on violations/deadlocks/impure ops.
   - **Required gate (`needs_gate`)**: spawn workers lazily only when a BFS frontier exceeds `4,096` states or elapsed time exceeds `50 ms`, avoiding `everystate`'s cold-start CPU/RAM overhead on small models (<25k states).

### Automatically Deferred / Rejected by Ontology Rules

9. **`dual-path-step-cache` — `defer (high complexity)` (Goal #2)**
   - `RFD0002` explicitly documents duplicating action-top evaluation (skeleton vs. value closures), single-thread successor loops, and parallel level loops, plus `unsafe` zeroed memos and up to 4% regression on non-repeating models. Because Lion already has unbounded symbolic SMT/PDR (`proof/invariant` + `proof/bmc`) and gains the clean speedup from unified `hash-consed-incremental-fingerprints`, deferring the dual-path step cache preserves codebase simplicity.

10. **`chunked-state-store` — `defer (breaks composability)` (Goal #1)**
    - In `everystate`, opting into `-store sqlite` disables both value-ID interning/step caching and parallel workers (`MCLamportMutex` drops from `3.66 s` on 4 workers to `14.57 s`, and actor models run ~10×+ slower) while still keeping the 64-bit fingerprint set in RAM (~40–65 B/state). Meanwhile, lean safety mode already cuts `MCLamportMutex` RAM 5× (`605 MB → 121 MB`) at 0% speed penalty and full parallelism, and Lion already has symbolic SMT/PDR and Prolly storage.

11. **`tla-plus-syntax-frontend` — `conflicts with what Lion guarantees`**
    - Violates `"every program is valid JSON"` and drags in ~10k LOC of `.tla`/PlusCal parser quirks and process-wide JVM string-interning order (`CHOOSE` determinism leak). Any future TLA+ interop should be an external `tla2lion` transpiler, never inside `@lionlang/core`.

---

## Assumptions Tested

| Assumption | Status | Evidence |
|---|---|---|
| `es-trace-handles-partial-and-strict-actions` | **Overturned** | `es-l1`, `es-l2`: `proof/trace` crashed on `{"charges":0}`, silently accepted `"Handle"` as `"Send"`, rejected `hidden: 2` |
| `es-liveness-checks-safety-onfly` | **Overturned** | `es-l4`: depth-2 violation (`x < 2`) hit `maxStates (10)` error instead of stopping on state #3 |
| `es-liveness-checks-action-property` | **Overturned** | `es-l7`: `proof/liveness` returned `holds: true` despite `1 -> 0` drop violating `actionProperty` |
| `es-liveness-has-simulation` | **Overturned** | `es-l15`: `simulate` ignored, errored at `maxStates (50)` |
| `es-liveness-lean-safety` | **Overturned** | `es-l5`: safety-only `N=20` check retained & returned all `24,000` edges |
| `es-baseline-symbolic-and-ltl` | **Confirmed** | `es-l17`, `es-l18`: general LTL + `WF`/`SF`, symmetry guard, symbolic `proof/invariant` & `proof/bmc`, and `proof/valid?` all pass |

---

## Recommended Build Sequence for Lion

1. **Fix live bugs & core expressiveness (`partial-trace-conformance`, `lean-bfs-and-onfly-liveness`, `model-check-views-constraints`)**: enforce strict action matching + partial-state frontier + hidden steps + mismatch diagnostics in `specs/trace.lion.json`; check invariants/deadlocks/`actionProperty` on the fly in `specs/temporal.lion.json`, drop edge bloat on safety checks, and add `constraint`/`view`/`alias` + `Onfly` + geometric periodic liveness.
2. **Large-state fallback, agent UX, & differential gates (`seeded-trace-simulation`, `formal-verification-agent-skill`, `differential-verifier-fuzzing`)**: add portable `splitmix64` simulation, `skills/lion-verify/SKILL.md` + `lion verify`/`conform` exit codes & DOT export, and cross-mode differential fuzzing in `@lionlang/metrics`.
3. **Unified explicit-state performance (`hash-consed-incremental-fingerprints` → lazily-gated `deterministic-parallel-bfs`)**: replace `valueKey` stringification with single-path hash-consed IDs + additive incremental fingerprinting, then layer lazy high-threshold multi-worker BFS if needed. Keep `dual-path-step-cache` and `chunked-state-store` deferred unless real Lion workloads prove they earn their complexity.
