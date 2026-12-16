# Which evidence can be used here?

**GF.JUDGMENT** gives one executable relation for the two outer proof checks in Lion. It also supplies a finite search over candidate witnesses. A local check inspects what the proof contains. A current check may have to consult the database again, including when it reaches a child. The public execution of a candidate does not authorize an action.

[The definition](relation.mjs) supplies both the [interpreter](interpret.mjs) and the [compiler](print.mjs). [The standalone build](system.mjs) regenerates the complete Lion core. It preserves all the public behavior covered by the fixed-context [package proof](../parity/report.md#what-the-package-proof-means). This extension **increases** the cost of [the earlier working program](../seed/report.md) by 1,368 syntax nodes, 107 control and comparison sites and 8,055 bytes. The extension fails the simplification criterion.

## A runnable use

A database first contains two facts about ownership. Obtain a proof of each. Search the ordered list consisting of a damaged proof and those two proofs. Check each answer against the current database and optionally a specific statement.

| Request or change | Witness index, from zero | Answers received |
|---|---:|---|
| Ask for any acceptable witness | 1 | false, true |
| Ask for the second claim | 2 | false, false, true |
| Withdraw the first fact and ask for any acceptable witness | 2 | false, false, true |
| Ask for the withdrawn claim | none | false, false, false |
| Restore the first fact and repeat the original request | 1 | false, true |

[The example](example.mjs) loads its evaluator from the independently built output and its [search adapter](ask.mjs) from the new source tree. Each check issues a public `proof/valid?` request. An error ends the search. A rejection advances it. An accepted candidate is returned by identity. The cost column implicit in the answer lists is a count of requests, separate from the native step budget. The unaltered public package does not acquire a new name. The adapter is a separate client included in the cost.

## Why keep different contexts?

[The earlier study](../authority/report.md) showed that a witness can pass a local check for the wrong intended statement. [Foundational proof certificates](https://www.lix.polytechnique.fr/~renaud/cade2013.pdf) distinguish evidence guiding reconstruction from the proof it is supposed to establish. The introduction and checking issue were used earlier in GF.MODE. [Computing Correctly with Inductive Relations](https://lemonidas.github.io/pdf/ComputingCorrectly.pdf#page=4) gives computational directions of a relation under explicit premises. [Pit-Claudel, chapter 3](https://people.csail.mit.edu/cpitcla/thesis/thesis.html) motivates checking a relation between the generated implementation and the source description. [Interaction Trees, sections 5.3–5.4](https://sf.snu.ac.kr/publications/itrees.pdf#page=19) make the relation between observable states material to simulation. [FlowSpec, figure 15](https://eelcovisser.org/publications/2017/SmitsV17.pdf#page=7) describes control flow and the problem of intermediate returns.

The preceding local inference approach left at most 2,031 recoverable positions even with a free compiler. Grouping predicates without changing their semantics cannot distinguish three authority policies. A single fact followed by a withdrawal and a compound proof can distinguish all three. This was the reason for choosing the authority experiment. The prior art, assumptions and forecasts are in the [research index](../parity/prior-art.md#gfjudgment).

The common program handles arrays, nonempty evidence, record checking and the vacuity guard. In the local mode it rejects ambiguous records, uses the given verification map and handles records without a kind. In the current mode it forwards a claim through an ordinary wrapper. A list of children, a case split or a lemma calls the checker on the children with the current database and without a top-level claim. Existing solver wrappers and other kinded records retain their local paths. A current fact may need fresh replay. The caller, verification map, certificate checks, claim binding, domain logic, solver and replay are retained dependencies. This program does not derive those remaining operations.

## Findings

* [The independent interpreter comparison](live.mjs) replaced only the two bodies in copies of the real implementation. The public APIs agree with native Lion on 15 observations for each of 27 kinds, 405 per route. This compares each route with its original. The routes themselves disagree. Double wrappers with a claim produce four acceptances on the current route and zero locally. Two of 21 malformed examples pass locally. Neither passes on the current route.
* [The public client](client.mjs) obtained a mixed case split and built a lemma using two real leaves. Only the unaffected fact survives withdrawal on the measured current requests. Local-only replay admits both a stale fact and nested evidence. A root-only refresh rejects the bare stale fact but accepts the nested evidence. The supplied lemma is a checker input. The producer does not accept these premises through its own lemma interface. The checker can accept a relabelled internal lemma claim. Two successful producer results, for a lemma and a law bundle, both fail after transport.
* Swapping an earlier rejection and a later throwing getter changes the result from false without reading the getter to a thrown error after one read. The same holds for arrays, cases and lemmas. Removing the common rule against vacuity changes 68 responses per route. The unmodified implementation exposes this common fault independently. The [property checks](relation.test.mjs) also compare interpretation and printed code with repeated getters, field membership and injected failures.
* [The ordered oracle](search.mjs) checks all 5,461 sequences of up to six verdicts in four classes and all 36,409 splits. Reversing a sequence changes 3,594 verdicts and selects a different witness in 599 cases where both orders succeed. An earlier success conceals a later error in 1,275 cases and a later blocked request in another 1,275, with possible overlap. All 3,636 failed or blocked executions detect an omitted final charge.

[Judgment.lean](../../proofs/judgment/Judgment.lean) proves the singleton and splitting laws, witness identity and preceding rejections, and the conditions under which a different way of passing the context to a child can be observed. It models deterministic handlers, explicit costs, traces and states. A blocked result models an observed finite prefix without a reply. Empty search rejects. Empty conjunction in the fold accepts. The nonempty guard on actual proof arrays therefore remains. The [audit](audit.mjs) checks 21 axiom-free results and rejects 20 mutations preserving declaration signatures. Neither the model nor the finite tests imply complete proof search, termination of arbitrary handlers or the soundness of inherited leaf checks.

## Whole-program accounting

The evidence module shrinks by 249 nodes, 1,537 bytes and 36 charged sites after erasing the two bodies in the seed language. The added interpreter, relation, printer, candidate search, adapter and new generator cost 1,777 nodes, 10,599 bytes and 148 sites. Remove the previous generator's 160 nodes, 1,007 bytes and five sites. Charge both applications and all 47 emitted control and comparison sites in addition to explicit code. The whitespace schedule contributes 18 line breaks with indentation, embedded in the generator. [The migration](migrate.mjs) verifies identical nonspace text first and then exact text. The separate one-time migration module including direct test injection costs another 498 nodes and 13 sites.

| Authored implementation | Nodes | Control and comparison sites | Bytes |
|---|---:|---:|---:|
| Native | 580,803 | 29,310 | 4,691,475 |
| Seed | 559,163 | 24,782 | 4,655,785 |
| Seed with this relation and finite search | 560,531 | 24,889 | 4,663,840 |

Charging every additional directional choice gives 24,921. The bounded search and adapter alone cost 350 nodes and 22 sites. Even omitting those costs the relation and compiler grow the program. The independent distribution passes the cold bootstrap, 328 checks of 52 targets, comparison of 413 core inputs, 469 complete files and 57 published files, all six clients and the 1,346, 814 and 1,053 public planning thresholds. There is a separate argument for preservation via identical target artifacts. The new interpreter has only differential evidence of equivalent execution. No reduction in solver, runtime, public language or proof obligations was observed.

The right next scale is whole groups of operations with shared input and output rules. These two definitions cannot amortize another dedicated compiler. Compare the net bound after accounting for unchanged arms, host arithmetic and preserved evidence.

## Replay

Use the pinned environment in the [package report](../parity/report.md).

```sh
d=.lion/research/judgment
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
bun "$d/verify.mjs"
dest="$(mktemp -d)/lion"
bun "$d/system.mjs" "$dest"
bun "$d/example.mjs" "$dest"
bun run packages/cli/src/bin.ts -e "$(bun "$d/live.mjs" --example)"
(cd "$dest/source" && bun --no-install generate.mjs "$dest/repeat")
(cd "$dest/repeat" && bun --no-install cold.mjs)
diff -qr --exclude dist "$dest/restored/packages/core" "$dest/repeat/packages/core"
```
