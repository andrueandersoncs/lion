---
name: adversarial-review
description: Worker-scoped clean-context adversarial audit to falsify Lion specs, proofs, baselines, and diff-scoped test mutations.
---

# Reviewer Adversarial Audit

1. Inspect only `git diff main` and the stated user goal.
2. Falsify every added theorem, `proof/prove`, `proof/trace`, and `proof/valid?` call for vacuity, empty domains, or ignored options.
3. Reject any widening of shrink-only baselines (`policy/*-baseline.json`, `.lion/model.json`).
4. Run `bun run packages/metrics/mutate.ts --changed --limit 20` and block on any surviving critical mutant.
