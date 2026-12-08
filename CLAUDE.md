<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# CLAUDE.md

@AGENTS.md

# AGENTS.md - Developer Guidelines for Lion Project

This document gives the essential rules, Unified Project Database procedure, commands, and guideline index for AI coding agents working on Lion.

## Project Overview

Lion is a TypeScript monorepo. Its two main packages are:
- **@lionlang/core**: Core library built with Effect v4 for functional programming; 166 of its 176 non-test files are generated from declarative Lion specs in `specs/*.lion.json` by Lion's self-hosted compiler (`bun run extract`) above a 10-file TypeScript host boundary (723 specs repo-wide) (see [Specs and Verified Extraction](guidelines/specs-and-extraction.md#specs-and-extraction))
- **@lionlang/repl**: `@lionlang/ui` web application on plain Vite with `<lion-semantic-graph>` and `<lion-rex-canvas>` Custom Elements inside opaque `ui/island` boundaries

It also holds **@lionlang/metrics** (complexity, speed, tests, unified project DB, work/merge queues, and procedure evals; see [Measuring Complexity](guidelines/measuring.md#measuring-complexity)) and **@lionlang/history** (changes, releases, and decisions as a Lion model; see [Recording Changes and Decisions](guidelines/recording-changes.md#recording-changes-and-decisions)), plus **@lionlang/cli**, **@lionlang/rex** (Superlogical Rex OSC 7501/7577, Lua workflows, Datalog conductor, `RexShellAdapter`, and infinite-canvas bridge/Web Component), **@lionlang/site-runtime**, **@lionlang/typesafe-ai**, `packages/agent`, and `packages/examples`.

## Unified Project Database & Operating Procedure (Required)

Every task starts by grounding in Lion's namespaced **Unified Project Database** (`hist/*`, `res/*`, `pol/*`, `doc/*`, `code/*`, `imp/*`, `work/*`, `board/*`, `eval/*`; `improvement/` judge stays isolated on pinned published Lion CLI). Read [Operating Procedure](guidelines/operating-procedure.md#operating-procedure) in full for Datalog cookbooks, magnitude tiers (`XS`/`S`/`M`/`L`/`P-N`), and parallel multi-agent coordination:
1. **Prime & Preflight**: Run `bun run packages/metrics/project-prime.ts --fast --files <targets>` (or full without `--fast`) and query `work/preflight` before editing to surface spec-generated files, standing rules, friction traps, active peer `work/scope_lock`s, `Quick test cmd`, `Spec outline`, and `Spec DSL tip`.
2. **Claim & Coordinate**: Session presence, peer deltas, and `<10ms` `PreToolUse` write-lock conflict checks (including spec/target pairs) are enforced automatically by Lion lifecycle hooks (`.agents/hooks.json`, `.claude/settings.json`) in `<git-common-dir>/lion-project.sqlite`. When a hook surfaces an active peer or lock conflict, coordinate on the shared board (`bun run packages/metrics/board.ts post --author <id> --mention <peer|all> --body "..."`) instead of duplicating work; autonomous tasks also record fenced `work/task`, `work/lease`, `work/scope_lock`, and `work/observation`.
3. **Plan in Lion**: For `M`/`L`/`P-N` changes, reify the plan via `bun run history new-note <topic> [--friction]` and verify `bun run history plan <topic>` starts `[TODO]` and finishes `plan_complete`.
4. **Verify & Land**: Edit specs (never generated TS), write property-based tests, log `work/friction_event` + `work/telemetry`, and land via `bun run merge-main` or `bun run packages/metrics/merge-queue.ts`. Hill-climb procedure effectiveness with `bun run packages/metrics/proc-eval.ts --gepa-step`.

## Goals for Every Change

> **IMPORTANT**: These goals apply to every feature, fix, and refactor. Treat the codebase as your own: leave Lion more unified, simpler, and better tested than you found it.

Invariants: Lion MUST stay a JSON-based Lisp, evaluate entirely in memory, and keep Scheme/Racket semantics plus the logic layer.

1. **Integrate deeply.** A new feature works with every existing feature in plain code and in the logic layer (`rule`, `query`, `find`, `assuming`, `why`, `proof/*`). See [Designing Features and Semantics](guidelines/designing-features.md#designing-features-and-semantics).
2. **Reduce complexity.** Leave Lion simpler in code and semantics without removing a feature; measure before and after. See [Measuring Complexity](guidelines/measuring.md#measuring-complexity).
3. **Test with properties.** Every new feature and bug gets property-based tests (`it.prop`/`it.effect.prop`) that fail without the change. See [Write Property-Based Tests](guidelines/testing.md#write-property-based-tests).
4. **Be ambitious.** Prefer one unified rule that removes exceptions over a small patch that adds them.
5. **Report what you measured.** Give numbers as they are, including complexity that grew or benchmarks that slowed.
6. **Start from first principles.** Reason from purpose, not inertia; keep what earns its place, replace what does not.
7. **Ask before undoing an intentional constraint.** Ask a short question with your recommendation before overturning a recorded decision, documented rule, schema, or relied-on format.
8. **State caveats and tradeoffs upfront.** Automatically report `@lionlang/core` spec/complexity cost, memory/latency/storage overhead, exactness/determinism limits, composability (`assuming`, `db/*`, `why`, `proof/*`, `excise`, `LsmSpine`, `Prolly`, `CALM`), sandboxing risks, and package placement.
9. **Persist all Lion-relevant research with a Lion proof of comprehensiveness.** Any Lion-relevant research MUST run via `skills/lion-research/SKILL.md`, be stored in `research/` (never left as an ephemeral chat-only answer), and include a kernel-verified Lion **proof of comprehensiveness** (`proof/prove` + `proof/valid? = true`) over the grounded scope universe (0 unaccounted scope items, disjoint coverage partition, universal omission sensitivity, and counterfactual retraction check), registered via `comprehensiveness_proof` and enforced by `bun run policy`. See [Researching](guidelines/researching.md#researching).
10. **Always propose and implement structural, class-eliminating solutions — never small-minded point fixes.** Trace every bug, merge conflict, or friction to its underlying structural class (universal engine, compiler/DSL boundary, modular directory sharding by construction, single source of truth, universal verifier) and eliminate the entire class permanently. Never suggest or ship per-file whack-a-mole patches or narrow workarounds for individual symptoms.
11. **Implement in Lion with formal proofs and TLA+ models.** Every app or feature MUST: (1) be implemented directly in Lion (generate TypeScript from `specs/` only at an unavoidable host boundary), (2) ship comprehensive formal specifications using Lion's proof features (`proof/prove`, `proof/smt`, `proof/bounds`, `proof/valid?`, `verifyUiUx`), and (3) ship a comprehensive TLA+ behavioral model (`proof/invariant`, `proof/bmc` with injected-bug counterexamples, `proof/liveness` with `wf`/`sf`, `proof/refines`).
12. **Zero-Click Autonomy — immediately wire & dogfood every new feature in Mission Control and `AGENTS.md` with ZERO manual chore buttons.** AI agents are Lion's primary user. Every new capability MUST immediately be wired into Mission Control (`bun run ops`), documented in `AGENTS.md` (`docs-model/repo/agents.json`), traced to a visible Mission Control Goal/Metric (`work/goal`, `work/task_provenance`) targeting 100% Aligned Autonomy, and automatically closed out (followups, cleanups, wire-ups, velocity hill-climbing, and Playwright QA video capture) with zero human clicking. NEVER add manual operational-chore buttons (`Optimize`, `Hill-Climb`, `Run Now`, `Prune`, `Compact`, `Capture`, `Reset`, etc.) to Mission Control — every operational loop MUST run autonomously in the active Conductor (`ops-zero-click-autonomy.lion.json`, enforced by `policy/invariants/zero-click-autonomy.json`), leaving UI controls strictly for human intent steering, QA video review, read-only inspection, and emergency stops.
13. **Use the universal "define then enumerate" approach — prove comprehensiveness/exhaustiveness recursively from intensional definitions in Lion.** Like Haskell's model of computation (algebraic data types, exhaustive pattern matching, and structural recursion), literally any task, goal, audit, or refactor can be solved totally by defining its domain and enumerating every case rather than hand-picking a flat list. Whenever a task involves a finite set or combinatorial pairs (`A × B`), build a recursive, repo-grounded Lion proof chain (`proof/prove` + `proof/valid? = true`): (1) **define the enclosing root domain** from disk/AST (e.g. the whole project), (2) **intensionally define the target concept** via Lion Datalog rules (e.g. `is_app(?x) :- ...` disjoint from `non_app(?x, ?reason)`) proving 0 unclassified and 0 ambiguous items, (3) **prove complete enumeration** of all matching entities (`0` unaccounted), and (4) **recursively define and prove every sub-layer** (e.g. options/features of every app, combinatorial pairs `A × B`, defect-free audits) with universal omission sensitivity (`covered < universe => gap >= 1`) and counterfactual `assuming` retraction at every level — wired into Mission Control (`#proofs`) and verified bijectively against live disk/AST.
14. **Auto-queue the slowest aspect of every completed session for optimization.** After every session completes (interactive AI coding sessions via `Stop` hooks, autonomous workers via `releaseCoordSessionLocks`, merge-queue batches, and autonomous research runs), Lion automatically records the strict slowest measured aspect of that session into `lion_session_completions` and drains a deduplicated `metric_hill_climb` optimization task (`speed-<loop>-<phase>[-r<N>]`, traced to `iteration-speed-fast` with anti-self-recursion and monotonic post-done re-triggering) into `work/task` via `session-bottleneck.lion.json` and Mission Control's active Conductor (`bun run packages/metrics/record-iteration.ts --finalize-session`, enforced by `policy/invariants/session-bottleneck-autonomy.json`).
15. **Continuously consolidate at zero capability loss — hill-climb whole-repo Power Density (`P(R) / C(R)`) & Command Surface Parsimony.** Lion's autonomous Continuous Consolidation Engine (`specs/metrics/consolidator*.lion.json`, `policy/capabilities-manifest.json`, `policy/command-surface-manifest.json`, `specs/metrics/command-surface*.lion.json`) runs directly inside Mission Control's active Conductor — NEVER add standalone `package.json` wrapper scripts for internal Mission Control engines or 1:1 `packages/metrics/package.json` mirrors, and NEVER ship backwards-compatibility aliases or dead flags. Every `package.json` script (16 root, 44 workspace) and `@lionlang/cli` top-level command (24) MUST be justified by explicit need (`command_surface_parsimony_pct = 100`, `unjustified_package_scripts = 0`, 0 positional-arg/hook/flag/doc defects), enforced by `policy/invariants/command-surface-parsimony.json`, `policy/invariants/continuous-consolidation.json`, and Mission Control goals (`power-density-100`, `command-surface-parsimony-100`, `zero-unjustified-scripts`).
16. **NEVER allow backwards compatibility — delete legacy code, flags, aliases, and superseded semantics outright.** Backwards-compatibility shims, deprecated CLI flags, legacy aliases, dual-path fallbacks, compatibility re-exports, and grandfathered formats rot into dangling dead code, split semantics, and hidden maintenance traps. Whenever you rename, unify, change defaults, or replace a feature, flag, schema, or API, migrate every caller, spec, doc, and test atomically in the same change and **immediately delete** the old path — never preserve code, flags, or behavior "for backwards compatibility".

## Guidelines

> **IMPORTANT**: Read the matching guideline in [`guidelines/`](guidelines/) in full before starting that kind of work (generated from `docs-model/repo/guidelines.json`).

- **[Designing features and semantics](guidelines/designing-features.md)**: read it before you add a feature or change how something behaves. Follow the principle of least astonishment: reuse the vocabulary Lion has, apply one rule everywhere, walk through how the change meets each existing feature, add it to the interop grid, and keep equivalent programs equivalent.
- **[Documentation](guidelines/documentation.md)**: read it before you report a change done. All documentation lives as Lion programs in `docs-model/` organized by the Diátaxis framework (Tutorials, How-to guides, Reference, Explanation). Never edit generated Markdown or HTML files by hand: update `docs-model/` and run `bun run docs` (and `bun run compare main --docs`).
- **[Recording changes and decisions](guidelines/recording-changes.md)**: read it before you commit a change, make a design decision, or release. Every change and decision is recorded as claims in `history/notes/`. `CHANGELOG.md`, `DECISIONS.md`, and `docs/changelog.html` are written from them with `bun run history write`, and never edited by hand.
- **[Measuring complexity](guidelines/measuring.md)**: read it before you call a change to `@lionlang/core` done. Measure the code, the semantics, the speed, and the growth beside `main`, aim for the numbers to go down, and report them as they are.
- **[Testing](guidelines/testing.md)**: read it before you write or change a test. New behavior gets property-based tests with `it.prop` or `it.effect.prop`, not tests with fixed example inputs, and every bug gets the property it breaks.
- **[Code style](guidelines/code-style.md)**: read it before you write TypeScript. It gives the compiler flags, the formatting, the order of imports, the naming, and where files go.
- **[Effect and React patterns](guidelines/patterns.md)**: read it before you write Effect or React code, compile a special form, handle an error, or add a UI component. Patterns for Effect services, special forms, errors, and React.
- **[Improving Lion by experiment](guidelines/improving.md)**: read it before you try to improve a score of Lion's. Record each experiment in `improvement/` as it happens: what you expect before the run, then `bun run loop observe`. The record judges with the published Lion, and an experiment never changes what scores it.
- **[Researching](guidelines/researching.md)**: read it before any Lion-relevant research (external articles, papers, languages, comparisons, or design questions). **Mandatory:** All Lion-relevant research MUST be run via `skills/lion-research/SKILL.md`, stored in `research/` (the project's internal research model/ontology), and include a kernel-verified Lion **proof of comprehensiveness** (`proof/prove` + `proof/valid? = true`) over the grounded scope universe — never left as an ephemeral chat-only answer or an unverified top-N list. Every run starts from what earlier runs established, reuses their vocabulary, proves its conclusions and comprehensiveness with Lion programs kept in `research/probes/`, and is committed with its sources.
- **[Specs and verified extraction](guidelines/specs-and-extraction.md)**: read it before you edit `@lionlang/core` or `specs/*.lion.json`. Almost all of `@lionlang/core` (and `lion-compiler.ts`) is generated from `specs/*.lion.json` by Lion's self-hosted compiler. Never hand-edit generated `.ts` files: edit the spec, run `bun run extract --changed`, and verify with `bun run extract --check` and `bun run policy`.
- **[Operating procedure (DB-first & parallel agents)](guidelines/operating-procedure.md)**: read it at the start of every task or multi-agent session. Query the Unified Project Database (`bun run project:prime`, `work/preflight`) before editing, record leases/observations/plans in Lion, coordinate parallel workers via CALM fenced work and merge queues, and hill-climb with `bun run proc-eval`.
- **[Operating Lion Mission Control](guidelines/mission-control.md)**: read it when starting, operating, or debugging Lion Mission Control (`bun run ops`). How Lion Mission Control (`bun run ops`) coordinates autonomous research, default-ON auto-draining worker waves (`autoDrainWorkers`), speculative merge landing (`autoLandBranches`), loopback cookie/bearer authentication, all 6 UI tabs, and live formal/TLA+ proofs.

Keep `AGENTS.md` and `CLAUDE.md` under 200 lines each; `CLAUDE.md` auto-replicates from this ontology on `bun run docs`.

## Build, Lint, and Test Commands

Run all commands from the repository root using Turbo (`NEVER` use `npx` or `npm`; always use `bun` or `turbo`):

```bash
# Explicit-need root package.json scripts (16 total; policy-enforced by command-surface-parsimony)
bun install --frozen-lockfile && bun run prepare       # fresh worktree install + git hooks
bun run ops [--port 3040 --no-auto-drain --no-research --rex] # Mission Control 24/7 autonomy ON by default (goals, consolidation, parsimony, iteration-speed, QA video)
bun run test && bun run build && bun run typecheck && bun run check && bun run fix # workspace tests, build, typecheck, ultracite check/fix
bun run extract [--changed|--check|--bootstrap]        # verify specs & regenerate changed TS
bun run policy [--attest <dir>] && bun run docs        # all repo invariants (incl. command-surface-parsimony) & docs-model rebuild
bun run affected [--map|--run|--check] && bun run merge-main && bun run merge-main --continue # affected gate & worktree-safe ff-only merge
bun run history <new-note|plan|write|check|ask|unclaimed> # reified Lion plans, CHANGELOG/DECISIONS, history DB
bun run release <status|verify [--attest <dir>]> && bun run regen && bun run mcp:repo # release check, full regen, repo MCP server
lion [--incomplete] <file> && lion holes --live <file> && lion ast <view|edit|rename|move|find|refs|merge-file> # Lion CLI (24 top-level commands)
# Internal metrics & autonomy CLIs (invoked directly — NO root package.json wrappers)
bun run packages/metrics/project-prime.ts [--fast --files p1,p2] # prime shared SQLite WAL Project DB + work/preflight
bun run packages/metrics/board.ts <status|post|inbox|ack|resolve|eval|verify> # shared Lion messaging board
bun run packages/metrics/queue.ts <enqueue|claim|complete|status|pull|since|watch|compact> # CALM work queue
bun run packages/metrics/worker.ts [--concurrency N --watch --rex] && bun run packages/metrics/merge-queue.ts # worker pool & batch merge
bun run packages/metrics/mcp-repo.ts [--ephemeral|--replica|--role <r>|--serve] && bun run packages/metrics/record-iteration.ts [--finalize-session]
bun run packages/metrics/quality.ts [--no-proof] && bun run packages/metrics/compare.ts main --docs && bun run packages/metrics/measure.ts --against main
bun run packages/metrics/bench.ts [--against main --profile] && bun run packages/metrics/scale.ts [--against main --profile] && bun run packages/metrics/mutate.ts [--affected]
bun run packages/metrics/research-scout.ts status && bun run packages/metrics/research-runner.ts run --url <url> && bun run packages/metrics/proc-eval.ts [--gepa-step]
bun run packages/metrics/jaz-eval.ts [--budget 10] && bun run packages/metrics/capability.ts && bun run packages/metrics/oracle.ts && bun run packages/metrics/variants.ts && bun run packages/metrics/pairs.ts && bun run packages/metrics/lion-gates.ts
bunx vitest run packages/<pkg>/src/.../file.test.ts    # single test file from root
turbo test --filter=@lionlang/<pkg>                    # package tests (or typecheck / dev)
```

## Commit Guidelines & Development Workflow

- Use conventional commits; for `@lionlang/core` changes, include measured complexity & speed deltas vs the prior commit.
- **Before coding**: Run `bun install --frozen-lockfile`, `bun run prepare`, and `bun run packages/metrics/project-prime.ts --files <targets>`. For multi-step plans, reify first via `bun run history new-note <topic> [--friction]` and confirm `bun run history plan <topic>` starts `[TODO]`.
- **Before committing**: Reach `plan_complete` via `bun run history plan <topic>`, run `bun run history write`, `bun run check`, `bun run extract --check`, `bun run policy`, `bun run test` (`bun run affected --check` before merge), `bun run build`, core measurements (`measure`/`bench`/`scale`/`mutate`) when `@lionlang/core` changed, and [the documentation procedure](guidelines/documentation.md#after-every-change-the-documentation-procedure) (`bun run packages/metrics/compare.ts main --docs`, update `docs-model/`, `bun run docs`).

## Completion Proof

- For visual/UI changes, capture an end-to-end **screen recording** (do not commit proof into git). For language/CLI/tool/doc changes, report exact properties, `bun run compare` output, and measurements.
- **Blog posts & marketing materials**: Whenever you finish implementing a new feature for Lion (or upgrading an existing one), publish a concise technical announcement as an actual blog post on the live website by adding a Lion post under `docs-model/blog/<slug>.json` (with runnable examples, measured facts, and a Twitter/X link-card summary) and running `bun run docs` (generating `docs/blog.html` and `docs/blog/<slug>.html`). Do not paste blog or Twitter/X marketing materials in your chat reply — just return the live `https://lionlang.dev/blog/<slug>.html` URL so the user can link it directly on Twitter/X.
- **Friction & improvement reflection**: Always diagnose root causes and entire structural problem classes (never point fixes) for **Agent friction** (`agent` in `policy/friction/<topic>.json`: automated, backend, tooling, and self-discovered operational bugs) and **Human friction** (`human` ONLY when a human operator explicitly catches an issue in manual review or live QA — never tag backend/agent bugs as `human`). Legacy `policy/friction.json` is frozen; enforce failure classes via standalone modular invariants in `policy/invariants/<topic>.json` + `packages/metrics/src/policy/<topic>.ts` (checked by `bun run policy`).

---
*Update `docs-model/repo/agents.json` and `docs-model/repo/guidelines.json` (then run `bun run docs`) whenever practices change.*
