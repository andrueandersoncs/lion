# Which operations can be defined from the others?

**GF.TERM** · One operation gives all 590 trees but six are needed for the answers and the evidence. This last lower bound is conditional on a grammar with no bindings, no inspection of syntax and no independent way to construct a proof tag. It is a result about the specified language of definitions. Lion itself has additional resources.

## Why this experiment

[GF.DRAIN](../drain/report.md) reduced one control site by taking on 184 syntax nodes. Before mining other repeated statements, ask whether a *public* rule can disappear altogether. A failed attempt to write a definition says little about other programs, especially programs larger than the search limit. Here a closed set of behaviors rejects all expressions in a grammar at once. The experiments use the same expression for each possible input.

* [Hu, Cyphert, D’Antoni and Reps, theorem 4.5](https://cseweb.ucsd.edu/~ldantoni/papers/pldi20unrealizability.pdf#page=6) separate impossibility by a sound upper approximation from exact recognition. Check both closure and a representative for each member.
* [Kim et al., theorem 4.4](https://cseweb.ucsd.edu/~ldantoni/papers/popl21.pdf#page=11) transfer impossibility through abstract semantics. We prove the cutoff for all expression sizes and overapproximate the available evidence tags separately.
* [Bartha, Cheney and Belle, definitions 3.7–3.11 and remark 4](https://arxiv.org/pdf/2109.06114#page=9) separate compositional correctness from the test set. Add observations of effect order and failure when substituting clients for atoms.
* [Bergstra and Ponse, SPA3 and SPA6](https://staff.fnwi.uva.nl/a.ponse/publist/BerPonPostFSEN11.pdf#page=5) use the state after testing the condition. Test a new reply on each repeated request. Extend observation beyond the Boolean algebra to Lion’s reported goal.
* [Bellur et al., pp. 5–7](https://arxiv.org/pdf/2410.06438#page=5) report growth when their closed Python library is included. Measure the size of the actual definitions that a smaller basis has to supply.

## Language and results

An expression can be true, false, a request x, y or z, a unary not or was, binary and, or or implies, or a three-argument conditional. The tests in a conditional receive only Boolean replies and the two branches return Booleans. The [small compiler](compile.mjs) lowers these expressions to a chosen vocabulary. It rejects unavailable operator definitions even where a particular operand could make a use redundant. The [Lion adapter](client.mjs) uses a true final guard and callbacks with quoted names.

| Available definitions plus both constants | Static truth tables out of 256 | Ordered trees out of 590 |
|---|---:|---:|
| None | 5 | 5 |
| Negation | 8 | 8 |
| Conjunction | 9 | 26 |
| Disjunction | 9 | 26 |
| Both conjunction and disjunction | 20 | 227 |
| Negation with either one | 256 | 500 |
| Implication | 256 | 500 |
| All five connectives | 256 | 500 |
| Conditional | 256 | 590 |

The static column asks about all eight assignments simultaneously. The ordered column observes every next request and the final Boolean after every possible reply prefix. The maximum length in the count is two requests, including repeated reads. There are two leaves, 14 trees through depth one and 2 + 3 × 14² = 590 through depth two. The four inclusion-minimal static sets are negation with conjunction, negation with disjunction, implication alone and conditional alone. These also define all five connective behaviors in the ordered model. The unary was simply returns a closed Boolean. This does not describe its meaning for a question about a previous database.

The [enumerator](closure.mjs) closes the initial set under all available applications and records a witness. For the conditional it supplies every tree directly and decomposes every truth function by variables. An independent evaluator checks every witness and each required product. The 64 subsets reduce to 16 without conditional or identity and one constructive check with conditional. The other results must equal those closures. The audit verifies 9,505 members, 1,313,482 static products and 5,107,918 ordered products. Deleting a member, exchanging two requests, supplying an unavailable operator or substituting a constant fails the check.

## Why larger expressions cannot fix the missing cases

[Term.lean](../../proofs/term/Term.lean) proves that a term of observable depth at most n has a derivation through trees of depth at most n. A deeper subtree could only have been discarded and can be replaced by false. The result applies to every choice of operators and every n. Observing each finite reply prefix separates different trees. For every finite Boolean decision tree, a conditional can ask the root question and recursively select a subtree. Implication and false suffice for every expression without a conditional.

For necessity, mark a final test whenever its two children are different Boolean leaves. Record both the requested name and which reply gives true. Every marked test of a term without a conditional must be identical. When a short-circuit operation inserts a nonconstant right subtree, sensitive final tests arise there. When it inserts a constant, surviving tests come from the left with a uniform change of orientation. The conditional that asks x and then either y or z breaks the restriction. So does a conditional that asks y in both branches and negates just one result. The count separates 72 trees by name and 18 more by orientation. These 90 completely account for the missing trees through depth two. Sufficiency of that invariant alone for larger trees is unproved.

The public test expands the conditional to a disjunction of two conjunctions. With stable replies it has the correct truth table. With successive replies false and true, the original asks x then z and returns true. The replacement asks x twice and returns false. On another input the inserted third request fails after the original would already have returned. Tests of all 2,090 representatives of the four minimal sets made 25,080 comparisons with Lion including 15,312 planned callback failures. Another 240 pairs compare the five target definitions directly. These comparisons observe request and failure order without allowing callbacks to inspect host internals.

## Proofs can distinguish all five

[The public observer](evidence.mjs) applies a lambda to two open relation calls in an empty database. It proves an existential and uses ordinary Lion field and array reads to see the head of the computed claim or absent goal. It has no source reader.

| Original head | Boolean rewrite | Conditional rewrite |
|---|---|---|
| not | implies | No claim |
| was | r | No claim |
| and | not | No claim |
| or | implies | s |
| implies | or | No claim |

All 40 Boolean comparisons and all ten existential query comparisons agree. The ten comparisons of evidence all differ. Quoting each of the five matching arrays fails the goal check. In a positive control, disequality already expands to negated unification. The computed goal, proof result and bounded query agree, even though quoting the original source distinguishes the spellings. Dropping negation changes all three observations.

In the joint model an operation may emit its own tag, any input tag or none. This allows even an ignored argument to supply the tag. Constants and the supplied fresh relations carry none of the five tags. Lean proves that a missing operation's tag cannot occur. Requiring those five tags plus the branching behavior forces all six operators in this grammar. This argument depends on the tag restriction. It leaves open a generic evidence constructor, a binding that reuses an earlier reply, a host evaluator, deferred computation and other grammars. An explicit tag parameter would preserve a choice that must still be accounted for.

## Another way to lose an effect

[The pattern comparison](pattern.mjs) runs six lint-clean ordinary programs. A rejected match constructs the handler before testing fit. Its direct conditional expansion skips constructing the handler. Even on acceptance, constructing the handler and testing fit happen in opposite orders. Prebinding repairs both traces. It still misses the original rejection of a noncallable 7. The unbounded integer query using v < v as its pattern can ignore 7. Changing to v ≤ v makes that call reachable, at which point the solver refuses the call. A valid false handler produces a negative answer. This refutes the particular translations. It does not prove that no translation of match exists.

## Costs and next decision

Counting each operator and operand occurrence once, the five original templates cost 13 units. The selected definitions cost 17 with negation and conjunction, 16 with negation and disjunction, 19 with implication and 17 with a conditional. They are witnesses, with no minimum-size claim. With the concrete callback adapter the corresponding atom counts in the generated Lion JSON are 29, 33, 32, 35 and 37. Array delimiters are excluded in this count. Enumeration and the adapter are extra tools. No full implementation saving is credited. The [Lean audit](audit.mjs) checks 28 axiom-free results twice and rejects 22 mutations in 432 lines of proof source.

All eleven forecasts agreed with the checks. The lower bound depends on the absence of a binding construct. The next comparison should explicitly test the use of one existing binding and charge the new work, then ask which evidence can be generated from the saved answer. Continue to require the same candidate to preserve the complete language and reduce its whole cost.

```sh
d=.lion/research/term
bun "$d/compile.mjs" '["implies"]' '["and","x",["or","y","z"]]'
bun "$d/client.mjs"
bun "$d/evidence.mjs"
bun "$d/pattern.mjs"
bun "$d/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
```

Use the [pinned environment](../parity/report.md#evidence-and-replay). The four test files contain 12 properties.
