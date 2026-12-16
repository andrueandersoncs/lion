# What an empty answer determines

**GF.DUAL** · One Boolean rule restores 23 source choices in four modules. The compiler adds 58 control and comparison operations. The full fixed-context package proof succeeds. Implementation cost increases.

## Design

Ask whether some item satisfies a test. With no items, the answer is false. Ask whether every item satisfies it and the empty answer is true. Call this answer u. Require that combining with u on either side leaves the other answer unchanged, and that repeating a Boolean leaves it unchanged. For unequal inputs one is u. For equal inputs use repetition. Consequently the only possible combination returns the right input if the left equals u and returns the left input otherwise.

[Hutton](https://www.cambridge.org/core/services/aop-cambridge-core/content/view/CDBAA53C7120E23CBBBE206FD47FDBAA/S0956796899003500a.pdf#page=1) shows how recursion equations determine a fold. [Escardó and Oliva](https://martinescardo.github.io/papers/selection-escardo-oliva.pdf#page=2) relate selecting a move to the quantified outcome it realizes. Our first decisive occurrence gives a witness only if there is one. [Mokhov and colleagues](https://icfp19.sigplan.org/details/icfp-2019-papers/27/Selective-Applicative-Functors) distinguish statically available effects from dynamic selection. Lion needs a separate inspection policy.

The [interpreter](law.mjs) accepts a unit, a flag requiring full inspection, a finite list and a callback on each visited item and index. Return the truth and the index of the earliest reply different from the unit. Return index −1 on absence. Abort on error or an invalid reply. With full inspection, continue after finding a witness. Otherwise stop immediately. In the pure total case both schedules return the same truth and index. The caller decides how to present a missing witness and which diagnostic to render. These expenses remain visible in [the ordinary comparison](calls.mjs) and in the full implementation.

## Necessity and measurements

Of all 16 binary Boolean tables, exactly one per unit has all three laws. Drop either identity or idempotence and exactly two tables remain. The [Lean proof](../../proofs/dual/Dual.lean) establishes existence, uniqueness, the truth and earliest witness laws, fallback, and exact results, state and traces under each contract for arbitrary deterministic stateful callbacks returning a Boolean or raising an error. Twelve results use no axioms. Sixteen mutated proofs failed. The link to executable JavaScript is tested. Symbolic formula construction remains part of Lion's inherited implementation.

| Ordinary call | Cases | Matches | Differences on full inspection |
|---|---:|---:|---:|
| and | 85 | 85 | 24 |
| or | 85 | 85 | 24 |
| array/some? | 170 | 170 | 48 |
| array/every? | 170 | 170 | 48 |
| array/find | 510 | 510 | 96 |

The 1,020 closed calls include 718 failures and 12 empty inputs. Replies vary by occurrence, including repeated arguments. Among 240 differences, 160 become errors and 80 change the trace alone. An explicitly supplied fallback is evaluated before the first predicate call. For the two symbolic quantifiers the [previous failure](../lift/report.md#a-decisive-answer-followed-by-a-failed-computation) goes the other way. Querying a decisive integer comparison followed by a bad value reaches the error. Changing the schedule removes it. [The replay](laws.mjs) checks the simplified constant and failure fragment of the actual traces. It leaves the interpretation of open formulas to the existing solver.

## Complete implementation

The [source program](system.mjs) replaces 23 literal decisions with the same hole in four modules. [The compiler](derive.mjs) reads five question declarations and the context of each hole. Swapping the two connective units changes eight occurrences. Changing either array quantifier changes two, and changing find changes one. The other ten follow the existing internal conventions for the flags meaning conjunction and existential quantification. The transformation keeps those flags, the host operations, scheduling rules, symbolic refusal, proof obligations, public surface and example sizes. The handwritten functions for reading, producing error messages and solving open goals remain. The result is an experiment in specializing consistent policies. It does not generate the solver from Boolean laws.

[The package comparison](../parity/report.md#what-the-package-proof-means) recovered 497 inputs, 469 build files and 57 published files with no differing bytes. The six workloads agreed. Under the same external inputs the emitted program has the same runtime costs. The [proof](../../proofs/dual/Dual.lean) adds 204 lines and 6,733 bytes. The complete program including the new compiler grows from 580,803 to 581,692 syntax nodes, from 4,691,475 to 4,696,294 bytes, and from 29,310 to 29,368 control and comparison operations. Including migration adds another 18 operations. Even treating every hole as a free deleted decision cannot offset 58 new operations.

The earlier dictionary could place unrelated questions behind the same name. Here the shared law forces several outcomes, with new costs for identifying roles at the boundary. A single forced schedule would give a smaller program with a known error. Keep both contracts. Reducing total work requires eliminating separate consumer code or generating substantially more of it.

```sh
d=.lion/research/dual
bun "$d/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
scratch=$(mktemp -d)
bun "$d/system.mjs" emit "$scratch/lion"
bun run --cwd "$scratch/lion/source" ./generate.mjs "$scratch/again"
diff -qr --exclude dist "$scratch/again/packages/core" "$scratch/lion/restored/packages/core"
bun "$scratch/lion/restored/eval.mjs" '["array/find", ["array/make", 3, 7], ["lambda", ["v"], ["number/greaterThan", "v", 5]], 0]'
```

The selective effects citation above is the conference abstract. [Mokhov’s worked example](https://blogs.ncl.ac.uk/andreymokhov/selective/) shows how a program can expose possible dependencies to a static analysis. The Lion experiment checks the actual reads separately. A list of possible dependencies cannot certify which callback ran. The [earlier grammar comparison](../sharing/report.md) also has an accessible [TreeRePair manuscript](https://arxiv.org/pdf/1007.5406#page=1). Its notion of rank describes parameters, and implies no bound on independent semantic rules.
