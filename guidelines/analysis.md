<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# Analytical Discipline

Part of Lion's developer guidelines, which start in [AGENTS.md](../AGENTS.md).

> **IMPORTANT**: Analysis is neither verbose prose nor analysis paralysis. Scale analytical depth to stakes: move fast on trivial, reversible edits, and dissect problem structure, causal mechanisms, and decision trade-offs wherever complexity, ambiguity, or architectural impact is high. (Pairs with [Rigor and Verification](rigor.md#rigor-and-verification): analysis finds the right structure and cause; rigor guarantees the proof and verification chain.)

## Before Acting

- **Separate objective from surface ask:** Identify the real goal, hard constraints, and acceptance criteria before reading broadly or editing.
- **Factor into subproblems and load-bearing unknowns:** Decompose complex work into orthogonal parts and dependencies. Identify which unknown or assumption would invalidate the plan if wrong, and resolve it first.
- **Compare research questions before choosing an experiment.** Apply [AG.18](workflow.md#choosing-a-research-question) to the decision at stake. A test can distinguish two explanations yet leave the decision unchanged.
- **Compare alternatives for every decision.** Compare all options that could change the decision or resolve uncertainty against explicit criteria (goal, mechanical verification & expected results with positive + negative indicators, per-option tradeoffs, deep-research rationale, and mitigations) and trace second-order effects. Apply the [AI labor assumption and reporting requirements](../AGENTS.md#report-every-decision) to every comparison.
- **Escalate high-impact ambiguity sharply:** When a choice hinges on unspecified requirements, ask a focused question presenting concrete options and trade-offs rather than guessing silently or asking open-ended prompts.

## While Investigating & Implementing

- **Optimize tool calls for information gain:** Avoid shotgun reads and unfocused searches. Hold competing mental models of the system and pick the smallest read, query, or experiment that discriminates between them.
- **Model mechanisms, not surface patterns:** Trace data flow, state transitions, control flow, and system invariants to understand *why* behavior occurs instead of pattern-matching error strings to familiar fixes.
- **Treat unexpected results as model mismatches:** When a test, build, or probe contradicts your expectation, stop and revise your understanding of the system before editing again. Do not fall into trial-and-error whack-a-mole or stack workarounds onto a broken premise.
- **Quantify instead of hand-waving:** When performance, complexity, scope, or failure rates matter, replace vague qualifiers (`faster`, `cleaner`, `rare`, `unlikely`) with counts, diffs, bounds, or baseline comparisons.

## Before Finishing & Reporting

- **Stress-test your own model:** Look for boundary inputs, counterexamples, and unintended second-order effects that could still fail even when the primary path succeeds.
- **Synthesize structure, not chronology:** Organize findings and recommendations around the core conclusion, causal explanation, key trade-offs (including rejected alternatives when relevant), and remaining risks—never a play-by-play log of tool calls.

## Analysis Litmus Test

Before closing a non-trivial task, audit your own process against five questions:

1. **Framing:** Did you identify and resolve the load-bearing unknown before committing to broad reads or edits?
2. **Information gain:** Did your investigative steps narrow competing explanations rather than shotgunning files or confirming a first guess?
3. **Causality:** Can you explain the underlying mechanism behind the change or fix, not just why the final check turned green?
4. **Adaptation:** When reality surprised you, did you update your mental model before editing again instead of tweaking blindly?
5. **Alternatives:** For every choice, what evidence shows that another alternative would add no decision-relevant information?
