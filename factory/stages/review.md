# Clean-Context Adversarial Review Stage

1. Inspect only the stated goal and `git diff main` without adopting the implementer's rationale.
2. Attempt to falsify every added theorem, `proof/prove`, and `proof/valid?` check (no vacuous antecedents, no forged certificates, no silently ignored options).
3. Verify zero shrink-only baseline regressions (`policy/*-baseline.json`, `.lion/model.json`).
4. Run `bun run packages/metrics/mutate.ts --changed --limit 20` and flag any surviving critical mutant as a BLOCKER.
