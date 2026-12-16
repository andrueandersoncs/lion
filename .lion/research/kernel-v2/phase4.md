# Phase 4 Report: Layer-B Storage Algebras, Executable 5-in-1 Reference Core & Active Disambiguation (`KERNEL.P4`)

**Goal:** `KERNEL.V2` ([scope.md](scope.md))  
**Prior Phases:** `KERNEL.P1` ([phase1.md](phase1.md)), `KERNEL.P2` ([phase2.md](phase2.md)), `KERNEL.P3` ([phase3.md](phase3.md))  
**Study:** `KERNEL.P4` (selected question: `stage_four_completion`)  
**Lean Proofs:** [BitemporalStorage.lean](../../proofs/kernel-v2/BitemporalStorage.lean), [ProllyMerge.lean](../../proofs/kernel-v2/ProllyMerge.lean), [ReferenceCore.lean](../../proofs/kernel-v2/ReferenceCore.lean), [BridgeStorage.lean](../../proofs/kernel-v2/BridgeStorage.lean)  
**Executable Witness & Replay:** [phase4-evidence.lion.json](../../proofs/kernel-v2/phase4-evidence.lion.json), [phase4.mjs](../../proofs/kernel-v2/phase4.mjs), [phase4-transcript.jsonl](../../proofs/kernel-v2/phase4-transcript.jsonl)

## 1. Headline Result

One unified stage four layer proves independent time slicing, audit safe removal, order invariant hash roots, three way merge conflicts, optimistic commit isolation, an executable reference core and probe synthesis across four linked modules and rejects six mutations.

All **10 pre-registered predictions** in `factory/project.json` (`KERNEL.P4`) held with **0 missed forecasts** — completing the entire 4-phase `KERNEL.V2` mathematical foundation (**40/40** pre-registered `KERNEL.P1`–`P4` forecasts matched, **0** missed, **22/22** adversarial Lean mutations rejected, **18** new Lean 4.21.0 modules with **0 `sorry`** and **0 custom axioms**, bridging **15 prior module families**: 10 previously disconnected `import Std`-only islands + 5 `Core`-connected modules):
- **23 Lean 4.21.0 modules** compiled together in Phase 4 (`Core`, `Outcomes`, `Signed`, `Strategy`, `Seed`, `Commit`, `Teach`, `Conflict`, `Fiber`, `Effect`, `Bilattice`, `Evidence`, `Temporal`, `Fairness`, `Refinement`, `CanonicalData`, `ChaseEUF`, `CalmZSet`, `DeBruijnKernel`, `BitemporalStorage`, `ProllyMerge`, `ReferenceCore`, `BridgeStorage`) with **0 `sorry`** and **0 custom axioms**.
- **Layer-B Persistence & Distribution Algebras** proved compositionally over Layer-A `CalmZSet` & `CanonicalData`: bitemporal `(tx, valid)` commutation & history immutability, audit-preserving physical excision (strictly separated from logical retraction that leaks past `asOfTx`), history-independent content-addressed Prolly/Merkle roots & tamper detection, commutative 3-way CALM Z-set merge & explicit overwrite conflict detection, and OCC stale-write rejection & non-mutating overlay isolation.
- **Executable 5-in-1 Layer-A Reference Semantics & Active Disambiguation (Decisions #10 & #11)**: total fuel-bounded `evalCore` unifying Lisp, exact `ℚ`, Value-as-Schema, uncatchable steering signals, Datalog facts, counterfactual `assuming`, and De Bruijn proof checking (`evalCore_cert_sound`), plus bootstrap preservation (`bootstrap_preserves_semantics`), Ken Thompson trusting-trust trojan refutation (`Controls.unverified_trojan_detected`), and sound & complete abstract distinguishing-probe synthesis (`active_disambig_sound`, `active_disambig_complete`, `active_disambig_none_iff`).
- **4 more prior Lean modules bridged** (`seed/Seed.lean`, `commit/Commit.lean`, `disclosure/Teach.lean`, `conflict/Conflict.lean`), bringing cumulative bridged prior module families across Phases 1–4 to **15** (10 previously disconnected islands + 5 `Core`-connected modules).
- **6/6 adversarial Phase 4 Lean mutations** rejected with Lean exit status `1`.
- **Executable Lion witness proof** (`phase4-evidence.lion.json`, exercising non-mutating `assuming` overlays, storage safety checks, OCC stale-rev SMT refutation, and active disambiguation probe synthesis) verified with `verified = true`, `vacuous = false`, `wrongClaim = false`, `distinguishingProbes = [{ p: "p1" }]`, and `violations = []`.

## 2. What Each Phase 4 Module Proves

| Module | Core Constructions | Key Proved Theorems & Controls |
|---|---|---|
| [BitemporalStorage.lean](../../proofs/kernel-v2/BitemporalStorage.lean) | `BiEvent`, `sliceTx`, `sliceValid`, `materialize`, `queryBi`, `AuditedStore`, `excise`, `OccStore`, `occCommit`, `Overlay` | `bitemporal_slice_commute`, `bitemporal_history_immutable`, `excise_erases_all_views`, `excise_preserves_other_keys`, `excise_preserves_audit`, `occ_stale_write_rejected`, `occ_sequential_conflict_control`, `overlay_isolation`, `Controls.retraction_leaks_past_tx_vs_excision` |
| [ProllyMerge.lean](../../proofs/kernel-v2/ProllyMerge.lean) | `HashAlg`, `CollisionFree`, `prollyRoot` over `canonFields (canonFieldList fs)`, `zMerge3`, `kvMerge3Cell` | `prolly_history_independent_swap`, `prolly_nested_rat_canonical`, `prolly_nested_obj_canonical`, `merkle_tamper_detection`, `zMerge3_comm`, `zMerge3_{left,right}_id`, `zMerge3_disjoint_exact`, `zMerge3_calm_monotone`, `kvMerge3_comm_ok`, `Controls.divergent_overwrite_conflicts` |
| [ReferenceCore.lean](../../proofs/kernel-v2/ReferenceCore.lean) | Minimal executable 5-in-1 `CoreExpr` + fuel-bounded `evalCore`, `SemanticPreserving`, `Separates` + `findDistinguishingProbe` | `evalCore_zero_fuel`, `evalCore_deterministic`, `evalCore_catch_never_swallows_{wait,blocked,fuel}`, `evalCore_assuming_isolated`, `evalCore_cert_sound`, `bootstrap_preserves_semantics`, `Controls.unverified_trojan_detected`, `active_disambig_{sound,complete,none_iff}`, `Controls.active_disambig_finds_minimal_probe` |
| [BridgeStorage.lean](../../proofs/kernel-v2/BridgeStorage.lean) | Cross-module bridges over Phases 1–4 + `Seed`, `Commit`, `Teach`, `Conflict` | `bridge1_seed_merge_preserves_outcome` (**0 axioms**), `bridge2_commit_firstHit_outcome` (**0 axioms**), `bridge3_teach_active_disambig`, `bridge4_conflict_monotone_zset` |

## 3. Adversarial Mutation Verification

All six targeted faults were injected in memory into the Lean sources and verified to fail typechecking (`lean --stdin`, exit code `1`):
1. `broken_excision_filter` (`BitemporalStorage.lean`): skipping the physical excision filter breaks `excise_erases_all_views` and `Controls.retraction_leaks_past_tx_vs_excision`.
2. `broken_occ_stale_guard` (`BitemporalStorage.lean`): bypassing `expectedRev = st.rev` breaks `occ_stale_write_rejected` and `occ_sequential_conflict_control`.
3. `broken_prolly_canonicalization` (`ProllyMerge.lean`): skipping `canonFieldList` inside `prollyRoot` breaks `prolly_nested_rat_canonical` and `prolly_nested_obj_canonical`.
4. `silenced_merge3_conflict` (`ProllyMerge.lean`): silently preferring `left` instead of returning `.conflict` breaks `Controls.divergent_overwrite_conflicts`.
5. `swallowed_wait_in_reference_core` (`ReferenceCore.lean`): letting `.cCatch` catch `.wait` breaks `evalCore_catch_never_swallows_wait`.
6. `broken_active_disambig_predicate` (`ReferenceCore.lean`): inverting `obs p h1 ≠ obs p h2` breaks `active_disambig_sound`, `active_disambig_complete`, and `Controls.active_disambig_finds_minimal_probe`.

## 4. Cumulative 4-Phase `KERNEL.V2` Summary

| Phase | Study | New Lean Modules | Prior Modules Bridged | Forecasts Matched | Mutations Rejected | Replay Command |
|---|---|---:|---:|---:|---:|---|
| Phase 1 — Core Spine v2 | `KERNEL.P1` | 5 | 5 | 10/10 | 5/5 | `bun .lion/proofs/kernel-v2/replay.mjs` |
| Phase 2 — Temporal & Fairness | `KERNEL.P2` | 4 | +2 (3 bridged) | 10/10 | 5/5 | `bun .lion/proofs/kernel-v2/phase2.mjs` |
| Phase 3 — Canonical Algebra & 9 Checkers | `KERNEL.P3` | 5 | +4 | 10/10 | 6/6 | `bun .lion/proofs/kernel-v2/phase3.mjs` |
| Phase 4 — Storage Algebras & Reference Core | `KERNEL.P4` | 4 | +4 | 10/10 | 6/6 | `bun .lion/proofs/kernel-v2/phase4.mjs` |
| **Total (`KERNEL.V2`)** | **4 studies** | **18** | **15 families (10 disconnected islands + 5 Core-connected)** | **40/40** | **22/22** | All 4 replay scripts pass (`0 sorry`, `0` custom axioms) |
