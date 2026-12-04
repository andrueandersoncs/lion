<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# CLAUDE.md

Follow the developer guidelines in AGENTS.md:

@AGENTS.md

AGENTS.md names a guideline in `guidelines/` for each kind of work. Read that guideline in full before you start the work it covers.

## Goals

Every change aims for the goals in "Goals for Every Change" in AGENTS.md. Integrate a new feature deeply, so it works with every existing feature in plain code and in the logic layer. Leave Lion simpler than you found it, in its code and in its semantics, without removing a feature. Give every new feature and every bug a property-based test. Be ambitious: prefer one rule that removes special cases to another special case, and do the deeper work that takes. Lion stays a JSON-based Lisp that evaluates entirely in memory, with semantics approximately those of Scheme and Racket.

## First principles

Reason about every task from what it is for, not from what exists: no format, file, kind, rule, or tool stays only because it is there. Before you undo something that looks intentional, such as a recorded decision, a documented rule, a schema, or a format others rely on, ask the user in a short question with your recommendation. Do not write long plans for approval.

## Complexity

Measure before you call a change to `@lionlang/core` done: `bun run measure --against main` for the code and the semantics, `bun run bench --against main` for speed, and `bun run scale --against main` for how time and memory grow with the facts. Aim for the numbers to go down, and report them as they are, including the ones that went up. Add a new kind of expression, or a new place one can stand, to the interop grid in `packages/metrics/src/grid-cases.ts`; a cell that does not give what plain code gives is an exception to remove. See `guidelines/measuring.md`.

## Features and semantics

Keep the principle of least astonishment in mind whenever you consider a new feature or semantic. A feature should do what someone who knows Lion expects, both on its own and combined with every existing feature. Reuse the vocabulary and rules Lion already has. Walk through how the new behavior interacts with each existing feature. Point out existing surprises instead of building on them. Whenever you suggest adopting any feature, architecture, or change, automatically include its concrete caveats, tradeoffs, and Lion-specific impacts (core complexity, memory/latency/storage cost, exactness/determinism, composability, sandboxing, and package placement) without waiting to be asked. See `guidelines/designing-features.md`.

## Specs and extraction

Most of `@lionlang/core` (132 of 142 non-test files) and `packages/metrics/src/lion-compiler.ts` are generated from `specs/*.lion.json` by Lion's self-hosted compiler. Never hand-edit a generated `.ts` file: edit its spec in `specs/` and run `bun run extract --changed` (or `bun run extract --spec specs/<name>.lion.json`). Every spec declares a `tier` (`verified-kernel` with zero `runtimeOnly` functions and grounded theorems, or `compiled-module`) enforced by `bun run policy`, and `.husky/pre-commit` enforces `bun run extract --changed --check`. See `guidelines/specs-and-extraction.md`.

## Documentation

All Lion documentation is authored as Lion programs in `docs-model/` and organized by the [Diátaxis](https://diataxis.fr/) framework (Tutorials, How-to guides, Reference, Explanation). Never hand-edit `README.md`, `packages/core/README.md`, `AGENTS.md`, `CLAUDE.md`, `guidelines/*.md`, `docs/docs.html`, `docs/llms.txt`, or `docs/llms-full.txt`: edit `docs-model/` and run `bun run docs`. Use every new feature in at least one runnable `doc_block` example (and a Reference entry); `docs-model/schema.json` enforces coverage via Lion Datalog rules. See `guidelines/documentation.md`.

After every change to what Lion does, run the documentation procedure in `guidelines/documentation.md`, in order: run `bun run compare main --docs` and correct what differs; search `docs-model/` and each skill's `SKILL.md` and `references/` for sentences the change made untrue; give each new feature its Diátaxis coverage; run `bun run docs`; record the change in `history/notes/`; and report what the first two steps found.

## Changelog and decisions

Record every change and every design decision as claims in `history/notes/`, in the commit that makes it: each claim is words and what they say. A decision is a notes file with a title, its context, and claims for what it decides and what it asserts, which the model checks against Lion. Then run `bun run history write`, which writes `CHANGELOG.md`, `DECISIONS.md`, and `docs/changelog.html` from the model. Never edit those files by hand. A breaking change follows a decision. See `guidelines/recording-changes.md`.

## Research

**Mandatory:** All Lion-relevant research — including evaluating external articles, papers, languages, systems, or design trade-offs ("what can we learn from X for Lion?") — MUST be run via `skills/lion-research/SKILL.md` and stored in `research/` (the project's internal research model/ontology) for future reference and documentation, never left as an ephemeral chat-only answer. Every research run adds to the one Lion model in `research/` and is committed with it, so runs compound instead of starting over.
- **Before you search**, rebuild the model and ask it what earlier runs found.
- **Reuse their names** for features, techniques, sources, and candidates.
- **Prove each conclusion** with a rule, over claims that quote a source or the output of a Lion program in `research/probes/`.
- **When Lion changes**, run the probes again under a new source id, so the verdicts follow Lion as it is now.

See `guidelines/researching.md` and `research/README.md`.

## Testing

Write property-based tests, not example-based unit tests. Use `it.prop` or `it.effect.prop` from `@effect/vitest` with Schemas or generators from `effect/Arbitrary`, and check behavior against a simpler model, a round trip, or an equivalence. Do not add tests with fixed example inputs (`it(...)` or `it.effect(...)`) for new behavior. When you find a bug, write the property it breaks, for every input and not only the one that failed, before you fix it. Run `bun run mutate` to confirm the properties fail on broken code. See `guidelines/testing.md` for the details and an example.

## Marketing

Whenever you finish implementing a new feature for Lion (or upgrading an existing one), always generate concise, ready-to-post marketing materials for blogs and Twitter/X grounded in runnable examples and measured facts.
