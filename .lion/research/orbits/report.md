# When do finite tests check an entire function?

**GF.ORBITS** · [Assessment](../parity/report.md) · [General result](../../proofs/orbits/Orbits.lean) · [The 61 equations](../../proofs/orbits/Equations.lean) · [Replay](verify.mjs)

The order of inputs and constants can determine the answer on every input. A pure comparison program can test order and ties, examine Boolean flags and choose an input or a constant. Two arguments with the same relationship to all the others drive the same choices. Checking agreement between two such programs requires the constants in **both**. This constraint is what makes a complete check possible despite the [unobserved-input example](../executed/report.md).

Take `prefersByKey`, which chooses between tied key values. The existing implementation compares the secondary value with zero. I changed one temporary copy to give a wrong answer on a tie only when that value is −17. Testing all 18 combinations of a direction and two signs drawn from −1, 0 and 1 missed the change. The additional constant in the candidate forces a case with value −17 and key comparison zero. Both directions fail. Reversing the ordinary tie comparison fails four cases even without a new constant. [Both controls](changed.mjs) run actual compiled functions. This is a test of the function contract over safe integers. A caller restricted to signs alone could never supply the new counterexample.

## Reason for the experiment

[Bojanczyk, Klin and Lasota, sections on data symmetries](https://arxiv.org/pdf/1402.0897#page=5) consider order-preserving permutations of the rationals. Integer gaps have finite capacity. We need only the ordering of arguments and literals actually in the two expressions, so the proof requires no global permutation of the integers. [Seshia and Bryant, sections 2–3](https://www.cs.cmu.edu/~bryant/pubdir/lmcs05.pdf#page=3) use small integer models under structural constraints. The narrower comparison fragment here admits a direct count. [Sauerwald, theorem 27.2](https://www.cl.cam.ac.uk/teaching/1415/AdvAlgo/lec1_ann.pdf#page=59) presents the zero-one principle for sorting networks. General conditionals can observe a strict chain of three. Collapsing values to two can erase the chain.

The alternative of larger random samples could find an error. It cannot establish a complete boundary for an arbitrary replacement. We chose to check the admissible operations first, even when this requires declining many functions. The recorded forecast asked for ten or more exports, a previously uncovered module, equality on every admitted pair, failures when dropping a distinction, and an independent application. All eleven forecasts agreed. This is a test of the method under its assumptions.

## One set of questions suffices

Use the [source reader](language.mjs) and [independent TypeScript reader](target.mjs) to recognize closed, typed, pure expressions. Accept safe integer constants, numeric parameters with safe integer inputs excluding negative zero, Booleans, comparisons, Boolean composition, conditional choice and two-argument extrema. No effects, callbacks, arbitrary helpers, general arithmetic, missing arguments or exceptions. Check every branch, including unused arms. Assume the specified, already loaded, valid modules, ordinary lexical scope and unmodified built-ins. The generated target reader checks bindings and restricts the surrounding module where a built-in is used. It does not certify unrelated top-level behavior.

1. Add the constants of either expression to the numeric argument positions. Fix all Boolean arguments. A class records all order and equality comparisons between positions, including the literal positions.
2. A numerical subexpression can only select a position. Induct on the expression. Every Boolean subexpression is determined by the class, and every numerical subexpression selects the same position throughout that class. Two positions that tie continue to tie. Thus equality of the final answers is constant throughout the class. Comparing all representatives is sufficient. A disagreement anywhere disproves equality.
3. [Enumerate](orders.mjs) all realizable classes. Sort the distinct constants. Each open gap needs only its first n available integers for n numerical arguments. A new argument may take a literal, tie one of the occupied positions or insert a rank in any gap with space. Removing the last argument and closing any vacated rank recovers a unique parent.
4. [Count independently](language.mjs) by allocating k occupied ranks among the gaps, respecting capacity. For each k count all words of length n over those ranks and the literals that use each new rank at least once. Either the last letter follows a complete prefix or it supplies the one missing rank. Multiply by the number of Boolean assignments. [The comparison](pairs.mjs) requires distinct valid keys and exact agreement with that count. Duplicated and omitted classes both fail.

[Lean](../../proofs/orbits/Orbits.lean) proves the typed evaluation result, the criterion given complete coverage and the compression of sorted gap offsets. [The audit](audit.mjs) checks 10 axiom-free results and rejects 20 typed substitutions. Separately, [the generator](equations.mjs) renders both decoded expressions as ordinary Lean integer and Boolean expressions, associating variadic connectives to the left. All 61 paired equations follow by definitional equality over unbounded integers and Booleans. A type-preserving change to every right side causes 61 proof failures. Twelve decoded trees differed in connective grouping before that rendering. This second route shows how little search is needed when the expressions already agree after grouping.

The proofs assume faithful decoding. They do not verify either JavaScript parser, the Lean printer, host conversions or source execution. To challenge the connection we ran all representatives through native Lion definitions, actual generated exports and both decoded expressions. The expressions here are individual function contracts. This does not verify all claims about those functions in arbitrary programs.

## Results and limits

| Observation at `377bac0c42ec2cbccbf5e6eecebe6adaeceb6390` | Result |
|---|---:|
| [Independent inventory](../executed/catalog.mjs) of generated exports | 295 |
| Admitted by each reader and by both | 61 in 29 modules |
| Not admitted | 234 |
| Admitted with direct export calls in GF.EXECUTED | 31 |
| Newly exercised by these checks | 30 |
| Representative tuples across the 61 pairs | 6,266 |
| Largest single function, `isValidProductEdgeIndices` | 4,683 |
| Differences on the admitted original pairs | 0 |
| Separate stock allocation problem | 106 classes, 11 errors after removing the refrigerated limit |

Four modules had no direct target credit in the earlier study. They cover bitemporal windows, contract elision, regex checks and resource limits. This still leaves parts of each module outside the fragment. An independent enumeration on 192 small domains tests coverage in discrete gaps. Three variable positions give 13 orderings including ties. Omitting a single ordering can hide a defect confined to that tie. Adding subtraction lets two inputs in the same order class produce different results.

The two readers, evaluator, enumerator, comparison and equation generator, including the stock control, cost 5,659 syntax nodes, 373 control and comparison sites and 26,968 bytes. The general proof is 189 lines and 7,239 bytes, and the generated equations are 309 lines and 19,997 bytes. Prior inventory, replay infrastructure, the host and the original implementation remain. The number of classes can grow rapidly. Definitional equality is cheaper for these 61 pairs once the translation is trusted. The class method also works when two comparison programs have different expressions. The study justifies one class of exhaustive checks. It has yet to replace any general solver or implementation across Lion.

## Reproduce

Use the pinned repository with the built workspace and Lean 4.21.0. Six properties passed at 3,000 trials each.

```sh
d=.lion/research/orbits
bun "$d/pairs.mjs"
bun "$d/changed.mjs"
bun "$d/equations.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
bun "$d/verify.mjs"
```
