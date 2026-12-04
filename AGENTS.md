<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# AGENTS.md - Developer Guidelines for Lion Project

This document provides essential information for AI coding agents working on the Lion project: what Lion is, the goals of every change, the commands, and the guidelines to read before each kind of work.

## Project Overview

Lion is a TypeScript monorepo. Its two main packages are:
- **@lionlang/core**: Core library built with Effect v4 for functional programming; 132 of its 142 non-test files are generated from declarative Lion specs in `specs/*.lion.json` by Lion's self-hosted compiler (`bun run extract`) above a 10-file TypeScript host boundary (see [Specs and Verified Extraction](guidelines/specs-and-extraction.md#specs-and-verified-extraction))
- **@lionlang/repl**: `@lionlang/ui` web application on plain Vite with `<lion-semantic-graph>` and `<lion-rex-canvas>` Custom Elements inside opaque `ui/island` boundaries

It also holds **@lionlang/metrics**, private tools that measure Lion's complexity, speed, and tests (see [Measuring Complexity](guidelines/measuring.md#measuring-complexity)), and **@lionlang/history**, the tools of the project record: Lion's changes, releases, and design decisions as a Lion model of its git history (see [Recording Changes and Decisions](guidelines/recording-changes.md#recording-changes-and-decisions)). The others are **@lionlang/cli**, the `lion` command; **@lionlang/rex**, Superlogical Rex OSC 7501/7577, Lua workflow, Datalog conductor, `RexShellAdapter`, and infinite-canvas bridge/Web Component; **@lionlang/site-runtime**, the evaluator behind the website's live examples; **@lionlang/typesafe-ai**, bindings for TypeSafe's Jev; and `packages/agent` and `packages/examples`, Lion programs run by small hosts.

## Goals for Every Change

> **IMPORTANT**: These goals apply to every feature, fix, and refactor. Treat the codebase as your own: leave Lion more unified, simpler, and better tested than you found it.

What Lion is does not change:

- Lion MUST be a JSON-based Lisp: every program is valid JSON.
- A Lion program MUST be able to be evaluated entirely in memory.
- The semantics are approximately those of Scheme and Racket, plus the logic layer.

Every change aims for these:

1. **Integrate deeply.** A new feature works together with every existing feature when it ships, in plain code and in the logic layer. The logic features and the Lisp features are one language: an expression gives in a rule, a query, a `find`, or anywhere else what it gives in plain code. A feature that works only on its own is not finished. See [Designing Features and Semantics](guidelines/designing-features.md#designing-features-and-semantics).
2. **Reduce complexity.** Each change should leave Lion simpler, in its code and in its semantics, without removing a feature. Before adding a special case, look for one rule that replaces several. Measure before and after, and aim for the numbers to go down. See [Measuring Complexity](guidelines/measuring.md#measuring-complexity).
3. **Test with properties.** Every new feature and every bug you come across gets property-based tests that fail without your change. See [Write Property-Based Tests](guidelines/testing.md#write-property-based-tests).
4. **Be ambitious.** When the unified design needs deeper work, do that work: research how other languages solved the problem, design a new algorithm, or rewrite the part of the engine that stands in the way. A larger change that removes exceptions is better than a smaller one that adds them.
5. **Report what you measured.** Give the numbers as they are, including the complexity that grew, the benchmark that got slower, and the exception that remains, and say why.
6. **Start from first principles.** For every task, reason from what it is for, not from what already exists. No format, file, kind, rule, or tool stays only because it is there: keep it when it still earns its place, and replace it when something simpler serves the goal better.
7. **Ask before undoing an intentional constraint.** When a change would undo something that looks deliberate, such as a recorded decision, a documented rule, a schema, or a format others rely on, ask the user first. Ask a short question with your recommendation; do not write a long plan for approval.
8. **State caveats and tradeoffs upfront.** Whenever you suggest adopting a feature, architecture, or change, automatically state its concrete caveats and Lion-specific impacts — `@lionlang/core` spec/complexity cost, performance/memory/storage overhead, exactness/determinism limits, composability (`assuming`, `db/*`, `why`, `proof/*`, `excise`, `LsmSpine`, `Prolly`, `CALM`), safety/sandboxing risks, and package placement (`@lionlang/core` vs outer packages) — without waiting to be asked.
9. **Persist all Lion-relevant research.** Any Lion-relevant research — including evaluating an external article, paper, language, system, or design trade-off ("what can we learn from X for Lion?") — MUST be executed as a full research run via `skills/lion-research/SKILL.md` and stored in `research/` (the project's internal research model/ontology) for future reference and documentation, never left as an ephemeral chat-only answer. See [Researching](guidelines/researching.md#researching).

## Guidelines

> **IMPORTANT**: The guidelines in [`guidelines/`](guidelines/) are part of these instructions, generated from Lion's documentation model in `docs-model/repo/guidelines.json`. Before the work a guideline covers, read it in full: the lines here give each one's main rule and when to read it, not all it says.

- **[Designing features and semantics](guidelines/designing-features.md)**: read it before you add a feature or change how something behaves. Follow the principle of least astonishment: reuse the vocabulary Lion has, apply one rule everywhere, walk through how the change meets each existing feature, add it to the interop grid, and keep equivalent programs equivalent.
- **[Documentation](guidelines/documentation.md)**: read it before you report a change done. All documentation lives as Lion programs in `docs-model/` organized by the Diátaxis framework (Tutorials, How-to guides, Reference, Explanation). Never edit generated Markdown or HTML files by hand: update `docs-model/` and run `bun run docs` (and `bun run compare main --docs`).
- **[Recording changes and decisions](guidelines/recording-changes.md)**: read it before you commit a change, make a design decision, or release. Every change and decision is recorded as claims in `history/notes/`. `CHANGELOG.md`, `DECISIONS.md`, and `docs/changelog.html` are written from them with `bun run history write`, and never edited by hand.
- **[Measuring complexity](guidelines/measuring.md)**: read it before you call a change to `@lionlang/core` done. Measure the code, the semantics, the speed, and the growth beside `main`, aim for the numbers to go down, and report them as they are.
- **[Testing](guidelines/testing.md)**: read it before you write or change a test. New behavior gets property-based tests with `it.prop` or `it.effect.prop`, not tests with fixed example inputs, and every bug gets the property it breaks.
- **[Code style](guidelines/code-style.md)**: read it before you write TypeScript. It gives the compiler flags, the formatting, the order of imports, the naming, and where files go.
- **[Effect and React patterns](guidelines/patterns.md)**: read it before you write Effect or React code, compile a special form, handle an error, or add a UI component. Patterns for Effect services, special forms, errors, and React.
- **[Improving Lion by experiment](guidelines/improving.md)**: read it before you try to improve a score of Lion's. Record each experiment in `improvement/` as it happens: what you expect before the run, then `bun run loop observe`. The record judges with the published Lion, and an experiment never changes what scores it.
- **[Researching](guidelines/researching.md)**: read it before any Lion-relevant research (external articles, papers, languages, comparisons, or design questions). **Mandatory:** All Lion-relevant research MUST be run via `skills/lion-research/SKILL.md` and stored in `research/` (the project's internal research model/ontology) for future reference and documentation — never left as an ephemeral chat-only answer. Every run starts from what earlier runs established, reuses their vocabulary, proves its conclusions with Lion programs kept in `research/probes/`, and is committed with its sources.
- **[Specs and verified extraction](guidelines/specs-and-extraction.md)**: read it before you edit `@lionlang/core` or `specs/*.lion.json`. Almost all of `@lionlang/core` (and `lion-compiler.ts`) is generated from `specs/*.lion.json` by Lion's self-hosted compiler. Never hand-edit generated `.ts` files: edit the spec, run `bun run extract --changed`, and verify with `bun run extract --check` and `bun run policy`.

Keep this file and `CLAUDE.md` under 200 lines each. What a practice needs beyond its main rule goes in `docs-model/repo/guidelines.json`, and a new practice gets a guideline fact there (which automatically updates this index on `bun run docs`).

## Build, Lint, and Test Commands

All commands should be run from the root directory using Turbo:

> **IMPORTANT**: NEVER use `npx` or `npm` commands. Use `bun` or `turbo` instead.

```bash
# Install dependencies for all workspaces (use --frozen-lockfile in fresh worktrees so bun.lock stays clean)
bun install --frozen-lockfile

# Run all tests across all packages
bun run test

# Build all packages
bun run build

# Rebuild all docs (site, llms.txt, READMEs, AGENTS.md, CLAUDE.md, guidelines/) from docs-model/
bun run docs

# Regenerate extracted specs, builds, docs, and project history in one shot (pass --resolve-generated during merges)
bun run regen

# Worktree-safe sync with main, generated-conflict regen, and ff-only merge into main (--check dry-run, --continue after resolving conflicts)
bun run merge-main
bun run merge-main --continue

# Inspect public package release readiness, verify packed tarballs, and publish in topological waves (--dry-run, --wait-registry)
bun run release status
bun run release verify

# Verify specs/*.lion.json and regenerate or check generated TS (core + self-hosted compiler)
bun run extract --changed
bun run extract --check
bun run extract --bootstrap

# Check architectural and spec-coverage policy invariants (policy/repo-invariants.json)
bun run policy

# Run linting and formatting check (ultracite)
bun run check

# Fix linting and formatting issues
bun run fix

# Prepare development environment (installs the git hooks)
bun run prepare

# Grade the capability corpus: the tasks of each pillar Lion passes, by the
# reference programs, or by programs agents write (costs money, at most --budget)
bun run capability
bun run capability --agents --budget 25

# The interop grid over pairs of its rows: features that fail together
bun run pairs

# The solver checked against plain code at decimals, fractions, and past 2^53
bun run oracle

# lion check's lints, written in Lion, asked of every program the repository holds
bun run variants

# The research model's evidence a later change to Lion made stale
bun run stale

# Measure complexity, speed, growth, and how well the tests catch broken code
bun run measure --against main
bun run bench --against main
bun run scale --against main
bun run mutate

# The tests, checks, and mutations a change can reach, from a map of what each test reached (--status shows local/shared map)
bun run affected --map
bun run affected --map --changed
bun run affected --map --only <files>
bun run affected --run
bun run affected --run --no-cache
bun run mutate --affected

# The improvement record: what it says now, and an experiment's scoreboard
bun run loop status
bun run loop observe <label> --tries <direction>

# Evaluate a plan reified as a Lion decision note + probes (`plan_complete`), check unclaimed commits, or merge legacy probes.json
bun run history plan <topic>
bun run history unclaimed [ref]
bun run history merge-probes <ref>
```

### Package-Specific Commands

For running commands in a specific package, use Turbo's filter syntax:

```bash
# Run a single test file from root (works uniformly across all packages, including packages/history)
bunx vitest run packages/<pkg>/src/.../file.test.ts

# Run tests for a specific package
turbo test --filter=@lionlang/core
turbo test --filter=@lionlang/repl
turbo test --filter=@lionlang/metrics

# Run dev server for repl package
turbo dev --filter=@lionlang/repl

# Run typecheck for core package
turbo typecheck --filter=@lionlang/core
```

## Commit Guidelines

- Use conventional commit format when possible
- For a change to `@lionlang/core`, state the measured change in complexity and speed in the commit message, measured against the commit before it on the tree you commit, so each figure starts where the last one ended (see [Measuring Complexity](guidelines/measuring.md#measuring-complexity))
- Run tests and linting before committing
- Ensure type checking passes
- For multi-package changes, test both packages

## Development Workflow

1. **Before coding**: Run `bun install --frozen-lockfile` and `bun run prepare`. For any multi-step plan or design change, **reify the plan first as Lion**: scaffold via `bun run history new-note <topic> [--friction]` (or author `history/notes/<topic>.json` + `history/research/probes/<topic>.json`), and run `bun run history plan <topic>` to validate claim schemas and confirm planned assertions start `[TODO]` (see [Recording Changes and Decisions](guidelines/recording-changes.md#recording-changes-and-decisions))
2. **During development**: Use `turbo dev --filter=@lionlang/repl` for REPL development, and re-run `bun run history plan <topic>` to track remaining assertions flipping to `[PASS]`
3. **Before committing**:
   - Run `bun run history plan <topic>` until Lion derives `plan_complete` (0 pending, 0 unprobed), then run `bun run history write` (writes pages, verifies the model, and warms the cache so `bun run history check` is instant)
   - Run `bun run check` and `bun run extract --check` (or `--changed --check` while iterating)
   - Run `bun run test` (pre-commit runs `bun run affected --run` on all branches; run every test and `bun run affected --check` before merge)
   - Run `bun run build`
   - For a change to `@lionlang/core`, run `bun run measure --against main`, `bun run bench --against main`, and `bun run scale --against main`, and `bun run mutate --in <the files you changed>` when you added behavior
   - Run [the documentation procedure](guidelines/documentation.md#after-every-change-the-documentation-procedure): `bun run compare main --docs`, update `docs-model/` under the Diátaxis framework, and run `bun run docs`
   - Record the change, and any design decision, as claims in `history/notes/`, then run `bun run history write` and `bun run history check`, and list or settle any new finding it reports (see [Recording Changes and Decisions](guidelines/recording-changes.md#recording-changes-and-decisions))
4. **After changes**: Update `docs-model/repo/agents.json` and `docs-model/repo/guidelines.json` (then run `bun run docs`) if development practices change

## Completion Proof

- After a change to something people see, such as the graph editor, the website, or a rendered page, **capture a screen recording** of the changed interaction working end to end, and provide it with the final response. Screenshots and logs may supplement the recording but never replace it. Do not commit proof into git.
- For a change to the language, the CLI, the tools, or the docs' text, the proof is what ran: the properties that fail without the change, the output of `bun run compare` for the programs the change affects, and the measurements. Report them as they are in the final response.
- Do not claim completion without the proof the change calls for.
- **Marketing materials**: Whenever you finish implementing a new feature for Lion (or upgrading an existing one), always generate concise, ready-to-post marketing materials for blogs (a short technical announcement with runnable examples and measured facts) and Twitter/X (a tight launch thread plus standalone highlight posts).
- **Friction & improvement reflection**: When you finish your work, include both reflections in your summary/response:
  - **Agent friction**: what were your highest sources of friction during development? What can we do in the Lion project itself to make it easier/faster/better/increased correctness/etc?
  - **Human friction**: what friction did the user encounter during this session (e.g., issues they caught in manual review, corrections, clarifications, or missing proof/checks), and what concrete solutions (tooling, automated checks, tests, docs, or agent instructions) would increase agent autonomy so agents anticipate and pre-emptively address what the human would discover in manual review? Record recurring lessons and their automated gates in `policy/friction/<topic>.json` (legacy `policy/friction.json` is frozen), and enforce recurring failure classes via standalone modular invariants in `policy/invariants/<topic>.json` + `packages/metrics/src/policy/<topic>.ts` (checked by `bun run policy`) rather than one-off point fixes.

---

*This document should be updated whenever development practices, tooling, or code standards change in the Lion project.*
