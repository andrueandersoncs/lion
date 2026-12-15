# How should Lion choose the next question?

**Start with the decision that could change.** For each plausible question, ask which alternatives its answers would still leave tied. Compare questions over the same alternatives. A tie between two consequential designs may be worth more than a detailed measurement that cannot change the decision.

The [workflow](../../../guidelines/workflow.md#choosing-a-research-question) makes question selection precede the detailed prior-art study. The [project database](../../../factory/project.json) holds the candidate questions, search, comparison, predictions and reassessment for `AGENDA.1`. The [policy](../../../packages/metrics/src/policy/research-basis.ts) checks explicit records. Evaluating the search and the substance of the alternatives takes judgment.

## What the original search missed

The [foundation study](foundation.md) asked what clients can distinguish. Its six starting sources covered worlds, provenance, determinacy and machines. That framing left out **how an evaluator could execute the program**. The user supplied the interaction-net lead. The earlier `prior_nets` record is about equivalence of proofs in linear logic.

I searched again by mechanism, first for graph rewriting and sharing, then for incremental execution of recursive Datalog. [Sinot, §3.1](https://lsv.ens-paris-saclay.fr/Publis/PAPERS/PDF/Sinot-mscs06.pdf#page=8) describes interaction rules that rewrite an active pair locally. A different line of work, [Budiu et al., DBSP, §5.1 and Theorem 5.4](https://arxiv.org/pdf/2203.16684#page=9), gives a circuit construction for recursive relation results. Neither result decides which ordering of evidence a Lion implementation must expose. Both are possible directions for evaluation research. Neither has been shown to replace Lion's evaluator.

## Choosing among five candidates

[Platt's strong inference](https://sites.ualberta.ca/~ahamann/teaching/renr603/PDFs/Platt_1964_Strong_Inference.pdf#page=1) motivates competing explanations and explicit tests. [Ferrie, Granade and Cory, Bayesian experimental design](https://arxiv.org/pdf/1111.0935#page=2) describe expected information gain given a prior and an outcome model. [Raiffa and Schlaifer, §4-5.2](https://gwern.net/doc/statistics/decision/1961-raiffa-appliedstatisticaldecisiontheory.pdf#page=121) connect information to the value of the action chosen after observing the result. Here we have no calibrated probabilities or utilities. We can still compare which distinctions each test preserves.

* **Proof scope.** Repeating the proposed guard test would revisit [INPUT's nested scopes, fresh targets and numeric controls](inputs.md#which-world-belongs-to-a-proof). Reopen for a new proof consumer.
* **Execution strategy.** Testing graph reduction or incremental circuits first risks measuring an implementation against an incomplete contract. Reopen when the observations that must survive are explicit.
* **Order of failures, order of successful steps, or both.** These three questions share a set of alternatives. The joint test distinguishes every pair. The largest unresolved group is one policy, compared with two under either test in isolation.

| Candidate comparison | Exchange two failed routes | Reverse two successful premises |
|---|---|---|
| Exact tree order | Reject | Reject |
| Ignore the order of independent failed siblings | Accept | Reject |
| Ignore the order of either root list | Accept | Accept |

This is a comparison of observable policies. Which one people want is a separate question. The paired test can identify a policy in that set or refute the set if the measured behavior fits none of them. A new case could still separate two implementations tied here.

## What happened

[Lette and Farzan, p. 6](https://www.cs.toronto.edu/~azadeh/resources/papers/cav23.pdf#page=6) commute independent statements. For the fixture the three complete failed branches read distinct edges and missing permissions without writes. Each branch stays intact. [Tantow et al., §§2–3](https://drops.dagstuhl.de/storage/00lipics/lipics-vol352-itp2025/LIPIcs.ITP.2025.36/LIPIcs.ITP.2025.36.pdf#page=3) check positive Datalog trees against rule instances. That result gives no general independence rule for negative explanations.

The [experiment](../../proofs/agenda/compare.mjs) fixes one rule `access(x) ← edge(x,y), allowed(y)`. The failed case has three routes and no permissions. The successful case permits one route. We changed only the root child list and checked each certificate against the original live claim. The two relaxed comparisons are local structural tests against the measured tree. Neither authorizes accepting a proof.

Lion accepted 1 of 6 orders of failed branches and 1 of 2 orders of successful steps.

All nine forecasts matched. Ignoring just the order of complete failed siblings accepted 6 and 1 respectively. Ignoring both orders accepted 6 and 2. All comparisons rejected the 15 controls with an omission, a substitution by a duplicate or a changed binding. Only the relaxed comparisons equated the two [historical failure trees](influence.md#a-replay-bug-uncovered-by-the-test).

**Reassessment.** Retain the current behavior. Before investing in another evaluator, determine when failures from different rules or shared dependencies can safely commute. A policy for independent siblings still needs a justified test for independence. This experiment does not supply one for arbitrary proofs. Nor does it establish that callers consent to a change in display or replay.

Run `bun .lion/proofs/agenda/replay.mjs` from the repository root. It checks the [transcript](../../proofs/agenda/transcript.jsonl), the three recorded partitions against observed decisions, the forecasts and review, and a [Lion certificate](../../proofs/agenda.lion.json) for the two tests jointly separating the three behaviors.
