# Lion Roadmap

Focused priorities for the unified 5-in-1 TypeScript kernel (`@lionlang/core@0.29.0`) and its ecosystem.

## 1. Unified 5-in-1 Kernel Foundation (Done — `v0.29.0`)
- [x] **Zero-dependency 5-in-1 `@lionlang/core`**: Lisp + exact rationals + one-shot algebraic effects + typed holes, 3/4-valued WFS Datalog± with non-forgeable lineage-isolated Skolems & EUF congruence, 9-checker De Bruijn proof kernel (`sat`/`lra`/`lia`/`sos`/`wfs`), TLA+/fairness/refinement state machines (`check-system`), active disambiguation (`disambiguate`), and Layer-B storage algebras (`bitemp/*`, `store/*`, `prolly-root`, `merge-kv3`) in 31 strict TS modules (`<= 600` LOC, 0 runtime deps, 201/201 `api_spec/v2` parity).
- [x] **1:1 Lean 4.21.0 formal foundation**: All 4 phases of `.lion/proofs/kernel-v2/` replayed with zero `sorry` and mutation suites rejecting every injected fault.
- [x] **Clean monorepo & legacy deletion**: Migrated all 13 workspace packages, `clients/python`, `api_spec/v2`, `docs-model`, `skills`, `factory`, and `policy` onto `@lionlang/core@0.29.0`, deleting legacy `specs/` self-hosting, `api_spec/v1/`, `test/bwc/`, and all runtime `effect` dependencies.
- [x] **First-principles documentation & `lionlang.dev` refresh**: Rewrote internal guidelines, Diátaxis docs, `llms.txt`, and `lionlang.dev` copy around the canonical v2 surface while preserving the Amber Oracle landing experience.

## 2. External Adoption & Verification (Active Focus)
- [ ] **External Open Factory Spec software factory**: Ship a standalone external factory built solely on published `@lionlang/core` + `@lionlang/cli`, letting real production friction guide `v0.30.0`.
- [ ] **Incremental Datalog & solver depth**: Add incremental Z-set view maintenance (DBSP-style delta propagation) and richer SMT/temporal theories backed by new Lean 4 `kernel-v2` theorems without breaking the 600-LOC module ceiling.
- [ ] **Fail-closed completeness polish**: Harden `groundedByKey` with injective JSON serialization (eliminating pipe-delimiter edge cases on pipe-containing rule/relation names) and evaluate deterministic Skolem ID stability across pre-eval `assuming` forks.

## 3. Agent Decision Documentation Protocol
- [x] **Phase 1 — Offline calibration (`bun run decisions:bench` + `decisions:replay`)**: Validated clean-context decision auditor calibration on adversarial fixtures and historical commits.
- [ ] **Phase 2 — Live 20-task trial (`bun run decisions:stats`)**: Collecting cross-worktree telemetry across 20 real tasks under `bun run verify` and `bun run decisions:audit`.
- [ ] **Phase 3 — Keep / Tune / Prune verdict**: Keep if code-fix-after-blocker ≥ 25% and model-override FP < 15%; otherwise tune or prune.
