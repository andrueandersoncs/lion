<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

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

## Command Line (12 Subcommands)

```bash
bun add --dev @lionlang/cli
```

| Command | Purpose |
|---|---|
| `lion [files...]` | Evaluate files (auto-linking top-level imports), `-e`/`--eval`, or `-` stdin against optional `--database` & `--bind` |
| `lion check` | Static analyzer & Datalog lint with JSON-pointer diagnostics |
| `lion bundle` | Link multi-file `["import", ...]` programs into one self-contained JSON artifact |
| `lion inspect` | Summarize relations, schemas, foreign keys, and CALM stratification as JSON |
| `lion diff` | Semantic database & counterfactual `--apply`/`--eval` diff (`--derived`) |
| `lion fmt` | Canonical JSON formatting check & normalization |
| `lion worker` | Emit standalone Web Worker runtime script |
| `lion holes` | Inspect typed holes via live incomplete evaluation (`--live`) |
| `lion schema` | Emit Draft 2020-12 constrained-decoding JSON Schemas |
| `lion ingest` | Ingest structured data/contracts into a Lion database |
| `lion mcp` | Lean 5-tool MCP server (`lion_eval`, `lion_check`, `lion_query` w/ `explain`, `lion_why`, `lion_inspect` w/ `dis`) |
| `lion dis` | Manage Distributed Index Space branches, commits, diffs, CALM merges, deep audits, and GC |
| `lion explain` | Print static DP cost-based EXPLAIN plans for Lion queries without executing them |

## Project database

Run `bun run project` in a built checkout and open [Project database](http://127.0.0.1:4177/project/). Select goals, research, decisions, tasks or methodologies. Search for an ID such as `5.2` and follow its references. **Save current view** keeps your query in this browser and runs it against current records when reopened. The command leaves scheduling and worker resumption off.

## Engineering evidence

Run `bun run knowledge --check` to replay the project inventory and run the registered behavioral checks. See the [agent workflow](guidelines/workflow.md#test-application-of-knowledge) for forecasts and verification.

From a built checkout run `bun run packages/factory/src/cli.ts scout factory`. The local Factory rebuilds a queryable Lion snapshot from recorded attempts. Follow `concern` to find missing evidence, `follow_up` for the next unblocked check and `comparison` for a reported forecast and outcome. See the software factory guide for the scope of those reports and the independent acceptance checks.

## Make this true

After the workspace build, run `bun packages/examples/make-true.ts` or open **Make this true** in Factory Studio. Allow Bo to deploy without ever granting publishing access. Lion searches ordered edits, checks the cheapest safe sequence, and reports unfinished search separately. Try **Make this true** beside a why explanation or call `plan/make-true` with a quoted request. Inspect the full change list and check the proposal with `plan/verify?` before approving sandbox replay. The examples include enabling all 128 hosts, typed holes, profit with protected contracts and surviving any single node failure. For eligible rule programs, two decision diagrams certify cost and tie order without enumerating every sequence. Run `bun .lion/proofs/scale/bench.ts` for real Lion imports, a damaged Factory copy and generated workloads. Results include full evidence sizes and checking time. Add `requirements` over observed facts to continue past failed concrete checks. The examples also synthesize an executable Lion function and verify a refrigerated delivery under a capacity constraint.

## Workspace Packages

```text
packages/
  core/         @lionlang/core — evaluator, Datalog±, proofs, Prolly/WAL/CALM, 10 public exports
  cli/          @lionlang/cli — 12-subcommand Effect CLI (incl. dis & explain), Web Worker emitter, and 5-tool MCP server
  store/        @lionlang/store — file://, sqlite://, HTTP, S3/R2 (SigV4), and browser IndexedDB object stores
  contracts/    @lionlang/contracts — AsyncAPI/OpenAPI/Avro ingestion & diffContracts blast radius
  arch/         @lionlang/arch — private verification of Lion’s own model and import graph
  factory/      @lionlang/factory — Open Factory Spec v0.1 verifier, Antigravity ACP runtime, intent DB & @lionlang/ui console
  server/       @lionlang/server — HTTP/SSE/DIS push & Streamable MCP host and RemoteDistributedReplica SDK
  ui/           @lionlang/ui — declarative ui/* primitives, DOM renderer & formal UI/UX verification
  repl/         @lionlang/repl — private graph and proof inspector built into Factory Studio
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
- Roadmap & development guide: [`ROADMAP.md`](ROADMAP.md), [`AGENTS.md`](AGENTS.md), and [`guidelines/`](guidelines/)
