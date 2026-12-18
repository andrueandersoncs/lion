# Phase 5 Report: Predicate Transformer Semantics for Effects, General Recursion & Stepwise Specification Holes (`KERNEL.P5`)

**Goal:** `KERNEL.V2` ([scope.md](scope.md))  
**Prior Phases:** `KERNEL.P1` ([phase1.md](phase1.md)), `KERNEL.P2` ([phase2.md](phase2.md)), `KERNEL.P3` ([phase3.md](phase3.md)), `KERNEL.P4` ([phase4.md](phase4.md))  
**Study:** `KERNEL.P5` (selected question: `effect_wp_unification`)  
**Lean Proof:** [EffectWP.lean](../../proofs/kernel-v2/EffectWP.lean)  
**Runtime Implementation:** [effect-wp-ir.ts](../../../packages/core/src/effect-wp-ir.ts), [effect-wp-runtime.ts](../../../packages/core/src/effect-wp-runtime.ts), [effect-wp.ts](../../../packages/core/src/effect-wp.ts), [eval-prove.ts](../../../packages/core/src/eval-prove.ts)  
**Executable Witness & Replay:** [effect-wp-evidence.lion.json](../../proofs/kernel-v2/effect-wp-evidence.lion.json), [effect-wp.mjs](../../proofs/kernel-v2/effect-wp.mjs), [effect-wp-transcript.jsonl](../../proofs/kernel-v2/effect-wp-transcript.jsonl)

## 1. Headline Result

One unified stage five effect predicate layer builds all thirty six Lean modules together, links algebraic effect trees to core truth and capability semantics, proves handler indexed soundness, state equivalence laws, fuel bounded and ordered rank recursion and specification hole refinement with zero classical choice, runs live witness proofs and rejects seven mutations.

All **9 pre-registered predictions** in `factory/project.json` (`KERNEL.P5`) held with **0 missed forecasts**:
- **36 Lean 4.21.0 modules compiled together in one unified build** (all 19 `kernel-v2` modules + all 17 bridged prior modules), closing the single-build compilation gap with **0 `sorryAx`**, **0 custom axioms**, and **0 `Classical.choice`** across all **47 `#print axioms`-checked theorems** in `EffectWP.lean`.
- **Pillar A — Handler-Indexed WP Soundness, Core Bridge & Bilattice Reconciliation** (adapting Swierstra & Baanen, ICFP 2019, to Lion's 5-outcome `Outcome` + uncatchable steering): proves `wpComp_mono`, `wpComp_bind`, `wpComp_catch` (preserving uncatchable `wait`/`outOfFuel`/`blocked`), `comp_left`/`comp_right`, `ptEquiv_bind_cong`, exact bridges `wpComp_must_iff_tree_must` / `wpComp_may_iff_tree_may` / `wpComp_fiber_transport` / `wpCompB_consistent` / `wpCompB_monoK`, bilattice reconciliation `joinK` (`joinK_comm`, `joinK_lub`, `joinK_T_F_eq_C`) and `certifiesSafe` (`b.lo ∧ b.hi`, proving `not_certifiesSafe_C` and `certifiesSafe_monoK_consistent` 1:1 with `value.ts`'s `belCertifies`), universal `wpComp_linear_sound` & `wpComp_fuel_sound`, relational initial-state `wpStateRel_sound`, all 4 Plotkin–Power state laws (`get-put`, `get-get`, `put-put`, `put-get`), `wpThunk_sound`, and `wpAssuming_sound`.
- **Pillar B — General Recursion as an Effect (`RecSig`)**: proves fuel-bounded ("petrol") partial correctness `rec_petrol_sound`, well-founded `Nat`-ranking total correctness `rec_total_correct`, concrete McCarthy `f91_inv` / `f91_petrol_sound`, and concrete total `sumTo_total_correct`.
- **Pillar C — Specification Holes & Bidirectional Stepwise Refinement (`MixComp`)**: universe-safe `Type 1` mixed code+spec trees with mid-sequence `specHole`, `isExecutable` membrane (`specHole => False`), `fill_hole_refines`, `extract_linear_sound`, and forward `tril`/`trir` residual laws (`forward_put_step_sound`, `forward_get_step_sound`).
- **6 Adversarial Controls in Lean + 7/7 Lean Mutations Rejected**: proves non-monotone `antiStep` breaks `comp_right`, vacuous `allPT` accepts `.blocked` while `mustOk` rejects it, broken `catch` swallows `.outOfFuel`, wrong `f91` spec is refuted, unfilled `specHole` is never executable, and conflict `Bel.C` revokes `certifiesSafe`; all 7 targeted Lean mutations fail with exit status `1`.
- **Live `@lionlang/core` Integration (`prove wp` / `prove refine`)**: discharges all linear VCs through Lion's unmodified De Bruijn `verifyProof` kernel (`combineAnd` of `farkasSplit`), rejects vacuous preconditions (`status: "vacuous"`, `bel/U`), blocks certification on unfilled `specHole` (`status: "incomplete"`, `isExecutable: false`, `bel/U`, zero `certId`), and certifies executable programs (`bel/T`) re-verified by `verify`.

## 2. Adversarial Mutation Verification

All seven targeted faults were injected into `EffectWP.lean` in memory and verified to fail Lean 4.21.0 typechecking (`lean --stdin`, exit code `1`):
1. `swallowed_fuel_in_wpComp_catch`: replacing `onOutOfFuel := P.abort.onOutOfFuel` with `fun _ => True` in `catchPost` breaks `wpComp_catch`.
2. `dropped_availability_in_mustAlg`: omitting `(∃ r v, I.step c w r v) ∧` from `mustAlg.step` breaks `mustAlg.mono`, `wpComp_must_iff_tree_must`, and `wpComp_fiber_transport`.
3. `vacuous_mustOk_accepts_blocked`: changing `OutcomePost.mustOk`'s `onBlocked` from `False` to `True` breaks `Controls.vacuous_allPT_accepts_blocked` and `MixComp.fill_hole_refines`.
4. `broken_rec_ranking_bound`: weakening `rank j < bound` to `rank j ≤ bound` in `recDecreases` breaks `rec_total_correct`.
5. `hole_marked_executable`: changing `MixComp.isExecutable` on `.specHole` from `False` to `True` breaks `MixComp.extract` and `Controls.unfilled_hole_not_executable`.
6. `broken_forward_put_rel`: replacing `putRel` (`s1 = x`) with `s1 = s0` breaks `MixComp.forward_put_step_sound`.
7. `conflict_certifies_safe`: weakening `certifiesSafe` from `b.lo ∧ b.hi` to `b.lo` breaks `not_certifiesSafe_C` and `Controls.certifiesSafe_refutes_conflict_monoK`.
