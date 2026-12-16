# Phase 3 Report: Canonical Data, Unified Chase/EUF, CALM Z-Sets & Nine Canonical De Bruijn Checkers (`KERNEL.P3`)

**Goal:** `KERNEL.V2` ([scope.md](scope.md))  
**Prior Phases:** `KERNEL.P1` ([phase1.md](phase1.md)), `KERNEL.P2` ([phase2.md](phase2.md))  
**Study:** `KERNEL.P3` (selected question: `algebra_and_checkers_unification`)  
**Lean Proofs:** [CanonicalData.lean](../../proofs/kernel-v2/CanonicalData.lean), [ChaseEUF.lean](../../proofs/kernel-v2/ChaseEUF.lean), [CalmZSet.lean](../../proofs/kernel-v2/CalmZSet.lean), [DeBruijnKernel.lean](../../proofs/kernel-v2/DeBruijnKernel.lean), [BridgeAlgebra.lean](../../proofs/kernel-v2/BridgeAlgebra.lean)  
**Executable Witness & Replay:** [phase3-evidence.lion.json](../../proofs/kernel-v2/phase3-evidence.lion.json), [phase3.mjs](../../proofs/kernel-v2/phase3.mjs), [phase3-transcript.jsonl](../../proofs/kernel-v2/phase3-transcript.jsonl)

## 1. Headline Result

One unified stage three layer proves canonical exact values, unified value schemas, waiting logic evaluation, shared chase equality, incremental calm groups and nine canonical proof checkers across four linked modules and rejects six mutations.

All **10 pre-registered predictions** in `factory/project.json` (`KERNEL.P3`) held with **0 missed forecasts**:
- **18 Lean 4.21.0 modules** compiled together (`Core`, `Outcomes`, `Fiber`, `Effect`, `Bilattice`, `Evidence`, `Temporal`, `Fairness`, `Refinement`, `Observe`, `Signs`, `Domain`, `Cell`, `CanonicalData`, `ChaseEUF`, `CalmZSet`, `DeBruijnKernel`, `BridgeAlgebra`) with **0 `sorry`** and **0 custom axioms**.
- **All 9 canonical De Bruijn proof-checker primitives** (`derivation/wfs` with 3-valued alternating WFS soundness, LRAT-hinted `rup`, exact integer `farkas/split`, `congruence`, exact univariate integer `sos`, `invariant`, `induction/ranking` with `actB ⊆ stepB`, `refinement`, `combine`) proved sound in Lean 4.21.0 (**0 `sorry`**, **0 custom axioms**; standard Lean core axioms `[propext, Quot.sound]`, plus `Classical.choice` in `checkFinRanking_sound`/`checkUnified_sound` via Phase 2 ranking liveness), verified against universal WFS paradox/contradiction impossibility theorems and forged/phantom/vacuous/stale negative controls, and packaged directly as a Phase 1 `Evidence.ProofKernel`.
- **4 previously disconnected Lean islands** formally bridged into `kernel-v2` (`delta/Observe.lean`, `signs/Signs.lean`, `domain/Domain.lean`, and `cell/Cell.lean`), bringing cumulative bridged prior module families across Phases 1–3 to **11** (8 previously disconnected `import Std`-only islands + 3 `Core`-connected modules).
- **6/6 adversarial Lean mutations** rejected with Lean exit status `1`.
- **Executable Lion witness proof** (`phase3-evidence.lion.json`, exercising exact `ℚ`, unified Value-as-Schema, Datalog± `exists` chase, and live `proof/prove` + `proof/valid?` across Datalog, Nelson-Oppen LRA/EUF, SOS, and CDCL RUP) verified with `verified = true`, `vacuous = false`, `wrongClaim = false`, `primitiveCount = 9`, and `violations = []`.

## 2. What Each Phase 3 Module Proves

| Module | Core Constructions | Key Proved Theorems & Controls |
|---|---|---|
| [CanonicalData.lean](../../proofs/kernel-v2/CanonicalData.lean) | Exact rationals `QRat` (`reduce`, `add`, `mul`, `le`), strict lexicographic key order `keyLt`, `canonFields`, `Val` (JSON + `QRat` + sorted records + ADTs + chase `Unknown`), `Schema` (`fits`), `LExpr` deferral over `Effect.Outcome` | `QRat.{equiv_trans,le_trans,reduce_equiv}`, `canonFields_{sorted,idempotent,swap_distinct}`, `schema_consistent_everywhere`, `evalLogic_order_independent`, `evalLogic_complete_eq_plain`, `Controls.{third_plus_third_plus_third,above_float53_distinct,unbound_var_must_wait}` |
| [ChaseEUF.lean](../../proofs/kernel-v2/ChaseEUF.lean) | Unified `FTerm` (`const`, `skolem`, `app`), semantic `Interp D` + `RigidInterp`, inductive `Cong E`, decidable `CongCert`/`checkCong`/`checkCongConflict`, Datalog± `tgdStep` + `egdStep`, `skolemDepth` | `cong_sound`, `contradiction_unsat`, `checkCong_sound`, `checkCong_semantic_sound`, `checkCongConflict_unsat`, `chaseStep_tgd_universal`, `chaseStep_egd_unified`, `skolem_step_depth_bound`, `cyclic_tgd_unbounded_depth`, `Controls.{valid_euf_cert_accepted,forged_congruence_rejected,rigid_conflict_no_model}` |
| [CalmZSet.lean](../../proofs/kernel-v2/CalmZSet.lean) | Exact Z-set abelian group (`ZSet K := K → Int`, `zAdd`, `zNeg`, `zSub`, `zScale`), `IsPos`/`zLe`, `zFilter`, `zJoin`, `zTotal`, `Monotone` | `zAdd_{comm,assoc,neg_right}`, `zSub_add_cancel`, `zFilter_linear`, `zJoin_bilinear` (DBSP incremental join), `zTotal_{add,cancel}`, `calm_monotone_confluent`, `Controls.nonmonotone_needs_coordination` |
| [DeBruijnKernel.lean](../../proofs/kernel-v2/DeBruijnKernel.lean) | All 9 canonical De Bruijn primitives (3-valued alternating `WFSCert`, `RUPStep`, `FarkasSplitCert`, `CongCert`, univariate `Int` `Poly`/SOS, serial `FinSys` invariant/ranking with `actB ⊆ stepB`/refinement, `combineAnd`/`combineCases`) packaged as `canonicalProofKernel : Evidence.ProofKernel` | `checkDeriv_sound`, `checkRUP_sound`, `checkFarkas_sound`, `checkFarkasSplit_sound`, `checkSOS_sound`, `checkFinInvariant_sound`, `checkFinRanking_sound`, `checkFinRefinement_sound`, `checkUnified_sound`, universal `Controls.{paradoxical_self_neg_never_certifiable,stratified_contradiction_never_certifiable}`, `Controls.phantom_action_ranking_rejected`, plus positive & forged controls for RUP, Farkas/Split, SOS, vacuous, and combined proofs |
| [BridgeAlgebra.lean](../../proofs/kernel-v2/BridgeAlgebra.lean) | Cross-module bridges over Phases 1–3 + `Observe`, `Signs`, `Domain`, `Cell` | `bridge1_observe_zset` (`Observe.run`/`update` = exact additive Z-set delta), `bridge2_signs_farkas` (`Signs` asymmetry → certified Farkas UNSAT), `bridge3_domain_deferral` (`Domain.summary` → `evalLogic ≠ .wait`), `bridge4_cell_bind` (`Cell.Tree` → `Effect.Comp` monad homomorphism), `canonical_kernel_transports_along_id` |

## 3. Adversarial Mutation Verification

All six targeted faults were injected in memory into the Lean sources and verified to fail typechecking (`lean --stdin`, exit code `1`):
1. `broken_unbound_deferral` (`CanonicalData.lean`): coercing unbound variables to `.ok .null` instead of `.wait` breaks `Controls.unbound_var_must_wait`.
2. `weakened_rigid_conflict_check` (`ChaseEUF.lean`): dropping `decide (c1 ≠ c2)` in `checkCongConflict` breaks `checkCongConflict_unsat`.
3. `broken_zset_cancellation` (`CalmZSet.lean`): turning `zNeg` into identity breaks `zAdd_neg_right` and `zTotal_cancel`.
4. `forged_rup_empty_clause_bypass` (`DeBruijnKernel.lean`): omitting the empty-clause requirement in `checkRUP` breaks `checkRUP_sound`.
5. `forged_farkas_dropped_nonneg` (`DeBruijnKernel.lean`): omitting `allNonnegInt ws` in `checkFarkas` breaks `checkFarkas_sound` and `Controls.forged_farkas_negative_weight_rejected`.
6. `forged_sos_dropped_nonneg` (`DeBruijnKernel.lean`): omitting `checkSOSTerms terms` in `checkSOS` breaks `checkSOS_sound` and `Controls.forged_sos_negative_coeff_rejected`.

## 4. Remaining Unknowns & Final Phase (`KERNEL.P4`)

Phases 1–3 complete the entire **Layer-A 5-in-1 Core Kernel** (fibered interfaces, algebraic effects/handlers/fuel, bilattice truth/holes, mixed μ/ν fixpoints/fairness/refinement/symmetry, canonical data/schema/deferral, unified Chase+EUF, CALM Z-sets, and all 9 canonical De Bruijn proof checkers). One final phase remains:
- **Phase 4 (`KERNEL.P4`):** Layer-B persistence & distribution algebras compositionally above Layer A — bitemporal `(tx, valid)` commutation, audit-preserving physical excision, Prolly/Merkle 3-way CALM merge, OCC/overlay isolation, and an executable formal reference semantics of the tiny Layer-A core closing the self-hosted trusting-trust gap (`Seed.lean`).

## 5. Replay Command

From the repository root with Bun and Lean 4.21.0 (`.lion/contexts/toolchain/bin/lean` or on `PATH`):

```bash
bun .lion/proofs/kernel-v2/phase3.mjs
```
