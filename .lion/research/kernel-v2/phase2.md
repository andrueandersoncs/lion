# Phase 2 Report: Mixed μ/ν Fixpoints, Fairness, Stuttering Refinement & Symmetry Boundary (`KERNEL.P2`)

**Goal:** `KERNEL.V2` ([scope.md](scope.md))  
**Prior Phase:** `KERNEL.P1` ([phase1.md](phase1.md))  
**Study:** `KERNEL.P2` (selected question: `temporal_unification`)  
**Lean Proofs:** [Temporal.lean](../../proofs/kernel-v2/Temporal.lean), [Fairness.lean](../../proofs/kernel-v2/Fairness.lean), [Refinement.lean](../../proofs/kernel-v2/Refinement.lean), [BridgeTemporal.lean](../../proofs/kernel-v2/BridgeTemporal.lean)  
**Executable Witness & Replay:** [phase2-evidence.lion.json](../../proofs/kernel-v2/phase2-evidence.lion.json), [phase2.mjs](../../proofs/kernel-v2/phase2.mjs), [phase2-transcript.jsonl](../../proofs/kernel-v2/phase2-transcript.jsonl)

## 1. Headline Result

One unified temporal layer proves mixed fixed point safety, unbounded induction, fairness, ordered rank liveness, step refinement and the reduction boundary across three earlier state machine modules and rejects five mutations.

All **10 pre-registered predictions** in `factory/project.json` (`KERNEL.P2`) held with **0 missed forecasts**:
- **10 Lean 4.21.0 modules** compiled together (`Core`, `Total`, `Behavior`, `Invariant`, `Fiber`, `Bilattice`, `Temporal`, `Fairness`, `Refinement`, `BridgeTemporal`) with **0 `sorry`** and **0 custom axioms**.
- **3/3 previously separate temporal/state-machine modules** formally bridged into the unified temporal layer (`cycle/Total.lean`, `mode/Invariant.lean`, and `parity/Behavior.lean` — bringing total bridged prior modules across Phases 1–2 to **7 distinct modules**: `Core`/`Outcomes`, `Signed`, `Authority`, `Scoped`, `Behavior`, `Cycle/Total`, and `Mode/Invariant`).
- **5/5 adversarial temporal Lean mutations** rejected with Lean exit status `1`.
- **Executable Lion witness proof** (`phase2-evidence.lion.json`, including a live symbolic inductive invariant proof via `proof/prove`) verified with `proof/valid? = true`, `vacuous = false`, `wrongClaim = false`, and `violations = []`.

## 2. What Each Phase 2 Module Proves

| Module | Core Constructions | Key Proved Theorems & Controls |
|---|---|---|
| [Temporal.lean](../../proofs/kernel-v2/Temporal.lean) | `System S`, `Trace S`, `Run`, `NonVacuous`, LTL modalities (`Always`, `Eventually`, `Until`, `Release`, `LeadsTo`, `InfOften`, `EvAlways`), Knaster-Tarski `lfp`/`gfp`, `SafeOp`, `GeneralizedBuchi`, `Lasso` | `lfp_fixed`, `gfp_fixed`, `lfp_le_gfp`, `gfp_safety_sound`, `inductive_invariant_sound` (**0 axioms**), unbounded infinite-state `k_induction_sound`, `Lasso.lasso_accepts_buchi`, `Controls.vacuous_init_rejected` |
| [Fairness.lean](../../proofs/kernel-v2/Fairness.lean) | `Action`, `Enabled`, `Occurs`, Weak Fairness `WF`, Strong Fairness `SF` | `SF_implies_WF`, unbounded infinite-state `symbolic_ranking_liveness` & `symbolic_leadsTo` (arbitrary `WellFounded lt`), `Controls.WF_not_implies_SF`, `Controls.fair_liveness_beats_unfair`, `Controls.non_wellfounded_ranking_fails` (on `Int`) |
| [Refinement.lean](../../proofs/kernel-v2/Refinement.lean) | `stutterClose` (`[Next]_v`), `StutterRefinement`, `SymmetryQuotient` (with explicit involutive `perm` automorphism preserving `init`, `step`, and `canon`) | `StutterRefinement.{id,comp,comp_assoc}`, `preserves_safety`, `preserves_leadsTo`, `symmetry_preserves_safety` (**0 axioms**), and the genuinely symmetric 3-state `{a, b, done}` counterexample `Controls.symmetry_breaks_fair_liveness` |
| [BridgeTemporal.lean](../../proofs/kernel-v2/BridgeTemporal.lean) | Cross-module embeddings over Phase 1 + Phase 2 + `Total`, `Invariant`, `Behavior` | `bridge1_cycle_terminates` (`cycle/Total.lean`, **0 axioms**), `bridge2_mode_invariant` (`mode/Invariant.lean` → `NonVacuous` + infinite-run `Always`), `bridge3_behavior_stutter` & `bridge3_preserves_safety` (`parity/Behavior.lean`, **0 axioms**) |

## 3. Adversarial Mutation Verification

All five targeted faults were injected in memory into the Lean sources and verified to fail typechecking (`lean --stdin`, exit code `1`):
1. `weakened_gfp_safety_op` (`Temporal.lean`): weakening `P s ∧ ∀ t, ...` to `P s ∨ ∀ t, ...` breaks `gfp_safety_sound`.
2. `dropped_init_nonvacuity` (`Temporal.lean`): replacing `∃ s, sys.init s` with `True` breaks `Controls.vacuous_init_rejected`.
3. `vacuous_weak_fairness` (`Fairness.lean`): collapsing `WF` to `True` breaks `symbolic_ranking_liveness` and `Controls.fair_liveness_beats_unfair`.
4. `erased_symmetry_liveness_gap` (`Refinement.lean`): enabling `concActA` from both `a` and `b` breaks `Controls.symmetry_breaks_fair_liveness`.
5. `inverted_mode_nonvacuity` (`BridgeTemporal.lean`): collapsing `modeToSystem`'s `init` definition to `fun _ => False` breaks `bridge2_mode_invariant`.

## 4. Remaining Unknowns & Next Phase (`KERNEL.P3`)

Phases 1 and 2 establish the fibered, effectful, bilattice, proof-relevant, and temporal/fairness mathematical spine. Two phases remain:
1. **Phase 3 (`KERNEL.P3` — next priority):** Canonical JSON + exact `ℚ` + canonical key-sorted records + inductive ADTs + unified Value-as-Schema + Lisp-in-Logic deferral + unified Datalog± Chase/EUF congruence + CALM Z-sets + soundness of the ~8–9 minimal canonical De Bruijn proof-kernel checker primitives (`derivation/wfs`, `rup`, `farkas/split`, `congruence`, `sos`, `induction/ranking`, `invariant`, `refinement`, `combine`).
2. **Phase 4 (`KERNEL.P4`):** Layer-B persistence/distribution algebras (bitemporal `(tx, valid)` commutation, audit-preserving excision, Prolly/Merkle 3-way CALM merge, OCC/overlays) and executable reference semantics of the minimal core.

## 5. Replay Command

From the repository root with Bun and Lean 4.21.0 (`.lion/contexts/toolchain/bin/lean` or on `PATH`):

```bash
bun .lion/proofs/kernel-v2/phase2.mjs
```
