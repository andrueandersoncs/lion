# What does a program have to say about each reply?

**GF.MATCH** · The first complete program derives 2003 of 3905 group policies. It preserves the package. A revision derives 3060 but moving a condition into a binding can change the effects.

The [new program](language.mjs) preserves all programs at the fixed host boundary. It asks less of an author who knows exactly which implicit choices will be made. It gives an author more situations in which a local edit can silently change behavior. The policy count by itself does not establish a substantially simpler Lion.

## One observation operation

[Views](https://www.cs.tufts.edu/~nr/cs257/archive/phil-wadler/views.pdf#page=1) separate exposed alternatives from the representation of the data. [Lower Your Guards](https://simon.peytonjones.org/assets/pdfs/lower-your-guards.pdf#page=1) describes coverage checking through a small language of ordered tests. Lion also has observable requests, including effects in the comparison itself.

A term is a request for one operand by ordinal, an ordered two-operand relation, or a nonempty sequence with at least two terms. A relation asks for the left then the right answer, then asks the host about their relation. A sequence returns the first answer passing its stopping test or the final answer. The three views stop on falsity, truth or presence. No conversion of a returned payload to a Boolean is implied. A failed or suspended interaction need not produce an answer. The eight possible relations have the host semantics of strict equality, strict disequality, four ordered comparisons, property membership and instance membership. A proxy can observe membership. Retain all eleven definitions.

The [interpreter and expression compiler](execute.mjs) accept nested JSON terms with that grammar. Source authors also have an implicit operator. In an authored module `==` denotes an unspecified observation. The [elaborator](language.mjs) erases the operator labels for parsing, identifies likely comparisons from the surrounding expressions, then uses those tests and earlier choices to infer ordered replies. An explicit operation takes precedence. This notation must be elaborated before execution. The installed package and all user programs retain their usual language.

## Predictions and repairs

We had already estimated 1,977 additional selections in the specifications before recording the threshold of 1,900. This is a replication check. The [independent census](census.mjs) adds a missed array search fallback. It counts 1,978 such choices and 1,554 relations in 488 function and 42 constant bodies. Of 358 object reads with a fallback, 326 lower to an eager helper call. A choice of result does not always imply a choice of evaluation order. The 328 theorem bodies add a further 2,759 control and predicate sites. Counting a theorem body does not establish its truth.

The first separator conflicted with bitwise OR in iejoin.ts and encoding.ts. The [first complete version](initial.mjs) reserves double equals, absent from the original executable expressions. This is the version scored against the hypothesis. It recovered only 2,003 of 3,905 group policies. The forecast of over 3,000 failed. The explicit policy saving of 22.83% also missed a quarter. Total syntax grew.

On examining errors we found that a completed relation could also be consumed as the start of a second test, and the next operation in a sequence was being guessed independently. The revision uses completed relations as evidence and carries an earlier sequencing choice forward. It was tuned after seeing the results. Both versions were then rebuilt from isolated source distributions. The revision derives 3,060 whole group policies and 5,267 comparisons. The first attempt, correction, and expanded denominator are separate from the original forecast.

| Whole implementation | Current Lion | First complete | Revised |
|---|---:|---:|---:|
| Control sites, homogeneous groups counted once | 16,897 | 14,960 | 13,924 |
| Explicit control and comparison policies | 29,310 | 22,620 | 21,144 |
| Additionally charge one choice per inferred use | 29,310 | 29,437 | 29,471 |
| Explicit policies including theorem bodies | 32,069 | 25,379 | 23,903 |
| Explicit policies including other detected tests and defaults | 32,521 | 25,843 | 24,368 |
| Authored syntax nodes | 580,803 | 582,456 | 582,827 |
| Authored input bytes | 4,691,475 | 4,694,335 | 4,696,627 |

[Accounting](score.mjs) includes the runtime, libraries, solver, specifications, extractor, adapter, compiler and direct interpreter. The main row counts every explicit application of a primitive comparison, prefix negation and control site, with one charge for a homogeneous group. It adds eleven definitions on top of the new implementation's own code. A partially inferred group with a remaining explicit choice costs at least one. The applications row restores one charge for each fully inferred group or comparison. The other-tests row adds detected default initializers, compound assignments, selected calls and Lion predicates. These counts are sensitive to syntax, including method names. The two sensitivity rows for theorem bodies and other tests are separate. Runtime operations and user syntax remain unchanged. No saving is assigned to proof checking, host access, runtime cost or action safety.

The revision saves 27.86% of explicit decisions on this measure. It eliminates no operand or place where a match is needed. The [executable counterexample](move.mjs) asks a() which returns true and b() which performs an observable action and returns false. Inside an if, the implicit expression becomes a conjunction and runs both. Putting the same expression in a variable produces a nullish fallback. It skips b() and the answer changes to true. Spelling the original operation explicitly restores both effects and result. The programmer now needs to understand when that is necessary. This failure is in the proposed authoring language. All migrated code still round trips.

## Evidence and scope

[Match.lean](../../proofs/match/Match.lean) proves equality of requests at every continuation and preservation of histories and final outcomes under a common stateful handler. Fourteen results require no axioms. Thirteen single changes fail. This proof costs 330 lines and 11,671 bytes. The model assumes stable truth and presence tests. It begins after term validation. It does not certify parsing, the host, the policy guesses, or substitution of a new callback stack.

The [source comparison](link.mjs) accounts for all 14,289 operator sites in 199 handwritten modules. It compares 8,665 maximal terms against the original source slices with opaque operands replaced by reads. Thirteen vectors each give 112,645 reference executions, including 16,094 callback throws and 5,008 built-in errors. There are 225,290 matches across direct execution and specialization. Host errors freshly allocated by the runtime are compared by name. Callback failures and returned objects retain identity. These are finite probes.

The separate [fixed-context package proof](../parity/report.md#what-the-package-proof-means) compares every input and every published file. Both programs restore all 497 compiler and package inputs and agree on the 469-file build including 57 published files. Equivalent packages can share errors, including the [observed acceptance of changed proof labels](../authority/report.md). Installed byte identity is the argument for unrestricted surrounding clients. A new interpreter for just the ordered terms cannot supply that argument.

## Replay

Use the [pinned environment](../parity/report.md#evidence-and-replay) at the root.

```sh
d=.lion/research/match
scratch=$(mktemp -d)
bun "$d/score.mjs" emit "$scratch/lion"
bun run --cwd "$scratch/lion/source" ./generate.mjs "$scratch/again"
diff -qr --exclude dist "$scratch/again/packages/core" "$scratch/lion/restored/packages/core"
bun "$scratch/lion/restored/eval.mjs" '["number/add",2,3]'
bun "$d/score.mjs" --initial
bun "$d/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
```
