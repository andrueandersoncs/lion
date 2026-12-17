<!-- Written from the repository's README.md by `bun run --cwd packages/site-runtime docs`. Edit README.md, not this file. -->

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

## More

This page is the language part of [the README of Lion's repository](https://github.com/andrueandersoncs/lion#readme). That README goes on to:

- [Command Line (12 Subcommands)](https://github.com/andrueandersoncs/lion#command-line-12-subcommands)
- [Project database](https://github.com/andrueandersoncs/lion#project-database)
- [Engineering evidence](https://github.com/andrueandersoncs/lion#engineering-evidence)
- [Make this true](https://github.com/andrueandersoncs/lion#make-this-true)
- [Workspace Packages](https://github.com/andrueandersoncs/lion#workspace-packages)
- [Documentation & Reference](https://github.com/andrueandersoncs/lion#documentation--reference)
