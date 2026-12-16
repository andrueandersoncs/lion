# What does it mean to simplify Lion?

**GF.CHOICES** · [The full assessment](../parity/report.md) · [Proof](../../proofs/choices/Choices.lean) · [Reproduce](verify.mjs)

A programmer chooses whether two ways of proving a fact may share a witness. Both return the list `[0]` at first. Add the same fact to both. With a shared witness the list remains `[0]`. With separate witnesses it becomes `[0,0]`. A query for distinct rows still agrees. Removing that policy loses an answer a caller can ask for.

The promise of a simpler language is that **one decision has one definition, with its consequences derived wherever they matter**. If writing a query already specifies which witnesses count, the programmer should not have to repeat the decision for a display, a hypothetical change and an explanation. To count a gain, identify which previously independent specification or justification went away. Give the original implementation equal freedom to use helpers. Charge any additional library, compiler, verifier, solver, program and runtime work.

## Three questions with different answers

1. **How much information is necessary to keep answering?** Fix the edits and observations. If any edit sequence distinguishes two programs, their difference must survive somewhere. Counting distinct answers today can miss such a difference.
2. **How many times must a programmer specify or revisit a decision?** Compare real clients under the same change, including equally factored native clients. Requiring three copies of one decision is repeat work. It does not turn the decision into three independent choices.
3. **What must the implementation do?** Compare the entire system, including generation and execution. A smaller client can require a larger interpreter. A helper can change when a value is computed, so the observations have to include failure and work limits.

[Green, ``2.3–2.4](https://www.cl.cam.ac.uk/~afb21/CognitiveDimensions/papers/GreenAVI2000.pdf#page=3) distinguishes repeated actions from other work needed to restore consistency. [Khaled and Székely, theorem 4.3](https://real.mtak.hu/191951/1/conceptual-distance-and-algebras-of-concepts.pdf#page=9) relate conceptual distance for first-order theories to algebraic generators. Their domain differs from interactive Lion. [Sanyal, proposition 2.7](https://theoryofcomputing.org/articles/v015a011/v015a011.pdf#page=6) relates fixed parity questions to Fourier dimension for a Boolean output. [Cen, Koedinger and Junker, ``4.1–4.3](https://pact.cs.cmu.edu/pubs/Cen%2C%20Koedinger%20%26%20Junker06.pdf#page=4) evaluate skill decompositions against observed performance. The present measurements cannot establish learning time or ease of understanding.

We compared investigation of suspension in the compiler, evidence for aggregation, generating operation definitions and changes to a client. Another internal derivation could leave all of a client's obligations intact. The test of changes can distinguish a task requirement from unnecessary repetition and a benefit already available with native helpers. The prediction in Lion was eleven necessary bits for the main record, thirteen with the additional tests, eight for rows and one for validity, and one edit point for each shared policy even in the native control. The independent rail case was specified after freezing the method.

## The exact information bound

Let x name a configuration. An edit d takes x to x·d. Let f give its public observation. Two starting configurations x and y may share a state exactly when f(x·d) = f(y·d) for every d, including the identity. For a group of edits, this says that left multiplication by y·x⁻¹ preserves f everywhere. The same criterion works after any sequence because edits compose.

[Lean](../../proofs/choices/Choices.lean) proves the criterion, invariance under recoding that preserves the equality of observations, sufficiency of a finite representative table, and a lower bound even on nonlinear representations. If two distinguishable cases map to the same state, running the same separating changes would have to give the same output. Conversely one representative per class suffices. A machine with k fixed bits must have at least as many codes as there are classes. The state includes every source of memory, including accessible input. One cannot count just the cache when the program can reread a database. The proof runner checks 27 results with no axioms and rejects 16 type-preserving substitutions, including changes to the order of noncommuting edits.

[The executable](future.mjs) specializes to binary toggles. Three methods agree throughout.

- Refine each class by current observation and the class after each one-bit change until stable.
- For each mask, test whether toggling it ever changes an answer. Preserve a separating input for every visible mask.
- Assign each distinct output an integer name and take the Walsh transform. A translation flips the sign of exactly those coefficients whose masks intersect the translation in odd parity. The transform is invertible, so it suffices to remember the parity answers for a basis of the nonzero frequencies. Check the actual read table and every single-bit update against the other two calculations. The integer bound prevents loss of exactness.

The first two are independent of the transform. Lean verifies the abstract group and finite representative construction. There is no mechanized proof of the JavaScript transform. Two switches affecting an exclusive-or answer both matter alone, yet flipping both cannot be observed. A conjunction also has two current answers but needs four future states. Counting switches touched, or current answers alone, fails these controls.

## Programs and results

[The workload](../requests/cases.mjs) supplies all 8,192 programs. Nine data flags control two binary relations on two values and a second grant. Four client choices govern shared bindings, the guard, a nested hypothetical and the inactive alternative. [The runner](requests.mjs) preserves arrays, multiplicity and record key order in serialized output. It compares the native record with the independent finite evaluator and requires the staged client to expand to every original program, with distinct occurrences.

| Observation | Answers now | States after arbitrary edits | Fixed bits |
|---|---:|---:|---:|
| Truth | 2 | 256 | 8 |
| Rows | 5 | 256 | 8 |
| Values with repeats | 25 | 512 | 9 |
| Old proof valid in the preview | 2 | 2 | 1 |
| Entire returned record | 132 | 2,048 | 11 |
| Also test the second grant and force the inactive branch | 528 | 8,192 | 13 |
| Program text | 8,192 | 8,192 | 13 |

The full record requires eight data bits and three policy bits. The additional tests require nine and four. These two tests are extra observations of the source family. A client receiving only a returned record cannot force an inactive branch retroactively. Initially a probe returned a bare relation goal, an Atom. Reading its truth in a record corrected the probe. A property preserves this distinction. If a caller switches the binding for the displayed truth and rows but forgets the value list, all 4,096 paired row checks pass and 2,800 records are wrong.

## Same opportunity for every client

Count one syntax node per JSON value and record key. Count compact UTF-8 bytes. The values below are means over all settings including supplied data. An edit is the replacement of a disjoint policy expression. Replacing a whole program is outside this edit grammar.

| Client source | Nodes | Bytes | Binder, guard, inactive replacements per edit |
|---|---:|---:|---|
| Literal native document | 189.5 | 941.25 | 3, 2.5, 1.5 |
| [Native definitions and functions](native.mjs) | 168.5 | 864 | 1, 1, 1 |
| Native program producing the original document | 194.5 | 1,109 | 1, 1, 1 |
| [Ordered source definitions](client.mjs) | 141 | 770 | 1, 1, 1 |

All three factored clients match the records. Computing the guard eagerly changes 4,096 results. Using a function restores them but changes work. For four programs the first successful limits move from 29, 35, 47 and 51 to 26, 35, 53 and 59. Native generation followed by a separate execution preserves the source and final limits while adding 8, 8, 9 and 9 generator steps, plus serialization and parsing. The distinction matters to callers with limits.

[The new source rule](source.mjs) copies previously defined syntax wherever its fresh string occurs as a value. This includes quotation. It needs fresh names, ordered definitions and an extra expansion pass. It is a source construction, with no claim of hygienic runtime binding. The expander costs 137 host syntax nodes, 11 sites and 925 bytes. Its fixture generator costs another 272 nodes, 5 sites and 1,760 bytes. The original host fixture generator already shared the policy in 285 nodes, 5 sites and 1,543 bytes. Native function and staged fixture generators cost 362 and 353 nodes respectively, including the eager control in the former. The native two-pass wrapper adds 36 nodes. Host and client syntax are reported separately. The 8,192 cases are generated alternatives. They are not 8,192 independently maintained client files.

## Six applications and an independent planning problem

[Inputs and adapters](ports.mjs) exercise all 72 combinations below in Lion, the previous observational language and the finite design. Only data change here. All common observations match under the original named-field comparisons with ordered arrays. We retain the complete separate results for analysis, including key order, original refinement certificates and the finite interpreter's witnesses. Their contracts differ.

| Application | Inputs | Common answers now | Common future states | Native future states | Earlier and finite future states |
|---|---:|---:|---:|---:|---:|
| Engineering | 8 | 4 | 4 | 4 | 4 |
| Shipments | 16 | 10 | 16 | 16 | 16 |
| Bisimulation | 8 | 3 | 4 | 4 | 8 |
| Consensus | 8 | 8 | 8 | 8 | 8 |
| Grants | 16 | 8 | 16 | 16 | 16 |
| Museum | 16 | 12 | 16 | 16 | 16 |

The region filter hides a split until the filter changes. In bisimulation, swapping both labels everywhere preserves the relation while changing the reported direction of a distinguishing trace. Claims about the complete outputs cannot be inferred from the common answers.

[The independent task](extra.mjs) asks Lion to connect five rail depots of two gauges with unit-price adapters. Each of the 32 calls gives the correct required installations and a verified plan. An altered cost fails. For **price and validity** the five answers require sixteen future states. Four adjacent disagreements suffice. Flipping a prefix changes one border alone, revealing each disagreement through the price. Switching every gauge preserves all these answers. Returning a full plan with its basis is a different observation.

## Decision and replay

The experiment shows a saving in document size. Both native controls already centralize the decisions. The additional compiler does not remove an independent rule or lower the cost of the original fixture generator. No evidence of substantial whole-language simplification follows from these figures. Future comparisons must name an obligation that still has to be supplied or proved repeatedly after native factoring and show how it follows from one definition in the full implementation.

```sh
bun .lion/research/choices/verify.mjs
LION_RUNS=3000 bun x vitest run --config .lion/research/choices/vitest.config.mjs
bun .lion/research/choices/native.mjs 1/1/10
bun .lion/research/choices/native.mjs 1/1/10 --stage
```
