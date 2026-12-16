# How many times must we ask to recover every chosen proof?

**GF.MAXIMA** · [Sources and forecasts](../parity/prior-art.md#gfmaxima) · [Theorems](../../proofs/maxima/Maxima.lean) · [Assessment](../parity/report.md)

A proof can disappear while the answer remains true. Put the rule requiring A and B before a second rule requiring just A. With both present, Lion cites A and B. Removing B changes the proof. Removing A changes the truth. Reverse the order and removing B no longer affects the chosen proof.

```sh
bun .lion/research/maxima/live.mjs shadow '[1,2]'
bun .lion/research/maxima/live.mjs swap '[1,2]'
bun .lion/research/maxima/live.mjs swap '[1,2]' 3
```

The [public client](live.mjs) uses fresh in-memory Lion sessions. The first two commands find a price of 1 to change the answer. The first also finds a price of 2 to change its proof alone. The second finds no such change. The third returns unknown. Without an established law for the reader the client conservatively retains every present input. In this case recovery needs four calls. The method below takes three and two with a stronger contract.

## What is shared

Fix a finite inventory. A world U is a set of the facts present. A reply contains a value and a subset L of U. The value may include the entire public proof. **Contraction** means that asking at any world between L and U produces the same entire reply, including L. An ordered list of positive conjunctions returning the first satisfied rule and its inputs obeys this law. Removing facts can never activate an earlier rule. A failure with a constant payload has no required facts. A failure explaining where a rule stopped may have several.

The [interpreter](language.mjs) asks at a largest remaining world U and keeps one reply for the interval from L through U. Every subset of U outside that interval omits a member of L. Queue U without each required member in turn, coalesce equal worlds and process larger worlds first. A queued world already covered by another reply still needs the subdivision. A nonempty unexplored region at the call limit yields unknown.

The resulting inputs are exactly the **maximal worlds for each reply**. An input is maximal if no strictly larger world returns that reply. A reply can have several incomparable maxima. Every one must be observed. Change just that world to return a different label requiring all its facts. The changed reader still satisfies contraction because a larger observation cannot force the old reply there. An algorithm that omitted that question could not tell the two readers apart, even if it used all earlier replies to decide what to ask next.

The [Lean proof](../../proofs/maxima/Maxima.lean#L212) establishes the single-world change characterization, transcript replay, necessity for any terminating run of an exact deterministic policy, and the finite greedy bound. The lower bound assumes the class of all contracting readers, a different available label and no inspection of the reader's code. It bounds calls for exact identification. It says nothing about the minimum calls for truth alone or the effort of maintaining the queue. The [audit](audit.mjs) accepts 43 results and rejects 40 typed changes. Sixteen results use no axioms, one uses quotient soundness, five also use proposition extensionality, and 21 additionally use classical choice.

For every qualifying interval, add each missing required fact and remove each present fact outside its upper bound. If a protected fact must change, the whole interval is unavailable. Every other way to reach that interval must include those same changes. With independent positive prices, the cheapest edits over all intervals therefore give **all ties**, after removing duplicates. [The proof](../../proofs/maxima/Maxima.lean#L539) concerns final sets of changes. Actions with prerequisites, intermediate constraints and zero-cost extras need more information.

## What the alternatives predict

[The preceding fixed-proof result](../domain/report.md) cannot identify interchangeable proofs. A truth-only representation loses their identity. Keeping only minimal supports loses the longer first proof above. A static priority order handles that example but can be too restrictive. Suppose a beats b, b beats c and c beats a in pairwise worlds. When all three appear, a fourth proof requiring all three wins. Every permitted contraction preserves its choice. No fixed order can give all three pairwise wins. Asking every world works even outside the law. It can cost exponentially many redundant calls.

Choosing this test over a simple rule reversal or repeated cached execution distinguished all five models. The [register](../../../factory/project.json) records the expected exact recovery, necessity, priority cycle, worst case, least costs, public positive evidence and counterexamples involving missing inputs and budgets. The [prior work](../parity/prior-art.md#gfmaxima) includes contraction of choice, decision lists, monotone constraint enumeration and exact identification.

| Independent test | Observation |
| --- | --- |
| All 60,750 three-fact tables with one possible proof label per subset and one failure | 492 obey contraction. Four of these do not admit a fixed proof priority. |
| Every possible omission in those 492 tables | 2,514 inputs permit a one-world change and must be asked. The other 1,422 are forced. Two readers need all eight calls. |
| 47,232 positive-cost problems varying start, target, prices and protection | 43,096 least-cost edits, 5,003 requests with ties. All agree with exhaustive search. |
| Actual chain of six independent singleton proofs | Seven native discovery calls. The certificate uses 3,245 bytes against 19,847 for a dense ordered response array. Rechecking uses another seven calls. |
| Five positive families | All success payloads and truth recovered with 25 selected observations across 104 worlds when failure explanations are excluded. The tests also executed every world independently. |
| Fifteen planning problems, nine prefix and six symbolic | 55 selected entries of a 200-world table determine 23 optimal sets, agreeing on cost and native selected order, including two reversed orders checked separately. Two problems are impossible. |

[Exhaustive checks](oracle.mjs) also reject nine faults. [Plan comparisons](join.mjs) use an independently evaluated [native table](plans.mjs). The 55 entries count lookups after constructing this table. They are not a measurement of 55 plan evaluations or a speed comparison. Fifty-four cases retain truth after invalidating the original proof. The selected order here is lexicographic in action order because each permutation is allowed and all costs are positive. Reversing the order picks [1] instead of [0] in one tie and [3,1] instead of [0,2] in another. Rehashed proposals with altered price or missing coverage are rejected in all 17 checks. Timing controls reproduce the [distinction between a ready proof and a live request](../requests/report.md) in both directions of a hypothetical edit.

## What invalidates the shortcut

[Native observations](native.mjs) cover 112 worlds, 85 successes and 105 scoped edits that agree with fresh evaluation and restore the original results. For the two four-fact positive families, dropping inputs outside an empty failure support changes the explanation in 10 and 9 comparisons. Even on success a negative guard can change which proof wins. A nested query in a filter can change truth without its input appearing among the proof facts. Both examples escape verification of the samples alone. This disconfirms the extension from successful positive evidence to arbitrary Lion replies.

Even with identical public return values, the six-fact chain needs eight steps for `proof/prove` and `why` with all inputs present and three with only the first present. Query needs two in either case. The combined request needs ten and six. A caller can distinguish these programs. [GF.DIALOGUE](../dialogue/report.md) therefore switches the source of evidence to the input questions actually asked during execution.

## Price and replay

| Charged source | Syntax nodes | Control and comparison sites | Bytes |
| --- | ---: | ---: | ---: |
| Whole reference | 580,803 | 29,310 | 4,691,475 |
| Engine | 1,129 | 53 | 5,445 |
| Client, native adapter and oracle, including controls | 3,711 | 118 | 16,820 |
| Total with the original evaluator | 585,643 | 29,481 | 4,713,740 |

The [first run](../../proofs/maxima/before.json) added 169 sites. The original verifier compared objects without regard for key order. An altered result could pass even though Lion returns a different answer to `object/keys`. It also allowed non-Boolean edit predicates, and the summary skipped the count of distinct supports when the contraction test failed. The repaired code preserves key order, rejects non-Boolean results and reports two supports each for the negative and hidden cases. The new total is 171 additional sites. All sixteen original forecasts retain the same outcomes. The [following experiment](../dialogue/report.md) tests the change in guarantee and price directly.

Separate verification uses 5,041 nodes, 133 sites and 25,864 bytes. Properties add 3,552 nodes, 63 sites and 15,651 bytes. Lean adds 599 lines and 21,858 bytes. The user supplies the inventory, target, costs, protected facts and an argument for any contraction shortcut. No existing feature was deleted. The observation economy is real under the premise. The full implementation grew.

```sh
bun .lion/research/maxima/verify.mjs
LION_RUNS=3000 bun x vitest run --config .lion/research/maxima/vitest.config.mjs
bun run packages/cli/src/bin.ts --read-only -e "$(bun .lion/research/maxima/plans.mjs --program insert)"
```
