---
name: process-review
description: Spawn an independent, clean-context Process Reviewer subagent when an implementation or adversarial review loop stalls, bloats a subsystem, or hits repeated counterexamples on the same seam. Diagnoses the structural or architectural trap (missing formal spec, hidden exponential subproblem, heuristic creep, narrowed intent) and issues a binding autonomous pivot directive so work converges without human intervention.
---

# Independent Process Review (Autonomous Loop-Breaking)

When an agent fixes repeated counterexamples in the same subsystem, its context fills with sunk-cost assumptions about the current heuristic architecture. A code-level adversarial reviewer will keep finding real seams in that heuristic, creating an unbounded red-team/blue-team loop.

This skill breaks that loop **autonomously** (no manual human checkpoint) by spawning a clean-context **Independent Process Reviewer** whose sole job is to audit the *approach*, not suggest another tactical patch.

## Mandatory Autonomous Triggers (Hard Circuit Breaker)

STOP tactical patching immediately and invoke this skill whenever ANY of the following occurs:

1. **Same-subsystem churn:** The same subsystem (e.g., `datalog*`, `effect-wp*`, `solvers*`, `eval*`, `server`) fails **3 consecutive adversarial review rounds**.
2. **Branch review cap:** A branch reaches **5 total adversarial review rounds** without an `APPROVE` verdict.
3. **Monitor stagnation:** `intent-monitor` returns a **2nd consecutive `decision: "compact"`** or reports **`stagnation_streak >= 5`**.
4. **Unproved core growth:** A branch adds **`> 400` net LOC** to a single `@lionlang/core` subsystem without a new Lean 4 theorem formalizing the semantic boundary.

Even if the user previously said *"proceed"* or *"keep going"*, these triggers STILL fire — continuing to patch a broken abstraction violates user intent.

## How to Invoke

Spawn a fresh, strictly read-only `self` subagent (`Role: "Independent Process Reviewer"`) with:
- The **verbatim original user request** (never a narrowed mid-session restatement),
- `git log --oneline main..HEAD` and `git diff --stat main`,
- Concise summaries of the last 3 review rounds' blockers and what each fix added/changed,
- `policy/core-budget.json` and `policy/core-lean-map.json`.

## Process Reviewer Mandate

Give the subagent this exact charter:

1. **Do NOT review code line-by-line or propose another local patch.**
2. **Diagnose the structural root cause of non-convergence:**
   - Is there a missing formal specification / Lean 4 model for the combined feature interaction?
   - Is the code approximating an exponential/undecidable problem (e.g., SAT/world-splitting) with ad-hoc heuristics?
   - Is the per-file 600-LOC cap being evaded by splitting one subsystem into many files?
   - Has the agent's working goal narrowed from the user's original goal into "pass the next reviewer test"?
3. **Compare concrete architectural exits** (specification-first simplification, exact bounded replacement, fail-closed boundary, or splitting converged work) against Lion's goals (`small canonical 5-in-1 kernel mapped 1:1 to Lean 4`, `delete more than you add`, `prove what matters`).
4. **Return ONE binding autonomous directive:**
   - **`SPEC_FIRST_REDESIGN`**: Write and prove the Lean 4 boundary theorem in `.lion/proofs/kernel-v2/` FIRST (including any fail-closed boundary), delete the unproved heuristic machinery, implement only the proved specification, and tighten `policy/core-budget.json`.
   - **`BOUNDED_EXACT_REPLACEMENT`**: Delete the layered heuristics and replace them with one small, exact, provably complete bounded algorithm + fail-closed limit guard.
   - **`SPLIT_AND_LAND_CONVERGED`**: Isolate the unconverged experimental corner behind a clean fail-closed boundary so the converged work lands cleanly without blocking on an unproved heuristic.
   - **`CONTINUE_SCOPED_FIX`**: Permitted **ONLY** if the last 3 blockers were genuinely disjoint surface bugs (never for recurring mechanism breaks in the same subsystem).

## Authoring Agent Obligation

The authoring agent MUST execute the Process Reviewer's binding directive immediately (deleting the superseded heuristic path rather than layering Round N+1's patch), re-anchor `intent-monitor` via `capture_intent` preserving the original user goal, and reset the subsystem review counter once the redesign is complete.
