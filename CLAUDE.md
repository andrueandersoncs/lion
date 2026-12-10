<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# CLAUDE.md

@AGENTS.md

> **Read first:** [HIGH-GENIUS-REVIEW.md](HIGH-GENIUS-REVIEW.md) — a candid review of what Lion's process costs, and the work it started (`bun run history plan high-genius-review`).

# AGENTS.md - Developer Guidelines for Lion Project

This document gives the essential rules, Unified Project Database procedure, commands, and guideline index for AI coding agents working on Lion.

## Project Overview

Lion is a TypeScript monorepo. Its two main packages are:
- **@lionlang/core**: Core library built with Effect v4 for functional programming; 51 of its 180 non-test files are generated from declarative Lion specs in `specs/*.lion.json` by Lion's self-hosted compiler (`bun run extract`) above a 129-file TypeScript host boundary (182 specs repo-wide) (see [Specs and Verified Extraction](guidelines/specs-and-extraction.md#specs-and-extraction))
- **@lionlang/repl**: `@lionlang/ui` web application on plain Vite with `<lion-semantic-graph>` and `<lion-rex-canvas>` Custom Elements inside opaque `ui/island` boundaries

It also holds **@lionlang/metrics** (complexity, speed, tests, unified project DB, work/merge queues, closed-loop runtime `proof/trace` conformance in `trace-conformance.ts`, mandatory negative bug-model policy in `verification-bug-model.json`, and procedure evals; see [Measuring Complexity](guidelines/measuring.md#measuring-complexity)) and **@lionlang/history** (changes, releases, and decisions as a Lion model; see [Recording Changes and Decisions](guidelines/recording-changes.md#recording-changes-and-decisions)), plus **@lionlang/cli**, **@lionlang/rex** (Superlogical Rex OSC 7501/7577, Lua workflows, Datalog conductor, `RexShellAdapter`, and infinite-canvas bridge/Web Component), **@lionlang/site-runtime**, **@lionlang/typesafe-ai**, `packages/agent` (declarative Lion agent loop, `Para(Optic)` bidirectional workflow optics with backward `coplay` counterexample routing, composable reparametrization 2-cells, journal-spill residuals, and bounded external feedback loops in `declarative-workflow.ts` + `workflow-optics-kernel.ts`), and `packages/examples`.

## Unified Project Database & Operating Procedure (Required)

Every task starts by grounding in Lion's namespaced **Unified Project Database** (`hist/*`, `res/*`, `pol/*`, `doc/*`, `code/*`, `imp/*`, `work/*`, `board/*`, `eval/*`; `improvement/` judge stays isolated on pinned published Lion CLI). Read [Operating Procedure](guidelines/operating-procedure.md#operating-procedure) in full for Datalog cookbooks, magnitude tiers (`XS`/`S`/`M`/`L`/`P-N`), and parallel multi-agent coordination:
1. **Prime & Preflight**: Run `bun run packages/metrics/project-prime.ts --fast --files <targets>` (or full without `--fast`) and query `work/preflight` before editing to surface spec-generated files, standing rules, friction traps, active peer `work/scope_lock`s, `Quick test cmd`, `Spec outline`, and `Spec DSL tip`.
2. **Claim & Coordinate**: Session presence, peer deltas, and `<10ms` `PreToolUse` write-lock conflict checks (including spec/target pairs) are enforced automatically by Lion lifecycle hooks (`.claude/settings.json`, plus `.agents/hooks.json` when installed) in `<git-common-dir>/lion-project.sqlite`. When a hook surfaces an active peer or lock conflict, coordinate on the shared board (`bun run packages/metrics/board.ts post --author <id> --mention <peer|all> --body "..."`) instead of duplicating work; autonomous tasks also record fenced `work/task`, `work/lease`, `work/scope_lock`, and `work/observation`.
3. **Plan in Lion**: For `M`/`L`/`P-N` changes, reify the plan via `bun run history new-note <topic> [--friction]` and verify `bun run history plan <topic>` starts `[TODO]` and finishes `plan_complete`.
4. **Verify & Land**: Edit specs (never generated TS) — use zero-echo structural patching (`lion ast view <file> --outline`, `lion ast edit <file> --patch/--remove-ui-id/--ops`, MCP `lion_patch`, or `@lionlang/agent` `lion-patch`) on large `.lion.json` / `specs/` / `packages/metrics/ops/tabs/*.lion.json` files instead of echoing multi-hundred-line JSON blocks. Write property-based tests, log `work/friction_event` + `work/telemetry`, and NEVER leave uncommitted work or an unmerged branch — always commit and land onto `main` via `bun run merge-main` or `bun run packages/metrics/merge-queue.ts`. Hill-climb procedure effectiveness with `bun run packages/metrics/proc-eval.ts --gepa-step`.

## Goals for Every Change

> **IMPORTANT**: Three goals, for every feature, fix, and refactor. Everything else is a consequence of them, or noise. Why there are three and not seventeen: [HIGH-GENIUS-REVIEW.md](HIGH-GENIUS-REVIEW.md).

1. **Keep Lion a small, correct, in-memory JSON Lisp with logic.** Lion stays a JSON-based Lisp with Scheme/Racket semantics, evaluates entirely in memory, and keeps its logic layer. A new feature works with every existing one in plain code and in `rule`, `query`, `find`, `assuming`, `why`, and `proof/*`; prefer one rule that removes exceptions over a patch that adds them, and implement in Lion specs, generating TypeScript only at a host boundary. Ask with a recommendation before overturning a recorded decision, rule, schema, or relied-on format. See [Designing Features and Semantics](guidelines/designing-features.md#designing-features-and-semantics).
2. **Prove what matters, test the rest with properties.** Use Lion's proofs where a wrong answer is costly, and give every new behavior and every bug a property-based test (`it.prop`/`it.effect.prop`) that fails without the change. See [Write Property-Based Tests](guidelines/testing.md#write-property-based-tests).
3. **Delete more than you add.** Measure before and after and report the numbers as they are, costs included; migrate callers and delete the old path in the same change. Process tooling (`packages/metrics`, `packages/history`) is held to a shrink-only ratio of the language (`tooling-overhead-budget`, target 0.5), and every policy invariant must earn its place in the fire ledger (`bun run policy --budget`). See [Measuring Complexity](guidelines/measuring.md#measuring-complexity).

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
bun install --frozen-lockfile && bun run prepare       # fresh worktree install + merge driver (zero git hooks)
bun run ops [--port 3040 --no-auto-drain --no-research --rex] # Mission Control 24/7 autonomy ON by default (hot-reload stale dist/ auto-rebuild, continuous WIP retry, async main verification, goals, consolidation, parsimony, iteration-speed, loopback HTTP QA video)
bun run test && bun run build && bun run typecheck && bun run check && bun run fix # workspace tests, build, typecheck, ultracite check/fix
bun run extract [--changed|--check|--bootstrap]        # verify specs & regenerate changed TS
bun run policy [--attest <dir>] && bun run docs        # all repo invariants (incl. command-surface-parsimony) & docs-model rebuild
bun run affected [--map|--run|--check] && bun run merge-main && bun run merge-main --continue # affected gate & worktree-safe ff-only merge
bun run history <new-note|plan|write|check|ask|unclaimed> # reified Lion plans, CHANGELOG/DECISIONS, history DB
bun run release <status|verify [--attest <dir>]> && bun run regen && bun run mcp:repo # release check, full regen, repo MCP server
lion [--incomplete] <file> && lion holes --live <file> && lion ast view <file> --outline && lion ast edit <file> --patch <f>|--remove-ui-id <id>|--ops <j> [--dry-run] # Lion CLI (24 top-level commands, incl. zero-echo AST outline/patch)
lion ast view|edit|rename|move|find|refs|done|abort <file> # structural AST inspection & atomic refactoring (mirrored in @lionlang/agent lion-view/lion-edit/lion-rename/lion-refs/lion-find/lion-holes/lion-move/lion-doc + lion-patch; keep text edit-file for TS/MD)
lion ast merge-file <base> <ours> <theirs> --out <path> && lion doc [topic] && lion skill install # 3-way structural JSON-AST git merge driver (wired via .gitattributes merge=lion-merge-file + bun run prepare), offline Big-O docs, and skill sync
# Internal metrics & autonomy CLIs (invoked directly — NO root package.json wrappers)
bun run packages/metrics/project-prime.ts [--fast --files p1,p2] # prime shared SQLite WAL Project DB + work/preflight
bun run packages/metrics/board.ts <status|post|inbox|ack|resolve|eval|verify> # shared Lion messaging board
bun run packages/metrics/queue.ts <enqueue|claim|complete|status|pull|since|watch|compact> # CALM work queue
bun run packages/metrics/worker.ts [--concurrency N --watch --rex] && bun run packages/metrics/merge-queue.ts # continuous WIP-resuming worker pool (zero quarantine) & batch merge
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
- **Zero git hooks + targeted session checks + Mission Control Asynchronous Verification**: Git hooks (`.husky/` / `husky`) are permanently removed (`policy/invariants/async-verification.json`) so individual sessions and workers run ONLY the specific verification(s) their change needs (`bun run extract --changed --check`, `bun run typecheck`, `bun run check`, targeted `bunx vitest run <file>`, plus `bun run history plan`/`write`, `bun run docs`, and `@lionlang/core` measurements when touching those surfaces). Mission Control's active Conductor (`ops-async-verify.ts`, goal `main-async-verify-100`) continuously runs the full 7-check suite (`extract --check`, `typecheck`, `check`, `policy`, `history check`, `docs --check`, `test`) on `main` in an isolated detached worktree every 15m and auto-enqueues deduplicated `fix-main-<check>` remediation tasks whenever a regression appears.
- **Always commit and merge into `main` on completion**: Never leave uncommitted edits on a branch or completed work unmerged — commit cleanly and run `bun run merge-main` (or `bun run packages/metrics/merge-queue.ts`) before reporting done so `main` includes the verified commit and `git status` is clean.

## Completion Proof

- For visual/UI changes, capture an end-to-end **screen recording** (do not commit proof into git). For language/CLI/tool/doc changes, report exact properties, `bun run compare` output, and measurements.
- **Blog posts & marketing materials**: Whenever you finish implementing a new feature for Lion (or upgrading an existing one), publish a concise technical announcement as an actual blog post on the live website by adding a Lion post under `docs-model/blog/<slug>.json` (with runnable examples, measured facts, and a Twitter/X link-card summary) and running `bun run docs` (generating `docs/blog.html` and `docs/blog/<slug>.html`). Do not paste blog or Twitter/X marketing materials in your chat reply — just return the live `https://lionlang.dev/blog/<slug>.html` URL so the user can link it directly on Twitter/X.
- **Friction & improvement reflection**: Always diagnose root causes and entire structural problem classes (never point fixes) for **Agent friction** (`agent` in `policy/friction/<topic>.json`: automated, backend, tooling, and self-discovered operational bugs) and **Human friction** (`human` ONLY when a human operator explicitly catches an issue in manual review or live QA — never tag backend/agent bugs as `human`). Legacy `policy/friction.json` is frozen; enforce failure classes via standalone modular invariants in `policy/invariants/<topic>.json` + `packages/metrics/src/policy/<topic>.ts` (checked by `bun run policy`).

---
*Update `docs-model/repo/agents.json` and `docs-model/repo/guidelines.json` (then run `bun run docs`) whenever practices change.*
