<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# CLAUDE.md

# AGENTS.md - Developer Guidelines for Lion Project

This document gives the essential rules, commands, and guideline index for coding agents working on Lion.

## Project Overview

Lion is a TypeScript monorepo. Its two main packages are:
- **@lionlang/core**: Core library built with Effect v4 for functional programming; 47 of its 219 non-test files are generated from declarative Lion specs in `specs/*.lion.json` by Lion's self-hosted compiler (`bun run extract`) above a 172-file TypeScript host boundary (99 specs repo-wide) (see [Specs and Verified Extraction](guidelines/specs-and-extraction.md#specs-and-extraction))
- **@lionlang/repl**: `@lionlang/ui` private Factory Studio inspector on Vite with `<lion-semantic-graph>` Custom Element inside opaque `ui/island` boundaries

It also holds **@lionlang/cli**, **@lionlang/ui**, **@lionlang/factory** (Open Factory Spec v0.1 verifier, Antigravity ACP durable runtime, project database, and `@lionlang/ui` operational console for `factory/`), **@lionlang/site-runtime**, **@lionlang/typesafe-ai**, **@lionlang/metrics** (verified-kernel extraction, complexity/speed/mutation/oracle/capability instruments, policy checker, and release tooling; see [Measuring Complexity](guidelines/measuring.md#measuring-complexity)), and `packages/examples`.

## Goals for Every Change

1. **Keep Lion a small, correct, in-memory JSON Lisp with logic.** Lion stays a JSON-based Lisp with Scheme/Racket semantics, evaluates entirely in memory, and keeps its logic layer. Enforce **one canonical form per concept** across the entire codebase (no synonym aliases, shorthand spellings, or duplicate representations in syntax, stdlib, CLI flags, schemas, UI actions, or protocols). A new feature works with every existing one in plain code and in `rule`, `query`, `find`, `assuming`, `why`, and `proof/*`; prefer one rule that removes exceptions over a patch that adds them, and implement in Lion specs, generating TypeScript only at a host boundary. Ask before overturning a recorded decision, rule, schema, or relied-on format. See [Designing Features and Semantics](guidelines/designing-features.md#designing-features-and-semantics).
2. **Prove what matters, test the rest with properties.** Use Lion's proofs where a wrong answer is costly, and give every new behavior and every bug a property-based test (`it.prop`/`it.effect.prop`) that fails without the change. See [Write Property-Based Tests](guidelines/testing.md#write-property-based-tests).
3. **Delete more than you add.** Measure before and after and report the numbers as they are; migrate callers and delete the old path in the same change. See [Measuring Complexity](guidelines/measuring.md#measuring-complexity).

## Start a task

Read the applicable guidelines below. Query the project before planning. Inspect the task, its source, evidence and checks in Studio with `bun run project`. To find the next database milestone from the checkout alone, run

```bash
bun run packages/cli/src/bin.ts --read-only --database factory/project.json -e '["query",["agent_next","?id","?goal"]]'
```

Follow `register_link` from `task:<id>` and read `specification_check` for the ID. A proposed check provides no verification credit. Treat missing evidence as unknown. Keep human approvals distinct from suggestions. Ask before overturning a recorded decision, rule, schema or relied-on format.

Verify runtime behavior against source and current evidence. Map callers and failure paths, test competing explanations, and rerun checks after the final edit. Never weaken checks, types or baselines to pass. Compare at least three viable options for nontrivial decisions and record the tradeoffs.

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

## Guidelines

> **IMPORTANT**: Read the matching guideline in [`guidelines/`](guidelines/) in full before starting that kind of work (generated from `docs-model/repo/guidelines.json`).

- **[Decision documentation and human-intent alignment](guidelines/decisions.md)**: read it before introducing new public APIs, defaults, limits, fallbacks, schemas, or behavioral tradeoffs. Rules for recording GRPO decision records in factory/project.json (goal, mechanical verification & expected results with positive + negative indicators, >=3 options with per-option tradeoffs, deep-research rationale, and mitigations), eliminating incidental limitations, and passing the clean-context agy decision audit.
- **[Rigor and verification](guidelines/rigor.md)**: read it before starting non-trivial debugging, multi-file changes, audits, or delegated workflows. Rules for epistemic discipline, falsification, non-vacuous verification, evidence freshness, subagent verification, and calibrated reporting.
- **[Analytical discipline](guidelines/analysis.md)**: read it before investigating complex bugs, planning architecture or refactors, evaluating trade-offs, or tackling open-ended tasks. Rules for problem decomposition, high-information-gain probing, causal modeling, clean pivots on model mismatches, explicit alternative comparison, and structured synthesis.
- **[Designing features and semantics](guidelines/designing-features.md)**: read it before you add a feature or change how something behaves. Follow the principle of least astonishment: enforce one canonical form per concept (no synonym aliases), reuse the vocabulary Lion has, apply one rule everywhere, walk through how the change meets each existing feature, add it to the interop grid, and keep equivalent programs equivalent.
- **[Documentation](guidelines/documentation.md)**: read it before you report a change done. All documentation lives as Lion programs in `docs-model/` organized by the Diátaxis framework (Tutorials, How-to guides, Reference, Explanation). Never edit generated Markdown or HTML files by hand: update `docs-model/` and run `bun run docs` (and `bun run packages/metrics/compare.ts main --docs`).
- **[Measuring complexity](guidelines/measuring.md)**: read it before you call a change to `@lionlang/core` done. Measure the code, the semantics, the speed, and the growth beside `main`, aim for the numbers to go down, and report them as they are.
- **[Testing](guidelines/testing.md)**: read it before you write or change a test. New behavior gets property-based tests with `it.prop` or `it.effect.prop`, not tests with fixed example inputs, and every bug gets the property it breaks.
- **[Code style](guidelines/code-style.md)**: read it before you write TypeScript. It gives the compiler flags, the formatting, the order of imports, the naming, and where files go.
- **[Effect and React patterns](guidelines/patterns.md)**: read it before you write Effect or React code, compile a special form, handle an error, or add a UI component. Patterns for Effect services, special forms, errors, and React.
- **[Specs and verified extraction](guidelines/specs-and-extraction.md)**: read it before you edit `@lionlang/core` or `specs/*.lion.json`. Almost all of `@lionlang/core` (and `lion-compiler.ts`) is generated from `specs/*.lion.json` by Lion's self-hosted compiler. Never hand-edit generated `.ts` files: edit the spec, run `bun run extract --changed`, and verify with `bun run extract --check` and `bun run policy`.
- **[Project workflow and command reference](guidelines/workflow.md)**: read it before working on the project database, Factory workflows, verified exports or agent instructions. Rules for retrieving applicable obligations, inspecting coverage and checking generated views.

Keep `AGENTS.md` and `CLAUDE.md` under 200 lines each; `CLAUDE.md` auto-replicates from this ontology on `bun run docs`.

## Commit Guidelines & Development Workflow

- Use Bun or Turbo from the repository root. Never use npm or npx. See [Project workflow](guidelines/workflow.md) for commands, planning and the Factory health scout.
- Every exported verified function needs an executable theorem that rejects its typed replacements. Verify evidence against the current revision. Report verification with a Lion proof in `.lion/proofs/` linked to the transcript and logs. Report gaps explicitly.
- Use conventional commits; for `@lionlang/core` changes, include measured complexity & speed deltas vs the prior commit.
- Keep project goals, research, decisions, tasks, methodologies and definitions in `factory/project.json`. Write each record to stand alone. Define every object with a meaning, a positive example, a counterexample and its vocabulary before using it. Give each lowercased name its own definition. Review other spellings against actual usage and both examples before updating the vocabulary approvals. Query `project_item` and `project_link` with Lion. Use `openProjectDatabase` from `@lionlang/factory` to include private task transactions. Never commit the private journal or a snapshot taken from a live worker session.
- Edit `specs/*.lion.json`, never generated `.ts` files (`bun run extract --changed` regenerates targets; verify with `bun run extract --check`).
- Edit `docs-model/` (never generated `README.md`, `AGENTS.md`, `CLAUDE.md`, `guidelines/*.md`, or `docs/*.html`) and run `bun run docs`.
- Before landing onto `main`, run the relevant checks (`extract --check`, `build`, `typecheck`, `check`, `policy`, `docs --check`, tests) and leave a clean working tree.

---
*Update `docs-model/repo/agents.json` and `docs-model/repo/guidelines.json` (then run `bun run docs`) whenever practices change.*
