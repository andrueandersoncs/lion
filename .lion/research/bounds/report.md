# One counterexample, five consumers

A negative question has a useful property. To establish that a counterexample is absent, ask whether one is even possible. If the answer is yes, there are still two cases. It could be established or undecided. Asking if it is possible again cannot tell these apart. Asking if it is established always does, provided the reads describe the same evidence.

[GF.BOUNDS](../parity/prior-art.md#gfbounds) brings this fact into the [complete package experiment](../seed/report.md). The [authored definition](questions.mjs) determines which bound to read. It also derives the further read for a failed denial by separating the remaining cases. This removes separate choices of polarity. It adds 929 syntax nodes and 71 control or comparison sites over GF.SEED. The result supplies no evidence that the full language became substantially simpler to use.

## The competing meanings

Consider a single atom p. Derive p from p and also from its denial. On either total assignment one of the two rules establishes p. A fact would do the same. Yet in Lion the fact proves p and the two rules leave p undecided. Neither sign of p, excluded middle nor p implying itself is established by the two rules. Replacing both rules by just the negative rule keeps all four outcomes. Keeping only the positive rule makes the denial true.

[Denecker, Marek and Truszczyński, theorem 5.1 and the following example](https://www.cs.uky.edu/~marek/papers.dir/02.dir/ultKR02.pdf#page=9) distinguish reasoning from a total consequence operator from ordinary well-founded semantics. [Bogaerts and colleagues, definitions 6–7](https://lirias.kuleuven.be/retrieve/ce6fab9f-4d44-47bf-ad71-b1d3e2f19285#page=5) distinguish mixed from eventually single-sign infinite branches. [Libkin and Peterfreund, figure 2](https://www.pure.ed.ac.uk/ws/files/341639713/SQL_Nulls_LIBKIN_DOA03092022_AFV_CC_BY.pdf#page=7) use separate translations for truth and falsity, exchanging them under negation. Here the two reads are a definite answer and the absence of definite refutation. Requiring every Boolean completion to agree would introduce certainty in this example.

A second candidate question was whether to use positive rules to distinguish transition systems. [Geuvers, definition 1](https://cs.ru.nl/H.Geuvers/PUBS/Apartness_Vaandrager.pdf#page=3) gives an inductive characterization of apartness. It needs the transition labels and all matching transitions. A faithful account of callbacks and observations would still be needed for Lion. The incomplete answer immediately distinguishes three proposed meanings on current public programs. Resolve it first and retain package identity as the general preservation argument.

## The construction

Write implication as the denial of a conjunction of the premise and the denial of the conclusion. Write a universal as denial of an existential counterexample. A denial switches the requested bound and exchanges the two continuations. A conjunction asks the second question only on success of the first. For the direct implication evaluator this derives an opposite-bound premise, a success exit when it fails and a same-bound conclusion when needed. The request to a solver can stop at the counterexample boundary. For a total symbolic assignment it reduces to Boolean disjunction of the negated premise and conclusion.

The [migration](migrate.mjs) removes twelve regions. The standalone [specializer](print.mjs) receives three expressions, a request interpreter, and the surrounding code with holes. It has no access to the deleted text. It still supplies static rendering and scheduling rules specific to the existing target. [Brown and Palsberg, definitions 2.1–2.4](https://web.cs.ucla.edu/~palsberg/paper/popl18-full.pdf#page=3) distinguish preservation from the cost of specializing an interpreter. Here the comparison charges the entire added generator plus each application and emitted control.

| Consumer | Derived | Retained |
|---|---|---|
| Query as a value | Bounds, continuation and short circuit on the supplied question | Solver boundary, atom lookup, overlay priority and work charges |
| Rule compilation | Counterexample structure, body slots and double denial | Binding safety, renaming, flattening, syntax and scheduling |
| Explanation | Which child to explain and whether to demand definite support | Display, reading the appropriate model and permitted heads |
| Proof | Which goal to discharge and which input is the premise | Witness policy, vacuity, options, trusted check and authority |
| Symbolic calculation | Boolean implication at each assignment | Term evaluation, refusal and solver behavior |

There is one published implication operation throughout. Reversing the arguments in its definition changed the query evaluator, compiler, prover and symbolic code. The explanation calls the changed compiler and changes behavior without rewriting the explanation file.

## What failed and what it teaches

Give a game one self-loop x to x, an edge y to z, and no edge from z. A position wins if it can move to a position that does not win. Then x is undecided, y wins and z loses. For x, changing the explanation's read from definite to possible makes Lion say the win is a given fact. All tested queries and values remain unchanged. Six proof reports and three explanation trees change.

Direct explanation of a compound head fails in all nine examples. This is a public refusal. Putting the same question in the body of a rule exposes the requested child through the head. When x winning implies y winning the query succeeds, yet the proof is vacuous because the premise has no definite witness. A true premise and an unknown conclusion give an undecided proof. Empty quantification can give a successful query and a vacuous proof. A proof requires more than the truth of the implication.

The first test design missed three wrong bounds. Query preparation had already replaced the changed operations. Add the same expressions on the right of an equality that binds a variable. This reaches the direct runtime handlers. Keep both sets of observations. Below, counts are changed outputs compared with the unchanged package in [fresh processes](controls.mjs). The query column counts pairs of signs. The value column counts individual calls.

| Change | Query pairs / 62 | Values / 124 | Explanation trees / 9 | Proof cases / 32 |
|---|---:|---:|---:|---:|
| Reverse the shared implication | 27 | 38 | 5 | 26 |
| Negate without exchanging bounds | 20 | 20 | 3 | 8 |
| Explain using possible evidence | 0 | 0 | 3 | 6 |
| Keep the premise bound | 0 | 6 | 0 | 0 |
| Reverse the conclusion bound | 0 | 6 | 0 | 0 |
| Keep the quantified counterexample bound | 0 | 12 | 0 | 0 |
| Exchange the proof inputs alone | 0 | 0 | 0 | 19 |

## Proof and cost

[Lean](../../proofs/bounds/Bounds.lean) proves the continuation laws for arbitrary request handlers. Verdicts use stable reads and a supplied complete ordered domain. The [finite rule theorem](../../proofs/balance/Unique.lean) supplies the signed truth and falsity cuts for a complete finite atom inventory. Of the two available reads only the lower one distinguishes a witness from an undecided child after failure of the negative question. All 24 checked results were axiom-free. Sixteen type-preserving changes failed the checks. Independent [execution](cuts.mjs) matched 6,144 public signed queries on 1,024 inputs. There were 528 undecided atom results and 1,584 undecided questions counting the two signs and excluded middle. The [native cases](native.mjs) include five successful proofs, eight counterexamples, six undecided reports and thirteen vacuous ones.

These laws do not verify the JavaScript elaborator or the semantics of every atom and solver. The separate [package substitution proof](../parity/report.md#what-the-package-proof-means) applies to the reconstructed package on identical external inputs at the same logical path. The build matched 413 input files, 469 files after compilation and all 57 publication files. It checked 328 compiler obligations, all 52 generated targets and stable compiler output through three generations. The six comparisons matched. Public planning, verification and replay kept the thresholds 1,346, 814 and 1,053. Identical residual code retains the reference's behavior and defects. The signed finite solver connects to the proof and comparisons. It does not replace the package's entire solver.

| Complete authored implementation | Nodes | Control and comparison sites | Bytes |
|---|---:|---:|---:|
| Reference | 580,803 | 29,310 | 4,691,475 |
| GF.SEED | 559,163 | 24,782 | 4,655,785 |
| GF.BOUNDS | 560,092 | 24,853 | 4,661,421 |

The stricter directional charge adds 32 sites to the last two lines. For GF.BOUNDS the twelve applications and 29 emitted controls are already charged. The one-time migration script is separate at 932 nodes, 16 sites and 4,969 bytes. The new proof has 365 lines and 12,645 bytes. Users supply the same programs, host operations and evidence. The change explains several decisions together but keeps the independent witness and presentation policies. Counting the twelve regions as twelve independent language rules removed would be unjustified. An adequate comparison needs to show which choices a programmer can predict under the other retained rules, including choices that can change only together.

## Replay

With Bun, the repository dependencies, the pinned Git revision and Lean 4.21.0 available, run from the repository root.

```sh
bun .lion/research/bounds/native.mjs
bun .lion/research/bounds/controls.mjs
LION_RUNS=3000 bun x vitest run --config .lion/research/bounds/vitest.config.mjs
bun .lion/research/bounds/verify.mjs
```

To retain the standalone construction, pass a fresh output directory to `bun .lion/research/bounds/system.mjs`. Its source directory contains the new input and compiler. The restored directory contains the generated package.
