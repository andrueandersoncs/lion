# Changelog

All notable changes to Lion are documented here. (Pre-rewrite `0.1.0`–`0.28.0` release records live in Git history and `history/releases/`.)

## [0.30.0] — Verified Proofs, Airtight Permissions, Multi-Tenant Hosting & Leaner Core

Ships `@lionlang/core@0.30.0`, `@lionlang/cli@0.30.0`, `@lionlang/ui@0.7.0`, `@lionlang/typesafe-ai@0.4.0`, `@lionlang/store@0.3.0`, `@lionlang/contracts@0.3.0`, `@lionlang/server@0.3.0`, and `@lionlang/factory@0.3.0`.

### Added
- **`@lionlang/core@0.30.0`** (44 modules, 19,596 LOC, 0 runtime deps, 208/208 `api_spec/v2` exports, 8/8 Lean 4.21.0 `kernel-v2` replays):
  - **Lean 4.21.0 Phases 5 & 6 (`EffectWP`, `CheckerSoundnessV2`, `ExtendedCore`)**: Effect weakest-precondition & refinement proofs (`prove` `"wp"`, `"refine"`), Nelson-Oppen EUF/SMT combination (`prove` `"euf"`, `"smt"`, `"combine"`), and `k-induction` safety checking (`check-system` `"k-induction"`, refusing specs containing typed holes).
  - **Option A Stratified WFS+EGD + Runtime `Val`-Entry Normalization (`StratifiedEgdWfs.lean`, 57 zero-choice theorems, 20/20 mutations rejected)**: Sound Mode-1 three-valued semantics under EGDs with non-forgeable `$opaque` liar-sentinel certificates, Robinson MGU structural unification, and deletion of syntactic AST hoisting.
  - **Single-State CEK Capability Monotonicity (`CapCek.lean`, 14 zero-choice theorems)**: Delimited `assuming`, `mBindCap` time-of-use capability checks across all 11 special forms + `rule`/`query`, nested `reinstall` `handle.ownerCaps` narrowing, root cap-guard on external `evalComp` `perform`, and opaque `resume` values (removing the unguarded public `resume.fn` closure).
  - **Language & Storage**: First-class mutual recursion via `letrec` and open-ended bitemporal validity (`BiRecord.validTo: bigint | null`, `[validFrom, +∞)`).
- **`@lionlang/server@0.3.0`**: Multi-tenant `scopeDomain` isolation across stores, receipts, checkpoints, and GC, plus cooperative `maxDurationMs` duration limits and `maxFacts` session budgets.
- **Verification & Tooling**: C++ `Kernel.Environment.addDecl` Lean map verifier (`35` modules, `176` verified theorems, `20/20` live exploit self-tests rejected), shrink-only `@lionlang/core` complexity budgets, Bun/TypeScript `knowledge-sources.ts` + `--seal-app`, and automated `foreign-package-script` policy enforcement across `packages/`.
- **`@lionlang/cli@0.30.0`, `@lionlang/ui@0.7.0`, `@lionlang/typesafe-ai@0.4.0`, and `@lionlang/{store,contracts,factory}@0.3.0`**: Updated and verified onto `@lionlang/core@0.30.0` (including `why-planner-helpers` `hiCong` steering alignment and CLI execution-limit/profiler updates).

## [0.29.1] — Short-Circuiting Boolean Forms, S-Expression Formatting & 22-App Audit

Ships `@lionlang/core@0.29.1`, `@lionlang/cli@0.29.1`, `@lionlang/ui@0.6.1`, `@lionlang/typesafe-ai@0.3.1`, `@lionlang/store@0.2.1`, `@lionlang/contracts@0.2.1`, `@lionlang/server@0.2.1`, and `@lionlang/factory@0.2.1`.

### Changed
- **`@lionlang/core@0.29.1`** (31 modules, 11,981 LOC, 0 runtime deps, 4/4 Lean 4.21.0 `kernel-v2` replays):
  - Promoted `and` and `or` from eager primitives to short-circuiting strict-boolean special forms (`30` canonical special forms, `48` canonical primitives), enabling idiomatic guard patterns like `["and", ["=", status, "unsat"], ["get", ["verify", certId], "ok"]]`.
  - Upgraded `formatLionProgram` to canonical S-expression JSON layout (head-inline forms, readable inline spacing, hugged closing brackets, exact object key order).
  - Fixed `analyze()` to bind recursive `let`-bound `fn` identifiers in their own body scope, matching `eval()`.
- **`@lionlang/ui@0.6.1`**:
  - Replenished per-turn evaluation fuel (`DEFAULT_UI_FUEL_BUDGET = 250_000`) on `load`, `step`, `dispatch`, and `render` in `createUiSession`.
  - Updated verified `unsat` proof badge copy to `no counterexample · verified`.
  - Upgraded standalone artifact source inspection to canonical S-expression JSON formatting and aligned dark obsidian-zinc styling.
- **`@lionlang/cli@0.29.1` & outer packages (`store`, `contracts`, `typesafe-ai`, `server`, `factory`)**: Rebuilt and synchronized onto `@lionlang/core@0.29.1` and `@lionlang/ui@0.6.1`.

## [0.29.0] — Unified 5-in-1 Kernel Rewrite

Ships `@lionlang/core@0.29.0`, `@lionlang/cli@0.29.0`, `@lionlang/ui@0.6.0`, `@lionlang/typesafe-ai@0.3.0`, `@lionlang/store@0.2.0`, `@lionlang/contracts@0.2.0`, `@lionlang/server@0.2.0`, and `@lionlang/factory@0.2.0`.

### Added
- **Unified 5-in-1 `@lionlang/core` (31 strict TS modules, 11,839 LOC, 0 runtime dependencies, 201/201 `api_spec/v2` exports)**:
  - **Lisp Core**: Exact arbitrary-precision rationals (`rat`), canonical total-order values (`valCmp`/`valEq`/`valKey`), ADTs (`adt`, `match`), O(1)-stack CEK trampoline for tail recursion and `map`/`filter`/`fold`, one-shot linear algebraic effects (`handle`, `perform`, `raise`, `catch`), cycle-safe thunks (`delay`, `force`), typed holes (`hole`), and capability-gated `eval`.
  - **3/4-Valued WFS Datalog±**: Van Gelder alternating fixpoint `(lo, hi)` over CALM Z-sets and Belnap 4-valued truth (`bel/T`, `bel/F`, `bel/U`, `bel/C`), existential Skolems (`exists`) with non-forgeable module-private `WeakMap` lineage + per-rule UID isolation and injective `JSON.stringify` keys, EUF congruence bridges & rigid-constant conflict detection, deferred rule-safe `when`/`bind`, non-mutating `assuming`, causal `why`, and `saveDatabase`/`loadDatabase`.
  - **De Bruijn Proof Kernel & Solvers**: 9-checker trusted verification kernel (`verify`) certifying CDCL SAT/RUP (`sat`), exact-Q Farkas LRA (`lra`), Gomory-split LIA (`lia`), LDL^T SOS polynomials (`sos`), EUF congruence, and grounded WFS derivations (`wfs`) via `prove`.
  - **TLA+ / LTL State Machines & Active Disambiguation**: Explicit safety, Tarjan SCC WF/SF fair liveness with ranking certificates, stuttering refinement, safety-only symmetry (`check-system`), and minimax distinguishing-probe selection (`disambiguate`).
  - **Layer-B Storage Algebras**: Bitemporal `(tx, valid)` log with physical excision and audit trail (`bitemp/*`), SHA-256 Prolly Merkle roots (`prolly-root`), 3-way semantic merge (`merge-kv3`), and OCC `VersionedStore` (`store/*`).
- **1:1 Lean 4.21.0 formal foundation** in `.lion/proofs/kernel-v2/` (4 replayable phases, `leanZeroSorry: true`, 22/22 adversarial mutations rejected).
- **Canonical `api_spec/v2/`** covering all 201 `@lionlang/core` exports and 26 `@lionlang/cli` symbols.

### Changed
- Migrated all 13 workspace packages (`core`, `cli`, `store`, `contracts`, `arch`, `factory`, `server`, `ui`, `repl`, `typesafe-ai`, `examples`, `site-runtime`, `metrics`), `clients/python`, `skills/`, `docs-model/`, `factory/`, and `policy/` onto `@lionlang/core@0.29.0`.
- Rewrote internal developer docs (`AGENTS.md`, `CLAUDE.md`, `README.md`, `DECISIONS.md`, `ROADMAP.md`, `guidelines/*.md`), Diátaxis website docs (`docs-model/pages/`), blog (`docs-model/blog/`), and `lionlang.dev` copy from first principles around the canonical v2 surface.

### Removed
- Completely deleted legacy self-hosted `@lionlang/core` (`230 → 31` files, `97,848 → 11,839` LOC, −87.9%), `specs/`, `api_spec/v1/`, `test/bwc/`, v1 blog posts, legacy subpath entrypoints (`@lionlang/core/{evaluation,modules,logic,effect,dsl,errors,analysis}`), and all runtime `effect` / `@effect/*` dependencies across workspace packages.
