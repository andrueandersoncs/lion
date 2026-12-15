# When can two failed branches change order?

**Priority update under S25.A1.** The implementation-history question below remains a compatibility issue. [What counts as an answer?](answers.md) replaces it on the conceptual research agenda.

**The question depends on who reads the answer.** In this fragment, facts and assumptions can be read from a shared graph. To regenerate today's exact explanation, also keep the order of alternatives at each node. The location of a shared explanation in the printed tree can then be derived. This gives us a way to separate the information in a failed application from the order in which Lion first encounters it.

[Experiment and controls](../../proofs/branches/compare.mjs) · [Family](../../proofs/branches/family.mjs) · [Lean theorem](../../proofs/branches/Branches.lean) · [Results](../../proofs/branches/transcript.jsonl) · [Lion certificate](../../proofs/branches.lion.json)

## The smallest example with two successful prefixes

Suppose `left(u)` and `right(u)` are given. Nothing provides `gate(u)`.

```text
out(x)  ← left(x),  need(x)
out(x)  ← right(x), need(x)
need(x) ← gate(x)
```

Lion tries both routes to explain why `out(u)` is absent. Here are the same two routes aligned by rule after generating explanations in opposite rule orders.

| Route | Left rule first | Right rule first |
|---|---|---|
| Via left | need is missing because gate is missing | need is missing |
| Via right | need is missing | need is missing because gate is missing |

[The traversal](../../../packages/core/src/logic/explain.ts#L581) records each missing call when it first expands it. A repeat has the same `absent` key and no `because` field. A first visit to a goal with no rules has an **empty** `because` array. Reversing the finished list leaves the explanation of gate with its old parent. Starting the search in reverse moves that explanation. This is the case the [previous experiment](agenda.md) did not test.

Both fresh negative proofs passed. Neither survived [live replay](../../../packages/core/src/logic/proof.ts#L585) against the other order. Even after aligning the root rows, [the UI's virtual trees](../../../packages/ui/src/lower-proof.ts#L80) differed. This last check observes the representation passed to rendering, without a browser or a human judgment of relevance.

Two facts make the distinction consequential.

* **Same saved program.** In a [separate example](../../proofs/branches/history.mjs), two edge bindings of **one** rule both need `allowed(u)`, which needs `gate(u)`. Compile 7 or 8 anonymous positions in another session first. The [earlier ordering bug](influence.md#a-replay-bug-uncovered-by-the-test) changes the generated names from `_8, _9` to `_9, _10` and reverses the order of the two bindings. The saved programs, graph ignoring order, facts and assumptions agreed. The subtree containing gate moved. Both fresh proofs passed and both cross-checks failed. This isolates an order effect without modifying the program being explained.
* **Same edit to different programs.** Return to the two rule orders above. Add `gate(u)` to both databases. Both now answer yes. One selects left and one selects right. The shared graph ignoring order cannot predict the selected proof after this edit. This is an observable reason to retain rule priority, distinct from the accidental ordering of anonymous variables.

## Why test this question?

The goal of `OBS.1` is to preserve the distinctions clients can observe. Under [AG.18](../../../guidelines/workflow.md#choosing-a-research-question), I looked for competing accounts under graph serialization, aliases, search order, failed Datalog derivations and negative justifications. The hypothesis for `BRANCH.1` was that moving a first visit changes the placement of evidence while preserving a graph of labelled applications. A change of graph, a missed change of branch or a disagreement with the native summaries in the specified family would refute it.

The [project database](../../../factory/project.json) records five questions. The following table gives the predictions and the observed results. Each cell asks whether the comparison regards the two outputs as equal. The last test changes a written variable name consistently within one rule while preserving the ground evidence.

| What is compared | Swap completed disjoint branches | Regenerate with shared need | Rename a rule variable |
|---|:---:|:---:|:---:|
| Exact tree | No | No | No |
| Multiset of whole root branches | Yes | No | No |
| Graph with a multiset of labelled applications per node | Yes | Yes | No |
| Sets of given facts and assumptions | Yes | Yes | Yes |
| Largest group still tied by one test | 3 | 2 | 3 |

The **joint** test leaves four singleton groups. Each single test is necessary to distinguish a neighbouring pair in the table. This measures discrimination among four proposed comparisons. It assigns no prior probabilities and cannot establish which interface a user wants. The fifth question concerned execution strategy, with a different set of alternatives. The edit tests one constraint on any executor. It gives no ranking of evaluators.

## Which prior results apply?

| Prior work | Assumption carried over and limit |
|---|---|
| [MIT 6.046, lecture 14, white-path theorem](https://courses.csail.mit.edu/6.046/spring03/handouts/lec14.pdf#page=4) | A depth-first visit reaches the vertices accessible through undiscovered vertices. We must still check that Lion follows such a graph. |
| [YAML 1.2.2 §3.2.2.2](https://yaml.org/spec/1.2.2/#3222-anchors-and-aliases) and [JSON-LD 1.1 §7.2](https://www.w3.org/TR/json-ld11-api/#node-map-generation) | A representation can distinguish the identity of a node from the position of its definition. Lion implicitly keys a repeated absence by ground value. Application multiplicities must be kept separately. |
| [Lee, Ludäscher and Glavic, §4.2, Definition 2](https://www.cs.uic.edu/~bglavic/dbgroup/assets/pdfpubls/LL18.pdf#page=7) | Datalog provenance graphs distinguish grounded rule instances and goals that share a tuple. Their finite nonrecursive setting differs from Lion's cycles and its decision to report a successful prefix and first failure. |
| [Pontelli, Son and Elkhatib, Definition 5](https://www.cs.nmsu.edu/~tson/papers/TPLP08R7.pdf#page=11) | A set of blocking literals can explain falsity under an interpretation. Minimal blocking sets answer a different question from Lion's collection of absent leaves. |
| [Lette and Farzan, p. 6](https://www.cs.toronto.edu/~azadeh/resources/papers/cav23.pdf#page=6) | Exchanging independent steps preserves a trace up to those swaps. Independent database reads can still interfere through the set of already explained goals. |

## What moves, exactly?

Hold fixed the graph of calls, the order below each branch and the set of goals already visited. Remove those visited vertices **before** finding paths. Let A and B be the sets reachable from the two branch entries in the remaining graph, including each entry if available.

| Order | Definitions under the first named branch A | Definitions under the second named branch B |
|---|---|---|
| A then B | A | B ∖ A |
| B then A | A ∖ B | B |

Once a path from B enters A, all of its remaining vertices belong to A. A path ending outside A must therefore avoid A entirely. Consequently both orders cover the same union, and **exactly the intersection changes branch**. The [Lean proof](../../proofs/branches/Branches.lean) works for an arbitrary directed relation, including cycles and already visited entries. It assumes expansion equals reachability outside the visited set. It proves the set identities, without verifying the Lion implementation or the meaning of arbitrary proof objects.

### Checking the assumption against Lion

In each program `out(u)` can be derived from `p(u)` or `q(u)`. There are no facts. For each of p, q and r choose any subset of p, q, r and out as one-step dependencies. Each dependency is a separate unary rule. That gives 16³ = 4,096 programs. Compare both orders of the two out rules in fresh sessions, including loops and paths back to out. An independent closure over the input rules predicts the graph, the owner of each definition and the summary sets. The [transcript](../../proofs/branches/transcript.jsonl) stores a digest of all pairs and the small witnesses. Replay regenerates all 8,192 explanations.

**Forecast.** Self-loops and edges back to the already visited root give 2⁶ irrelevant choices for overlap. Of the remaining six edges, p→q and q→p must be absent for disjointness. If neither reaches r, four choices for r's two outgoing edges remain. If only p reaches r, r→q must be absent, leaving two choices. The reverse gives two more. Both reaching r already gives overlap. Thus 8 × 64 = 512 pairs should have disjoint branches and 3,584 should have sharing.

**Observed.** In 3,584 of 4,096 pairs, matching the two root branches by rule still left different trees.

| Number of definitions moving to the other branch | 0 | 1 | 2 | 3 |
|---|---:|---:|---:|---:|
| Program pairs | 512 | 1,344 | 896 | 1,344 |

All 4,096 exact trees changed when the order changed. Zero unordered graphs changed. There were zero errors predicting owners, reconstructing the graph from rules, comparing the two summary sets with Lion or rebuilding either order from the graph. The separate control that allowed paths **through** the already visited root produced 416 false positives. Testing just whether p and q have different names misses all 3,584 cases of overlap. The counts describe this family only.

## What this changes about the primitives

For this fragment one finite table suffices. Key each row by a missing ground call. Store each alternative as the written rule, an ordered list of successful given facts and the key of the first missing child. Preserve duplicate applications. Store a root key. This is ordinary data in the [proposed foundation](foundation.md#changes-to-the-proposed-primitives).

1. **Exact tree.** With ordered alternatives, walk from the root. Mark a key before visiting its children. A repeated key emits a bare reference. Every edge is read once and the number of unexpanded keys decreases on a first visit. This can be expressed with structural recursion on a finite work budget of one plus the number of edges.
2. **Equivalence up to traversal order.** Forget the order of alternatives per key, keeping multiplicity and the order of every successful prefix. For these well-formed trees, equal tables mean that per-node permutations followed by a fresh walk can turn one into the other. In one direction the walk preserves each row's multiset. In the other direction match equal occurrences per row and choose the target row order. The first-visit rule then reproduces the target tree. This is a statement about encodings. Some permutations may be impossible for a particular program.
3. **Summaries.** Collect the given facts on the edges. A key contributes an [assumption](../../../packages/core/src/logic/proof.ts#L1693) if it has no outgoing edges **or** it occurs more than once. Count one occurrence for each incoming edge, plus one for the root if applicable. Every occurrence after the first is bare. Thus the example reports both need and gate, even though need itself has an explanation. Using only graph leaves would lose need.

No extra primitive for sharing or independence is needed here. Retain ordered data for exact replay. Project away order only for consumers shown to tolerate the loss. The [encoder](../../proofs/branches/graph.mjs) accepts a narrow shape of trusted examples with string atoms and given prefixes. It distinguishes the five alterations of evidence and rejects the four malformed or unsupported inputs in the controls. It cannot authenticate proofs. This experiment excludes solver steps, aggregates, open assumptions, derived positive prefixes, arbitrary values and negated dependencies. It establishes no right to change today's public checker.

**Reassessment.** The three comparison questions are resolved for these fixtures. The next uncertainty affecting the representation is whether history can change **which applications are present**, even with an identical saved program. Start with multiple bindings and multiple possible first failures. Check membership, application multiplicity, and order separately. A change of membership would defeat the proposed graph as a function of the snapshot. The two examples above already rule out discarding all priority for an executor that promises today's selected proof.

## Reproduction

Run `bun .lion/proofs/branches/replay.mjs` from the repository root with the built workspace, Bun 1.4.3 and Lean 4.21.0. The [replay](../../proofs/branches/replay.mjs) checks the source revision, regenerates the transcript, compares all 17 recorded forecasts with the observed answers and verifies the grouping of the four comparisons. The [Lion certificate](../../proofs/branches.lion.json) checks the three distinctions given the recorded rows. Changing the claim, omitting a row, merging two results or changing the revision fails the checks. Lean rejects a mutation replacing intersection with union. The initial edit probe evaluated a bare relation call, which constructs an atom. The corrected probe uses `query` to check for a ground answer. No forecast changed.
