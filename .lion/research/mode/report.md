# Ordered obligations for invariants

**GF.MODE, part of [the full parity study](../parity/report.md).** The same rule supplies the search for a counterexample and the test of a supplied certificate. The new [compiler](program/modes.mjs) also derives the projection of the evidence needed for each part. It preserves the public package. The code is longer overall.

## What the author specifies

Each question ranges over an ordered collection. At each occurrence an optional premise requires a conclusion. The result is either the first violation, including the original state labels, or a claim accompanied by the data each check needs.

| Phase | Ordered input | Requirement | Counterexample |
|---|---|---|---|
| Initiation | Initial occurrences | The invariant holds | The first bad initial state |
| Consecution | Transition occurrences | If the invariant holds at the source, it holds at the destination | The first bad edge, in its original direction |
| Safety, if requested | All state indices | The invariant implies the property | The first invariant state failing the property |

The three declarations set the order of search. A violation in the first phase takes priority over one in the second. Edge order selects which transition is reported. The success certificate has its own public field order. Input shape, mask support, nonempty initiation, optional evidence, rejection of malformed data and the original phase-specific loops remain charged. Existing state interning, database reads, mask evaluation, symbolic proofs and bounded search remain shared.

[Mercury's mode compilation](https://www.mercurylang.org/documentation/papers/leuven_nov09_talk.pdf#page=2) lets one predicate produce several procedures according to which arguments are known. [Foundational proof certificates](https://www.lix.polytechnique.fr/~renaud/cade2013.pdf#page=1) illustrate the distinction between supplying evidence and checking it. In Lion, the identity of the earliest counterexample makes arbitrary reordering unsound. The checker must rely on the right set of transitions.

## What is proved

[Invariant.lean](../../proofs/mode/Invariant.lean) proves that the ordered loops select the earliest violating occurrence. For a dense well-typed indexed graph, all projected certificates pass precisely when the initial list is nonempty and no violation is found. A passing initiation supplies the true invariant bit needed by the other phases. No outgoing edge condition is required. The public wrapper handles an empty initial list as vacuous, never as success. From a passing replay, the invariant and any requested safety property hold on all finite paths **of the supplied graph**. The substitution counterexample keeps the initial state and masks fixed but gives a different graph. The proof assumes correctly decoded indices and masks. It does not model JavaScript proxies, sparse arrays, live graph extraction, the separate bounded-step certificate or time limits.

The [migration](migrate.mjs) removes four regions in the existing module. [The compiler and verifier](candidate.mjs) reconstruct all erased code from the remaining context and the three rules. The package check supplies the separate unrestricted preservation argument through exact reconstruction. It retains even behavior outside the dense model. A first omission control matched a separate property lookup in the untouched bounded search algorithm and a phase label in an unrelated path. The corrected control checks the erased condition and projected edge field together with the counterfactual substitutions.

## Checks and cost

[The comparison](oracle.mjs) extracts actual executable code, including the finite proof function. The initial read, transition graph and predicate matcher are supplied by the test. It compares counterexample identity and order, projection, checker and wrapper against an independent calculation. In 2,724 small cases and four ordered three-state examples, there were 2,176 nonempty starts and 545 cases in the preregistered domain with a total transition relation and initial states satisfying the invariant. The original producer emitted 292 successful proofs. Both orientations combined gave 15,272 phase checks.

* Swapping the implication in **one declaration** changed 84 verdicts and the associated checks together. Agreement between a faulty producer and its checker would have hidden the mistake. The independent calculation caught it.
* Substituting an empty edge list can still give a locally valid certificate. Comparing it to the original basis fails. Replaying a projected certificate alone does not validate its origin.
* An empty initial list can leave no violating occurrence. Both the initiation certificate and the wrapper still reject success. These outcomes require a separate existence test.

The source module loses 2,994 bytes, 479 parser nodes and 29 control sites. The compiler including its rules adds 4,375 bytes, 825 nodes and 14 control sites. Total authored cost becomes 4,692,856 bytes and 581,149 nodes, **1,381 bytes and 346 nodes more** than the reference. There are 15,996 syntactic controls, down 15. Literal fragments inside the generator can hide control. They remain in the byte count. The one-time migration additionally costs 1,046 bytes, 149 nodes and one branch. No caller or runtime cost changes. Without a second family reusing that machinery, this cannot establish substantial simplification. Pure search would omit certificate obligations. Copying the predicates into the checker would lose the shared derivation. Retain the independent oracle as protection against the common fault.

## Replay

Use the [parent prerequisites](../parity/report.md#evidence-and-replay) and run the following commands from the root.

```sh
bun .lion/research/mode/verify.mjs
bun x vitest run --config .lion/research/mode/vitest.config.mjs
```
