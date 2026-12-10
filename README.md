<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# Lion

Lion is a JSON-based Lisp with a built-in Datalog logic database, an exact symbolic solver and proof kernel, and an Effect v4 runtime. Every Lion program is valid JSON — diffable in Git, verifiable statically with `lion check`, and evaluable in memory or in a browser Web Worker.

## Quickstart

Use `@lionlang/core` (Promise/sync facade), `@lionlang/core/dsl` (`l` fluent builder), or `@lionlang/core/effect` (Effect v4 API):

```ts
import { createDatabase, evalLion, query, why } from "@lionlang/core";
import { l } from "@lionlang/core/dsl";

const db = createDatabase();
await evalLion(
  l.begin(
    l.relation("edge", ["from", "to"]),
    l.relation("path", ["from", "to"]),
    l.fact(l.atom("edge", "a", "b"), l.atom("edge", "b", "c")),
    l.rule(l.atom("path", l.var("x"), l.var("y")), l.atom("edge", l.var("x"), l.var("y"))),
    l.rule(l.atom("path", l.var("x"), l.var("z")), l.atom("path", l.var("x"), l.var("y")), l.atom("edge", l.var("y"), l.var("z")))
  ),
  { database: db }
);

const rows = await query(db, l.atom("path", "a", l.var("to")));
// => [{ to: "b" }, { to: "c" }]
const provenance = await why(db, l.atom("path", "a", "c"));
```

## Cohesive Logic & Verification Architecture

Every feature in Lion composes uniformly in plain expressions, `rule`, `query`, `find`, `assuming`, `why`, and the 8 unified `proof/*` verbs (`proof/valid?`, `proof/prove`, `proof/liveness`, `proof/bounds`, `proof/optimize`, `proof/sensitivity`, `proof/facts`, `proof/assumptions`):

1. **Datomic Time-Travel Views x Provenance**: Compose `db/as-of`, `db/since`, and `db/filter` inside `assuming` with nested `db/pull` projections and `why` proof trees.
2. **Ontology Diagnostics**: `probeEmptyQuery`, `searchOntology`, and `discoverForeignKeys` surface missing predicates, typo hints, and join paths directly in `lion inspect` and MCP `lion_query`.
3. **CALM Stratification**: `analyzeCalm` classifies relations as coordination-free (monotonic / lattice-merged) or coordinated, exposed in `db/describe`, `lion inspect`, and MCP `lion_inspect`.
4. **Durable Effect Reconciler**: `previewProposedActs`, `reconcileOnce`, and `reconcileUntilIdle` dry-run `want_act` effects under `assuming`, check invariants via `proof/prove`, and attach `why` provenance without mutating state.
5. **Incremental Weights & Analytical Joins**: DBSP Z-set `weights` compose with sort-merge `asof-join` and interval `iejoin` pushdowns.
6. **Contract Evolution & Blast Radius**: `@lionlang/contracts` (`diffContracts`) checks AsyncAPI, OpenAPI, Avro, and JSON Schema changes with `schema/includes?` and Datalog `why` service impact graphs.
7. **Active Proof Spine**: `proof/prove` dispatches closed goals, SMT/SAT, inductive invariants (IC3/PDR), BMC, refinement, trace validation, algebraic laws, and rule induction; `proof/liveness` checks both lambda systems and direct Datalog `init`/`step` relations.

## Curated `@lionlang/core` Entrypoints (10 Exports)

| Subpath | Purpose |
|---|---|
| `@lionlang/core` | Promise/sync facade (`evalLion`, `evalLionSync`, `query`, `find`, `why`, `prove`, `check`) |
| `@lionlang/core/effect` | Effect v4 runtime (`run`, `runWithMetrics`, `watch`, journals, CALM, ontology, reconciler) |
| `@lionlang/core/dsl` | Fluent typed `l` builder for JSON S-expressions, rules, Datomic views, and proofs |
| `@lionlang/core/logic` | `LogicDatabase`, Datomic views, Prolly trees, WAL, solvers, CALM, ontology, reconciler |
| `@lionlang/core/evaluation` | Evaluator, JSON/wire codecs, incomplete hole execution, limits, profiler |
| `@lionlang/core/analysis` | Static analyzer, pointer-indexed diagnostics, lint rules, RFC 6902 autofix |
| `@lionlang/core/modules` | Standard library registries (`stdlib`, `safeStdlib`, `UNSAFE_STDLIB_NAMES`) |
| `@lionlang/core/numbers` | Exact rational/decimal math and `NotJson` guard |
| `@lionlang/core/schemas` | Effect Schema AST validators and `SPECIAL_FORM_NAMES` |
| `@lionlang/core/errors` | Typed error classes (`LogicError`, `PermissionError`, `ConflictError`) |

## Command Line (10 Subcommands)

```bash
bun add --dev @lionlang/cli
```

| Command | Purpose |
|---|---|
| `lion [files...]` | Evaluate files, `-e`/`--eval`, or `-` stdin against optional `--database` & `--bind` |
| `lion check` | Static analyzer & Datalog lint with JSON-pointer diagnostics |
| `lion inspect` | Summarize relations, schemas, foreign keys, and CALM stratification as JSON |
| `lion diff` | Semantic database & counterfactual `--apply`/`--eval` diff (`--derived`) |
| `lion fmt` | Canonical JSON formatting check & normalization |
| `lion repl` | Serve the bundled local-first `@lionlang/repl` Fold Map graph editor |
| `lion worker` | Emit standalone Web Worker runtime script |
| `lion holes` | Inspect typed holes via live incomplete evaluation (`--live`) |
| `lion schema` | Emit Draft 2020-12 constrained-decoding JSON Schemas |
| `lion ingest` | Ingest structured data/contracts into a Lion database |
| `lion mcp` | Lean 5-tool MCP server (`lion_eval`, `lion_check`, `lion_query`, `lion_why`, `lion_inspect`) |

## Workspace Packages

```text
packages/
  core/         @lionlang/core — evaluator, Datalog±, proofs, Prolly/WAL/CALM, 10 public exports
  cli/          @lionlang/cli — 10-subcommand Effect CLI, Web Worker emitter, and 5-tool MCP server
  store/        @lionlang/store — file:// and sqlite:// object stores
  contracts/    @lionlang/contracts — AsyncAPI/OpenAPI/Avro ingestion & diffContracts blast radius
  arch/         @lionlang/arch — living architecture Reflexion, anchors, and GeometryScene projection
  server/       @lionlang/server — HTTP/SSE/Streamable MCP host and client SDK
  ui/           @lionlang/ui — declarative ui/* primitives, DOM renderer & formal UI/UX verification
  repl/         @lionlang/repl — local-first Vite + @lionlang/ui fold-map graph IDE
  rex/          @lionlang/rex — Superlogical Rex bridge, Lua workflows, Datalog conductor & canvas
  typesafe-ai/  @lionlang/typesafe-ai — TypeSafe AI Jev bindings & shadow proxy
  examples/     runnable Lion JSON studios & unified billing/contracts blueprint
  site-runtime/ Diátaxis docs compiler & Web Worker playground (lionlang.dev)
  metrics/      verified-kernel extraction, benchmarks, mutation, policy, and release tools
```

## Documentation & Reference

All documentation lives in `docs-model/` (Diátaxis: Tutorials, How-to guides, Reference, Explanation) and compiles via `bun run docs`:

- Interactive documentation & playground: [`docs/docs.html`](docs/docs.html) / [lionlang.dev](https://lionlang.dev)
- Standard library reference: [Standard Library](docs/docs.html#standard-library)
- TypeScript API reference: [TypeScript API](docs/docs.html#typescript-api)
- Agent/LLM text bundles: [`docs/llms.txt`](docs/llms.txt) and [`docs/llms-full.txt`](docs/llms-full.txt)
- Development guide: [`AGENTS.md`](AGENTS.md) and [`guidelines/`](guidelines/)
