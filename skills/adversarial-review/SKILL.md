---
name: adversarial-review
description: Run an independent, clean-context adversarial audit of a Lion branch or PR before landing. Use this after implementing a feature, spec kernel, proof, or policy change when you want a separate reviewer with zero shared authoring assumptions to try to break specs, catch vacuous proofs, find weakened baselines or silent fallbacks, and verify diff-scoped mutation coverage.
---

# Adversarial Pre-Landing Review for Lion

When the same AI agent writes the spec, implementation, and tests in one context, it shares the same blind spots across all three. This skill enforces **structural separation of concerns**: spawn a clean-context reviewer subagent given *only* the user goal, the `git diff main`, and the repo verification tools—explicitly tasked with falsifying the change.

## When to use it

- Before landing any change to `@lionlang/core`, `specs/**/*.lion.json`, `policy/`, or `packages/metrics/`.
- Whenever a change adds new formal proofs, proof-kernel checks, or special forms.
- Whenever a diff touches a baseline file (`policy/*-baseline.json`, `.lion/model.json`, `packages/metrics/src/mutations.ts`).

## Adversarial Audit Checklist

Give the clean-context reviewer subagent this exact mandate:

1. **Inspect only the diff and stated goal (`git diff main`):**
   - Do **not** inherit the author's rationale or test assumptions.
   - Run `bun run context <changed-file>` on every touched module to inspect its governing specs, policies, and `DECISIONS.md` constraints.
2. **Try to falsify every proof and spec theorem:**
   - Check every added/modified theorem in `specs/**/*.lion.json`: could a constant, argument-projection, or negated implementation pass it?
   - Check every `proof/prove`, `proof/liveness`, `proof/refines`, or `proof/valid?` call in the diff: is the antecedent/initial state genuinely satisfiable with a concrete witness? Could `vacuous: true` or a forged certificate slip through?
   - Check for silently ignored options or fallback branches (`mode`, unknown option keys, swallowed errors).
3. **Check for weakened guardrails or ratchets:**
   - Did the diff add entries to `policy/per-function-stub-baseline.json`, `policy/file-size-baseline.json`, `policy/dead-handwritten-exports-baseline.json`, or `comp_cycle_baseline`? (Baselines are **shrink-only**—any addition is a blocker!)
   - Did the diff weaken a `policy/invariants/*.json` rule, silence a test assertion, or delete a property test without replacing it?
4. **Run live adversarial verification:**
   - `bun run verify`
   - `bun run decisions:audit --base main` — verify every implicit behavioral choice is documented in `.lion/decisions/*.json`, tradeoffs are honest, and no incidental implementation shortcut is laundered as human intent.
   - `bun run packages/metrics/mutate.ts --changed --limit 20` — inspect every surviving mutant on changed lines and verify whether a missing property test lets broken behavior pass.
   - `bun run packages/metrics/measure.ts --against main` — flag unjustified core LOC/complexity growth.

## Output Format

Report findings sorted by severity:
- **BLOCKER**: Soundness hole, vacuous proof, weakened shrink-only baseline, surviving critical mutant, or silent option fallback (with exact file, line, and minimal counterexample).
- **RISK**: Uncovered edge case, unproved boundary condition, or unjustified complexity increase.
- **VERIFIED**: Concrete evidence (commands run, witnesses checked, mutants killed) if no blockers remain.
