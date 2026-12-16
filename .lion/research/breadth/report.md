# How many rows must a proof consider?

**GF.BREADTH** · [Executable](groups.mjs) · [Example](bids.json) · [Lean](../../proofs/breadth/Breadth.lean) · [Independent comparisons](compare.mjs)

With one price, the cheapest and most expensive offers have the same price. With two prices they can differ. Today Lion can certify that the minimum and maximum are always equal while returning 1 and 2 for those fields. A proof of a joint result must allow distinct winners.

## The same ordinary rule supplies evidence

Write the head of a rule as usual. The [input](bids.json) lists the offers that could be present. Each subset is a possible database. Ask which pairs of vendors could win.

```json
["rule",
 ["winners",
  ["aggregate/argMin", ["array/make", "?price", "?vendor"]],
  ["aggregate/argMax", ["array/make", "?price", "?vendor"]]],
 ["offer", "?price", "?vendor"]]
```

There are nine offers. In the full database, vendor 4 supplies the lowest price and vendor 1 supplies the highest. The vendors' two rows suffice to reproduce the answer. To decide a claim about the pair of winners **in every nonempty subset**, evaluate the rule on each of nine singletons and 36 pairs. Test the claim on all those answers. One failure yields a concrete counterexample. With all successes, any larger counterexample would give one already checked. Empty input produces no row, which the client treats separately.

[The checker](groups.mjs) accepts the ordinary relation and head shapes shown above with nonempty lists of `min`, `max`, `argMin` and `argMax` over safe integer columns, distinct source tuples and one unfiltered source. It runs normal queries on the reconstructed databases, without reimplementing the comparisons. A checked table contains the exact question and one answer for every required subset. Replay recomputes the entire table. This certificate is local to the research client. It carries no native authority to approve a change. Other rules, arbitrary claims on effects and aggregate-specific proof traces remain outside this contract.

## The bound

Let k be the number of distinct stable selectors. Retain the winning occurrence of each in the original order. Every intermediate subsequence retaining those occurrences yields the same winners. Hence every predicate of the joint output can be checked on nonempty groups of at most k rows, provided restrictions of legal groups remain legal. If two columns repeat a selector, reconstruct both from the same winner before applying the predicate. When payloads are numeric, exact ties give the same observation even if equal-ranked occurrences exchange places.

[Lean](../../proofs/breadth/Breadth.lean) proves this for arbitrary finite sequences of identifiable occurrences with decidable total preorders. It proves the converse for the tuple of winning occurrences and the worst-case lower bound. Take k binary columns and k rows with exactly one 1 in a different column per row. To produce every maximum equal to 1, all k rows are necessary. A projection can obscure this distinction. A request for counts can require every row regardless of the number of fields.

If each match has a persistent support of at most b base facts, keep supports for each winning match. At most bk facts remain. More matches may be induced by joining the retained facts, but all original winners survive and no new competitor can appear under order-preserving restriction. This is a statement about supported matches. Inferring a valid counterexample database also requires legality of that restriction. [The audit](audit.mjs) checks 21 axiom-free results and rejects 20 typed changes. It does not model the package, establish legality for arbitrary joins or verify the program that enumerates subsets.

## Prior work and decision

We prioritized the number of jointly needed rows over tighter scalar intervals. An interval per field can discard a relationship, while one shared input can create a false relationship. The [previous projection result](../preference/report.md) by itself cannot settle this.

[PointNet, theorem 2](https://arxiv.org/pdf/1612.00593#page=15) preserves a vector of maxima by selecting an attaining point per coordinate. [Danilov and Koshevoy, example 2 and lemma 1](https://arxiv.org/pdf/math/0304171#page=3) study choice by orders and unions of such choices. Here occurrence, tie order, projection and the legality of smaller groups matter. [Choi, definition 3.8](https://doi.org/10.1017/S1446788713000189) and [Gärtner et al., definitions 7 and 19](https://arxiv.org/pdf/cs/0606087#page=17) distinguish a bounded generating subset from the size of the whole space. [Miao, Roy and Yang, sections 2 and 5](https://arxiv.org/pdf/1904.04467#page=7) require legal database counterexamples. [He et al., definition 3.5](https://pinhanzhao.com/papers/oopsla24.pdf#page=11) state bounded equivalence relative to integrity constraints. Here the proof supplies the bound for the stated domain.

## What the original checker accepts

[The census](native.mjs) independently reconciles the old library inventory, the kernel specification, the current aggregate registry and the rule induction gate. All 21 produce concrete results on appropriate data. For each of the eleven supported operations, a matching single-row claim passed and a mismatched one failed. Ten explicitly refuse both requests for non-given rule heads.

| Induction behavior | Operations |
|---|---|
| Uses the candidate value | min, max |
| Uses the candidate key | argMin, argMax |
| Assigns a positive integer | count, countUnique |
| Uses bounds from a candidate | sum, mean, median |
| Constructs a singleton list | collect, unique |
| Refuses the request | shortest, union, quantile, variance, varianceSample, covar, covarSample, histogram, binnedHistogram, lttb |

[Actual evaluation](../../../packages/core/src/logic/weights.ts#L958) groups contributions. [Rule induction](../../../packages/core/src/logic/proof.ts#L1297) checks columns in one candidate environment. In all six cases, including one rule, two rules, a join, a filter, inherited aggregation and a contributing fact, the claim of equality passed both production proof and validation while failing on the row. The controls accept the proper weak inequality and reject the reversed strict inequality. Both `collect` and `unique` accept a maximum length of one while returning lists of length three and two respectively. Correcting only the projection of `argMin` would leave these cases intact.

## Measurements and costs

[Direct comparison](compare.mjs) checked every nonempty group, a separate stable-sort oracle, support contained in the actual group and the complete set of outputs. It rejected 63 altered evidence records. These measurements include claims about final answers only.

| Question | Every nonempty group | Required groups | Distinct answers |
|---|---:|---:|---:|
| Vendor pair | 511 | 45 | 41 |
| Upper and lower price | 255 | 36 | 36 |
| Same maximum twice | 255 | 8 | 8 |
| Independent columns, k from 1 to 6 | 120 | 120 | 120 |
| Sum across questions | 1,141 | 209 | 205 |

Verification recomputes those 209 queries. A native helper can already run exactly these queries using the same bound. The six independent-column examples gain nothing. Enumerating groups up to size k may still be expensive as k increases. An application interested in just one current answer can ask the ordinary question once.

[The independent carrier example](held.mjs) checks all 256 subsets of eight facts in each of three variants. A carrier needs a rate and a capacity. Cheapest and largest agree on every one-carrier input. Two carriers expose the bad claim with four facts. Requiring a comparison quote or offering a reserve carrier in its absence raises the minimum to five. A stronger conditional identifying both winners when they differ passed on every legal group. The separate oracle matched all 768 outcomes including illegal cases.

[The complete build](system.mjs) retains all 469 files of the compatible package under the [previous argument](../parity/report.md#what-the-package-proof-means). The checker adds 820 nodes, 53 control or comparison sites and 3,571 bytes to [GF.PREFERENCE](../preference/report.md). Totals are 562,059 nodes, 25,017 sites or 25,049 with the extra inherited charges, and 4,671,219 bytes. The Lean file has 419 lines, 15,695 bytes. All thirteen forecasts matched. The inherited checker and its defects are still present. This experiment derives a proof method for a class of questions. Counting that as deletion of the old implementation would double count a benefit.

A small witness for a result need not specify the response to arbitrary additions. The next decision is which missing offers a sufficient explanation must exclude, and whether that evidence also determines a cheapest edit.

## Reproduction

```sh
d=.lion/research/breadth
bun "$d/groups.mjs" "$d/bids.json"
bun "$d/native.mjs"
bun "$d/compare.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
bun "$d/verify.mjs"
```

Use the [pinned toolchain](../parity/report.md#evidence-and-replay). To retain an assembled example, pass a fresh destination to `bun "$d/system.mjs" "$(mktemp -d)/candidate"`.
