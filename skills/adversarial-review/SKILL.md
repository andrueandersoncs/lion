---
name: adversarial-review
description: Run an independent, clean-context adversarial audit of a Lion branch or PR before landing. Use this after implementing a feature, kernel module, proof, or policy change when you want a separate reviewer with zero shared authoring assumptions to try to break invariants, catch vacuous proofs, find weakened baselines or silent fallbacks, and verify Lean 4 kernel-v2 proofs and test coverage.
---

# Adversarial Pre-Landing Review for Lion

When the same AI agent writes the implementation, proofs, and tests in one context, it shares the same blind spots across all three. This skill enforces **structural separation of concerns**: spawn a clean-context reviewer subagent given *only* the user goal, the `git diff main`, and the repo verification tools—explicitly tasked with falsifying the change.

## Autonomous Circuit Breaker (Mandatory)

Track review rounds per subsystem and per branch. **NEVER** loop endlessly patching heuristics:
- If the **same subsystem fails 3 consecutive review rounds**, OR the branch reaches **5 total review rounds** without `APPROVE`, OR a reviewer flags `PROCESS_ESCALATION_REQUIRED`, **STOP patching immediately** and invoke `.agents/skills/process-review/SKILL.md` (spawn a clean-context **Independent Process Reviewer** subagent for a binding autonomous redesign directive).

## When to use it

- Before landing any change to `@lionlang/core` (`packages/core/src/`), `policy/`, `api_spec/v2/`, or `.lion/proofs/kernel-v2/`.
- Whenever a change adds new formal proofs, proof-kernel checkers, temporal checks, or canonical special forms.
- Whenever a diff touches a baseline or budget file (`policy/*-baseline.json`, `policy/core-budget.json`, `policy/core-lean-map.json`, `.lion/model.json`, or `policy/invariants/*.json`).

## Adversarial Audit Checklist

Give the clean-context reviewer subagent this exact mandate:

1. **Inspect only the diff and stated goal (`git diff main`) — including bloat & Lean backing:**
   - Do **not** inherit the author's rationale or test assumptions.
   - Check every touched file in `packages/core/src/` against the unified 5-in-1 kernel invariants (pure strict TypeScript, zero runtime dependencies, zero self-hosting, one canonical form per concept, handwritten non-test file LOC `<= 600`, total & per-subsystem caps in `policy/core-budget.json`, and 1:1 Lean 4 theorem mapping in `policy/core-lean-map.json`).
   - **Bloat & Spec-First Blocker Check:** Emit a **`BLOCKER`** (and flag `PROCESS_ESCALATION_REQUIRED` when heuristic churn is visible) if:
     - A single `@lionlang/core` subsystem grows by `> 400` net LOC without a new Lean 4 theorem proving the new semantic boundary;
     - `policy/core-budget.json` is widened without BOTH a genuine Lean-backed new/missing feature (`kind: "lean"` in `policy/core-lean-map.json`) AND a valid `featureBasis` in `factory/project.json`;
     - A fix layers heuristic slicing/replay/cap workarounds onto an unproved semantic corner instead of establishing a clean proved or fail-closed boundary.
2. **Try to falsify every proof, checker, and temporal claim:**
   - Check every `prove`, `verify`, `check-system`, and `disambiguate` form or kernel checker (`checkProof`, `checkRupCert`, `checkFarkasSplitCert`, `checkSosCert`, `checkWfsCert`, `checkFinInvariant`, `checkFinRanking`, `checkFinRefinement`, `checkFinKInduction`, `checkCongCert`, `checkCongConflictCert`, `verifyEffectWp`, `checkEffectRefinement`): could a constant, argument-projection, or negated implementation pass it?
   - Check every safety, WF/SF liveness, refinement, and symmetry check in the diff: is the initial state genuinely non-vacuous and serial with a concrete witness? Could a forged certificate, stale DB version, or typed hole slip past `verify`?
   - Check for silently ignored options, duplicate synonym aliases, swallowed steering outcomes (`wait`, `outOfFuel`, `blocked`), or fallback branches.
3. **Check for weakened guardrails or ratchets:**
   - Did the diff add entries to shrink-only baselines (`policy/file-size-baseline.json`, `policy/dead-handwritten-exports-baseline.json`), widen `policy/core-budget.json` without a Lean-backed `featureBasis`, expand `plumbing` in `policy/core-lean-map.json`, or weaken `policy/invariants/*.json`? (Any unsanctioned weakening is a **BLOCKER**!)
   - Did the diff silence a test assertion, weaken a property test (`it.prop`), or replace a real algorithm with a stub?
4. **Run live adversarial verification:**
   - `bun run verify` — workspace verification suite.
   - `bun run policy` — repository invariant checks (including `core-budget` and `core-lean-map`).
   - `bun run scoreboard` — unified `@lionlang/core` health scoreboard (real budget caps, zero hardcoded `PASS`).
   - `bun run check` — strict lint/format verification (`ultracite`).
   - Lean 4.21.0 KERNEL.V2 proof replay scripts (when kernel semantics or proofs changed):
     - `bun .lion/proofs/kernel-v2/replay.mjs`
     - `bun .lion/proofs/kernel-v2/phase2.mjs`
     - `bun .lion/proofs/kernel-v2/phase3.mjs`
     - `bun .lion/proofs/kernel-v2/phase4.mjs`
     - `bun .lion/proofs/kernel-v2/effect-wp.mjs`
     - `bun .lion/proofs/kernel-v2/phase6.mjs`
   - `bun run decisions:audit --base main` — verify every implicit behavioral choice is documented in `factory/project.json`, tradeoffs are honest, and no incidental implementation shortcut is laundered as human intent (noting any `knowledge --seal` landing-time coupling separately from code/proof blockers).

## Output Format

Report findings sorted by severity:
- **BLOCKER**: Soundness hole, vacuous proof, forged/stale cert acceptance, weakened shrink-only baseline, unsanctioned `core-budget` widening or `> 400` net LOC unproved subsystem growth, missing Lean theorem mapping, missing property test on critical branch, or silent option fallback (with exact file, line, and minimal counterexample). Add `PROCESS_ESCALATION_REQUIRED` if the diff shows recurring heuristic patching on an unproved seam.
- **RISK**: Uncovered edge case or bounded performance/latency concern.
- **VERIFIED**: Concrete evidence (commands run, witnesses checked, Lean proof replays passed) if no blockers remain.
