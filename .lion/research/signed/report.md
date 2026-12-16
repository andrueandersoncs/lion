# Can a rule explain its answer and specify what would change it?

**GF.SIGNED** · [Interactive comparison](exhibit.html) · [Interpreter](language.mjs) · [Lion JSON reader](ground.mjs) · [Proof](../../proofs/signed/Signed.lean) · [Whole-language comparison](../parity/report.md)

One rule interpretation matches 6144 ground queries and 15360 minimum change requests at the tested inputs. The query reference was the pinned Lion package. The reference for minimum changes was an independent exhaustive solver. Only the former tests the public Lion interface.

## A concrete distinction

Suppose A alone or B alone suffices to grant access. In a world with A alone, toggling A removes access. In a world with B alone, toggling B does the same. No fixed toggle works in both worlds. Turning off both by assignment is a different operation with a different answer. In the executable [comparison](exhibit.html) select one or both possible starting worlds. You can inspect the ordinary Lion queries, their answers and every cheapest change.

A first proof can also hide a relevant alternative. With a direct grant and a backup rule the first proof still names the direct grant. Removing it no longer suffices. Swapping two successful clauses can exchange which fact appears in the first explanation while every truth value and minimum edit stays fixed. In a negative self-loop supported by a fact, deleting that fact removes the positive proof. The result is now undecided. Neither signed query returns a row. A native cut of size one for loss of proof is consistent with no edit making the negative query true.

## Why this test

[Program slicing](https://jstolarek.github.io/files/ricciotti_stolarek_perera_cheney_icfp2017_extended.pdf#page=20) can find a least dependency for a particular trace and partial output. Across executions the sufficient inputs A and B above have an insufficient intersection. [Provenance games](https://arxiv.org/pdf/1309.2655#page=7) represent challenges to rules and to goals. Their nonrecursive query construction leaves the interpretation of recursion open here. [Dual literal provenance](https://arxiv.org/pdf/2412.07986#page=16) suggests retaining shared assignments to facts through an entire question. Neither a commutative polynomial nor a set of witnesses prescribes a first explanation.

[Van Gelder’s alternating construction](https://www.sciencedirect.com/science/article/pii/002200009390024Q) supplies the truth rule. [Bogaerts and colleagues, definitions 6 and 7](https://proceedings.kr.org/2026/19/) distinguish infinite branches under well-founded and stable semantics. The difference matters even with no missing facts. After registering the predictions we chose [Van Gelder, Ross and Schlipf, section 3](https://static.aminer.org/pdf/PDF/000/950/401/the_well_founded_semantics_for_general_logic_programs.pdf#page=6) as the independent scalar definition. This sixth source informed the oracle. It supplied no additional forecast.

## Language and derivation

A finite program declares a number of atoms, editable input positions and ordered clauses. Its public ground front end accepts ordinary Lion JSON with declarations, scalar facts, rules with signed ground premises and a terminal positive, negative or excluded-middle query. It interns the tuples mentioned in the program. Fixed facts become unconditional rules. The compact representation below additionally lets a caller designate the editable inputs and request a change.

```json
{"atoms":3,"inputs":[0,1],"rules":[[2,0],[2,1]]}
```

Each rule lists the head then the required literals. Atom indices start at zero. The negative literal for atom i is −1−i. A world is a bit set on input positions. Input j asserts its atom exactly in worlds with bit j set. Other derivations can still establish that atom. A request supplies a nonempty list of possible starting worlds, an atom and a target sign of 1 or −1. A change toggles a subset of the input positions, identically for every possible start. Return all cheapest masks by number of toggles, in ascending numeric order. An empty answer means impossible in this complete finite search. A list containing zero means no change needed.

1. Associate each atom with two sets of worlds. The lower set starts empty, the upper set full. An atom is true inside the lower set, false outside the upper set, and undecided in between.
2. To determine a new lower set, start again from input facts. Require positive premises in the preceding inner round and negative premises outside the preceding outer upper set. Union satisfied heads to closure. Compute the new upper set the same way using the old lower set for negated premises. Repeat until both sets stop changing.
3. Record first additions by round and clause. For a true atom, report a direct input or the first clause at its earliest positive rank. For an undecided atom, the pointer is to the upper derivation only. For a false atom, retain one failed literal per defining rule. A negative cycle is never allowed to prove itself by its own absence. A complete staged trace and fixed basis supply the context for the pointers.
4. For a proposed change, test each successor world for the requested sign. Search the entire mask space. This is the same universal precondition used for a deterministic interaction, applied to a single public choice. Discarding alternative worlds, interpreting unknown as false, or allowing a different choice per hidden world each changes the contract.

[The Lean file](../../proofs/signed/Signed.lean) proves projection to each world for every round, the signed bounds, stability under rule permutation for truth, early stopping, containment of reduct-stable models, and the least pair closed under immediate consequences and rejection of unfounded sets. Given a complete enumeration of n atoms, n inner updates and 2n outer updates suffice. The proof works pointwise for every world, independent of how many there are. All 35 reported results use no axioms. All 22 altered variants failed. The proof assumes the mathematical operations on sets. Bitmap encoding, JS parsing, first-proof order, minimality of the returned array of changes and native Lion equivalence are separate implementation obligations.

## Actual results and cost

All seven predictions held. [The comparison](trials.mjs) exhausts 256 subsets of the eight signed single-premise clauses on two atoms and four possible assignments of their input facts. The 2,048 atom results include 1,312 positive, 208 negative and 528 undecided values. Positive, negative and excluded-middle questions give 6,144 distinct native programs. Every JSON program matched the standalone evaluator. The [independent oracle](oracle.mjs) prunes unsupported sets in each individual world. All 15 nonempty knowledge sets, two targets and two signs per program give 15,360 change requests. There were 9,392 impossible requests, 3,024 requiring no operation and 512 with tied minima. In 3,872 cases each world separately had a solution but no common one worked.

All 19 changed reports failed replay, including circular support, missing evidence, an extra stage, a relabeled question, a different successful rule, and a missing tied optimum. Twelve properties passed at 3,000 trials each, including a third definition enumerating partial interpretations and unfounded subsets on three atoms. A malformed numeric string originally slipped through the scalar oracle. Explicit integer validation rejects it. The lexical reader also handles fixed fact sets larger than the number of editable positions.

The interpreter uses 1,263 syntax nodes, 47 control sites and 5,911 bytes. The JSON front end adds 788 nodes, 40 sites and 4,792 bytes. The independent scalar solver takes 697 nodes but supplies no trace or public parser. The proof adds 657 lines and 24,648 bytes. The core reuses one closure semantics for all signed questions and edits. Clause order, exact evidence, identity of editable inputs, choice of edits, common-witness requirement and cost order remain explicit. Searches and verification use the same algorithm, so a shared implementation error can evade replay. The released package performs none of this experimental work.

The [scale check](measure.mjs) uses a disjunction of k inputs, starting with none and asking for a positive answer. At k = 4, 8 and 12 the full evidence takes 302, 3,278 and 72,151 bytes. At k = 12 the compact program takes just 145 bytes. One local Bun 1.4.3 arm64 run, median of seven after one warmup, took 0.387 ms to produce the result, 0.410 ms to replay it, 0.257 ms to search using already computed columns and 11.007 ms for the scalar edit oracle. Timings are observations under concurrent load. The comparison includes trace production only on the new side. Up to 32 editable positions can be addressed. The exponential representation can exhaust memory much earlier. Missing resources do not justify an empty answer.

**Decision.** Keep the shared truth interpretation for the next experiment. Full traces help explain a result. A checker already recomputing the answer does not need the trace to find it. Test a local certificate on [conditional decisions](../strategy/report.md) and compare its size and checking cost. Variables, arbitrary callbacks, the general evaluator, native evidence formats and every other unchecked contract remain outside this judgment. This experiment supplies no whole-language simplification credit.

## Replay

Use Bun from the repository root with Lean 4.21.0 on PATH.

```sh
d=.lion/research/signed
bun "$d/ground.mjs" '["begin",["relation","r",["i"]],["rule",["r",1],["not",["r",0]]],["query",["r",1]]]'
p='{"atoms":3,"inputs":[0,1],"rules":[[2,0],[2,1]]}'
q='{"worlds":[1,2],"atom":2,"sign":-1}'
result=$(bun "$d/language.mjs" "$p" "$q")
bun "$d/language.mjs" "$p" "$q" "$result"
bun "$d/verify.mjs"
bun "$d/measure.mjs"
bun "$d/exhibit.mjs" --browser
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
```
