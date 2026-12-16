# One rule for every conditional program

**GF.LANGUAGES** · [Specification and interpreter](language.mjs) · [Proof on the original trees](../../proofs/languages/Languages.lean) · [All studies](../parity/report.md)

Two questions can use the same stored state if **every allowed program answers them the same way**. Here a program can return an answer or issue a command and continue with a different program for each public reply. A hidden world may change as a result. We can test this equivalence without listing programs of ever greater depth. When the questions differ the procedure constructs a program that shows the difference.

## What the programmer supplies

Specify the possible private states, starting possibilities, which states accept each answer, and a list of transitions for each command. A transition gives the private source, public reply and private successor. In this example a reliable read reveals the hidden bit.

```sh
bun .lion/research/languages/language.mjs '{"states":2,"initial":[0,1],"answers":[[0],[1]],"commands":[[[0,0,0],[1,1,1]]]}' '[0,-1,-2]'
```

A negative integer −1−a returns answer a. A command is an array containing its index and a continuation per public reply. The default alphabet is zero and one. The library accepts explicit finite reply alphabets. Here command 0 returns the corresponding bit on either reply. Both possibility and guarantee hold. Change the second transition to `[1,0,1]`. One reply now leaves the bit uncertain. The same program can succeed but cannot guarantee success.

## What the interpreter derives

A state records a set of possible worlds and a choice of observation. There is a single rule for recognizing a tree. A return must pass the leaf test. A command must be admitted at the current state and every child must pass the test at its successor state. For a public reply take the union of all destinations that can emit it from a possible source. No hidden distinction determines the continuation.

| Observation recognized | Leaf | Command condition before checking children |
|---|---|---|
| Guaranteed success | The answer is acceptable everywhere in the set | Every possible source has at least one outcome |
| No possible success | The answer is unacceptable everywhere in the set | Always admitted |

Negating the second answer gives possibility. Empty successor sets accept any well-formed subtree for either universal question. A command blocked in some possible world fails the first test. It can still succeed in another world. This difference rules out interpreting possibility as guarantee with only the leaf condition reversed.

Begin with legal returns. Mark a command productive when admitted and every child state has a finite accepted tree. Save one witness of least depth. Repeat until no further state gains a witness. Discard the commands that cannot start any accepted tree. Group states by accepted returns, then refine by productive commands and the current group of each child until stable.

To see why this is exact, take any productive command and keep a successful tree for every reply except the one being tested. Substitution in that one branch now tests its child exactly. Equality of the parent languages implies equality of these children. Conversely, matching leaves and matching productive children imply equal answers by induction. A failed match gives a distinguishing tree by the same substitution. A command with an impossible sibling supplies no such test. Comparing its remaining children can therefore introduce spurious differences.

[The proof](../../proofs/languages/Languages.lean) uses the original `Core.Tree`. It gives both interpretations, normalization, the equivalence with bisimulation, witness construction from finite discrepancy evidence and an injection for any faithful encoding of separated states. The equivalence assumes decidable equality of replies, and the constructive alternative uses decisions for the local predicates and splitting. The general proof considers well-founded trees. With finite branching these are finite. The proof runner checks 22 results without axioms and rejects 18 type-preserving changes.

## Why this question

[The previous measurement](../choices/report.md) handled reversible changes and the next output. It did not tell us how to handle many possible successors behind one observation. Minimizing a compiler or optimizing prefix processing could leave this decision untouched. [De Nicola and Hennessy, pp. 84–88](https://www.cmi.ac.in/~madhavan/courses/concurrency2019/literature/denicola-hennessy-tcs84.pdf#page=2) distinguish possible and necessary test outcomes. [Gécseg and Steinby, `3 and theorems 3, 4 and 8](https://cyber.bibl.u-szeged.hu/index.php/actcybern/article/view/3164/3149#page=4) normalize transitions containing a child with empty language before minimizing a deterministic tree recognizer. The normalization is prior art. The application here connects the original two questions to the same recognizer and tests what it can safely replace. We forecast that raw transitions retain too many states, immediate answers too few, and normalized equality matches all finite programs. We required agreement on ordered shortest plans with extra order information.

## Evidence and limits

The [independent algorithm](oracle.mjs) evaluates from leaves upward. Each private world has three possible outcomes for a program, guaranteed success, no success, or a mixture. Retain one witness per complete vector. Combine every ordered pair of reachable vectors under each command to saturation. [The check](induction.mjs) verifies every leaf and all 7,599,802 combinations by computing success and failure sets from the original edges. It also checks the compiled transitions on every such product. Every finite tree has a reachable vector by induction. A missing vector and an altered child fail. The separate path replay checks each witness. None of this identifies the JavaScript parser or runtime with Lean by assumption.

[The census](compare.mjs) covers every subset of 16 transitions on two private states, two commands and two replies for each of two answer contracts. The contracts accept zero alone or give a separate answer for each bit. Each game supplies eight starting questions, one per subset and test.

| Measurement | Result |
|---|---:|
| Games | 131,072 |
| Distinct outcome vectors summed over games | 655,667 |
| Tree witness checks | 5,245,336 |
| Pairs agreed equivalent | 433,367 |
| Pairs separated by a generated program | 3,236,649 |
| Different pairs missed by just the leaves | 615,209 |
| Equivalent pairs separated by raw refinement | 233,973 |
| Disagreements with the independent criterion | 0 |

[Ordered enumeration](ordered.mjs) uses the original occurrences to supply reply order, skip unreachable continuations and preserve spare depth on a shorter branch. All 25,386 shortest trees on 23,177 winning games matched independently generated trees, including order. The unchanged replay counted 70,240 traces. The earlier publication task matched all ten plans and seventy traces. Its outage remained impossible. Additional tests include arbitrary reply order, three replies, a nullary command, a malformed continuation and an input changed after compilation.

[Nine agreements and eight separations](examples.mjs) test the boundary. A blocked command and a command with a mixture of success and failure can have identical guarantees for every finite program and different possibilities. Exchanging reply order or duplicating a path preserves both truth tests but changes traces. Equality is specific to a final question. Changing the question can invalidate a merge. Two different prefixes with the same present result can differ after binding the same continuation. Keeping the original evidence and final goal is necessary where callers observe them.

## What the reduction costs

| [Representation](cost.mjs) | Rows over all games | Dense bits | Sparse bits |
|---|---:|---:|---:|
| Separately minimized tables | 957,327 | 13,075,237 | 9,902,341 |
| Jointly minimized table | 712,962 | 13,372,729 | 10,268,217 |

Both encodings store all root references, leaf bitmaps and a command presence bit. Dense rows reserve both children for every command. Sparse rows store children only when present. Each table has its own fixed-width references. These are model sizes, excluding container metadata, the retained basis and generation workspace. They are not measured process memory. Of 244,365 saved rows, 131,072 are the always-accepting language of empty beliefs and 89,835 are shared empty languages. Sharing both constants on both sides leaves 23,458 additional merges from 736,420 rows, across 19,876 games. The wider references outweigh the savings in both encodings. For checking a supplied program only, the bottom-up oracle can avoid precomputing a table of beliefs entirely.

The calculus uses 1,625 source nodes, 103 control and comparison sites and 6,762 bytes. Ordered enumeration adds 410 nodes, 29 sites and 2,034 bytes. Input validation adds 252 nodes, 21 sites and 991 bytes. Retain the old occurrence replay for detailed evidence. The executable allocates two powersets, requires them to fit a JavaScript array, and can exhaust memory far earlier. Output size can be exponential. The independent Lean development adds 413 lines and 14,723 bytes. The construction answers exactly which states can be shared for this observation. It gives no full-language preservation result or overall simplification. Keep the proof as a criterion and investigate the bottom-up representation before selecting a language implementation.

```sh
bun .lion/research/languages/verify.mjs
LION_RUNS=3000 bun x vitest run --config .lion/research/languages/vitest.config.mjs
```
