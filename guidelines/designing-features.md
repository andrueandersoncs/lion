<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# Designing Features and Semantics

Part of Lion's developer guidelines, which start in [AGENTS.md](../AGENTS.md).

> **IMPORTANT**: Follow the principle of least astonishment. Before adding a feature or changing how something behaves, ask what someone who already knows Lion would expect it to do, both on its own and combined with every existing feature. Then make it do that.

Lion's value comes from features that compose, so one surprising interaction costs more than a missing feature.

- **Implement in Lion, with comprehensive formal proofs and TLA+ models (Mandatory).** Every new app or feature MUST: (1) be implemented directly in Lion (pure `.lion.json` programs using relations, rules, and `ui/*`, reserving spec-generated TypeScript strictly for unavoidable OS/HTTP/SQLite/process host boundaries), (2) ship comprehensive formal specifications using Lion's proof features (`proof/prove`, `proof/bounds`, `proof/valid?`, and `verifyUiUx` for UIs), and (3) ship a comprehensive TLA+ behavioral model using Lion's unified spine (`proof/prove` with `invariant`/`bmc`/`refines` modes including negative counterexample checks for real bug classes, and `proof/liveness` under Weak/Strong Fairness `wf`/`sf`).
- **Let Lion compute it.** Lion is a full programming language. When something built on Lion needs a value, a condition, or text, write it as a Lion expression and evaluate it. Do not put a second, smaller language beside Lion, such as a template syntax with slots or a placeholder that gets substituted, and do not have a person or an agent type in what a program could derive.
- **Do not count the length of Lion JSON as a cost.** Nobody reads the JSON: programs are written by tools and agents and shown through the editor or a page. A longer, more explicit program is fine. Never trade away correctness or a single rule to make the JSON shorter or easier on the eye.
- **When the standard library lacks something, add it.** If a program needs a helper that any Lion programmer would want, such as joining a list into text or writing a number with separators, add it to the standard library with its properties, instead of working around the gap in each program.
- **Reuse what exists.** Build a new feature out of vocabulary Lion already has before inventing more. For example:
  - Invariants take the query option `"assert"` instead of a new keyword, and report failures in the same words as a failed query assertion.
  - The schema of a relation's rows is the invariant a program could write by hand, so it is kept, reported, and saved like any other.
  - A schema check is an ordinary function call, so the waiting and asking rules carry it into rules, `not`, `find`, and rule heads with no rule of its own.
  - A pattern is a schema with logic variables in it, so what takes data apart is what checks it: a record, a list, and every `schema` function.
- **One canonical form per concept (no synonym aliases or shorthand spellings).** Every concept across the entire codebase—language forms, stdlib names, CLI flags, schema fields, wire envelopes, UI actions, and protocol records—MUST have exactly one canonical representation. Never introduce convenience aliases, shorthand spellings, or dual parsers for the same concept (for example, typed holes are strictly `["func/hole", name, schema?, meta?]`, never `"?"`, `"??"`, `["hole", ...]`, or `{ "$hole": ... }`). Multiple spellings diverge between strict and partial evaluators, hijack ordinary data/strings, collide with other grammars, and force every analyzer, test, and agent to maintain special-case carve-outs. If a better canonical representation is needed, migrate every caller atomically and delete the old spelling in the same change.
- **Apply one rule everywhere.** When a feature needs a rule, look for a similar feature that already has one and follow it. If the existing rule falls short, change it for every feature at once rather than letting the new one differ. For example:
  - Every form that changes the logic database either makes all of its changes or none.
  - Adding something the database already holds changes nothing, whether it is a fact, a relation, a rule, or an invariant.
  - Whatever needs the value of a logic variable waits for it, and whatever needs the value of a goal asks it, in every form and function.
  - Whatever checks a value against a schema asks whether the value fits, by one rule: `match`, the `schema` functions, a schema's own parts, the arguments of a relation call, and the schema of a relation's rows.
  - A logic variable in a schema is its value once it is bound, and takes the value it meets until then, in every goal that can bind: `schema/fits?`, a relation call, `=`, and `in`.
  - A rule broken in several places is told in one message, written by one function, wherever it is broken: in plain code and in a rule, by a fact and by a rule, by a relation and by a schema. The message names what the place has, such as the expression, the value, or the column, and `bun run measure --messages` lists the rules stated in several wordings.
  - A call gives a function as many arguments as it takes, and one with any other number fails in one form of message: a lambda, a library function, a relation, a schema, and a graph algorithm. `func/callback`, where host code calls a Lion function, gives it as many of the host's arguments as it takes. Declare what a new function takes with `takes`, or build it with `over`, and add it to the table in `packages/core/src/modules/tests/arity.test.ts`.
- **Name every departure from Scheme.** Where a base form's behavior is one Scheme or Racket settles, do what they do. Where Lion does otherwise on purpose, document why clearly in `DECISIONS.md` and `docs-model/`.
- **Walk through the combinations.** Surprises hide where two features meet. Before settling a behavior, trace how it interacts with each existing one. For the logic layer, that includes:
  - logic variables and `quote`
  - everything that waits for a logic variable: function calls, `cond`, `match`, `eval`, records, and lambdas passed to a waiting call
  - everything that asks a question: `not`, `find`, and a goal used as a value, in plain code and inside a rule, with variables of its own
  - schemas: predicates, relations as schemas, named schemas and the shapes that name themselves or each other, and the schema of a relation's rows
  - patterns: variables in a record, a list, or a `schema` function, bound by `schema/fits?`, a relation call, `=`, and `in`, and a variable that holds a schema
  - names: a string that is bound, one that is data, and one that reads as a misspelled name
  - `define`, and the fresh environment each `run` gets
  - recursion and negation
  - aggregates and keyed relations
  - graph algorithms
  - goal-directed queries and `why`
  - snapshots and the CLI's `--database` file
- **Add it to the interop grid.** The grid in `packages/metrics/src/grid-cases.ts` runs every kind of expression in every place an expression can stand, and compares each with plain code. Add a row for a new kind of expression and a column for a new place, then run `bun run measure --grid`. A cell that does not give what plain code gives is an exception users have to remember: change the feature until the cell agrees, or, when the exception is the right design, document it and list it in `KNOWN`.
- **Keep equivalent programs equivalent.** These pairs should behave the same:
  - a program and its snapshot
  - goal-directed and full evaluation
  - a name and the value bound to it
  - an expression over a logic variable and the same expression with the variable's value in its place
  - a question asked in a rule and the same question asked in plain code with the rule's variables bound
  - a database that has derived rows for earlier queries and one that has derived nothing yet
  - a database that followed changes to its facts and rules through what it had derived, and one that derives from the facts and rules as they now are
  - a schema and the name it is declared under
  - a goal that binds through a pattern and the same goal with its variables bound first
  - a relation call with a schema among its arguments and the same call followed by `schema/fits?`
  - the schema of a relation's rows and the invariant it stands for
  - an invariant asked about the rows a change added and the same invariant asked in full

  Where results may differ, such as answer order without the `"order"` query option, say so in the docs.
- **Don't build on surprising behavior.** When existing behavior would astonish a user, such as a failed form leaving partial changes behind, point it out and fix it, or propose a fix, instead of working around it.
- **Never keep backwards-compatibility shims or legacy paths.** Do not preserve deprecated CLI flags, legacy aliases, dual-path fallbacks, compatibility re-export stubs, or grandfathered formats when changing defaults, names, schemas, or semantics. Migrate every call site, spec, test, and doc atomically in the same change and delete the superseded path completely so only one canonical implementation and one semantic rule exist.
- **Fix language gaps in Lion, not with downstream lints or workarounds.** When a program hits a missing operator, form, or stdlib function that already exists in another Lion layer (such as `proof/prove` or `solver`) or that any Lion programmer would expect, add it uniformly in `@lionlang/core` (and Lion's spec compiler where applicable) instead of proposing a downstream linter, warning, doc caveat, or outer-package workaround — even when the current task started in an outer package.
- **Pin the expectation down.** State the behavior users expect as a property and test it (see [Write Property-Based Tests](testing.md#write-property-based-tests)), so a later change can't quietly break it.
- **Document how features combine.** Describe each feature's semantics in the README, including what it does alongside the features it touches, and use it in an example in the docs (see [Documenting Every Feature](documentation.md#documenting-every-feature)).
- **State caveats and tradeoffs with every proposal.** Whenever you propose or recommend a feature, architecture, or change — in a research report, a design note, or chat — automatically include its concrete caveats, tradeoffs, and Lion-specific impacts alongside its benefits. Cover: (1) `@lionlang/core` spec and complexity cost (handwritten TypeScript under `packages/core/src/`), (2) runtime speed, write amplification, memory, and storage growth, (3) exact-number and solver determinism boundaries, (4) composability with existing pillars (`assuming`, `db/as-of`, `db/since`, `db/filter`, `why`, `proof/valid?`, `excise`, `LsmSpine`, lazy `Prolly` restore, and `CALM`), (5) security, sandboxing, and feedback-loop hazards, and (6) package placement (`@lionlang/core` vs `@lionlang/cli`, `@lionlang/ui`, or `packages/examples`). Never omit tradeoffs or wait for the user to ask.
