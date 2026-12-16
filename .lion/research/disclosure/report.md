# How many choices does one rule settle?

**GF.DISCLOSURE** · It takes five public calls to distinguish Lion from 511 specific changes in how it handles implication and evidence. Even all 381 calls cannot distinguish every pair of altered implementations. The five calls are a shortest test of this target within the experiment. They do not measure how many rules it takes to learn Lion.

[Alternatives](worlds.mjs) · [Independent examples](held.mjs) · [Optimizer](identify.mjs) · [Theorem](../../proofs/disclosure/Teach.lean) · [Inventory](inventory.mjs)

## A real difference the first 374 calls missed

Consider integer x. Ask for a counterexample to “if x is positive, x is nonnegative.” Lion returns no rows. Reverse implication inside the symbolic evaluator and it returns just zero. The original 374 calls had missed this change. The seven additional calls were chosen before measuring the joint alternatives. They include a team whose missing clearance becomes established by a hypothetical grant.

A failure in the other direction is equally instructive. A wrong choice of evidence gives the same verdict as Lion in every initial proof case, including failure to prove a negative claim about a self-loop. Lion explains that case as undecided. The rival gives a fact which was never supplied. Never discard the reason just because the verdict is correct.

## What the unit measures

Keep the surrounding interpreter fixed. For this experiment the four places that use the direction of an implication are rule compilation, direct evaluation, proof witness selection and symbolic translation. The other five choices are which truth bound to inspect at the premise, the conclusion, a negation, a quantified counterexample and a missing explanation. Flip each choice independently and try all combinations. Compare each resulting source file with the same intervention applied at the corresponding generated location in [GF.BOUNDS](../bounds/report.md). Every pair matched, including the unchanged reference. A fresh process evaluated each implementation. Each call starts with a fresh database. Preserve errors, ordering, proof content and separate validation calls. One reply here is the actual JSON response captured by the harness.

Measure two different things.

* A **source choice** fixes one of the nine bits to its reference value. Drop it if all allowed remaining variants give the same required observations. For every disagreeing variant, at least one changed bit must be fixed. [Enumeration](measure.mjs) checks every subset against all compatible worlds and against the clauses for disagreeing variants.
* A **public call** supplies one observed reply. Find the fewest that identify the target output vector among the given rivals. If one implementation fails more than one call, it need only be rejected once. This problem measures the distinguishing power of examples. It cannot assume that programmers already know which replies to expect.

[Baader and Peñaloza, definition 3 and lemma 1](https://iccl.inf.tu-dresden.de/w/images/a/a6/BaaderPenaloza-LTCS-07-01.pdf#page=7) use a monotone formula to describe sufficient axioms. Here fixing further choices only removes rival implementations. Adding a fact to an ordinary Lion program can invalidate a previous answer. [Gao and colleagues, definition 1](https://jmlr.org/papers/volume18/16-460/16-460.pdf#page=3) make the rival class explicit. [Lu and Krishnamurthi, section 5](https://cs.brown.edu/people/sk/Publications/Papers/Published/lk-smol-tutor/paper.pdf#page=6) distinguish observed answers from underlying learner explanations. These are implementations and tests. There is no evidence here from human learners.

### Same law, same comparison

| Replies used | Distinct behaviors | Versions matching Lion | Source choices needed | Minimum public calls |
|---|---:|---:|---:|---:|
| Ordinary queries outside value binding | 4 | 128 | 2 | 1 |
| Queries including value binding | 64 | 8 | 6 | 4 |
| Proof verdicts alone | 8 | 64 | 3 | 2 |
| Full proof responses | 15 | 32 | 4 | 1 |
| Original 374 calls together | 240 | 2 | 8 | 4 |
| Seven independent calls alone | 10 | 32 | 4 | 2 |
| All 381 calls | 480 | 1 | 9 | 5 |
| All calls, directions required to agree | 64 | 1 | 6 | 3 |

All but the last row use 512 implementations. The last row restricts them to 64 by requiring a single direction at the four uses. That is one agreement condition with three equalities. An implementation with one definition can enforce it. The same assumption is available in a mathematical account of the existing language. Both versions need nine choices if the same faults are permitted, and six with the same restriction. These are counts in the selected vocabulary. Treating the difference of three as fewer rules that a programmer must learn would give credit simply for narrowing the alternatives. The compiler in GF.BOUNDS actually implements shared direction. It costs 929 additional syntax nodes and 71 sites over GF.SEED. Spelling compression could change those costs without settling a single further case.

### How a plan identifies an answer

For each probe require a deterministic reply from the same unchanged world. All accepted worlds give the target's replies. Then the calls on the target branch of any successful strategy must distinguish it from every wrong implementation. Otherwise some wrong implementation follows exactly the same branch and gets accepted. Conversely a list that distinguishes the target works as a strategy. Reject immediately on the first difference. Accept when the list ends. The worst-case costs agree.

[Lean](../../proofs/disclosure/Teach.lean) proves both directions for arbitrary live worlds and comparable replies, including bounds for the actual paths and for every syntactic branch. It connects the result to the compiled rule layers when a valid table is supplied. All 16 results passed without axioms. Sixteen type-preserving faults were rejected. The proof includes a counterexample to dropping agreement within the accepted class. A probe distinguishing one reference from its rival need not decide membership in a class containing two different positive reply vectors.

[Golovin, Krause and Ray, section 2](https://www.cs.cmu.edu/~dgolovin/papers/nips10.pdf#page=2) formulate the more general class identification problem. Here the objective is worst-case cost under unit charges. [Douek-Pinkovich, Raviv and Ben-Gal, section 1](https://www.eng.tau.ac.il/~talraviv/Publications/GTCP_Sep2019.pdf#page=1) consider identifying all alternatives. Requiring a distinction for every pair changes the observation contract.

For these data the [same signed rule engine](../replies/report.md) used for planning yields a depth-five strategy. The binary test asks whether each public reply matches its expected value. It keeps 11 undominated mismatch sets and six hard rivals, plus the reference. The price certificate covers 65 reachable sets of possibilities. [Independent search](identify.mjs) tries every test of the first remaining rival on the original matrix and visits 787 subsets including the empty case. It also needs five. Removing dominated calls preserves this objective but can lose tied strategies. The two methods actually choose different shortest lists. The checks compare against all original implementations.

## Five concrete checks

In the first four calls x can only move to itself, and y can move to z, which has no moves. A position wins if it can reach one that does not win. Winning at x is undecided. Winning at z is refuted. The first four rows concern the same predicate. Each changed implementation below passes the other four tests.

| Call | Original response | A change exposed only here in this list |
|---|---|---|
| Prove that every position equal to x does not win | Undecided | Exchanging witness roles reports vacuity. |
| Bind that same quantified statement to a value | False | Seeking only established counterexamples returns true. |
| Bind “winning at x implies winning at x” | False | Reading a possible conclusion returns true. |
| Bind “winning at x implies winning at z” | False | Reversing direct implication returns true. |
| Find an integer counterexample to positive implying nonnegative | No rows | Reversing symbolic implication returns zero. |

Five calls divide the variants into only 80 classes. There are 480 classes on all calls. Thirty-two pairs remain indistinguishable on this finite workload. Each pair differs in the explanation read, which changes 13 replies when altered alone in the reference. The other choices can conceal its effect. Reversing compilation and changing negation together is one such context. Identify a reference and distinguish all mutually different implementations as separate objectives.

## Scope and replay

There are 195,072 public responses across 512 processes, with 352 distinct input programs including their options among the 381 calls. The independent inventory reconciles 1,668 historical identities in 24 areas and checks 254 paths. The exercise concerns three question forms, four consumers, twelve supporting entries, five additional holdout entries, an entry point and an evidence entry. There are 1,602 outside this narrow comparison and 40 aggregate sections. The inventory distinguishes name occurrence from executed behavior. The interaction grid retains 2,372 equal cells, 182 skipped and two refused. No complete capability proof follows from the interventions. The pinned whole-package substitution argument applies to the unchanged reconstructed package separately.

Compare costs only with a fixed observation contract and the same permitted alternatives. Next remove independent implementation choices using the value and evidence semantics themselves. Preserve all other proofs, effects, error behavior, work limits and caller obligations. Require evidence that new choices have not been introduced elsewhere.

From the repository root with Bun and Lean 4.21.0 on PATH

```sh
bun .lion/research/disclosure/inventory.mjs --rows
bun .lion/research/disclosure/measure.mjs
LION_RUNS=3000 bun x vitest run --config .lion/research/disclosure/vitest.config.mjs
bun .lion/research/disclosure/verify.mjs
```
