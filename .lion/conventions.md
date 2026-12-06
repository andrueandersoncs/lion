# Lion Monorepo Architecture Conventions (`.lion/conventions.md`)

These repo-owned rules govern Lion's living architecture model in `.lion/model.json` and `.lion/evidence.json`.

## 1. Modeling Granularity

- **Node unit:** Each workspace package under `packages/*` is modeled as a single `node` keyed by its `package.json` `name` (e.g., `@lionlang/core`, `@lionlang/cli`, `@lionlang/ui`).
- **Edge unit:** Cross-package non-test source imports (`from "@lionlang/<pkg>..."` or relative cross-package `../<other-pkg>/...`) are modeled as `(edge src tgt "import" "observed" "")`. Intra-package relative imports, test-only imports (`*.test.ts`, `tests/`), Node built-ins (`node:*`), and third-party npm dependencies are intentionally omitted from the package-level dependency graph.
- **Evidence separation:** Verbatim code-snippet anchors live exclusively in `.lion/evidence.json` (never interleaved in `.lion/model.json`), verified byte-for-byte by `lion anchor check --reflexion`.

## 2. Logical Layers & Nested Groups

| Group ID | Parent | Label | Packages |
| --- | --- | --- | --- |
| `platform` | `""` | Lion Platform | *(nested container for `foundation` and `runtime-libs`)* |
| `foundation` | `platform` | Core Foundation | `@lionlang/core` |
| `runtime-libs` | `platform` | Runtime Libraries | `@lionlang/ui`, `@lionlang/typesafe-ai`, `@lionlang/rex` |
| `surfaces` | `""` | User Surfaces | `@lionlang/cli`, `@lionlang/repl`, `@lionlang/site-runtime` |
| `applications` | `""` | Agent & Examples | `@lionlang/agent`, `@lionlang/examples` |
| `tooling` | `""` | Repo Tooling | `@lionlang/metrics`, `@lionlang/history` |

## 3. Team-Owned Architectural Invariants (Immutable)

The following invariants are enforced as executable Lion Datalog rules (`in_cycle`, `layer_violation`) in `.lion/model.json` and verified continuously in CI (`packages/cli/src/tests/lion-self-arch.test.ts`):

1. **Acyclic workspace graph:** `in_cycle` MUST be empty across all packages.
2. **Core purity:** `foundation` (`@lionlang/core`) MUST NEVER import `runtime-libs`, `surfaces`, `applications`, or `tooling` (core evaluates strictly in memory with zero outer-package dependencies).
3. **Runtime library isolation:** `runtime-libs` (`@lionlang/ui`, `@lionlang/typesafe-ai`) MUST NEVER depend on `surfaces`, `applications`, or `tooling`.
4. **Surface / Application boundary:** Neither `surfaces` nor `applications` may import private repo `tooling` (`@lionlang/metrics`, `@lionlang/history`).

## 4. Judgment-Call Promotion Loop

Whenever a PR adds a new package, moves a dependency across layers, or refactors an anchored file:
1. Surgically update only the affected facts in `.lion/model.json` and anchors in `.lion/evidence.json`.
2. Run `lion fmt .lion/model.json .lion/evidence.json` and `lion anchor check --root . --reflexion`.
3. Never weaken or remove a `forbidden_edge` invariant to silence a failing check — fix the violating import or record an explicit design decision in `history/notes/` first.

## 5. Component-Level `file_exposed` Surfaces, Cycle Baseline & Advisory Cohesion

Beyond package-level boundaries, `.lion/model.json` declares component-level Datalog rules (`comp_imports`, `comp_reaches`, `comp_in_cycle`, `new_comp_cycle`, `stale_comp_cycle_baseline`, `surface_violation`, `ext_caller_comp`, `gravity_well`) enforced by `policy/invariants/component-boundaries.json`:

1. **Closed public `file_exposed(comp, file)` surfaces:** Any component declaring one or more `file_exposed` facts enforces a closed public API surface. Cross-component imports targeting an unexposed file inside that component derive `surface_violation` and fail `bun run policy`.
2. **Shrink-only component cycle baseline (`comp_cycle_baseline`):** Pre-existing brownfield intra-package component SCCs (`core/{errors,evaluation,logic,modules,schemas}`) are frozen under a set-inclusion baseline (`metrics/{(root),policy}` was broken and removed from the baseline). Any component outside `comp_cycle_baseline` entering an intra-package component cycle derives `new_comp_cycle` and fails `bun run policy`, and any baselined component no longer in a cycle derives `stale_comp_cycle_baseline` and fails `bun run policy` until removed so broken cycles automatically lock in the shrink.
3. **Advisory cohesion diagnostics:** Non-exposed gravity wells (`>= 3` external caller components) and Clauset-Newman-Moore greedy modularity split clusters (`>= 12` files, `Q >= 0.30`, `>= 2` clusters of size `>= 3`) are reported in `bun run quality` strictly as advisory guidance, never hard-blocking CI.
