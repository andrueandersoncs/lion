# Architecture & Language Decisions

Concise summary of Lion's enduring design decisions (distilled from the project archive).

## 1. Language & Semantics

- **JSON as homoiconic AST and wire format**: Every Lion program is valid JSON — primitives evaluate to themselves, strings resolve lexically or act as `"?var"` logic variables, arrays invoke special forms or functions, and objects evaluate values recursively. Zero separate parser; trivial for tools, databases, and LLMs to inspect and emit.
- **Scheme-style lexical scoping, hoisting, and TCO**: A scope (`begin` top-level or `lambda` body) predeclares all names it defines or declares from the start of the scope; reading before `define` fails cleanly. Calls in tail position execute in constant stack space via trampoline/tail-continuation.
- **Exact rational arithmetic**: Numbers are read and computed as exact rationals (`Exact` in `@lionlang/core/numbers/exact`) so `0.1 + 0.2 === 0.3` and `9007199254740993` retains precision. Serialization refuses non-terminating decimals unless explicitly rounded.
- **Contracts with caller/callee blame**: `lambda` parameter contracts (`["n", "value/number?"]`) blame the caller on failure; optional 4th-element return contracts blame the callee, mirroring Racket's contract system.
- **Single-rule unification between code and logic**:
  - Whatever needs the value of an unbound logic variable waits until it is bound.
  - Whatever needs the truth value of a goal (`cond`, `match`, function arguments, `=`, `in`) asks the database.
  - Schemas double as destructuring patterns inside goals and `match`.
  - Functions run forward only (`["=", ["number/add", "?x", 1], 5]` does not invert arithmetic).

## 2. Logic, Provenance & Verification

- **Stratified Datalog± with keys, aggregates, and existentials**: Relations support primary keys, row schemas, monotone lattice aggregates (`min`, `max`, `shortest`, `union`) alongside coordinated aggregates (`count`, `sum`, `average`, `median`, `collect`), and Skolemized existential heads (`exists` / `some`).
- **Counterfactual `assuming`**: Evaluates any expression against a non-mutating hypothetical delta (`fact`, `retract`, `rule`) without altering the live database.
- **Positive and negative `why` provenance**: Explains both why a fact holds (canonical minimal derivation tree independent of insertion order) and why an absent fact failed (every rule that could have produced it and the `but` goal, arithmetic check, or solver certificate that stopped it).
- **In-memory self-checked proof kernel (`proof/valid?`)**: Linear/integer arithmetic certificates, Omega split trees, SAT/RUP proofs, induction obligations, and temporal/TLA+ checks are verified inside `@lionlang/core` with exact arithmetic and zero external solver binaries.

## 3. Architecture & Repository Boundaries

- **Pure `@lionlang/core` with zero host I/O**: Core depends only on `effect` and never imports `@lionlang/cli`, `@lionlang/ui`, Node `fs`/`child_process`, or network modules.
- **Small `verified-kernel` specs only**: `specs/` holds pure mathematical/semantic kernels with machine-checked `theorems` extracted to TypeScript by `bun run extract`, plus `specs/lion-compiler.lion.json`. Imperative CLI, UI, and tooling code is written directly in TypeScript.
- **Living architecture model (`.lion/model.json` + `.lion/evidence.json`)**: Workspace package dependencies, layer boundaries, and verbatim snippet anchors are modeled in Lion Datalog and verified continuously by `lion anchor --reflexion` and `packages/cli/src/tests/lion-self-arch.test.ts`.
- **Objective language scoreboard with pinned judge**: Language complexity, $O(n^{1.15})$ scaling, benchmark speed, differential solver oracles, capability tasks, and mutation coverage are measured by `packages/metrics/` scripts (`bench`, `scale`, `measure`, `oracle`, `capability`, `mutate`, `scoreboard`).
