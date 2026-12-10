# Lion Roadmap

Focused priorities for making Lion simpler, sharper, and effortless to adopt outside this repository.

## 1. Adoption & Developer Ergonomics
- **Zero-friction `@lionlang/core` root entrypoint (`"."`)**: Expose `evaluate`, `createDb`, `check`, `why`, `assuming`, and `stdlib` directly with plain Promise ergonomics (alongside `@lionlang/core/effect`), and narrow the 181 internal subpath exports to a small semver-stable public API.
- **Typed TypeScript authoring DSL**: Ship a lightweight typed builder (`l.rule(...)`, `l.query(...)`, `l.why(...)`, `l.assuming(...)`) that compiles to canonical Lion JSON with full IDE autocomplete, plus an optional human-editable surface syntax round-tripper.
- **Multi-file module / import linker**: Deterministic imports or static bundling for reusable Lion rule libraries across files.
- **Crisp 1-page landing README**: Lead with *why Lion* (vs. OPA/Rego, JSONLogic, Cedar, SQLite, Z3) and 3 runnable 10-line examples before deep architecture details.

## 2. Language & Proof Capabilities
- **`why` as the primary UI**: Make every evaluated answer and absent query in `@lionlang/repl` and `@lionlang/ui` click-to-inspect its live derivation/refutation tree.
- **Adversarial proof universes**: Verify `proof/prove` comprehensiveness claims against independently constructed scope universes so vacuous partitions cannot slip through.
- **Time-travel `assuming` & specification mining**: Query counterfactuals over historical database snapshots and surface candidate invariants directly from observed facts for human confirmation.
- **Progressive formalization & typed-hole live evaluation**: Deepen `incomplete` typed-hole (`func/hole`) workflows inside `@lionlang/repl`.

## 3. External Validation
- **One real, external-facing reference app + public benchmarks**: Build and test one real-world application (e.g., auditable pricing/compliance guardrails or verifiable agent policy engine) using *only* the published `@lionlang/core` + `@lionlang/cli` packages, paired with honest benchmarks against OPA/Rego, JSONLogic, and SQLite.
