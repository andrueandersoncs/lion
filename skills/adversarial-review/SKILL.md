---
name: adversarial-review
description: Run an independent, clean-context adversarial audit of a Lion branch or PR before landing. Use this after implementing a feature, kernel module, proof, or policy change when you want a separate reviewer with zero shared authoring assumptions to try to break invariants, catch vacuous proofs, find weakened baselines or silent fallbacks, and verify Lean 4 kernel-v2 proofs and test coverage.
---

# Adversarial Pre-Landing Review for Lion

When the same AI agent writes the implementation, proofs, and tests in one context, it shares the same blind spots across all three. This skill enforces **structural separation of concerns**: spawn a clean-context reviewer subagent given *only* the user goal, the `git diff main`, and the repo verification tools—explicitly tasked with falsifying the change.

## When to use it

- Before landing any change to `@lionlang/core` (`packages/core/src/`), `policy/`, `api_spec/v2/`, or `.lion/proofs/kernel-v2/`.
- Whenever a change adds new formal proofs, proof-kernel checkers, temporal checks, or canonical special forms.
- Whenever a diff touches a baseline file (`policy/*-baseline.json`, `.lion/model.json`, or `policy/invariants/*.json`).

## Adversarial Audit Checklist

Give the clean-context reviewer subagent this exact mandate:

1. **Inspect only the diff and stated goal (`git diff main`):**
   - Do **not** inherit the author's rationale or test assumptions.
   - Check every touched file in `packages/core/src/` against the unified 5-in-1 kernel invariants (pure strict TypeScript, zero runtime dependencies, zero self-hosting, one canonical form per concept, handwritten non-test file LOC `<= 600`).
2. **Try to falsify every proof, checker, and temporal claim:**
   - Check every `prove`, `verify`, `check-system`, and `disambiguate` form or kernel checker (`checkProof`, `checkRupCert`, `checkFarkasSplitCert`, `checkSosCert`, `checkWfsCert`, `checkFinInvariant`, `checkFinRanking`, `checkFinRefinement`, `checkCongCert`, `checkCongConflictCert`): could a constant, argument-projection, or negated implementation pass it?
   - Check every safety, WF/SF liveness, refinement, and symmetry check in the diff: is the initial state genuinely non-vacuous and serial with a concrete witness? Could a forged certificate, stale DB version, or typed hole slip past `verify`?
   - Check for silently ignored options, duplicate synonym aliases, swallowed steering outcomes (`wait`, `outOfFuel`, `blocked`), or fallback branches.
3. **Check for weakened guardrails or ratchets:**
   - Did the diff add entries to shrink-only baselines (`policy/file-size-baseline.json`, `policy/dead-handwritten-exports-baseline.json`) or weaken `policy/invariants/*.json`? (Baselines are **shrink-only**—any addition is a blocker!)
   - Did the diff silence a test assertion, weaken a property test (`it.prop`), or replace a real algorithm with a stub?
4. **Run live adversarial verification:**
   - `bun run verify` — workspace verification suite.
   - `bun run policy` — repository invariant checks.
   - `bun run check` — strict lint/format verification (`ultracite`).
   - Lean 4.21.0 KERNEL.V2 proof replay scripts (when kernel semantics or proofs changed):
     - `bun .lion/proofs/kernel-v2/replay.mjs`
     - `bun .lion/proofs/kernel-v2/phase2.mjs`
     - `bun .lion/proofs/kernel-v2/phase3.mjs`
     - `bun .lion/proofs/kernel-v2/phase4.mjs`
   - `bun run decisions:audit --base main` — verify every implicit behavioral choice is documented in `factory/project.json`, tradeoffs are honest, and no incidental implementation shortcut is laundered as human intent.

## Output Format

Report findings sorted by severity:
- **BLOCKER**: Soundness hole, vacuous proof, forged/stale cert acceptance, weakened shrink-only baseline, missing property test on critical branch, or silent option fallback (with exact file, line, and minimal counterexample).
- **RISK**: Uncovered edge case, unproved boundary condition, or unjustified complexity/LOC increase.
- **VERIFIED**: Concrete evidence (commands run, witnesses checked, Lean proof replays passed) if no blockers remain.
