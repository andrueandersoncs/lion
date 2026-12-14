# Clean-Context Adversarial Review Stage

1. Inspect only the stated goal and `git diff main` without adopting the implementer's rationale.
2. Attempt to falsify every added theorem, `proof/prove`, and `proof/valid?` check (no vacuous antecedents, no forged certificates, no silently ignored options).
3. Verify zero shrink-only baseline regressions (`policy/*-baseline.json`, `.lion/model.json`).
4. Run `bun run packages/metrics/mutate.ts --changed --limit 20` and flag any surviving critical mutant as a BLOCKER.
5. Run `bun run decisions:discover` and compare relevant candidates with the goal and patch. Report confirmed omissions with a concrete behavioral witness. Record unmatched or ambiguous sites as leads until verified.
6. Export the current decision database locally with `mkdir -p .lion/factory && bun run decisions:discover --database > .lion/factory/decisions.tmp && mv .lion/factory/decisions.tmp .lion/factory/decisions.json`. Query decision_gap, decision_review, decision_lead and decision_assessment against the changed behavior. Treat each assessment probe as a proposed experiment. Preserve the control and changed results separately, including any changes outside the candidate. Compare decision_prediction to actual checks. Keep predictions without observations open.
6. Rebuild material cases from the goal and diff. Run discoverIntent independently with the current intent database. Check the stated result against both plans and report a surviving behavioral disagreement with its witness. Keep review read-only.
6. Check that every human decision received context, current behavior, the question, alternatives with benefits and costs, evidence, a recommendation with reasons and an explanation of reversibility. Flag repeated threshold questions that assume an unchosen metric. A saved choice alone proves neither the claimed behavior nor approval.
