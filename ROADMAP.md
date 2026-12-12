# Lion Roadmap

Focused priorities for making Lion simpler, sharper, and effortless to adopt outside this repository.

## 1. Adoption & Developer Ergonomics (Done)
- [x] **Zero-friction `@lionlang/core` root entrypoint (`"."`)**: `createSession`, `evalLion`, `evalLionSync`, `query`, `find`, `why`, `assuming`, `prove`, `check`, `snapshot`, `loadDatabase`, unwrapped errors, and `safeStdlib` defaults alongside `@lionlang/core/effect`.
- [x] **Typed TypeScript authoring DSL (`@lionlang/core/dsl`)**: Fluent `l.*` builder with `l.rel` compile-time relation arity checking, branded `LogicVar<Name>`, inferred `query()` row types, and canonical JSON output (no separate custom text surface syntax).
- [x] **Multi-file static module linker**: Pure `bundleProgram` / `bundleProgramSync` in `@lionlang/core` + `lion bundle` CLI command and automatic import linking in `lion` / `lion check`.
- [x] **Crisp 1-page landing README & npm README**: Category positioning vs. OPA/Rego, JSONLogic, Cedar, SQLite, and Z3 plus runnable `why`, `assuming`, and `proof/prove` examples.

## 2. Language & Proof Capabilities
- [x] **`why` as the primary UI**: Every evaluated answer and absent query in `@lionlang/repl` and `@lionlang/ui` opens its live derivation/refutation tree.
- [x] **Adversarial proof universes & specification mining**: Independently built scope universes and candidate invariant mining.
- [x] **Progressive formalization & typed-hole live evaluation**: Deepen `incomplete` typed-hole (`func/hole`) workflows inside `@lionlang/repl` (contextual & live-scope fill candidates, validated custom Lion JSON fill input, fill-all-empty action, automatic re-evaluation on fill, live completion status badges, and 4 `verifyUiTree`-verified presets).

## 3. External Validation (Active Focus)
- [ ] **External Open Factory Spec (`warpdotdev/open-factory-spec`) software factory**: Build and ship a standalone external factory using *only* the published `@lionlang/core` + `@lionlang/cli` packages, letting real production friction drive `v0.29.0`.
- [x] **Honest public benchmarks**: Compare Lion head-to-head against OPA/Rego, JSONLogic, and SQLite on latency, exact-rational accuracy, `why` audit trails, `assuming` dry-runs, and static proofs (`docs-model/blog/lion-vs-opa-jsonlogic-sqlite-benchmarks.json`).

## 4. Agent Decision Documentation Protocol
- [x] **Phase 1 — Offline calibration (`bun run decisions:bench` + `decisions:replay`)**: Validated `gemini-4-hydrogen-low` clean-context auditor on 12 adversarial fixtures (12/12 passed, 100% omission & laundering recall, 0% clean FP, 100% grounding) and 15 historical commits (100% grounding, 0 chore/refactor noise, caught undocumented `l.pull` parameter swap in `76583b35a`).
- [ ] **Phase 2 — Live 20-task trial (`bun run decisions:stats`)**: Track 1 Datalog policy + Track 2 `decision-audit` wired into `bun run verify`, `scoreboard`, `context`, `agent-hook`, and `guidelines/decisions.md`; collecting cross-worktree telemetry across 20 real tasks.
- [ ] **Phase 3 — Keep / Tune / Prune verdict**: Keep if code-fix-after-blocker ≥ 25% and model-override FP < 15%; otherwise tune model/triggers or prune.
