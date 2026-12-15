# When may Lion choose one answer?

**A function promises one result. A search can leave a choice open. The difference matters when a later requirement must hold of the same answer.** This study asks when retaining fewer answers preserves what a user can achieve. It makes no change to how Lion chooses or authorizes a plan.

[Try all three plans and four kinds of follow-up in the interactive example](selection.html). The [earlier deployment trial](../../proofs/intent-trial/priority.mjs#L33) recorded three plans that lift a suspension and let Bo deploy. Each costs two. F means that a future contractor could deploy. N means that the contractor role does **not** inherit release. We use N as a possible requirement, without inferring a preference.

| Plan | F | N |
|---|---|---|
| Give Bo the release role individually | No | Yes |
| Grant deployment directly to the contractor role | Yes | Yes |
| Have the contractor role inherit release | Yes | No |

Keep the first and last plans. Can we still meet F? Yes. Can we still meet N? Yes. Can we meet both with one plan? **No.** The [Lion proof](../../proofs/selection.lion.json) changes just the binding between the two questions.

    ∃ p. F(p) ∧ N(p)                 one shared plan
    (∃ p. F(p)) ∧ (∃ q. N(q))        two independent choices

Every family of follow-ups includes the original goal. Each cell tests whether every permitted request keeps its minimum price, including whether it is possible at all.

| What may be requested later | Keep only Direct | Keep Individual and Inherit | Fewest plans needed |
|---|---|---|---:|
| Nothing extra | Yes | Yes | 1 |
| F, N or both | Yes | No | 1 |
| A single test of F or N with either truth value | No | Yes | 2 |
| Either truth value on one or both tests together | No | No | 3 |

Under the second rule Direct suffices. Under the last rule asking for F to be false requires Individual and asking for N to be false requires Inherit. There is no context-free answer to how many choices a search must preserve.

## The law

Start with a set A of complete candidates. Each has a fixed natural number price. Retain a finite list R from A. A later request is a predicate on a single candidate. It can always ask for no extra conditions. Define safety as preserving whether each request is achievable at each budget. This is equivalent to preserving feasibility and minimum price.

* **In general**, for every x in A and every allowed request that x satisfies, some y in R must satisfy that request at no greater cost. Test at the price of x to see why. The witness y can depend on the request.
* **With finite conjunction**, each x must have one affordable replacement y satisfying every allowed request x satisfies. If every affordable y missed something, conjoin one missed request for each of them. The result accepts x and rejects every affordable y. The empty conjunction handles the case where none are affordable. Conversely such replacements preserve every individual optimum. If R has just one member, it must already work for every request, even without conjunction.
* **With both signs and conjunction**, the replacement must agree on every observable truth value. Keep a cheapest member of every distinct profile. The [Lean theorem](../../proofs/selection/Selection.lean) assumes closure under complement for arbitrary predicates. In the finite table, both signs of each individual bit suffice since an exact profile is expressible as one conjunction.

This is [answer translation](answers.md) with request and budget as the hidden instance. At first, equality of prices only supplies a witness after seeing a request. Closure under conjunction is what permits the swap of quantifiers here. [A least change](choice.md) can therefore justify early selection for positive preservation requirements when prices permit it. Negative demands can distinguish that choice. A language can expose shared binding and independent binding while leaving search symbolic, incremental or recomputed.

## Where it fails

* No fixed number of pairwise tests suffices. Keep three equally priced plans that each lack a different one of three features. Drop the plan that has all three. Every test on at most two features keeps its answer. Requiring all three detects the loss. The example extends to any fixed bound.
* Finiteness matters. Give one answer all natural-numbered features and retain only answers with an initial segment of length n for each finite n. At equal price every finite positive request still succeeds, yet no retained answer has all features.
* Dropping a price-two plan because a price-one plan exists loses any requirement only the dearer plan meets. Conversely dropping an equally priced duplicate may preserve every price while changing the number of witnesses. Identity, evidence, order, effects, subsequent costs and authority require their own observations.

## Why this test and what it found

[Weighted representative families, Definitions 3.4–3.5](https://pure.tue.nl/ws/files/57608658/journaldeterministic_complete.pdf#page=12) preserve optimal completions of connectivity problems. We kept their test of optimality and varied the available completions. The finite conjunction argument adapts the separating formulas in [Schröder, Theorem 2.21](https://www8.cs.fau.de/ext/teaching/sose2025/ml/ml.pdf#page=18) to directional replacement with a budget. [Escardó and Oliva, Definition 11](https://martinescardo.github.io/papers/royalsociety-selection.pdf#page=10) reason about selection given a subsequent payoff. Here only the allowed requests are known. [López-Fraguas and colleagues, Figure 1](https://arxiv.org/pdf/1209.2617#page=2) explain sharing a choice in functional logic. The binding example tests the distinction without adopting a particular evaluation strategy.

The two columns of the table each leave two pairs of interpretations tied. Together they separate all four. This is a worst-case comparison of a declared set of alternatives. We have no prior probabilities. [Unrestricted equality tests](inputs.md) already distinguish every missing value. The more informative question concerned restricted tests that users may combine.

All 13 forecasts in SELECT.1 matched. The table gives the predicted and observed results. In 377,504 priced comparisons, the replacement test and direct price comparison agreed in every case. The [enumeration](../../proofs/selection/check.mjs) uses eight profiles of three binary features, each absent, kept at price one or two, or dropped at price one or two. Requiring at least one kept and one dropped gives 5⁸ − 2 × 3⁸ + 1 cases. Of these, 111,189 preserved every positive conjunction. 102,648 preserved every single test of either sign, despite no replacement with identical bits for a dropped profile. Zero preserved all signed conjunctions, as predicted since the profiles are distinct. These counts describe the enumeration, not frequencies in applications.

Run `bun .lion/proofs/selection/replay.mjs` with the built workspace, Bun 1.4.3 and Lean 4.21.0. [Replay](../../proofs/selection/replay.mjs) verifies the [transcript](../../proofs/selection/transcript.jsonl), deployment receipt, forecasts, question partitions, Lion proof and four Lean statements. A changed claim fails, restoring Direct repairs the joint request and removing Individual breaks independent success. Replacing conjunction with disjunction in the proof fails. The general argument uses classical logic. Run `bun .lion/proofs/selection/figure.mjs` for the browser checks.

**Review of the method.** These experiments distinguish kinds of request. They do not establish that our earlier accounts of translation, effects and choice belong to one calculus. Another enumeration of prices would leave that question untouched. The next step should require an explicit mathematical composition law and check how each earlier result is obtained under it.
