# Phase 6 Report: Checker Soundness Closure, Extended Layer-A Reference Core & Prior-Island Bridges (`KERNEL.P6`)

**Goal:** `KERNEL.V2` ([scope.md](scope.md))  
**Prior Phases:** `KERNEL.P1` ([phase1.md](phase1.md)), `KERNEL.P2` ([phase2.md](phase2.md)), `KERNEL.P3` ([phase3.md](phase3.md)), `KERNEL.P4` ([phase4.md](phase4.md)), `KERNEL.P5` ([phase5.md](phase5.md))  
**Study:** `KERNEL.P6` (selected question: `phase6_proof_closure`)  
**Lean Proofs:** [CheckerSoundnessV2.lean](../../proofs/kernel-v2/CheckerSoundnessV2.lean), [ExtendedCore.lean](../../proofs/kernel-v2/ExtendedCore.lean), [BridgeRemaining.lean](../../proofs/kernel-v2/BridgeRemaining.lean)  
**Runtime Implementation:** [proof-checkers.ts](../../../packages/core/src/proof-checkers.ts), [proof-temporal.ts](../../../packages/core/src/proof-temporal.ts), [solvers-arith.ts](../../../packages/core/src/solvers-arith.ts), [eval-prove-smt.ts](../../../packages/core/src/eval-prove-smt.ts), [eval-match.ts](../../../packages/core/src/eval-match.ts), [eval-pattern.ts](../../../packages/core/src/eval-pattern.ts)  
**Executable Witness & Replay:** [phase6-evidence.lion.json](../../proofs/kernel-v2/phase6-evidence.lion.json), [phase6.mjs](../../proofs/kernel-v2/phase6.mjs), [phase6-transcript.jsonl](../../proofs/kernel-v2/phase6-transcript.jsonl)

## 1. Headline Result

One unified stage six proof layer builds all forty six Lean modules together, proves rational strict and split checker soundness, non negative sum checks, clause and lemma combination, bounded induction, strong fairness rank liveness, valid loop runs, extended core closure, effect, rule and match semantics, and seven prior bridge proofs with zero unresolved proofs, runs live witness checks and rejects nine mutations.

All **8 pre-registered predictions** in `factory/project.json` (`KERNEL.P6`) held with **0 missed forecasts**:
- **46 Lean 4.21.0 modules compiled together in one unified build** (all 22 `kernel-v2` modules + 24 bridged prior modules), with **0 `sorryAx`**, **0 `Lean.ofReduceBool`**, **0 `Lean.trustCompiler`** across all 46 modules, and **0 `Classical.choice`** across all **14 `#print axioms` theorems** in `ExtendedCore.lean`, all **9 `#print axioms` theorems** in `BridgeRemaining.lean`, and **15/17 theorems** in `CheckerSoundnessV2.lean` (only `sf_ranking_liveness` and its intermittent-toggle control inherit `Classical.choice`, matching Phase 2's `Fairness.symbolic_ranking_liveness`).
- **Module 1 — [CheckerSoundnessV2.lean](../../proofs/kernel-v2/CheckerSoundnessV2.lean) (17 `#print axioms` theorems):**
  1. **Exact-Q Strict & Non-Strict Farkas + Generalized `linSplit`:** proves `checkFarkasRat_sound` over `CanonicalData.QRat` (both strict `<` and non-strict `≤`) and `checkFarkasSplitRat_sound` for coordinate `split` and generalized integer linear dichotomy `linSplit`, closing the gap for Batch B's `solveLIA` GCD parity cut (`2x - 2y = 1` proved via `Controls.gcd_linSplit_refutes_unbounded_parity`).
  2. **Exact-Q Multivariate Sum-of-Squares:** proves `mpEq_sound` and `checkSosMultiRat_sound` over canonical exponent-vector polynomials `MultiPoly` with exact rational coefficients, verified concretely on bivariate `(1/2)(x - y)^2 + (1/2)(x + y)^2 = x^2 + y^2 >= 0` (`Controls.sos_multivariate_rat_sound`).
  3. **DPLL(T) UNSAT Combination:** proves `checkDpllT_sound` combining `DeBruijnKernel.checkRUP` with abstract theory lemmas, instantiated constructively for exact-Q Farkas (`dpllT_farkas_lemma_valid`) and rigid-constant `ChaseEUF` congruence (`dpllT_euf_lemma_valid`).
  4. **Executable O(k) k-Induction:** proves `checkFinKInduction_sound` bridging the exact `initFront`/`propChain` DP from `proof-temporal.ts` to Phase 2's `Temporal.k_induction_sound`, with positive/negative control `Controls.kInd_2_beats_1` (`k = 1` fails, `k = 2` proves `Always`).
  5. **Strong-Fairness (`SF`) Ranking Liveness & Run-Verified Büchi Lassos:** proves `sf_ranking_liveness` under intermittent enabling (with `Controls.sf_solves_intermittent_toggle` strictly separating `SF` from `WF`) and `ValidLasso.toRun` / `lasso_run_accepts_buchi` (with `Controls.forged_lasso_rejected` rejecting a lasso with an invalid wraparound edge).
- **Module 2 — [ExtendedCore.lean](../../proofs/kernel-v2/ExtendedCore.lean) (14 `#print axioms` theorems, 0 `Classical.choice`):**
  - Structurally recursive fuel-bounded evaluator `evalExt` covering closures (`eFn`), `eLetRec`, one-shot linear algebraic effects (`ePerform`/`eHandle` with explicit heap-tracked linearity bits AND optional return clauses), memoized cycle-detecting thunks (`eDelay`/`eForce` restoring `.unforced` on errors/steering), non-linear duplicate-variable pattern matching + `as` + `or` + `when` guard fallthrough (`eMatch`), counterfactual `eAssuming`, and ground rule derivation (`eEvalRule`).
  - Proves zero-fuel termination, determinism, steering isolation under both `eCatch` and `eHandle`, return-clause application, world isolation, thunk cycle rejection / single memoization / error non-memoization, one-shot resumption vs. double-shot rejection, `letrec` countdown, and non-linear pattern + guard fallthrough.
- **Module 3 — [BridgeRemaining.lean](../../proofs/kernel-v2/BridgeRemaining.lean) (9 `#print axioms` theorems, 0 `Classical.choice`):**
  - Unifies 7 additional standalone prior Lean islands directly into `kernel-v2`: `Judgment` → `Effect.Outcome`, `Dialogue` → `Effect.Comp`, `Reopen` → `Effect.Outcome.wait`, `Cuts` → `Temporal.inductive_invariant_sound`, `Optima` → minimum-cost certification, `Trace` → deterministic stack replay & budget boundary, and `Orbits` → finite orbit-representative completeness.
  - **Independent Inventory Scope:** Across all 130 `.lean` files under `.lion/proofs/` (127 prior + 3 new Phase 6 modules), 46 modules compile together in this single unified `LEAN_PATH` build; the remaining 84 files are standalone Factory/planner single-study proofs (including colliding-basename study files such as `.lion/proofs/changes/Conflict.lean` vs. `.lion/proofs/conflict/Conflict.lean`) verified by their individual study harnesses.

## 2. Adversarial Mutation Verification

All nine targeted faults were injected into the Phase 6 Lean modules in memory and verified to fail Lean 4.21.0 typechecking (`lean --stdin`, exit code `1`, non-syntax proof failure):
1. `strict_farkas_allows_zero_rhs_without_strict` (`CheckerSoundnessV2.lean`): dropping `comb.2.2 &&` allows `0 <= 0` without a strict inequality, breaking `checkFarkasRat_sound`.
2. `linSplit_drops_gap_bound` (`CheckerSoundnessV2.lean`): shifting `-(k + 1)` to `-(k + 2)` opens an integer gap at `k + 1`, breaking `checkFarkasSplitRat_sound`.
3. `sos_multi_drops_nonneg_coeff` (`CheckerSoundnessV2.lean`): omitting `QRat.leB QRatExt.zero c` allows negative SOS weights, breaking `sosMultiSum_nonneg` and `checkSosMultiRat_sound`.
4. `kInd_drops_k_pos_guard` (`CheckerSoundnessV2.lean`): replacing `decide (0 < k)` with `true` allows `k = 0`, breaking `checkFinKInduction_sound`.
5. `lasso_drops_wraparound_step` (`CheckerSoundnessV2.lean`): weakening `ValidLasso.wrapStep` to `True` breaks `ValidLasso.toRun` and `Controls.forged_lasso_rejected`.
6. `thunk_leaves_forcing_on_error` (`ExtendedCore.lean`): leaving a thunk `.forcing` after error breaks `evalExt_thunk_error_not_memoized`.
7. `handle_swallows_wait_steering` (`ExtendedCore.lean`): catching `.wait` inside `eHandle` breaks `evalExt_handle_preserves_steering`.
8. `oneshot_allows_double_resume` (`ExtendedCore.lean`): permitting reuse when `shotsUsed[shotId] = true` breaks `Controls.oneshot_resume_succeeds_and_doubleshot_rejected`.
9. `judgment_blocked_not_steering` (`BridgeRemaining.lean`): mapping `Judgment.Kind.blocked` to `.ok false` breaks `bridge1_judgment_blocked_stops_and_steers`.
