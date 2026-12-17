<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# Lion

Lion is a JSON-native Lisp unifying five mathematical engines in one zero-dependency TypeScript kernel: functional Lisp with exact rationals and algebraic effects, three-valued WFS Datalog+-, a 9-primitive De Bruijn proof kernel with SAT/LRA/LIA/SOS solvers, TLA+/fairness state-machine verification, and Layer-B bitemporal/Merkle storage algebras. Mapped 1:1 to Lean 4.21.0 proofs in `.lion/proofs/kernel-v2/` with zero self-hosting. Every Lion program is valid JSON — diffable in Git, verifiable statically with `lion check`, and embeddable in Bun, Node, or any browser Web Worker.

## Why Lion?

| Capability | **Lion** | OPA / Rego | JSONLogic | Cedar | SQLite | Z3 |
|---|---|---|---|---|---|---|
| Valid JSON AST (zero custom parser) | Yes | No | Yes | No | No | No |
| 3-valued WFS Datalog+- & Skolem chase | Yes | Partial | No | No | CTEs | No |
| Exact rationals & integers (`1/3`, `2^53+1`) | Yes | No (float) | No (float) | Int64 | No | Yes |
| Positive **and** negative `why` trees | Yes | No | No | No | No | Unsat core |
| Non-mutating `assuming` counterfactuals | Yes | No | No | No | Savepoints | Push/Pop |
| Zero-binary De Bruijn proof & TLA+ kernel | Yes | No | No | Analyzer | No | Native C++ |
| Runs in-memory in browser Web Workers | Yes | WASM | Yes | WASM | WASM | WASM |

## Quickstart

```bash
npm install @lionlang/core
```

Pure strict TypeScript with zero runtime dependencies — create a stateful 5-in-1 kernel session directly with `createKernel()`:

```ts
import { createKernel, isDataVal, valToJson } from "@lionlang/core";

const kernel = createKernel();

kernel.eval([
  "begin",
  ["rel", "stage", ["quote", ["str", "str"]]],
  ["rel", "ready", ["quote", ["str"]]],
  ["fact", "stage", ["quote", "task-1"], ["quote", "pending"]],
  ["fact", "stage", ["quote", "task-2"], ["quote", "approved"]],
  ["rule", "r-ready", ["ready", "?id"], ["stage", "?id", ["quote", "approved"]]]
]);

const rows = kernel.eval(["query", ["ready", "?id"]]); // ok([{ "?id": "task-2" }])
const preview = kernel.eval([
  "assuming",
  [["stage", ["quote", "task-1"], ["quote", "approved"]]],
  ["query", ["ready", "?id"]]
]); // ok([{ "?id": "task-1" }, { "?id": "task-2" }])
const whyNo = kernel.eval(["why", ["ready", ["quote", "task-1"]]]);
if (whyNo.tag === "ok" && isDataVal(whyNo.value)) {
  console.log(valToJson(whyNo.value)); // { kind: "absent", ... }
}
```

## Five Engines in One Kernel

1. **Lisp Core**: Exact Q rationals (`rat`), canonical values, ADT pattern matching (`adt`, `match`), one-shot linear algebraic effects (`perform`, `handle`, `raise`, `catch`), cycle-safe thunks (`delay`, `force`), typed holes (`hole`), and capability-gated `eval`.
2. **Datalog+- Engine**: Three-valued Well-Founded Semantics over the 4-valued epistemic bilattice (`bel/T`, `bel/F`, `bel/U`, `bel/C`), CALM Z-sets, Skolem chase (`exists`), EGD congruence, deferred rule-safe `when`/`bind`, non-mutating `assuming`, and `why` provenance.
3. **De Bruijn Proof Kernel & Solvers**: Tiny 9-primitive checker (`verify`) certifying CDCL SAT/RUP (`sat`), exact-Q Farkas/LIA (`lra`, `lia`), LDL^T SOS polynomials (`sos`), and grounded WFS derivations (`wfs`) produced by `prove`.
4. **TLA+ Temporal & Disambiguation Engine**: Finite-state safety, Tarjan SCC WF/SF fair liveness with ranking certificates, stuttering refinement, safety-only symmetry (`check-system`), and Decision #10 minimax probe selection (`disambiguate`).
5. **Layer-B Storage Algebras**: Bitemporal `(tx, valid)` log with physical excision and audit trail (`bitemp/*`), history-independent SHA-256 Prolly Merkle roots (`prolly-root`), 3-way merge (`merge-kv3`), and OCC `VersionedStore` (`store/*`).

## Unified `@lionlang/core` API

`@lionlang/core` exports its complete 5-in-1 surface from one zero-dependency entrypoint:

| Group | Exports |
|---|---|
| Kernel & Eval | `createKernel`, `evaluate`, `KernelState`, `defaultEnv`, `makeHostFn`, `runEval`, `runIncomplete`, `SPECIAL_FORM_NAMES`, `PRIM_NAMES` |
| Datalog+- & Snapshots | `DatalogEngine`, `saveDatabase`, `loadDatabase`, `snapshotDatabase`, `CongruenceEngine` |
| Proof Kernel & Solvers | `verifyProof`, `solveSat`, `solveLRA`, `solveLIA`, `solveSOS`, `solveSmt`, `checkWfsCert`, `checkRupCert`, `checkFarkasSplitCert`, `checkSosCert` |
| Temporal & Disambiguation | `checkSafety`, `checkSymbolicSafety`, `checkFairLiveness`, `checkRefinement`, `checkSymmetrySafety`, `findDistinguishingProbe` |
| Storage & Canonical Values | `VersionedStore`, `BitemporalStore`, `prollyRoot`, `mergeKv3`, `encodeWire`, `decodeWire`, `valFromJson`, `valToJson`, `fits`, `schemaIncludes`, `formatLionProgram` |
| Static Analysis | `analyze`, `lint`, `extractHoles`, `fillHoleAtPointer`, `lionProgramJsonSchema`, `classifyEffectTier` |

## Command Line (12 Subcommands)

```bash
bun add --dev @lionlang/cli
```

| Command | Purpose |
|---|---|
| `lion [files...]` | Evaluate files (auto-linking top-level imports), `-e`/`--eval`, or `-` stdin against optional `--database` & `--bind` |
| `lion check` | Static analyzer & Datalog lint with JSON-pointer diagnostics |
| `lion bundle` | Link multi-file programs into one self-contained JSON artifact |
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

After the workspace build, run `bun packages/examples/make-true.ts` or open **Make this true** in Factory Studio. Allow Bo to deploy without ever granting publishing access. Lion searches ordered edits, checks the cheapest safe sequence, and reports unfinished search separately. Try **Make this true** beside a why explanation or call `makeTrue`, `verifyChange`, and `approveChange` (`@lionlang/ui/why-answers`). Inspect the full change list and verify the proposal before approving sandbox replay. Run `bun .lion/proofs/scale/bench.ts` for real Lion imports, a damaged Factory copy and generated workloads.

## Workspace Packages

```text
packages/
  core/         @lionlang/core — unified 5-in-1 TypeScript kernel (zero runtime deps, zero self-hosting, mapped 1:1 to Lean 4 kernel-v2)
  cli/          @lionlang/cli — 12-subcommand pure Node CLI (incl. dis & explain), Web Worker emitter, and 5-tool MCP server
  store/        @lionlang/store — file://, sqlite://, HTTP, S3/R2 (SigV4), and browser IndexedDB object stores
  contracts/    @lionlang/contracts — AsyncAPI/OpenAPI/Avro ingestion & diffContracts blast radius
  arch/         @lionlang/arch — private verification of Lion’s own model and import graph
  factory/      @lionlang/factory — Open Factory Spec v0.1 verifier, Antigravity ACP runtime, intent DB & @lionlang/ui console
  server/       @lionlang/server — HTTP/SSE/DIS push & Streamable MCP host and RemoteDistributedReplica SDK
  ui/           @lionlang/ui — declarative ui/* primitives, DOM/SSR renderer & formal UI/UX verification
  repl/         @lionlang/repl — private graph and proof inspector built into Factory Studio
  typesafe-ai/  @lionlang/typesafe-ai — TypeSafe AI Jev algebraic-effect host bridge & Understudy shadow proxy
  examples/     runnable 5-in-1 Lion JSON studios & unified billing/contracts blueprint
  site-runtime/ Diátaxis docs compiler & Web Worker playground (lionlang.dev)
  metrics/      kernel scoreboard, policy checker, knowledge/decision verification, and release tools
```

## Documentation & Reference

All documentation lives in `docs-model/` (Diátaxis: Tutorials, How-to guides, Reference, Explanation) and compiles via `bun run docs`:

- Interactive documentation & playground: [`docs/docs.html`](docs/docs.html) / [lionlang.dev](https://lionlang.dev)
- Standard library reference: [Standard Library](docs/docs.html#standard-library)
- TypeScript API reference: [TypeScript API](docs/docs.html#typescript-api)
- Agent/LLM text bundles: [`docs/llms.txt`](docs/llms.txt) and [`docs/llms-full.txt`](docs/llms-full.txt)
- Roadmap & development guide: [`ROADMAP.md`](ROADMAP.md), [`AGENTS.md`](AGENTS.md), and [`guidelines/`](guidelines/)
