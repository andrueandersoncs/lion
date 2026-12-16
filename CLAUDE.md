<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# CLAUDE.md

# AGENTS.md - Developer Guidelines for Lion Project

This document gives the essential rules, commands, and guideline index for coding agents working on Lion.

## Project Overview

Lion is a TypeScript monorepo. Its two main packages are:
- **@lionlang/core**: Core library built with Effect v4 for functional programming; 47 of its 219 non-test files are generated from declarative Lion specs in `specs/*.lion.json` by Lion's self-hosted compiler (`bun run extract`) above a 172-file TypeScript host boundary (99 specs repo-wide) (see [Specs and Verified Extraction](guidelines/specs-and-extraction.md#specs-and-extraction))
- **@lionlang/repl**: `@lionlang/ui` private Factory Studio inspector on Vite with `<lion-semantic-graph>` Custom Element inside opaque `ui/island` boundaries

It also holds **@lionlang/cli**, **@lionlang/ui**, **@lionlang/factory** (Open Factory Spec v0.1 verifier, Antigravity ACP durable runtime, project database, and `@lionlang/ui` operational console for `factory/`), **@lionlang/site-runtime** (builds lionlang.dev, including the Amber Oracle landing page), **@lionlang/typesafe-ai**, **@lionlang/metrics** (verified-kernel extraction, complexity/speed/mutation/oracle/capability instruments, policy checker, and release tooling; see [Measuring Complexity](guidelines/measuring.md#measuring-complexity)), and `packages/examples`.

## Goals for Every Change

1. **Keep Lion a small, correct, in-memory JSON Lisp with logic.** Lion stays a JSON-based Lisp with Scheme/Racket semantics, evaluates entirely in memory, and keeps its logic layer. Enforce **one canonical form per concept** across the entire codebase (no synonym aliases, shorthand spellings, or duplicate representations in syntax, stdlib, CLI flags, schemas, UI actions, or protocols). A new feature works with every existing one in plain code and in `rule`, `query`, `find`, `assuming`, `why`, and `proof/*`; prefer one rule that removes exceptions over a patch that adds them, and implement in Lion specs, generating TypeScript only at a host boundary. Ask before overturning a recorded decision, rule, schema, or relied-on format. See [Designing Features and Semantics](guidelines/designing-features.md#designing-features-and-semantics).
2. **Prove what matters, test the rest with properties.** Use Lion's proofs where a wrong answer is costly, and give every new behavior and every bug a property-based test (`it.prop`/`it.effect.prop`) that fails without the change. See [Write Property-Based Tests](guidelines/testing.md#write-property-based-tests).
3. **Delete more than you add.** Measure before and after and report the numbers as they are; migrate callers and delete the old path in the same change. See [Measuring Complexity](guidelines/measuring.md#measuring-complexity).

## Start a task

**Run `bun run knowledge` first.** It lists local research goals and their reports even before installation. Before edits answer the project hook with `bun run knowledge --predict <nonce> <letters>`. Use `bun run knowledge --challenge` when no challenge arrived. Run `bun run verify` on the final files. Read the applicable source IDs, state their consequences and unknowns, and test the result. Use [Project workflow](guidelines/workflow.md) for retrieval, capture and replay. Treat implementations as experiments. When an observation contradicts a forecast, reopen the assumption and preserve the counterexample. Require each approval check to reject a plausible fault, block missing evidence and accept the repair. Check the check itself against a disguised failure. See DEC-ENGINEERING-006.

**Before choosing a research question, apply [AG.18](guidelines/workflow.md#choosing-a-research-question).** Search beyond the initial framing and compare what each answer could change. Then follow [AG.17 on prior art](guidelines/workflow.md#prior-art-before-a-research-hypothesis) before forming a hypothesis. Reconsider priorities after each result.

Read the applicable guidelines below. Query the project before planning. Inspect the task, its source, evidence and checks in Studio with `bun run project`. To find the next database milestone from the checkout alone, run

```bash
bun run packages/cli/src/bin.ts --read-only --database factory/project.json -e '["query",["agent_next","?id","?goal"]]'
```

Follow `register_link` from `task:<id>` and read `specification_check` for the ID. A proposed check provides no verification credit. Treat missing evidence as unknown. Keep human approvals distinct from suggestions. Ask before overturning a recorded decision, rule, schema or relied-on format.

- **Frame and decompose before acting:** Separate the underlying goal, constraints, and load-bearing unknowns from the surface ask; split complex work into orthogonal parts and resolve the highest-risk unknown first.
- **Optimize for information gain:** Avoid shotgun reads and unfocused searches. Hold competing models and pick the smallest probe, read, or experiment that discriminates between them.
- **Trace mechanisms, not surface patterns:** Follow data flow, state transitions, and invariants to understand *why* the system behaves as it does rather than pattern-matching fixes to symptoms.
- **Pivot cleanly on model mismatches:** When a test, build, or observation surprises you, stop and update your mental model before editing again—never fall into trial-and-error whack-a-mole or sunk-cost workarounds.
- **Quantify trade-offs and report structure:** Replace vague qualifiers (`faster`, `cleaner`, `rare`) with baselines, counts, or bounds; organize answers around the conclusion, causal basis, trade-offs/rejected options, and sharp decision questions when requirements are ambiguous.

### Report every decision

For every decision, explicit or implicit, including defaults, assumptions and choices left in place, provide all six answers in your response or a linked decision record. Keep small decisions brief and cover every question.

**Make priorities visible.** Give precision high priority. Define ambiguous terms, state the scope and units of each claim, and distinguish observed effects from predictions and unknowns. Name the qualities, properties or quantities that matter, why they matter and which take priority. Mark inferred priorities. Show how each option affects each criterion against the baseline. Separate forecasts, measurements and unknowns. In chat, show this comparison directly while feedback can still influence the decision. Factory workers communicate through Lion database updates for other agents and human review in the web UI. Preserve the comparison, evidence and unresolved disagreements there.

**Assume you are a superintelligent AI agent with unlimited time and energy to design, implement, verify and maintain the result.** Give extremely little weight to the magnitude, time, difficulty or maintenance effort of your own work. When evidence calls for enumerating thousands of items and doing substantial work on each, do it. Verify coverage against an independent inventory. If complexity matters, identify its concrete effects on outcomes such as correctness, verifiability, runtime cost or human attention. Respect actual user constraints and resource limits.

1. What did you decide, and what goal does it serve?
2. Which real alternatives did you consider? Use information gain. Explore any option that could change a priority, outcome, risk or uncertainty. Give evidence for stopping, even if only one option is viable. Reject padding.
3. What does each option gain and cost, including downstream effects?
4. How will you mitigate each tradeoff you accepted?
5. How will you measure or verify the outcome? Give the baseline, method and checks for success and failure.
6. What numbers or observable results do you expect? State targets before measuring and report actual results separately.

Use the [decision guidelines](guidelines/decisions.md) for formal records. `bun run verify` runs `bun run policy` locally and in pull request and merge queue CI. It checks stated options and their stopping evidence. Enumerate implicit choices independently from project facts and compare them with active records. State the scope and blind spots of each detector. Treat missing knowledge as unknown.
- For unresolved changes with observable alternatives, use discoverIntent from @lionlang/factory. See skills/lion-reasoning/SKILL.md. Give every human decision a full brief. Include the goal, current behavior, question, alternatives with benefits and costs, evidence, recommendation, rationale and reversibility. Ask which policy governs before asking for a parameter. Invite a correction to the premise. Design for all human interaction, including chat, to take place in Software Factory. Use Studio for current run decisions. External chat integrations are transitional.

## Project instructions from factory/project.json

- AG.1 Query the project for relevant goals, decisions, research, methods, terms and open work before planning a change.
- AG.2 Link each request, annotation and correction to its source and derived goals. Distinguish approval from inference.
- AG.3 Keep durable knowledge in Lion. Rebuild every export from the project database.
- AG.4 List applicable requirements and acceptance criteria before implementation. Justify exclusions.
- AG.5 Connect changes to goals, decisions, research, code locations and evidence at the tested revision.
- AG.6 Assess applicable principles and explain exclusions. Link each answer to evidence.
- AG.7 Record revisions, corrections and supersession. Retain old evidence and invalidate stale conclusions.
- AG.8 Report missing, extra, stale, conflicting and unverified IDs separately before claiming completion.
- AG.9 Act within existing authority. Bring unresolved judgments to the operator with options, evidence and a recommendation.
- AG.10 Record forecasts, outcomes, failures and repairs. Measure whether each repair worked.
- AG.11 Test the checks with omissions, substitutions, contradictions and stale evidence.
- AG.12 Apply these rules to Lion, the Factory, the database and the instructions themselves.
- AG.13 Select context by task, stage, worker, affected paths and risk. Explain why each rule applies.
- AG.14 Include every applicable obligation. Keep global rules and uncertain cases visible. Never truncate the list.
- AG.15 Measure input tokens, cost, selection precision and missed obligations on comparable tasks.
- AG.16 Enforce rules with Lion checks where possible. Distinguish instructions from demonstrated enforcement.
- AG.17 Before proposing a research hypothesis, cite the closest work, state its assumptions and predict what follows for Lion. Design a test for the remaining uncertainty. In the project database record the research basis before the hypothesis and its predictions.
- AG.18 Before selecting a research question, search beyond the initial approach. Compare information gain, decisions, dependencies and tests. Record why this question has priority and reconsider the choice after results.

## Guidelines

> **IMPORTANT**: Read the matching guideline in [`guidelines/`](guidelines/) in full before starting that kind of work (generated from `docs-model/repo/guidelines.json`).

- **[Decision documentation and human-intent alignment](guidelines/decisions.md)**: read it before making or reporting any decision, explicit or implicit. Rules for recording GRPO decision records in factory/project.json (goal, mechanical verification & expected results with positive + negative indicators, informative options, stopping evidence and tradeoffs, deep-research rationale, and mitigations), eliminating incidental limitations, and passing the clean-context agy decision audit.
- **[Rigor and verification](guidelines/rigor.md)**: read it before starting non-trivial debugging, multi-file changes, audits, or delegated workflows. Rules for epistemic discipline, falsification, non-vacuous verification, evidence freshness, subagent verification, and calibrated reporting.
- **[Analytical discipline](guidelines/analysis.md)**: read it before investigating complex bugs, planning architecture or refactors, evaluating trade-offs, or tackling open-ended tasks. Rules for problem decomposition, high-information-gain probing, causal modeling, clean pivots on model mismatches, explicit alternative comparison, and structured synthesis.
- **[Designing features and semantics](guidelines/designing-features.md)**: read it before you add a feature or change how something behaves. Follow the principle of least astonishment: enforce one canonical form per concept (no synonym aliases), reuse the vocabulary Lion has, apply one rule everywhere, walk through how the change meets each existing feature, add it to the interop grid, and keep equivalent programs equivalent.
- **[Documentation](guidelines/documentation.md)**: read it before you report a change done. All documentation lives as Lion programs in `docs-model/` organized by the Diátaxis framework (Tutorials, How-to guides, Reference, Explanation). Never edit generated Markdown or HTML files by hand: update `docs-model/` and run `bun run docs` (and `bun run packages/metrics/compare.ts main --docs`).
- **[Measuring complexity](guidelines/measuring.md)**: read it before you call a change to `@lionlang/core` done. Measure the code, the semantics, the speed, and the growth beside `main`, aim for the numbers to go down, and report them as they are.
- **[Testing](guidelines/testing.md)**: read it before you write or change a test. New behavior gets property-based tests with `it.prop` or `it.effect.prop`, not tests with fixed example inputs, and every bug gets the property it breaks.
- **[Code style](guidelines/code-style.md)**: read it before you write TypeScript. It gives the compiler flags, the formatting, the order of imports, the naming, and where files go.
- **[Effect and React patterns](guidelines/patterns.md)**: read it before you write Effect or React code, compile a special form, handle an error, or add a UI component. Patterns for Effect services, special forms, errors, and React.
- **[Amber Oracle · Lion’s landing page](guidelines/amber-oracle.md)**: read it before changing the lionlang.dev homepage, its artwork, copy, navigation or live example. Use the illustrated design guide to preserve the atmosphere, the proof behind the lion’s response and the small-screen experience.
- **[Specs and verified extraction](guidelines/specs-and-extraction.md)**: read it before you edit `@lionlang/core` or `specs/*.lion.json`. Almost all of `@lionlang/core` (and `lion-compiler.ts`) is generated from `specs/*.lion.json` by Lion's self-hosted compiler. Never hand-edit generated `.ts` files: edit the spec, run `bun run extract --changed`, and verify with `bun run extract --check` and `bun run policy`.
- **[Project workflow and command reference](guidelines/workflow.md)**: read it before choosing a research question, forming a hypothesis or working on the project database, Factory workflows, verified exports or agent instructions. Rules for retrieving applicable obligations, inspecting coverage and checking generated views.

Keep `AGENTS.md` and `CLAUDE.md` under 200 lines each; `CLAUDE.md` auto-replicates from this ontology on `bun run docs`.

## Build, Lint, and Test Commands

Run all commands from the repository root using Bun or Turbo (`NEVER` use `npx` or `npm`):

```bash
bun install --frozen-lockfile                          # install workspace dependencies
bun x playwright install chromium                     # install the browser for local verification
bun run verify                                        # includes packed consumers and desktop and narrow browser tests
bun run context <file-or-topic>                        # owning specs, layer, policies, and test commands
bun run test && bun run build && bun run typecheck     # workspace tests, build, typecheck
bun run check && bun run fix                           # ultracite lint/format check & fix
bun run packages/metrics/integrity.ts [--json]          # inventory verification claims and exceptions
bun run packages/factory/src/cli.ts bench lion-factory-bench --dry-run  # inspect pins without invoking workers
bun run extract [--changed|--check|--bootstrap]        # verify specs & regenerate changed TS
bun run policy [--changed|--files <csv>] && bun run docs # repo policy invariants & docs-model rebuild
bun run decisions:discover [--check | --database]     # verify checks detector health, review candidates separately
bun run decisions:bench --no-cache --json              # required before auditing new model or auditor inputs
bun run decisions:audit [--base main] && bun run decisions:stats # full tracked patch, review receipts and current protocol statistics
bun run release <status|verify [--attest <dir>]>       # release status & tarball verification
bun run scoreboard                                     # unified language health scoreboard
lion [--incomplete] <file> && lion holes --live <file> # evaluate or inspect typed holes
bun .lion/proofs/kernel-v2/replay.mjs                 # replay Phase 1 Lean 4.21.0 Core Spine v2 proofs & mutations
bun .lion/proofs/kernel-v2/phase2.mjs                 # replay Phase 2 Lean 4.21.0 Temporal, Fairness & Refinement proofs
bun .lion/proofs/kernel-v2/phase3.mjs                 # replay Phase 3 Lean 4.21.0 Canonical Data, Chase/EUF, CALM Z-Sets & 9 Checkers
bun .lion/proofs/kernel-v2/phase4.mjs                 # replay Phase 4 Lean 4.21.0 Storage Algebras, Reference Core & Active Disambiguation
bun run packages/metrics/quality.ts [--no-proof]       # 6-cell quality proof & clone/cycle checks
bun run packages/metrics/measure.ts --against main     # core complexity & surface deltas
bun run packages/metrics/bench.ts [--against main]     # microbenchmarks
bun run packages/metrics/scale.ts [--against main]     # empirical n^k scaling workloads
bun run packages/metrics/mutate.ts [--changed]         # AST-reanchoring & diff-scoped mutation suite
bun run packages/metrics/capability.ts                 # capability & external verification suites
bun run packages/metrics/oracle.ts                     # differential numeric oracle
bun run packages/metrics/variants.ts                   # repo-wide Datalog lint sweep
bun run packages/metrics/pairs.ts                      # pairwise interop composition checks
bunx vitest run packages/<pkg>/src/.../file.test.ts    # single test file from root
turbo test --filter=@lionlang/<pkg>                    # package tests (or typecheck / build / dev)
```

## Commit Guidelines & Development Workflow

- Use Bun or Turbo from the repository root. Never use npm or npx. See [Project workflow](guidelines/workflow.md) for commands, planning and the Factory health scout.
- Every exported verified function needs an executable theorem that rejects its typed replacements. Verify evidence against the current revision. Report verification with a Lion proof in `.lion/proofs/` linked to the transcript and logs. Report gaps explicitly.
- Use conventional commits; for `@lionlang/core` changes, include measured complexity & speed deltas vs the prior commit.
- Keep project goals, research, decisions, tasks, methodologies and definitions in `factory/project.json`. Write each record to stand alone. Define every object with a meaning, a positive example, a counterexample and its vocabulary before using it. Give each lowercased name its own definition. Review other spellings against actual usage and both examples before updating the vocabulary approvals. Query `project_item` and `project_link` with Lion. Use `openProjectDatabase` from `@lionlang/factory` to include private task transactions. Never commit the private journal or a snapshot taken from a live worker session.
- Every exported verified function needs an executable theorem that rejects its typed replacements. Errors, vacuous goals, missing assertions and unverified work never earn credit. Run `bun run packages/metrics/integrity.ts` to compare disk inventory and the Factory host boundaries in `policy/factory-boundaries.json`.
- Run `bun packages/examples/make-true.ts` after building Factory. Use `plan/make-true`, `plan/verify?` and `plan/replay` for active database proposals. Studio’s `/plan/` previews permission changes and `/plan/workflow/` verifies projected route repairs. Check family certificates and ordered enumeration with `bun .lion/proofs/scale/oracle.ts`. Measure search and verification separately with `bun .lion/proofs/scale/bench.ts`. Revisit the prior art in `.lion/research/scale/` when a new workload exposes a limit and test new ideas against the ordered oracle. Verify each returned plan against a fresh revision and facts. Treat unfinished search as unknown. Only an explicitly approved optimum can produce a new snapshot. For concrete changes use realizeChange, verifyRealization and approveRealization. Bind every external dependency to the revision and use deterministic final-state checks. Run `bun .lion/proofs/realize/oracle.ts` to cross-check refinements and `bun .lion/proofs/realize/refactor.ts` to reproduce the approved core extraction. Historical replay needs the pinned Git history and locked dependencies. It rebuilds the original verifier in a temporary checkout and checks the original 15 files. This grants no approval on the current tree.
- Check worker limits with `bun run packages/factory/src/cli.ts bench lion-factory-bench --dry-run`. With no explicit limits, ten minutes of ACP silence stops a worker. Inspect `timing` and `stopReason` before retrying. Use `bun run policy` to audit inherited Factory limits as well as new ones.
- The local Factory health scout selects a scoped repair from live evidence. Read `.lion/factory/improvement.jsonl` for observed commits, hypotheses, allocations and later outcomes. Run `bun run packages/factory/src/cli.ts scout factory` to rebuild `.lion/factory/engineering.json`. Inspect `allocation` for chosen depth and counterfactuals, `practice_audit` for investigation leads and `prediction_check` for controlled outcomes. Start with `follow_up`, resolve `blocked_by` in order and check `comparison` for missed forecasts. Treat a missing sample as unknown. Keep private cases outside the checkout.
- Edit `specs/*.lion.json`, never generated `.ts` files (`bun run extract --changed` regenerates targets; verify with `bun run extract --check`).
- Edit `docs-model/` (never generated `README.md`, `AGENTS.md`, `CLAUDE.md`, `guidelines/*.md`, or `docs/*.html`) and run `bun run docs`.
- Before landing onto `main`, run the relevant checks (`extract --check`, `build`, `typecheck`, `check`, `policy`, `docs --check`, tests) and leave a clean working tree.

---
*Update `docs-model/repo/agents.json` and `docs-model/repo/guidelines.json` (then run `bun run docs`) whenever practices change.*
