# Architecture & Language Decisions

First-principles design decisions governing Lion's unified 5-in-1 TypeScript kernel (`@lionlang/core@0.29.0`) and monorepo architecture.

## 1. Language & Semantics

- **JSON S-expressions as canonical AST and wire format**: Every Lion program is valid JSON (`["op", ...args]`) with zero custom parser. Strings resolve lexically (or as `"?var"` logic variables inside logic forms); literals use `["quote", data]`, exact rationals use `["rat", num, den]`, algebraic data uses `["adt", ctor, ...args]`, and typed holes use `["hole", label]`.
- **One canonical form per concept**: Exactly 28 special forms and 50 primitives exist across `@lionlang/core` with zero synonym aliases or compatibility shims (`let`, `fn`, `if`, `match`, `delay`, `force`, `handle`, `perform`, `raise`, `catch`, `hole`, `prove`, `verify`, `check-system`, `disambiguate`).
- **Exact rational arithmetic (`Rational`)**: All numeric computation uses exact arbitrary-precision reduced rationals (`num: bigint`, `den: bigint > 0n`), eliminating floating-point drift in financial, Datalog, and proof-solver calculations.
- **Canonical total-order value algebra & Leibniz extensionality**: Every `Val` supports a strict total order (`valCmp`), structural equality (`valEq`), and injective canonical key (`valKey`) with `valCmp(a, b) === 0 <=> valEq(a, b) <=> valKey(a) === valKey(b)`. Pure primitives obey Leibniz's Law (`valEq(a, b) => valEq(f(a), f(b))`); plain-JSON boundaries (`json/encode`, `saveDatabase`, `eval`) carry zero hidden string provenance.
- **Explicit-frame CEK trampoline & linear algebraic effects**: Tail calls, higher-order collection loops (`map`, `filter`, `fold`), and delimited one-shot handlers (`handle`/`perform`) execute in O(1) JS stack space with fuel metering and capability-gated effect interfaces (`PURE_RULE_INTERFACE` for deferred rule `when`/`bind`).

## 2. Logic, Proof Kernel & Temporal Verification

- **Three-valued WFS Datalog± over the 4-valued Belnap bilattice (`Bel`)**: Van Gelder alternating fixpoint `(lo, hi)` over CALM Z-sets yields `bel/T`, `bel/F`, `bel/U` (cycles or non-convergence), and `bel/C` (rigid-constant EGD conflict), with isolated per-phase `hiAtoms`/`loAtoms` maps, non-mutating `assuming`, and causal `why` explanations.
- **Non-forgeable existential Skolems (`exists` + EGD congruence)**: Existential witnesses are minted exclusively via internal `vSkolem` backed by module-private `WeakMap`s (`SKOLEM_BRANDS`, `ENGINE_LINEAGES`) + `Object.freeze`, per-rule monotonic UIDs (`ruleUids`, inherited on `clone()` only for pre-existing rules), and injective `JSON.stringify` keys. Foreign `{ $unknown: N }` literals and Skolems from unrelated engines or post-fork rules can never collide with or forge DB-minted witnesses.
- **Untrusted solver / trusted De Bruijn proof kernel (`prove` / `verify`)**: CDCL SAT/RUP, exact-Q Farkas LRA, Gomory-split LIA, LDL^T SOS polynomials, EUF congruence, and grounded WFS derivations (`WfsCert`) are produced by untrusted solvers and checked by a tiny 9-checker kernel before registration, with DB-version staleness guards.
- **TLA+ / LTL state machines & active disambiguation (`check-system` / `disambiguate`)**: Explicit finite-state safety, Tarjan SCC weak/strong fairness liveness with ranking certificates, stuttering refinement, safety-only symmetry, and minimax distinguishing-probe selection run directly inside `@lionlang/core`.

## 3. Storage, Architecture & Repository Boundaries

- **Unified zero-dependency TypeScript kernel (zero self-hosting)**: `@lionlang/core` comprises 31 flat, strict TypeScript modules (`<= 600` LOC each, 0 runtime dependencies, 201/201 `api_spec/v2` exports) mapped 1:1 to machine-checked Lean 4.21.0 proofs in `.lion/proofs/kernel-v2/` (`leanZeroSorry: true`). Legacy `specs/` self-hosting and runtime `effect` dependencies were completely removed across all 13 workspace packages.
- **Layer-B storage algebras**: History-independent SHA-256 Prolly Merkle roots (`prolly-root`), CALM Z-sets, three-way semantic merge (`merge-kv3`), bitemporal `(tx, valid)` logs with physical excision and audit trails (`bitemp/*`), and OCC `VersionedStore` (`store/*`) live in core and pair with durable adapters in `@lionlang/store` and `@lionlang/server`.
- **Single-source living documentation & architecture**: All website pages, `llms.txt`, `README.md`, `AGENTS.md`, `CLAUDE.md`, and `guidelines/*.md` compile from `docs-model/` via `bun run docs`; package dependencies and invariants are checked continuously by `bun run policy`, `bun run scoreboard`, and `bun run verify`.
