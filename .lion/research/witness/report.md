# When can a single witness stand for a whole class?

**GF.WITNESS** · Suppose one list is complete for red objects and another for square objects. One of these lists suffices for finding red squares. Check the same object against both conditions. To find everything red or square, either list alone can miss an answer. These rules for search follow from the question about a given object. Deciding to retain just one item for each equal key needs a further argument about the next question.

[Public example](order.mjs) · [Independent checks](native.mjs) · [Shared definition](connectives.mjs) · [Proof](../../proofs/witness/Witness.lean) · [Whole build](system.mjs)

## A falsification in today's Lion

Take A to be `{"a":0,"b":0}` and B to be `{"b":0,"a":0}`. They compare equal. Let F ask whether the first key is a. Both pass each of the six schemas below when supplied explicitly. Only A passes F. Put A in a hypothetical fact and all six filtered queries find A. Supply B instead and none do. Without the fact Lion must find its own witness.

| Schema | Listed key order | Binding with F | Every accepted value satisfies F according to Lion |
|---|---|---|---|
| A | a,b | A | true |
| B | b,a | none | false |
| anyOf(A,B) | b,a | none | false |
| anyOf(B,A) | a,b | A | true |
| allOf(A,B) | a,b | A | true |
| allOf(B,A) | b,a | none | false |

Each true verdict conflicts with the [reference contract](../../../docs-model/pages/reference/standard-library.json#L2178) on every value admitted by the schema. B is a concrete counterexample. The same three universals in `proof/prove` pass `proof/valid?` after a listed exhaustion of one case. Conversely, the three missing bindings lose A under the raw-value interpretation. Even the successful existential reports here fail validation. See `cases.a.some` in the public example. Changing the field value or using a predicate invariant on the key removes the ambiguity. Restricting the claim to one chosen representation would change its meaning. The compatible build reproduces this defect. Production changes and adoption are outside this study.

A short reproduction using the standard public interface follows.

```sh
bun - <<'JS'
import {evalLionSync as run} from "@lionlang/core"
const a={a:0,b:0}, b={b:0,a:0}
const first=["lambda",["r"],["=",["array/at",["object/keys","r"],0],["quote","a"]]]
const fits=(x,s)=>["schema/fits?",x,s]
console.log([run(fits(b,a)),run(fits(b,first)),run(["schema/includes?",a,first])])
const claim=["forall",["?x"],["implies",fits("?x",a),fits("?x",first)]]
const proof=["proof/prove",claim]
console.log(run(proof).proof.exhaustion,run(["proof/valid?",proof]))
JS
```

## Derivation and scope

For an increasing Boolean question f on a finite list of conditions, call a source complete if it contains every passing value of its condition. Extras are allowed. Consider the assignment where exactly the conditions without a selected source are true. The selected lists suffice for every possible interpretation **if and only if f rejects this assignment**, assuming there can be at least one candidate. An omitted candidate can satisfy only conditions without a selected source. Monotonicity proves sufficiency. Assigning the missing vector to a single point proves necessity. The empty disjunction needs no sources. The empty conjunction admits every value and its empty list cannot be used as a universal cover. Dependencies between actual conditions can permit savings beyond this worst case.

For a query asking if any candidate passes a predicate, keeping the first value per key preserves its answer on every list exactly when the predicate is constant at each key. For inclusion it suffices to cover every counterexample and preserve the joint test “passes the first and fails the second.” The Lean theorem `solveInclusion` connects candidate generation, the key condition, and the signed [universal obligation](../bounds/report.md). The first representative theorem applies to last retention for this existential observation by reversing the list. It does not justify a change in returned record order, effects, termination, work or diagnostic content. It assumes stable, total predicates. A negative test of an empty predicate with no sources falsifies a direct extension of the monotone criterion.

[The independent oracle](cover.mjs) scans all 65,536 truth tables over four conditions. It expresses each of the 168 increasing functions by its minimal satisfying sets. It checks complete coverage against every possible missing input vector, for all 16 selections of sources. Both outcomes occur 1,344 times each. Reading the question at the selected bits instead of negating its answer at the unselected bits fails 884 cases. [The proof audit](audit.mjs) checks 20 axiom-free results and rejects 17 type-preserving faults. The mathematical connection to the implementation is by direct comparison of the formulas and executable checks. Lean does not verify the JavaScript interpreter.

## What remains a design choice

[The compiler](migrate.mjs) erases 15 uses in six real modules. It specializes the existing request language with conjunction and its De Morgan dual. It tests the whole binary truth table for the declared connectives and their coverage obligations. This determines which named constructor calls each handler for supplied values, which listing needs all sources, the Boolean upper bound for shapes, and dispatch in shape construction, symbolic fitting, JSON schema output and inclusion analysis. The two declarations here supply the binary decisions. The templates retain the n-ary folds, variable environments, ordering, materialization, enum optimization, formatting, diagnostic, solver and fallback policies. An upper bound on inhabitance can be true for disjoint inputs.

Inclusion of the intersection of {1,2} and {2,3} in {2} succeeds. A predicate that records its arguments sees [1,2] in one order and [2,3] in the other. The disjoint singleton example succeeds vacuously. The membership check can skip a predicate which the failure explanation still visits. Repeating a zero as a choice of array elements gives 65,535 occurrences at length bound 15 and 131,071 at 16. One choice at bound 16 gives 17. The repeated case at 16 hits a public limit, although the two sources have the same distinct elements. The independent boundary cases accept 99,999 and 100,000 candidates and reject 100,001. The [finite oracle](native.mjs) matches 2,176 responses across 128 schemas, with separate recursion, error and symbolic probes.

Swapping the shared definitions changes all six modules. [Live controls](controls.mjs) change nine public calls with that swap, six with the supplied test alone, two with just the listing, and one each with shape and symbolic dispatch. The original eight calls missed symbolic dispatch. The added test asks whether every integer belongs to the intersection of integer and zero. The remaining two modules have reconstruction checks only. The 14 individual damage checks detect changed source, including cases where public consequences were not measured.

## Costs and decision

| Whole authored implementation | Syntax nodes | Control and comparison sites | Bytes |
|---|---:|---:|---:|
| Reference | 580,803 | 29,310 | 4,691,475 |
| GF.BOUNDS | 560,092 | 24,853 | 4,661,421 |
| GF.WITNESS including GF.BOUNDS | 560,497 | 24,890 | 4,663,490 |

The stricter count is 24,922. The one-time migration script adds another 897 nodes, 17 sites and 4,457 bytes if retained. [The pinned comparison](../parity/report.md#what-the-package-proof-means) covers the same 413 inputs and 469 total files, including 57 published files. All six examples and the three planning limits agree. The three compiler passes agree, including 52 targets and 328 checks. See the [inventory](../seed/coverage.json) for inherited scope. Package identity under the same paths, build, initial conditions and host replies leaves user programs, runtime code and solver behavior unchanged. It does not show the correctness of inherited implementations or a reduction in language-wide independent rules.

The [research comparison](../parity/prior-art.md#gfwitness) prioritizes shared search over deriving form grammar. [Attouche et al., definition 7 and properties 9–10](https://arxiv.org/pdf/2202.12849) address witness generation in a schema calculus. [Goldstein et al., definitions 2, 3 and 6](https://mengwangoxf.github.io/Papers/ICFP23b.pdf) distinguish reflection from external validity. [Zhou et al., pages 2–3](https://www.cs.purdue.edu/homes/suresh/papers/pldi23.pdf) separate coverage from ordinary safety. [Ballantyne et al., figure 7](https://namin.seas.harvard.edu/pubs/pldi-staged-mk.pdf) consider which paths to stage. [Narcissus, definitions 2.1–3.1](https://www.cs.purdue.edu/homes/bendy/papers/Narcissus/narcissus.pdf) motivates checking observations after projection. The study expected both the local increase and a reduction relative to the original whole system. Both held. The new consumer sharing costs more than its parent. Preserve the law and tests. The next comparison should withhold entire compositions and predict what distinctions they require. Keep the producer's choice of representative explicit.

## Replay

Use the built repository, Bun 1.4.3 and Lean 4.21.0 on PATH. The system command accepts a fresh destination for inspecting the standalone candidate.

```sh
bun .lion/research/witness/order.mjs
bun .lion/research/witness/verify.mjs
LION_RUNS=3000 bun x vitest run --config .lion/research/witness/vitest.config.mjs
bun .lion/research/witness/system.mjs "$(mktemp -d)/lion"
```
