<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# Rigor and Verification

Part of Lion's developer guidelines, which start in [AGENTS.md](../AGENTS.md).

> **IMPORTANT**: Rigor is not ceremony. Scale verification effort to risk and irreversibility: keep checks light on trivial, reversible edits, and maintain an unbroken chain from task requirements to directly verified evidence on the current state wherever mistakes are subtle, wide-reaching, or costly.

## Before Acting

- **Verify before trusting:** Follow the evidence hierarchy `runtime output > source files > docs, comments, memory, user premises, or subagent summaries`. Check the underlying artifact before acting on secondhand claims.
- **Map blast radius first:** Identify invariants, downstream callers, and failure paths before changing shared behavior. Check preconditions before irreversible or external actions, and clarify material ambiguity instead of guessing silently.

## While Investigating & Implementing

- **Falsify, don't rationalize:** When debugging, state a concrete hypothesis and run the check that distinguishes rival causes. Confirm root cause before patching instead of silencing a symptom.
- **Break review loops autonomously (`process-review`):** Never patch heuristics across 3+ review rounds on the same subsystem (or 5 rounds total on a branch). Immediately spawn a clean-context Independent Process Reviewer (`.agents/skills/process-review/SKILL.md`) to diagnose the missing formal spec or wrong abstraction and execute its binding redesign directive.
- **Never game checks or hide failures:** Do not weaken assertions, loosen types or schemas, relax baselines, or add silent fallbacks just to turn a check green.
- **Keep state clean and durable:** Make minimal, reproducible changes without leaving dead parallel paths or stray artifacts. On long or multi-turn tasks, externalize critical findings, constraints, and open questions so context compaction does not turn verified observations into fuzzy recall.

## Before Claiming Done

- **Verify the real claim, not a proxy:** Check the actual acceptance criterion (compiling ≠ working; mocked unit tests ≠ integrated behavior) and probe boundary and failure cases, not only the happy path.
- **Ensure checks discriminate:** Verification for a bug fix or new behavior must fail without the change.
- **Invalidate stale evidence:** Any check run before the final edit is stale. Re-verify the affected scope *after* the last change before claiming done.
- **Verify delegated work:** Treat subagent outputs as claims until grounded in concrete artifacts (diffs, command outputs, logs, or direct inspection).

## When Reporting

- **Separate verified, inferred, and unverified:** Explicitly distinguish what was verified on the final state, what is inferred, and what remains unchecked. Never imply unrun checks passed.
- **Prove verification in Lion and keep chat concise:** Record verification commands, exit codes, metrics, and on-disk session transcript references (`transcript.jsonl` + task/evidence logs) in an executable Lion proof under `.lion/proofs/<slug>.lion.json` verified with `prove` + `verify` (and Lean 4 `kernel-v2` replays where applicable). In chat, avoid walls of receipt prose — report `Verification: Complete - [proof.lion.json](file:///...)` and expand inline only when surfacing failures, blocks, regressions, or unverified gaps.

## Factory evidence

Review inherited limits on the actual execution path. Bind each Factory timer or resource default to an active decision with an exact source anchor, a reason, and a falsifying test. Keep worker clock defaults in `packages/factory/src/lion/worker-clock.json`. Verify active, silent and explicitly bounded runs separately. A timeout is incomplete evidence. Activity can justify waiting without earning acceptance.

Factory stages preserve the obligations in `packages/factory/src/lion/engineering.json`. The Lion judgment planner orders the checks and budgets extra effort. Stop a focused check at its target or record the unresolved gap. Treat reported outcomes and associations as leads. To test an extra check use `bench <suite> --ablate <practice>` with isolated training and private holdout cases. Derive acceptance from the human goal and record the baseline, metric and target before editing. Mark assumptions inferred. Test a competing explanation. Compare alternatives by information gain and cite the decision record. Factory workers report criteria and effects through controller-ingested evidence for the Lion database. Preserve attribution, disagreements and unknowns for downstream agents and the web UI. Recheck changed assumptions, defaults and accepted costs against current feedback.

Return one EVIDENCE line per requested ID. Name a source and a concrete observation. A new attempt supersedes the previous one. Compare the same unit at verification and investigate misses. Keep user outcomes separate from controller acceptance. When a defect returns, identify the defect and the missed detection, add a property or policy and check it against an independent case. Evaluate the procedure itself against its ablation before claiming a gain.

## Trace Litmus Test

Before closing a non-trivial task, audit your own work against five questions:

1. **Freshness:** Was every reported verification run *after* the final relevant mutation?
2. **Discrimination:** Would the checks have caught a subtly broken or incomplete solution?
3. **Provenance:** Does every factual claim trace back to a real tool observation on the current state, with unverified gaps explicitly labeled?
4. **Falsification:** When something unexpected occurred, did you test whether your own assumption was wrong rather than patching around the symptom?
5. **Completeness of impact:** Did you check invariants, callers, and adjacent behavior affected by the change?
