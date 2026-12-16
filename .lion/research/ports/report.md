# What does the rest of a program have to do?

**GF.PORTS** · [Executable](ports.mjs) · [Proof](../../proofs/ports/Ports.lean) · [Previous question](../languages/report.md)

A sensor can read a bit only once. A prefix reads it, returns a label and leaves the caller to announce the value. If both readings produce the same label, the caller cannot guarantee a correct announcement. Each individual reading has a valid continuation. The requirement of one continuation for both is impossible. Give different labels to the two readings and the same calculation now supplies a correct program.

## Interface and substitution

Fix the final question, commands and visible replies. A prefix can call commands and return a public result. A caller supplies one program per distinct result. For each starting belief ask separately whether the completed program must succeed or can never succeed.

1. A blocked path defeats the guarantee. It has no success to contribute to possibility.
2. For each result collect **all** private worlds where the prefix can return that result. The remaining program must pass the same test on that whole collection. A result that cannot occur imposes no restriction.
3. If even one required program does not exist, no caller can pass. Otherwise retain a tuple of the [language classes](../languages/report.md), one per result. Each class represents every legal continuation that passes this condition.

A nonempty product identifies its factors. Take a successful caller, replace just one of its components and test again. This reads precisely that component's requirement. Equal products must therefore have equal factors. When two products differ, the [interpreter](ports.mjs) supplies a caller accepted by only one. When both products are empty, different unreachable requirements are irrelevant. This criterion covers every public caller at this final question.

To compose, feed each requirement to the program supplied for that result. Intersect all requirements for each later result. Intersection within one observation mode is union of beliefs before normalization. Testing the inputs separately for nonemptiness would miss an empty intersection. Test the intersection too. A command itself is such a prefix, with a result for each public reply. The same composition routine interprets the whole tree.

[Ésik and Weil, pp. 4–5](https://www.labri.fr/perso/weil/publications/53.pdf#page=4) consider substitution at ordered variables occurring once. [Bojańczyk and Klin, section 3 and theorem 3.5](https://arxiv.org/pdf/1804.06667#page=4) describe repeated ports and automaton run profiles, including infinite branches. Here the trees are well founded, the test is deterministic on beliefs and a repeated result must receive one public continuation. The question left open by the preceding experiment was how to replace a program when its caller is still unknown. Optimizing reference widths would address storage alone.

[Lean](../../proofs/ports/Ports.lean) proves the criterion on the original trees, construction of a separating caller, the composition conditions, stability under further binding and controls. The audit checks 21 results without axioms and rejects 17 type-preserving substitutions. Comparing labels uses decidable equality. Converting positive availability to absence of a blocked path uses a decision on availability. Assembling independent witnesses uses a finite enumeration of results. The mathematical proof does not verify JavaScript execution.

## Test and result

The [independent evaluator](oracle.mjs) closes the two return labels under both binary commands, retaining all possible final world and return pairs plus a blocked flag per starting world. It visits 3,777,678,520 ordered products. From discovery witnesses the [comparison](compare.mjs) builds an interface for each distinct effect. It tests every pair of reachable closed program response vectors for the two continuations. The previous induction checks that the vector list is closed. We do not construct a new interface for each of the billions of equivalent derivations of the same effect. The composition argument and separate properties cover that substitution.

| Summed over 131,072 games | Count |
|---|---:|
| Distinct raw effects | 9,148,992 |
| Distinct interfaces | 4,602,901 |
| Games admitting a merge | 105,240 |
| Complete continuation pairs checked against effects | 379,131,989 |
| Mismatches | 0 |
| Nonempty rows given a witness | 1,665,018 |
| Distinct pairs of rows distinguished by a caller | 14,893,624 |

On the 65,536 games with two final answers, observing a direct return gives 402,456 distinctions compared with 2,499,934 for all callers. It loses distinctions in 47,633 games. These rows pertain to a fixed question. [Examples](examples.mjs) show a merge that fails under a different question and a merge that loses reply order and multiplicity. An initial control incorrectly assumed that losing the reading made deliberate failure impossible. Attempting a second read blocks in both worlds and therefore has no possible success. An invalid tree supplied on an unreachable branch originally received a Boolean verdict. The caller check now validates all supplied programs before evaluating a live row. Six properties passed at 3,000 runs each.

## Does this make implementation simpler?

Store one prefix per game with the tables already available. Belief unions mean singleton starts suffice. The raw effect takes 10 bits per game, totaling 1,310,720. A direct table for each pair of closed vectors at four signed singleton starts takes 15,199,604. For each sign with m live classes, two references or the empty row take ceil(log₂(1+m²)) bits per start. This costs 2,026,826 bits in total. It is smaller in 3,681 games and larger in 127,391. An index into a complete dictionary of distinct interfaces needs only 546,579 bits in aggregate before paying for the dictionaries. These are modeled payload sizes. Retaining the basis, recognition table, histories, construction time and runtime memory also costs something. The added implementation costs 1,058 syntax nodes, 78 control and comparison sites and 4,989 bytes, on top of the recognizer and validation. No runtime saving or full implementation reduction follows.

The result determines exactly what a continuation needs at the stated boundary. For a displayed answer, the next question is whether the caller selects one witness or all occurrences of a value. Test that choice in the actual language against explanation and verified edits.

```sh
bun .lion/research/ports/verify.mjs
LION_RUNS=3000 bun x vitest run --config .lion/research/ports/vitest.config.mjs
bun .lion/research/ports/ports.mjs '{"states":2,"initial":[0,1],"answers":[[0],[1]],"commands":[[[0,0,0],[1,1,1]]]}' 2 '[0,-1,-2]' 3 -1
```

The last command compares a repeatable read with returning the first label, at the guarantee on both states. The number of ports is two. The single-use example is in `examples.mjs`. The CLI expects a valid starting question number. The implementation requires at least one well formed complete tree.
