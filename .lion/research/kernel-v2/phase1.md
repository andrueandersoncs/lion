# Phase 1 Report: Core Spine v2 & Five-Island Reunification (`KERNEL.P1`)

**Goal:** `KERNEL.V2` ([scope.md](scope.md))  
**Study:** `KERNEL.P1` (selected question: `reunification`)  
**Lean Proofs:** [Fiber.lean](../../proofs/kernel-v2/Fiber.lean), [Effect.lean](../../proofs/kernel-v2/Effect.lean), [Bilattice.lean](../../proofs/kernel-v2/Bilattice.lean), [Evidence.lean](../../proofs/kernel-v2/Evidence.lean), [BridgeIslands.lean](../../proofs/kernel-v2/BridgeIslands.lean)  
**Executable Witness & Replay:** [evidence.lion.json](../../proofs/kernel-v2/evidence.lion.json), [replay.mjs](../../proofs/kernel-v2/replay.mjs), [transcript.jsonl](../../proofs/kernel-v2/transcript.jsonl)

## 1. Headline Result

One minimal four part core basis conservatively extends unified Core and formally connects five separate Lean modules in one Lean build and rejects all five adversarial mutations.

All **10 pre-registered predictions** in `factory/project.json` (`KERNEL.P1`) held with **0 missed forecasts**:
- **11 Lean 4.21.0 modules** compiled together (`Core`, `Outcomes`, `Signed`, `Authority`, `Scoped`, `Behavior`, `Fiber`, `Effect`, `Bilattice`, `Evidence`, `BridgeIslands`) with **0 `sorry`** and **0 custom axioms** (every new proof in `Bilattice.lean`, all steering/handler/control proofs in `Effect.lean`, and islands 2–4 of `BridgeIslands.lean` use **zero axioms**; `Effect.Comp.bind_{pure,assoc}` use only Lean's standard `[Quot.sound]` via `funext`).
- **5/5 derived effect mechanisms** (`catch`/`raise`, local `set!` state, memoized `delay`/`force` thunk with cycle detection and error non-memoization, `assuming` two-world scoping, cooperative `fuel` metering) proved over one `Effect.Comp` tree with one-shot linear handlers and uncatchable steering signals.
- **5/5 previously separate Lean islands** formally embedded into Core Spine v2.
- **5/5 adversarial Lean mutations** rejected with Lean exit status `1`.
- **Executable Lion witness proof** (`evidence.lion.json`) verified with `proof/valid? = true`, `vacuous = false`, `wrongClaim = false`, and `violations = []`.

## 2. What Each Pillar Proves

| Module | Core Constructions | Key Proved Theorems & Controls |
|---|---|---|
| [Fiber.lean](../../proofs/kernel-v2/Fiber.lean) | `Morphism I J`, `Morphism.interfaces : Category Interface`, `mapTree`, `restrict J P`, `subMorphism`, `narrow` | Category laws (`id_comp`, `comp_id`, `comp_assoc`), functoriality (`mapTree_id`, `mapTree_comp`, `mapTree_bind`), `must_map`, `may_reflect`, `valid_transport`, `sub_may_iff`, `sub_must_iff`, `restrict_blocks_forbidden`, `narrow_commutes`, `Controls.eval_gated`, `Controls.weakenedGuard` |
| [Effect.lean](../../proofs/kernel-v2/Effect.lean) | `Outcome` (`ok \| err \| wait \| outOfFuel \| blocked`), `Comp`, `LinearHandler`, `runLinear`, `catchComp`, `stateHandler`, `thunkHandler`, `runAssuming`, `runFuel` | Monad laws, `catch_never_swallows_{wait,fuel,blocked}`, `linear_at_most_once`, `get_after_put`, `put_put`, `thunk_memo_once`, `thunk_error_not_memoized`, `thunk_cycle_detected`, `assuming_restores_world`, `assuming_nested`, `fuel_sufficient`, `fuel_exhaustion_uncatchable`, `Controls.swallowedSteering`, `Controls.multiShotLeak` |
| [Bilattice.lean](../../proofs/kernel-v2/Bilattice.lean) | `Bel := (lo, hi)` (`T`, `F`, `U`, `C`), `Consistent`, `leT`, `leK`, `neg`, `andB`, `orB`, `mayB`, `mustB` | `consistent_{and,or,neg}`, `{andB,orB,neg}_monoK`, `hole_blocks_proof`, `mayB_consistent`, `mustB_consistent`, `mustB_leT_mayB`, `{mayB,mustB}_monoK`, `hole_completion_sound`, `two_valued_embed`, `Controls.holeFalseCertainty`, `Controls.conflictLeak` |
| [Evidence.lean](../../proofs/kernel-v2/Evidence.lean) | `ProofKernel I`, `transportKernel`, `CertifiedProgram`, `Canonical.{Claim,Cert,checkCert}` | `transport_preserves_check`, `eraseCert`, `certifiedNonVacuous`, `mapCertified`, `Canonical.checkCert_sound`, `Controls.{vacuous_rejected,wrong_claim_rejected,stale_world_rejected,empty_farkas_rejected,valid_farkas_accepted}` |
| [BridgeIslands.lean](../../proofs/kernel-v2/BridgeIslands.lean) | Cross-island embeddings importing all 5 prior modules + all 4 Spine v2 modules | `island1_core_conservative` (`unified/Core` + `Outcomes`), `island2_signed_wfs_consistent` & `island2_signed_undecided_blocks_proof` (`signed/Signed`), `island3_authority_{safe,greatest,transport}` (`authority/Authority`), `island4_scoped_under_embed` (`requests/Scoped`), `island5_behavior_linear_embed` (`parity/Behavior`) |

## 3. Adversarial Mutation Verification

All five targeted faults were injected in memory into the Lean sources and verified to fail typechecking (`lean --stdin`, exit code `1`):
1. `weakened_eval_guard` (`Fiber.lean`): permitting `dynamicEval` in `ruleSafe` breaks `Controls.eval_gated`.
2. `collapsed_fuel_steering` (`Effect.lean`): collapsing `outOfFuel` into `blocked` inside `catchComp` breaks `catch_never_swallows_fuel`.
3. `dropped_bilattice_consistency` (`Bilattice.lean`): replacing `lo → hi` with `True` breaks `consistent_neg` and `not_consistent_C`.
4. `accepted_vacuous_cert` (`Evidence.lean`): letting `checkCert` accept `.vacuous _` breaks `checkCert_sound` and `vacuous_rejected`.
5. `leaked_assuming_world` (`Effect.lean`): returning `(r, edit w)` from `runAssuming` breaks `assuming_restores_world`.

## 4. Remaining Unknowns & Next Phase (`KERNEL.P2`)

Phase 1 intentionally keeps well-founded trees and a minimal canonical certificate AST (facts, conjunctions, and nonnegative Farkas sums). Three major areas remain open for Phases 2–4:
1. **Phase 2 (`KERNEL.P2` — next priority):** Mixed inductive/coinductive fixpoints (`μ`/`ν`), Weak and Strong Fairness (`WF`/`SF`), LTL/Büchi acceptance, stuttering-invariant refinement (`[A]_v`), and symbolic well-founded ranking liveness — unifying `cycle/Total.lean`, `parity/Behavior.lean` infinite runs, and `mode/Invariant.lean`.
2. **Phase 3 (`KERNEL.P3`):** Canonical JSON + exact `ℚ` + canonical records + inductive ADTs + Value-as-Schema + Lisp-in-Logic deferral + unified Datalog± Chase/EUF + CALM Z-sets + soundness of all ~8–9 canonical De Bruijn proof-kernel checker primitives (`rup`, `farkas/split`, `congruence`, `sos`, `induction/ranking`, `invariant`, `refinement`, `combine`).
3. **Phase 4 (`KERNEL.P4`):** Layer-B persistence/distribution algebras (bitemporal, excision, Prolly/Merkle 3-way merge, OCC/overlays) and executable reference semantics of the minimal core.

## 5. Replay Command

From the repository root with Bun and Lean 4.21.0 (`.lion/contexts/toolchain/bin/lean` or on `PATH`):

```bash
bun .lion/proofs/kernel-v2/replay.mjs
```
