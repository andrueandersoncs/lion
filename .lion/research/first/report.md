# Which symbolic case runs first?

**GF.FIRST** · One ordered search generates four symbolic loops and preserves all 469 files. The whole implementation grows by 164 syntax nodes. This is a local reduction in duplicated scheduling. It increases the total cost of the implementation.

## Decision and alternatives

[GF.DUAL](../dual/report.md) showed that one rule could determine individual choices while leaving every caller implementation in place. The next test erases complete loops. I considered the separate observed and ordinary join dispatchers, a shared traversal of listed solutions and certificates, and the four symbolic first-match operations. The first two involve different join engines or leaf effects. These four loops have the same mathematical obligation despite different observation policies.

[Lower Your Guards](https://www.microsoft.com/en-us/research/wp-content/uploads/2020/03/lower-your-guards-icfp20.pdf#page=8) tracks what earlier clauses have left uncovered. [Carette, Kiselyov and Shan](https://www.cas.mcmaster.ca/~carette/publications/APLAS.pdf#page=1) interpret one term in several ways, including evaluation and compilation. [Rompf](https://www.cs.purdue.edu/homes/rompf/papers/rompf-wf16.pdf#page=1) distinguishes decisions made while constructing a program from operations delayed until it runs. The staging model here uses JavaScript with trusted typed fragments. It lacks the original static guarantees.

## Rule

Start with the worlds satisfying the initial condition. On each occurrence i, request its predicate. Report a hit only among remaining worlds where that predicate holds. Only then keep those remaining worlds where it fails. The final remainder identifies worlds where no item matched. The item index matters even for repeated inputs.

The [direct and staged interpretations](first.mjs) share this update. Each [plan](plans.json) supplies the enumeration, question, witness projection and two policy flags. The caller keeps its initial condition, fallback and refusal. The [generator](generate.mjs) checks that all four named searches occur exactly once. These trusted plans contain TypeScript expressions, and are included in the accounting. They are implementation inputs with lexical dependencies and require a new check after any edit.

* [First.lean](../../proofs/first/First.lean) proves the visible answer, priority, coverage and the condition for a sound early stop in the model for any finite list. Pruning must preserve truth on the ambient worlds. Retention and continuation must preserve every reachable answer. The proof allows incomplete detection of unreachability. It does not establish these preconditions for the actual solver. Fifteen axiom-free results passed and 17 altered statements failed.
* [Finite replay](partition.mjs) compares 65,536 configurations of three worlds, three predicates, an initial condition, an ambient condition and two pruning policies against independent search at each world. The interpreter made 111,880 predicate requests. One mutation to the common negative branch changed exactly four output lines and affected all four consumers. The [check](control.mjs) also rejects missing plans.
* [Live comparison](live.mjs) agrees with installed Lion on 21 calls. Skipping prior exclusions wrongly admitted a later witness at all four sites. The checks instrument an in-memory copy of the source. The complete generated source is separately verified against the original.

## Why pruning is part of the observable contract

For integer x, the cases x ≥ 0 and 1 − x ≥ 0 overlap and cover all integers. Supply a failing third predicate. Pruning the remainder after each test avoids the third call in array/find. The same change to cond and match suppresses an observable error. Removing pruning from array/find adds that error. The indexOf control returned the same result after removing exclusion but examined three alternatives in place of one. Thus equal selected values alone would not justify the same implementation.

## Cost and decision

The [measurement](system.mjs) removes four loops containing 486 syntax nodes and 33 control or comparison sites. The remaining handler and enumeration fragments have five such sites excluding the shared loop operator. Four applications and eight flags add twelve. The most favorable accounting charges the largest shared control skeleton once at eleven sites, giving 28. Charging the four specialized skeletons separately gives 45. The generator and interpreter add 16 further sites. Even the lower figure yields 29,321 against 29,310 for the whole implementation. The upper figure gives 29,338.

The raw size grows from 580,803 to 580,967 nodes and from 4,691,475 to 4,693,884 bytes. The node count treats embedded strings as literals. Parsing all four emitted control skeletons and all plan fragments separately adds another 518 nodes including wrappers. The Lean proof adds 225 lines and 8,256 bytes. No runtime or public language savings follow. Search schedules, diagnostic strings, host and solver operations, program sizes and proof obligations remain in the generated code. All 497 inputs, 469 build files and 57 published files agree under the [fixed-context proof](../parity/report.md#what-the-package-proof-means). The six comparison tasks agree.

Retain the partition law and explicit observation policies. Replacing a small traversal with its own generator costs more than the sharing saves. Larger consumers should be tested for whether a common interpretation can remove their duplicated logic while preserving the order of effects.

```sh
d=.lion/research/first
bun "$d/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
scratch=$(mktemp -d)
bun "$d/system.mjs" emit "$scratch/lion"
bun run --cwd "$scratch/lion/source" ./generate.mjs "$scratch/again"
diff -qr --exclude dist "$scratch/again/packages/core" "$scratch/lion/restored/packages/core"
bun "$scratch/lion/restored/eval.mjs" '["array/indexOf", ["array/make", 7, 7], 7]'
```
