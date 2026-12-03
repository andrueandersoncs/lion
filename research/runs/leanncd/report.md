# What Lion Can Learn and Steal from LeanNCD (*Grab, Drop, Glue*)

**Verdict:** Yes — Lion should adopt **five gated Stage-1 mechanisms** directly inspired by MIT LIDS's [*Grab, Drop, Glue: Formalizing Deep Learning's Data Flows*](https://arxiv.org/html/2612.04311v1) (Vincent Abbott & Gioele Zardini, arXiv:2612.04311v1, Dec 2, 2026) and its 31,441-line Lean 4 formalization [`mit-zardini-lab/leanncd`](https://github.com/mit-zardini-lab/leanncd) (commit `6aa9079`, 112 files, 33 paired `validate_*.lean` files, `0` `sorry`s, `0` custom axioms, `6` explicit `Conjecture` definitions), while recognizing that Lion **already covers two** of its headline formalisms natively (affine-guarded index verification and glue-congruent saved-vs-recomputed algebraic equivalence, both with `proof/valid? = true`) and **deferring two** that conflict with Lion's core goals (`core-reverse-derivative-and-tensor-broadcast` for unmitigated `@lionlang/core` complexity and `implicit-universal-unit-null-coercion` for breaking strict numeric and solver composability).

Every claim below is derived in Lion's shared research model (`research/steps/99a-ncd-frame.json`, `99b-ncd-lion.json`, `99c-ncd-sources.json`), verified against 13 external primary sources + 2 Lion probe suites (`lion-probes-ncd-2026-12-03` and `lion-host-ncd-2026-12-03` at commit `f912a4f6`), with **0 unquoted figures**, **0 unread claims**, **0 open proof obligations**, and **0 unexamined adoptions**.

---

## Executive Summary & Ranked Adoption Table

| Candidate | Verdict | Global Rank | Stage | Gains / Pubs | Package Placement | Key Caveats & Required Gates |
|---|---|---:|---:|---:|---|---|
| **Three-tier Cartesian/Markov/Linear effect stratification & copy-naturality guard** (`three-tier-effect-determinism-analysis`) | **Worth adopting** | **8** | 1 | 3 / 2 | `@lionlang/core` (`specs/calm-kernel.lion.json`, `specs/analysis-lint.lion.json`) | *Gateable tradeoff:* over-conservative host classification & lint surface. **Gate:** default unannotated host calls to non-Cartesian (soundness-first), allow explicit `pure`/`deterministic` annotations reusing `readsOnlyArguments`, static-only with zero runtime overhead. |
| **Paired concrete non-vacuity witnesses, zero-bypass proof-trust audit & verified wire round-trip theorems** (`spec-paired-witness-and-axiom-audit`) | **Worth adopting** | **8** | 1 | 3 / 2 | `@lionlang/metrics` (`policy/`), `specs/wire*.lion.json` | *Gateable tradeoff:* extraction/CI time & authoring discipline. **Gate:** scope mandatory witnesses & zero-bypass trust audits to `verified-kernel` specs and `specs/wire*.lion.json`, run incrementally under `bun run extract --changed` + `bun run policy`, zero `@lionlang/core` runtime cost. |
| **Partial-hypergraph named drop/grab portals & heterogeneous swimlanes in REPL** (`repl-partial-hypergraph-portals-and-lanes`) | **Worth adopting** | **29** | 1 | 2 / 2 | `@lionlang/repl` (`semantic-graph.tsx`) | *Gateable tradeoff:* portal indirection can obscure live dependencies & adds ReactFlow/ELK layout code. **Gate:** pair every drop/grab portal with UID badges, hover-highlight + click-to-jump, and a one-click "glue / show raw edges" toggle; zero `@lionlang/core` changes. |
| **Outer-package multi-port hypergraph cut, bidirectional schedule & transfer-move verifier library** (`hypergraph-schedule-and-transfer-library`) | **Worth adopting** | **29** | 1 | 2 / 2 | Outer Lion library / `@lionlang/agent` / `packages/examples` | *Gateable tradeoff:* adding categorical HTC/hypergraph runtime machinery to `@lionlang/core` would violate Goal #2 complexity discipline. **Gate:** build strictly as a pure Lion library on top of existing `graph/cycles`, `assuming`, and `proof/prove` with zero `@lionlang/core` bloat. |
| **Opt-in valid-JSON acyclic DAG value-repository codec with bounded expansion decode** (`json-dag-value-compression`) | **Worth adopting** | **38** | 1 | 2 / 1 | `specs/wire.lion.json` (opt-in) / `@lionlang/cli` / `explorer.html` | *Inherent limit:* inflates small tree-like specs (`-12.3%` on `specs/wire.lion.json`, `-3.58%` on `specs/calm.lion.json`). *Gateable tradeoff:* 26-record (`359` B) billion-laughs DAG expands to `33,554,432` leaves. **Gate:** opt-in only for DAG-heavy payloads (`why`, `proof/*`, `explorer.html`), mandatory `maxExpandedNodes` & `maxDepth` decode budgets. |
| **Affine-guarded index interval, box-corner & dead-row verification** (`affine-guarded-index-verification`) | **Lion does this already** | — | — | — | Already in `@lionlang/core` (`proof/bounds`, `proof/prove`) | Proved natively in `probes/ncd-affine-guard.json`: causal window `[2, 5]`, box bounds `[-1, 7]`, dead-row unsat, all `proof/valid? = true`. |
| **Glue-congruent saved-vs-recomputed algebraic equivalence proofs** (`glue-congruent-algebraic-verification`) | **Lion does this already** | — | — | — | Already in `@lionlang/core` (`proof/prove`, `proof/valid?`) | Proved natively in `probes/ncd-glue-congruence.json`: FlashAttention-style saved-vs-recomputed equivalence (`transfer_move_proved: true`, `proof/valid?: true`). |
| **Core-embedded tensor broadcasting, reverse-derivative AD & BorelStoch kernels** (`core-reverse-derivative-and-tensor-broadcast`) | **Defer (high complexity)** | — | — | — | Rejected for `@lionlang/core` | *Complexity cost:* duplicates host ML frameworks, introduces irrational float `exp`/`softmax` paths incompatible with exact rationals, bloats `@lionlang/core`. **Alternative in Lion:** outer-package architecture/schedule checker + host ML bindings. |
| **Implicit global null-as-universal-unit coercion across arithmetic & aggregates** (`implicit-universal-unit-null-coercion`) | **Defer (breaks composability)** | — | — | — | Rejected for `@lionlang/core` | *Composability break:* disables strict numeric error checking (`aggregate/sum expects numbers, but found null`), collides with exact solver domains (`proof/prove`, `proof/bounds`), silently masks missing-field bugs. **Alternative in Lion:** explicit `array/filter` before `aggregate/*` (`filtered_sum: 6`) + empty-list monoid units (`sum([]) = 0`, `count([]) = 0`). |

---

## What LeanNCD Actually Built (Beyond the Paper Abstract)

Vincent Abbott's X announcement (`https://x.com/vtabbott_/status/2128465713882972315` & `2128465718517944612`) argues that *"mathematics should be the universal abstraction layer for DL models, not PyTorch or smth."* The arXiv paper (*Grab, Drop, Glue*, arXiv:2612.04311v1) presents the high-level categorical framework — **Heterogeneous Taped Categories (HTCs)**, **Grab-Drop Categories** ($\mathbf{GB}(\mathcal{C})$), **Glue Congruence / Transfer Moves**, **Broadcasted Categories**, **Partial Hypergraphs**, and **Sparse / Universal-Unit Axes**.

Auditing the actual Lean 4 repository [`mit-zardini-lab/leanncd`](https://github.com/mit-zardini-lab/leanncd) at commit `6aa9079` (`leanprover/lean4:v4.36.0`) revealed substantially deeper engineering and mathematical results than the paper alone shows:

- **Scale & verification discipline:** `112` Lean files totaling `31,441` LOC, generated by AI agents and kernel-checked with **`0` `sorry`/`admit`**, **`0` custom `axiom` declarations**, **`33` paired `validate_*.lean`** concrete instantiation files, **`7` explicit `#print axioms`** checks verifying zero `sorryAx`, and **`6` explicit named `Conjecture` definitions** (`SymmetricReindexingConjecture`, `InjectiveReindexingConjecture`, `PartialGraphsAreCutsConjecture`, `CutsTieConjecture`, `ChainProductBraidedConjecture`, and `TransferMoveComplete`) cleanly separating open conjectures from proved theorems.
- **Three-tier categorical rearrangement & effect hierarchy (`FinRearrangement.lean`, `GrabDropNotMarkov.lean`, `UnifiedBroadcast.lean`):**
  - Classifies structural wire rearrangements into **bijections** (Symmetric / linear), **injections** (Markov — discard natural, copy NOT natural because `2D6 ≠ D6 * 2`), and **arbitrary functions** (Cartesian — copy & discard both natural).
  - Proves `GB.isEmpty_markovCategory` and `GB.base_comp_drop_ne_drop`: adding an open side-channel `drop` (`σ^α : P -> 1`) **destroys Markov discardability** — you cannot dead-code-eliminate `f ; drop` the way you eliminate `f ; discard`, even though both return unit `1`, until the `drop` is closed with its matching `grab` (`TapedMarkov.lean`).
  - Proves the **Unified Broadcast Determinism Theorem** (`UnifiedBroadcast.lean: copyN_natural`): a single universal broadcast `[f; n]` collapses to *outer broadcast* (shared weights across a batch) **if and only if** the source morphism is deterministic (`copy` is natural); stochastic seeds automatically get independent per-item samples (*inner broadcast*).
- **Necessary-and-sufficient bidirectional scheduling (`Schedule.lean`, `ScheduleNecessity.lean`):** Proves `schedulable_of_allowed` and `exists_hom_forall_steps_not_schedulable` (invariant under SMC interchange laws!): a multi-chain forward+reverse workflow with preorder-respecting transfers is schedulable iff every equivalence class (phase) of chains shares a single direction.
- **Valid-JSON acyclic DAG compression & verified round-trip (`OrderedJson.lean`, `JsonCompression.lean`, `TermJson.lean`, `validate_json_round_trip.lean`):** Encodes arbitrary JSON ASTs into a valid JSON `value_repository` where scalars (`0`), arrays (`1`), and objects (`2`) are interned once and every reference must satisfy `ref < idx` (enforcing single-pass acyclicity), paired with a kernel-checked round-trip theorem `Term.ofJson_toJson`.
- **Affine-guarded sparse axes & universal unit (`UniversalUnit.lean`, `AssociativeUnit.lean`, `GuardedAxis.lean`, 952 LOC):** Models masked positions via `WithUnit α = Option α` (`f(𝕌) = 𝕌`, `a([𝕌]) = a([]) = e_a`) and affine guards $0 \le \sum_k \sigma_k i_k + \sigma j + \beta < \text{extent}$ unifying causal masks, sliding windows, strided caches, and padded convolutions.
- **Endogenous linearity (`EndogenousLinear.lean`):** Formalizes splitting backward wires into *exogenous* read-only saved values `E` vs *endogenous* cotangents `A`, proving `sum` and `zero` are natural precisely iff the backward map is additive and zero-preserving in `A`.

---

## Detailed Analysis of the Five Recommended Adoptions (with Lion-Specific Tradeoffs)

### 1. Three-Tier Cartesian / Markov / Linear Effect Stratification (`three-tier-effect-determinism-analysis`, Global Rank 8, Stage 1)
- **What to steal:** Extend Lion's `specs/calm-kernel.lion.json` and `specs/analysis-lint.lion.json` from a 2-tier monotonicity split (`confluent` vs `coordinated`, currently `7` `CoordinationKind` tags in `packages/core/src/logic/calm.ts`) to a **3-tier algebraic effect discipline** directly grounded in `FinRearrangement.lean`, `GrabDropNotMarkov.lean`, `UnifiedBroadcast.lean`, and Fritz (2020):
  1. **Cartesian (deterministic pure):** copy + discard are natural — safe to hoist, CSE, memoize, or outer-broadcast across queries, rules, and forked subagents.
  2. **Markov (stochastic / non-deterministic: `ask`, `time/now`, LLM/Jev calls):** discardable if unused, **never** CSE-collapsed or hoisted out of loops/batches (`2D6 ≠ D6 * 2`).
  3. **Linear / open-drop (`fact`/`retract`/audit-log side channels):** **never** dead-code-eliminated even when returning `null`/unit, until closed/scoped (e.g. inside `assuming`).
- **Lion-specific caveats & gates:**
  - *Core/complexity cost:* Small additive classifier in `specs/calm-kernel.lion.json` + lint rule in `specs/analysis-lint.lion.json`; zero runtime evaluator or solver overhead.
  - *Composability (`assuming`, `db/*`, `why`, `proof/*`, `CALM`):* Strictly refines `opaque-host` in `CALM` without changing runtime semantics; `assuming` naturally acts as the "closing" boundary for scoped drops.
  - *Gate:* Default all unannotated host callbacks to non-Cartesian (soundness-first), allow opt-in pure/deterministic annotations reusing Lion's existing `readsOnlyArguments` metadata.

### 2. Paired Non-Vacuity Witnesses, Proof-Trust Audit & Verified Wire Round-Trip Theorems (`spec-paired-witness-and-axiom-audit`, Global Rank 8, Stage 1)
- **What to steal:** Lion already has `154` core specs (`49` `verified-kernel`, `105` `compiled-module`) and `225` spec theorems — yet `68` specs have `0` theorems, and `specs/wire.lion.json` (`1` theorem) + `specs/wire-kernel.lion.json` (`3` theorems) have **no encode/decode round-trip theorem** (`wireHasEncodeDecodeRoundTripTheorem: false`). Steal four concrete practices from `leanncd` + Lean 4 (`#print axioms`):
  1. Prove `decodeWire(encodeWire(x)) = x` / rational-pair round-trip invariants in `specs/wire-kernel.lion.json` and `specs/wire.lion.json` (like `TermJson.ofJson_toJson`).
  2. Require paired concrete non-vacuity witness assertions alongside abstract `verified-kernel` theorems (like `leanncd`'s `33` `validate_*.lean` files) so vacuous premises can never silently pass.
  3. Add a `bun run policy` proof-trust audit (analogous to `#print axioms` checking zero `sorryAx`) ensuring every `verified-kernel` theorem is discharged via `proof/valid? = true` with zero unchecked bypasses.
  4. Track open spec-level proof goals as explicit named conjecture records rather than informal comments (like `leanncd`'s `6` `*Conjecture` definitions).
- **Lion-specific caveats & gates:**
  - *Core/complexity cost:* **Zero** `@lionlang/core` runtime cost; lives in `packages/metrics` policy + `specs/wire*.lion.json`.
  - *Gate:* Scope mandatory witness & trust checks to `verified-kernel` specs and run incrementally under `bun run extract --changed` to keep commit latency low.

### 3. Partial-Hypergraph Named Drop/Grab Portals & Heterogeneous Swimlanes (`repl-partial-hypergraph-portals-and-lanes`, Global Rank 29, Stage 1)
- **What to steal:** `packages/repl/src/editor/semantic-graph.tsx` (`1,953` LOC on `@xyflow/react`) currently renders a flat AST graph (`hasDropGrabPortals: false`, `hasEffectSwimlanes: false`). Steal two diagrammatic innovations from Paper §2–3 & §5.2 (Figure 28) and Piedeleu & Zanasi (2025):
  1. **Named `drop`/`grab` portal nodes** for long-range variable/relation references (eliminating cross-canvas wire spaghetti while keeping exact UID identity).
  2. **Heterogeneous swimlane cuts** separating pure computation, Datalog relations/rules, invariants/proofs, and host effects into collapsible horizontal lanes connected by explicit typed transfer badges.
- **Lion-specific caveats & gates:**
  - *Package placement:* `@lionlang/repl` only — **zero** `@lionlang/core` changes.
  - *Gate:* Every portal must display matching UID badges, hover-highlight + click-to-jump navigation, and a one-click "glue / show raw edges" toggle so dependencies are never hidden.

### 4. Outer-Package Multi-Port Hypergraph Cut, Bidirectional Schedule & Transfer-Move Verifier Library (`hypergraph-schedule-and-transfer-library`, Global Rank 29, Stage 1)
- **What to steal:** Our probe `probes/ncd-schedule-and-cuts.json` proves Lion's Datalog + `graph/cycles` + `assuming` already expresses `Schedule.lean`'s phase-direction acyclicity (`valid_schedule_conflicts: 0`, `valid_schedule_cycles: 0`, `cyclic_opposite_dir_conflicts: 2`) and `TapedExpr.unified_move` hyperedge transfer contraction (`before: u -> v`, `after: u -> w`) concisely — yet Lion ships no reusable multi-port hypergraph, partial-cut assembly, or cost-guided materialization-vs-recomputation (`TransferMove`) checker library.
- **Lion-specific caveats & gates:**
  - *Package placement:* Pure Lion library / `@lionlang/agent` workflow verifier / `packages/examples` — **zero** `@lionlang/core` surface added (preserving Goal #2).
  - *Composability:* Composes natively with `assuming`, `why`, `proof/prove`, `db/as-of`, and `graph/cycles`.

### 5. Opt-In Valid-JSON Acyclic DAG Value-Repository Compression (`json-dag-value-compression`, Global Rank 38, Stage 1)
- **What our empirical probe (`research/probes/leanncd/run.mjs`) proved:**
  - On a real Lion 5-layer diamond `why` derivation tree (`lion-why-diamond-depth-5`), `JsonCompression.lean`'s acyclic `value_repository` codec cut wire JSON from **`3,726` bytes -> `778` bytes (`79.12%` saved, `4.79x` smaller)**, collapsing `969` raw JSON nodes into **`51` unique records**, 100% lossless!
  - **HOWEVER**, on shallow tree-like Lion specs, wrapper overhead **inflates** size:
    - `specs/wire.lion.json`: `6,600` B -> `7,412` B (**`-12.30%` larger**; `774 -> 387` unique records)
    - `specs/calm.lion.json`: `15,189` B -> `15,733` B (**`-3.58%` larger**; `1,653 -> 723` unique records)
    - `specs/database.lion.json`: `115,792` B -> `110,218` B (only **`+4.81%`** saved; `14,274 -> 4,557` unique records)
  - **Security hazard ("billion-laughs" exponential blowup):** A tiny **`26`-record (`359`-byte)** acyclic DAG (`[1, [i-1, i-1]]`) expands to **`33,554,432` ($2^{25}$) leaves** if decoded naively! Enforcing a `maxExpandedNodes = 100,000` budget during single-pass decoding cleanly rejected it (`expansion budget exceeded (131071 > 100000)`).
- **Lion-specific caveats & gates:**
  - *Exactness & JSON guarantee:* Remains 100% valid JSON and composes cleanly above `encodeWire`/`decodeWire` (preserving `$lion/rational`, `$lion/escaped`, `$lion/scalarset`).
  - *Gate:* Strictly **opt-in** for DAG-heavy proof/derivation payloads (`why`, `proof/*`, `explorer.html`), **never** the default for Lion source/spec JSON, with mandatory `maxExpandedNodes` and `maxDepth` decode budgets.
  - *Epistemic note:* Single-origin external specification (`MIT LIDS (Abbott & Zardini)`), independently benchmarked and stress-tested by `Lion probes`.

---

## Proof Obligations, Tested Assumptions, and Epistemic Limits

### Formal Proof Obligations (4 / 4 Closed, 0 Open)
1. **`ncd-ob-dag-compression-tradeoff` (`bounded`):** Saves `79.12%` (`4.79x`) on a depth-5 diamond `why` tree (`969 -> 51` unique records) while inflating shallow `specs/wire.lion.json` by `12.3%`; a `26`-record (`359` B) DAG bomb expands to `33,554,432` leaves unless gated by `maxExpandedNodes`.
2. **`ncd-ob-affine-and-glue-coverage` (`proved`):** Lion probes (`probes/ncd-affine-guard.json`, `probes/ncd-glue-congruence.json`) prove causal-window interval `[2, 5]`, box bounds `[-1, 7]`, dead-row unsat, and FlashAttention-style saved-vs-recomputed algebraic equivalence all with `proof/valid? = true` natively.
3. **`ncd-ob-schedule-and-effect-gaps` (`proved`):** Lion Datalog + `graph/cycles` already detects `0` valid vs `2` cyclic opposite-direction phase conflicts (`probes/ncd-schedule-and-cuts.json`), while `analyzeCalm` has only `7` 2-tier monotonicity coordination kinds and lacks Cartesian/Markov/Linear effect stratification.
4. **`ncd-ob-adoption-safety` (`proved`):** Zero unexamined adoptions (`unexamined_adoption = 0`); `core-reverse-derivative-and-tensor-broadcast` is automatically deferred for high complexity and `implicit-universal-unit-null-coercion` is automatically deferred for breaking composability.

### Assumptions Overturned vs Confirmed
- **Overturned (`violated`):**
  1. `ncd-a-dag-shrinks-specs` (witness `ncd-l14`): Expected LeanNCD's DAG codec to shrink all Lion JSON files; empirical probe proved it **inflates** `specs/wire.lion.json` by `12.3%` and `specs/calm.lion.json` by `3.58%` (only shining on DAG-heavy `why`/proof trees).
  2. `ncd-a-calm-distinguishes-effects` (witness `ncd-l1`): Expected Lion's CALM analyzer to distinguish stochastic Markov calls from non-discardable side-channel drops; probe confirmed `hasCartesianMarkovLinearTiers: false`.
  3. `ncd-a-wire-has-roundtrip-theorem` (witness `ncd-l5`): Expected `specs/wire*.lion.json` to include a verified encode/decode round-trip theorem; probe confirmed `wireHasEncodeDecodeRoundTripTheorem: false`.
- **Confirmed:**
  1. `ncd-a-leanncd-zero-sorry`: Confirmed `0` `sorry`/`admit` and `0` custom axioms across `112` files / `31,441` LOC at commit `6aa9079`.
  2. `ncd-a-lion-covers-affine-guards`: Confirmed Lion's exact solver handles `GuardedAxis` affine intervals, box bounds, and dead-row unsat with `proof/valid? = true`.

### Epistemic Integrity & Limits
- **Disputes:** `0` new disputes.
- **Misquotes / Unquoted figures / Unread claims:** `0` across all 69 claims (`2,579 / 2,579` quotes verified verbatim across the whole repository model).
- **Leads:** All 3 leads (`ncd-lead-markov-effects`, `ncd-lead-hypergraph-rewriting`, `ncd-lead-reverse-derivatives`) reached `done` (corroborated by independent publishers: Tobias Fritz 2020, Bonchi et al. 2016, Piedeleu & Zanasi 2025, Cockett et al. 2020, Cruttwell et al. 2022, Lean 4 Reference).
- **Single-origin limit:** `json-dag-value-compression`'s specific wire layout (`value_repository` with `NodeKind` 0/1/2) rests on `MIT LIDS (Abbott & Zardini)` as its sole external publisher (ranked 38 accordingly), though its compression/inflation behavior and expansion hazard were independently measured by `Lion probes`. Also note we did not execute `lake build` locally (no Lean toolchain installed in this workspace); our `0` `sorry` / `0` custom axiom verification rests on static AST/comment-stripped inspection of commit `6aa9079` plus the authors' statement that the library is Lean-kernel-checked.

---

## Reproducing & Exploring

- **Interactive page:** Open `research/runs/leanncd/explorer.html` directly from disk in a browser (rebuild anytime with `node .agents/skills/lion-research/scripts/build-explorer.mjs research/model.json --page research/runs/leanncd/page.json --out research/runs/leanncd/explorer.html`).
- **Replay model:** `cd research && LION_CLI="node ../packages/cli/dist/bin.mjs" node ../.agents/skills/lion-research/scripts/replay.mjs`
- **Probes:** `research/probes/ncd-affine-guard.json`, `research/probes/ncd-schedule-and-cuts.json`, `research/probes/ncd-glue-congruence.json`, `research/probes/ncd-null-unit.json`, and `research/probes/leanncd/run.mjs`.
