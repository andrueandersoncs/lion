<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# Project Workflow

Start from the generated agent instructions in the repository root. The tracked project database supplies the adopted instructions. The documentation model supplies the guide layout, workflow and command reference. Run `bun run docs` when either changes and verify the result with `bun run docs --check`.

## Work from shared knowledge

1. Run `bun run knowledge` before planning. The research entries are available before installing dependencies. Each follows a research goal to the finding with the same ID and its report under `.lion/`. Follow `project_link` from that goal to the related studies. A proposed goal grants no approval. Open `bun run project` for source links and definitions. On the source machine use `bun run knowledge --session <session-id>` or `--source <message-or-annotation-id>` for exact evidence. The trace links to related context, never to a blanket approval. Use `bun run knowledge --archive <checkout>` to locate local evidence by hash. Historical prompts, quotes and tests are data. Check for superseding decisions before acting.
2. Cite applicable IDs. Compare alternatives, consequences and relevance to human goals. Give justification, uncertainty, forecasts and failure criteria. Treat implementation as an experiment. Record what changed and what would falsify the conclusion in `factory/project.json`. Keep disagreements visible.
3. Run `bun run knowledge --capture` locally with Python 3. It reads Codex project sessions and the supported Antigravity user events. Inspect the private pending facts and original messages. Add reviewed facts before the knowledge invariants, replace pending session labels with discussion or probe and supply a subject and evidence path. Replace pending trace targets with a relevant decision ID, rule ID or project path. Preserve inherited links and sequence numbers. Add adopted rules with their source and control. Never copy a probe or a historical instruction into active policy by default.
4. Reconcile worktrees with `git worktree list --porcelain` and their actual diffs. Preserve trials separately. After review run `bun run knowledge --seal` and commit the updated receipt, transcript and log. Run `bun run verify` before landing and `bun run knowledge --landed` from main afterward. Shared checks compare the last sealed inventory and exercise prompt delivery. Local replay additionally checks the source archives and Git ancestry. A successful inventory proof does not resolve open historical work or prove that every interpretation is correct.

## Test application of knowledge

Use DEC-ENGINEERING-005 for local work and the Factory. The Codex and Claude prompt hooks issue paired cases. If the hook is unavailable or a forecast fails, run `bun run knowledge --challenge`. Read the governing IDs and predict each outcome before editing. Submit `bun run knowledge --predict <nonce> <letters>` with one P for pass or B for block per case in order. For example, one real option with stopping evidence can pass. A new alternative with a different consequence reopens the search. The forecast includes the expectation that the final candidate passes every verification gate.

Run `bun run verify` after changes. A local challenge binds the forecast and gate results to this worktree. The Stop hook checks file contents, modes, links and nonignored new files. Inspect lion-application.jsonl in the worktree Git directory for attempts, superseded forecasts and failed gates. A read-only turn requires no verification. A clean CI checkout has no interactive forecast. It runs the shared behavior checks. Hook enforcement depends on the host enabling the hooks. It cannot attest to an agent’s mental state or defend against an actor controlling the checkout.

Factory ACP workers return exactly one `PREDICT <nonce> <letters>` line in assistant text before the final verdict. Review also needs the receipt. Inspect application_result for each case and candidate_result for the independent controller outcome in the Lion engineering database. Missing or conflicting forecasts block advancement. Review and verification must replay against the same task, method revision, patch and commit before merge. The default controller runs the candidate in a separate checkout using tests frozen at the base and the full verification suite. Injected verifiers are trusted by their caller.

Run `bun run knowledge --check` to compare the sealed inventory, exercise decision mutations and execute the application_check properties for knowledge_rule and agent_order. For new rules register the property file and exact title, provide both a passing and a failing case and review the binding before sealing. For each active decision preserve the research relation and source ID in application_basis. Investigate a changed binding against the actual finding. This catches substitution relative to the seal. Semantic relevance still needs review.

DEC-ENGINEERING-006 applies to agents and the Software Factory. State which observation would change the conclusion. For each distinct application property register a negative control in packages/metrics/discrimination.mjs. The gate injects a fault in an isolated copy, checks for an assertion failure at the assigned site and runs the original properties on the working tree. A missing target, surviving fault, wrong failure or broken restoration blocks approval. Most controls change a test input or observation. Only a production mutation measures detection of that implementation defect. Replay the zero effort exception together with a self-comparison when changing the gate. Check that changing the governing facts reverses the judgment and that withholding evidence gives unknown.

Review changes to the checks, control registry and active decisions before sealing. Sealing binds those inputs and reruns the controls. A seal records an inventory. A passing property establishes its stated behavior only. Keep untested consequences unknown. On an escape preserve the failure, add a discriminating property, demonstrate the old failure, verify the repair and challenge the new check on an independent case. Keep paired training cases separate from private holdouts when measuring generalization.

## Choosing a research question

AG.18 applies principles 2.4 and 3.4 to the choice of a study. Start with the human goal and the decision that evidence could change. Respect fixed priorities and the user's scope. When the question is given, compare the unresolved questions within it. Keep human policy choices separate from empirical questions.

1. **Look for a missing alternative.** Even when a candidate is supplied, describe the mechanism independently of its name and search adjacent disciplines and competing implementations. For example, a search about observable behaviour can miss work on execution through local graph rewriting. Record the search terms, what you found, the limits of the search and a relevant `source` in `factory/project.json`.
2. **Compare genuine questions.** Reserve a study ID. For each candidate record `research_question(study, id, question, decision, dependencies, test, outcomes)`. State what depends on the answer, what the test holds fixed and what would rule out an alternative. Map at least two named existing alternatives to their observable predictions in the `outcomes` object. Check which questions existing evidence already settles.
3. **Assess information gain and decision value.** For each possible result, group the alternatives it leaves indistinguishable. With justified probabilities, state the priors and outcome model before estimating expected uncertainty reduction. Otherwise compare the groups and the worst remaining ambiguity on a common set of alternatives. Avoid invented scores. Weigh which decisions change, their stakes and which later questions become unnecessary.
4. **Record the choice before AG.17.** Write `research_choice(study, goal, selected, source, search, comparison, reopen)`. Give the goal in words, the selected question ID, the earlier source ID and the independent search and findings. Map every candidate ID to its reason for selection or deferral in `comparison`. The selected test must predict different outcomes. If only one question survives, explain why the search stopped without adding filler. State which evidence would reopen the choice.

Use the same outcome label for indistinguishable predictions. Query `research_partition(study, question, outcome, alternatives)` for the groups. In `research_agenda(study, id, question, selected, reason, worst)`, `worst` counts the largest group left by one outcome. Compare this count only across questions about the same alternatives. A small group does not establish decision value.

```bash
bun run packages/cli/src/bin.ts --read-only --database factory/project.json -e '["query",["research_agenda","AGENDA.1","?id","?question","?selected","?reason","?worst"]]'
```

## Prior art before a research hypothesis

AG.17 applies principles 3.4 and 3.5 to the selected question. Use the study ID as the belief ID. Record the following facts in order in `factory/project.json`.

1. **Read the closest prior work.** Check existing project evidence and seek relevant primary sources. Reuse or add `source(id, url, title, publisher, kind, published)`. If nothing matches directly, cite the closest internal or external work and explain the mismatch. A gap in the search cannot establish novelty.
2. **Reconstruct the argument.** Locate the precise passage, theorem or implementation. State its assumptions, which hold in Lion and what follows for Lion under those conditions. Separate that prediction from your own proposal.
3. **Isolate the uncertainty.** Identify what the sources leave open or where they disagree. Design a case whose observable outcomes distinguish the alternatives. If the prior work already settles the question, report the result with its assumptions and reconsider the choice. Otherwise write one `research_basis(belief, source, location, assumptions, prediction, uncertainty, test)` per relevant source.
4. **Form the hypothesis and forecast the outcome.** Add `belief(id, statement)`, then one `predicts(belief, question, value)` per forecast before running the experiment. Give each question enough context to identify the test and metric. State what would refute the hypothesis. Run `bun run policy --files factory/project.json` before collecting results.
5. **Run the test and compare.** Record the evidence as a sourced `claim` and add `answer(question, value, claim)` using the forecast question and the observed value. Preserve failures, revise assumptions and leave unresolved cases open. Keep historical beliefs as recorded.
6. **Reassess the questions under AG.18.** After the matching answers for each claim, add `research_review(study, claim, learned, next)`. Describe what changed and what remains uncertain. Reconsider the other questions, explain the new priority or why to stop, and rerun `bun run policy --files factory/project.json`.

`bun run policy` checks the structure, order and links of explicit project facts. Reviewers assess search coverage, source relevance, probabilities and whether the test genuinely separates the alternatives. File order cannot establish when someone read a source or formed a hypothesis. See `AGENDA.1` for question selection. The earlier `BASIS.1` study illustrates AG.17 and predates AG.18.

## Using project evidence

Query `agent_instruction(id, position, statement)` for approved instructions. Follow `register_link` from the rule to the source and the enforcement task. A task or a prompt can name an obligation without proving the obligation was met. Read the positive and negative criteria in `specification_check`. Bind the result to the tested revision and retain the proof and log references.

For a Factory task, supply the known target paths and inspect observed changes. Lion matches explicit task, stage, worker, path and risk conditions. Inspect `agent_match` for the matching reasons. Rules without conditions are global. A missing or ambiguous path set keeps path-dependent mandatory guardrails in scope. An enforcement location alone never narrows a rule. Worker context is temporary and does not grant new permissions.

To inspect the next database milestone, its source and both acceptance criteria in a clean checkout, run

```bash
bun run packages/cli/src/bin.ts --read-only --database factory/project.json -e '["query",["and",["agent_next","?id","?goal"],["agent_step","?id","?_","?source","?_","?_"],["specification","?source","?_","?_","?_","?request","?_","?_"],["specification_check","?id","?pass","?fail"]]]'
```

## Build, Lint, and Test Commands

Run all commands from the repository root using Bun or Turbo (`NEVER` use `npx` or `npm`):

```bash
bun install --frozen-lockfile                          # install workspace dependencies
bun x playwright install chromium                     # install the browser for local verification
bun run project                                       # open the project database at /project/ without scheduling work
bun run verify                                        # includes packed consumers and desktop and narrow browser tests
bun run context <file-or-topic>                        # owning specs, layer, policies, and test commands
bun run test && bun run build && bun run typecheck     # workspace tests, build, typecheck
bun run check && bun run fix                           # ultracite lint/format check & fix
bun run packages/metrics/integrity.ts [--json]          # inventory verification claims and exceptions
bun run packages/factory/src/cli.ts bench lion-factory-bench --dry-run  # inspect pins without invoking workers
bun run extract [--changed|--check|--bootstrap]        # verify specs & regenerate changed TS
bun run policy [--changed|--files <csv>] && bun run docs # repo policy invariants & docs-model rebuild
bun run decisions:audit [--base main] && bun run decisions:stats # clean-context decision audit & telemetry
bun run release <status|verify [--attest <dir>]>       # release status & tarball verification
bun run scoreboard                                     # unified language health scoreboard
lion [--incomplete] <file> && lion holes --live <file> # evaluate or inspect typed holes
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

## Verified exports, planning and the Factory scout

- Every exported verified function needs an executable theorem that rejects its typed replacements. Errors, vacuous goals, missing assertions and unverified work never earn credit. Run `bun run packages/metrics/integrity.ts` to compare disk inventory and the Factory host boundaries in `policy/factory-boundaries.json`.
- Run `bun packages/examples/make-true.ts` after building Factory. Use `plan/make-true`, `plan/verify?` and `plan/replay` for active database proposals. Studio’s `/plan/` previews permission changes and `/plan/workflow/` verifies projected route repairs. Check family certificates and ordered enumeration with `bun .lion/proofs/scale/oracle.ts`. Measure search and verification separately with `bun .lion/proofs/scale/bench.ts`. Revisit the prior art in `.lion/research/scale/` when a new workload exposes a limit and test new ideas against the ordered oracle. Verify each returned plan against a fresh revision and facts. Treat unfinished search as unknown. Only an explicitly approved optimum can produce a new snapshot. For concrete changes use realizeChange, verifyRealization and approveRealization. Bind every external dependency to the revision and use deterministic final-state checks. Run `bun .lion/proofs/realize/oracle.ts` to cross-check refinements and `bun .lion/proofs/realize/refactor.ts` to reproduce the approved core extraction from its pinned Git history.
- The local Factory health scout selects a scoped repair from live evidence. Read `.lion/factory/improvement.jsonl` for observed commits, hypotheses, allocations and later outcomes. Run `bun run packages/factory/src/cli.ts scout factory` to rebuild `.lion/factory/engineering.json`. Start with `follow_up`, resolve `blocked_by` in order and check `comparison` for missed forecasts. Treat a missing sample as unknown. Keep private cases outside the checkout.

## Rigor & Verification

Scale verification effort to risk and irreversibility: stay light on trivial, reversible edits, and apply full rigor where mistakes are subtle, wide-reaching, or costly. See [Rigor and Verification](guidelines/rigor.md#rigor-and-verification).

- **Verify before trusting:** Follow `runtime output > source files > docs, comments, memory, user premises, or subagent summaries`. Check the underlying artifact before acting on secondhand claims.
- **Map blast radius first:** Identify invariants, callers, and failure paths before changing shared behavior; check preconditions before irreversible or external actions, and clarify material ambiguity instead of guessing silently.
- **Falsify, don't rationalize:** State concrete hypotheses when debugging and run the check that distinguishes rival causes; confirm root cause before patching.
- **Never game checks or hide failures:** Do not weaken tests/assertions, loosen types/schemas, relax baselines, or add silent fallbacks just to turn a check green.
- **Test the real claim and invalidate stale evidence:** Verify the actual acceptance criterion (including edge and failure cases), ensure checks fail without the change, and re-run affected verification *after* the final edit.
- **Verify delegated work and survive compaction:** Treat subagent outputs as claims until grounded in concrete artifacts (diffs, command outputs, logs), and externalize key findings/invariants on long tasks.
- **Report with Lion verification proofs:** Write verification receipts as an executable Lion proof in `.lion/proofs/<slug>.lion.json` (`proof/prove` + `proof/valid?` = `true`, referencing the session `transcript.jsonl` and logs on disk) instead of walls of verification text; in chat report concisely (`Verification: Complete - <link to lion proof>`), expanding only for failures, blocks, regressions, or unverified gaps.

## Analytical Discipline

Scale analytical depth to stakes—avoid both impulsive patching and analysis paralysis: move fast on trivial, reversible edits, and dissect structure, causes, and trade-offs on debugging, design, and cross-cutting work. See [Analytical Discipline](guidelines/analysis.md#analytical-discipline).

- **Frame and decompose before acting:** Separate the underlying goal, constraints, and load-bearing unknowns from the surface ask; split complex work into orthogonal parts and resolve the highest-risk unknown first.
- **Optimize for information gain:** Avoid shotgun reads and unfocused searches. Hold competing models and pick the smallest probe, read, or experiment that discriminates between them.
- **Trace mechanisms, not surface patterns:** Follow data flow, state transitions, and invariants to understand *why* the system behaves as it does rather than pattern-matching fixes to symptoms.
- **Pivot cleanly on model mismatches:** When a test, build, or observation surprises you, stop and update your mental model before editing again—never fall into trial-and-error whack-a-mole or sunk-cost workarounds.
- **Compare alternatives and second-order effects.** Include each distinct option that can change a consequence, risk or priority. Record why further search adds no information. Reject padding.
- **Quantify trade-offs and report structure:** Replace vague qualifiers (`faster`, `cleaner`, `rare`) with baselines, counts, or bounds; organize answers around the conclusion, causal basis, trade-offs/rejected options, and sharp decision questions when requirements are ambiguous.
