# Which facts have to change?

**GF.CHANGES and GF.READS.** The [interpreter](solve.mjs) returns every smallest set of input facts whose deletion makes the answer false. It also returns a tree that an independent verifier can use to check minimality. The [compatibility view](view.mjs) keeps the bounded public result separate. Both use the same ordered witness. The deletion problem has a fixed set of editable facts with unit price, and no insertions.

## Run

Run at the repository root in the [pinned environment](../parity/report.md#evidence-and-replay).

```sh
d=.lion/research/changes
bun "$d/solve.mjs" '{"columns":{"p":1},"facts":[["p",1],["p",2],["p",3]],"goal":["or",["and",["p",1],["p",2]],["and",["p",2],["p",3]]]}'
bun "$d/solve.mjs" '{"initial":[true,true],"program":[0,true,[1,false,true]]}'
bun -e 'import {example} from "./.lion/research/changes/bound.mjs"; import {analyze} from "./.lion/research/changes/view.mjs"; const {sensitivity,proposals,verified}=analyze(example(64,65).base);console.log(JSON.stringify({sensitivity,proposals,verified}))'
bun "$d/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
```

The first answer is [[1]]. Both ways of answering depend on the second row. The second program reads a zero-based index and continues with the second expression on presence, the third on absence. It gives [[0]]. Deleting both inputs restores truth. The third command returns the native null minimum alongside the verified pair of facts a and z.

## How a witness becomes a check

[Reiter's diagnosis criterion](https://doi.org/10.1016/0004-3702(87)90062-2) motivates using a surviving proof to rule out whole families of edits. The [correction by Greiner, Smith and Wilkerson](https://webdocs.cs.ualberta.ca/~rgreiner/PAPERS/correct.pdf#page=1) motivates checking branch coverage explicitly. Here each still-true answer supplies a list with a specific obligation. Every successful extension of the deletions so far must touch some fact on this list. The checker recomputes that list at the current node and requires one child per entry in order. An empty list means impossible. A false answer is a successful leaf. An unfinished branch blocks approval. Every successful deletion thus contains a successful leaf, and strict inclusion increases cost on the complete input inventory.

The [positive evaluator](../requests/kernel.mjs) supplies an ordered proof for ground conjunctions and disjunctions. The [view](view.mjs) also handles the tested one-level rules with scalar unary leaves. Declaration order matters for the public summary. The full search can revisit the same set in different orders and use factorial work. Retaining only an unverified winning leaf loses the guarantee of minimality and completeness of ties.

* Across [256 families](oracle.mjs) of supports on three facts, brute force agrees at all minima. Counts by cost 0, 1, 2 and 3 were 1, 37, 74 and 16. The other 128 contain an empty support. All 2,032 partial search budgets failed approval. Seventeen controls include a stale basis and omission of an equal-cost answer.
* The [pair experiment](bound.mjs) has three ordered supports, a alone, a long list including z, and z alone. After deleting a, the long list is returned. Only deleting z next works. The [native search](../../../packages/core/src/logic/proof.ts) tries at most 64 pairs. Renaming one fact moves it from position 64 to 65 and changes the reported minimum from two to null. We checked all 263 second choices across five cases, including explicit deletion, preview and restoration of the proposed pair. The compatibility result matches all five native responses. The complete search also returns the pair in all five, using 7, 129, 131, 131 and 133 visits.
* The [negative control](negative.mjs) challenged the premise itself. A literal double negation preserved the positive fact b. Wrapping the inner b in a one-argument conjunction places a check in the explanation. The syntax still shows b, but the critical list is empty and deletion of b destroys the answer. Conjoining two inputs can hide both dependencies. Eighteen world checks across six controls include a second visible supporting fact.

## Recovering enough evidence from reads

[Why-not provenance](https://cs.iit.edu/~dbgroup/assets/pdfpubls/LS16a.pdf#page=1) makes the relevance of failed rule bodies explicit. [Decision-tree certificates](https://homepages.cwi.nl/~rdewolf/publ/other/tcs.pdf#page=1) suggest recording the inputs used on an actual path. In a deterministic read tree, further deletion preserves the complete path exactly when it preserves each currently positive read. Initial absences and earlier deletions remain absent. Deduplicate the positive reads by first visit. This gives precisely the required conflict for any true result even when truth is nonmonotone. The list can exceed what is necessary for truth. Reading an irrelevant fact before returning true raises the search cost from one visit to two.

[All 256 Boolean functions at eight initial states](tables.mjs) produced the same minimum sets as enumeration. Across two read orders all 32,768 path checks agreed. The search took 9,088 visits in the measured order with maximum 16. There were 369 impossible cases. Changing order changed 512 trees. [Ground rules](decisions.mjs) compile to read trees, with one continuation for each reply. [Actual Lion](ground.mjs) agreed on all 2,048 ground responses and the remaining rows. The six negative controls recovered every minimum, including the missing singleton dependencies. These are observations of this compiler's paths. The test makes no claim about Lion's internal read order.

[Conflict.lean](../../proofs/changes/Conflict.lean) proves coverage and minimum selection assuming the list obligation. [Reads.lean](../../proofs/changes/Reads.lean) discharges it for arbitrary finite deterministic trees under deletion. The 30 axiom checks report no dependencies. All 19 altered definitions fail Lean. The [decoder](../../proofs/changes/Read.lean) uses propositional extensionality in three checked results. Its replay checked 2,318 actual certificates and rejected 5,153 damaged cases, comparing all returned minima. This depends on serialization, decoding, execution and the binding to the intended problem. The JavaScript compiler and production evaluator have no general refinement proof here. Sparse array inputs and a string accepted as a tuple motivated additional shape properties. Seven properties passed at 3,000 runs each.

The implementation adds four files with 3,166 syntax nodes, 134 control sites and 15,602 bytes. Including both shared modules costs 4,441 nodes, 166 sites and 21,010 bytes. Including the earlier Lion adapter as well costs 5,380 nodes, 214 sites and 25,607 bytes. The three Lean files add 940 lines and 36,413 bytes. This is a partial interpreter. It earns no whole-language reduction credit.
