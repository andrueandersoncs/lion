<!-- Written from the repository's README.md by `bun run --cwd packages/site-runtime docs`. Edit README.md, not this file. -->

# Lion

Lion is a JSON-native Lisp with an in-memory Datalog logic database, exact rational arithmetic, counterfactual queries (`assuming`), causal explanations (`why`), and a zero-binary proof kernel (`proof/prove`). Every Lion program is valid JSON — diffable in Git, verifiable statically with `lion check`, and embeddable in Bun, Node, or any browser Web Worker.

## Why Lion?

| Capability | **Lion** | OPA / Rego | JSONLogic | Cedar | SQLite | Z3 |
|---|---|---|---|---|---|---|
| Valid JSON AST (zero custom parser) | Yes | No | Yes | No | No | No |
| Recursive Datalog rules & aggregates | Yes | Partial | No | No | CTEs | No |
| Exact rationals & integers (`1/3`, `2^53+1`) | Yes | No (float) | No (float) | Int64 | No | Yes |
| Positive **and** negative `why` trees | Yes | No | No | No | No | Unsat core |
| Non-mutating `assuming` counterfactuals | Yes | No | No | No | Savepoints | Push/Pop |
| Zero-binary SMT / invariant proofs | Yes | No | No | Analyzer | No | Native C++ |
| Runs in-memory in browser Web Workers | Yes | WASM | Yes | WASM | WASM | WASM |

## Quickstart

```bash
npm install @lionlang/core
```

Use `createSession()` with the typed TypeScript DSL (`@lionlang/core/dsl`) — no Effect imports required (`@lionlang/core/effect` is also exported for Effect v4 callers):

```ts
import { createSession } from "@lionlang/core";
import { l } from "@lionlang/core/dsl";

const stage = l.rel("stage", ["id", "status"] as const, { key: ["id"] });
const ready = l.rel("ready", ["id"] as const);
const session = createSession();

await session.eval(
  l.begin(
    stage.decl,
    ready.decl,
    l.fact(stage("task-1", "pending"), stage("task-2", "approved")),
    l.rule(ready(l.var("id")), stage(l.var("id"), "approved"))
  )
);

const rows = await session.query(ready(l.var("id"))); // [{ id: "task-2" }]
const preview = await session.assuming([l.fact(stage("task-1", "approved"))], l.find(l.var("id"), ready(l.var("id")))); // ["task-1", "task-2"]
const whyNo = await session.why(ready("task-1")); // { absent: ["ready", "task-1"], but: { ... } }
```

## Three Things Lion Does Together

1. **Causal `why` for both true and false results**: `session.why(ready("task-2"))` returns the derivation tree down to base facts; `session.why(ready("task-1"))` explains exactly which rule premise failed.
2. **Zero-mutation `assuming` dry-runs**: `session.assuming([l.fact(...), l.retract(...)], expr)` evaluates policies, queries, or `snapshot()` previews against a hypothetical database state without mutating the live database.
3. **Exact-rational `proof/prove`**: Prove arithmetic bounds and transition invariants in pure JS with exact rationals (`["proof/prove", ["not", ["and", ["value/integer?", "?m"], ["number/greaterThan", "?m", 10], ["number/lessThan", "?m", 5]]]]`), returning machine-checkable proof certificates.

## Curated `@lionlang/core` Entrypoints (10 Exports)

| Subpath | Purpose |
|---|---|
| `@lionlang/core` | Promise/sync facade (`createSession`, `evalLion`, `query`, `find`, `why`, `assuming`, `prove`, `check`, `snapshot`, `loadDatabase`, `bundleProgram`) |
| `@lionlang/core/effect` | Effect v4 runtime (`run`, `runWithMetrics`, `watch`, journals, CALM, ontology, reconciler) |
| `@lionlang/core/dsl` | Fluent typed `l` builder (`l.rel`, `l.var`, `l.rule`, `l.assuming`, `l.why`, `l.prove`) |
| `@lionlang/core/logic` | `LogicDatabase`, Datomic views, Prolly trees, WAL, solvers, CALM, ontology, reconciler |
| `@lionlang/core/evaluation` | Evaluator, JSON/wire codecs, incomplete hole execution, limits, profiler |
| `@lionlang/core/analysis` | Static analyzer, pointer diagnostics, lint rules, RFC 6902 autofix, static module bundler |
| `@lionlang/core/modules` | Standard library registries (`stdlib`, `safeStdlib`, `UNSAFE_STDLIB_NAMES`) |
| `@lionlang/core/numbers` | Exact rational/decimal math and `NotJson` guard |
| `@lionlang/core/schemas` | Effect Schema AST validators and `SPECIAL_FORM_NAMES` |
| `@lionlang/core/errors` | Typed error classes (`LogicError`, `PermissionError`, `ConflictError`) |

## More

This page is the language part of [the README of Lion's repository](https://github.com/andrueandersoncs/lion#readme). That README goes on to:

- [Command Line (12 Subcommands)](https://github.com/andrueandersoncs/lion#command-line-12-subcommands)
- [Project database](https://github.com/andrueandersoncs/lion#project-database)
- [Engineering evidence](https://github.com/andrueandersoncs/lion#engineering-evidence)
- [Make this true](https://github.com/andrueandersoncs/lion#make-this-true)
- [Workspace Packages](https://github.com/andrueandersoncs/lion#workspace-packages)
- [Documentation & Reference](https://github.com/andrueandersoncs/lion#documentation--reference)
