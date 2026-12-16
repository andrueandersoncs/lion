# What observation changes in a query

**GF.FLOW** · One program supplies both query dispatch paths and three loops. It removes 17 control and comparison operations and adds 7 syntax nodes. This is a 26.56% reduction in this family on a favorable count, or 0.058% in the complete implementation. The complete source is 1,360 bytes shorter.

## Why choose this experiment?

[The four first-match searches](../first/report.md) shared a law but could not pay for their own generator. A second pair of interpreters has a larger common schedule. [Neumann](https://www.vldb.org/pvldb/vol4/p539-neumann.pdf#page=3) locates a uniform operator interface in the compiler. [Shaikhha, Dashti and Koch](https://www.cambridge.org/core/services/aop-cambridge-core/content/view/D67AE4899E87F4B5102F859B0FC02045/S0956796818000102a.pdf#page=1) compare different loop structures and their treatment of early termination. Lion also exposes the order in which budgets, downstream failures and observers see work. A test of equal final rows alone would miss the critical distinction.

I considered using the ordinary join executor for both paths, switching to a pull interface or specializing the existing ordered producer. The first can hide work and the second requires a new argument about ordering failures. The [shared source](generate.mjs) issues each query step in the same order as the original dispatch. Resolve a past view, a non-atom, an inequality join, a general join, or ordinary row matching. Read pending relations before matching. When observed, wrap the requested step at the existing boundary. Keep the two general join executors, the projection policy, the calls that account for work, both failures and the continuation explicit.

## What an observer can distinguish

[Ten calls](live.mjs) compare installed Lion to source, including order, step counts, hidden bindings and errors. The comparison omits physical durations and fresh variable suffixes. With two labels and four links, putting labels first requires six slots for ordinary evaluation and twelve for observed evaluation. Reversing them requires twelve for both. Forcing projection during observation preserves visible results at twelve slots but reports two rows instead of four and admits a query at six that should fail.

A forced inequality join collection failure occurs before an observation starts. A general join budget failure produces a report with zero rows. On downstream failure the inner report precedes the outer one. A controlled clock checks the timing boundaries. The protocol does not promise equal elapsed time on two physical runs.

## Which batches survive?

A producer obtains a group or fails. On success, send each full batch in order. Keep the partial batch for the next group. If every group succeeds, send the remainder even if it is empty. On failure retain every earlier send and make no further calls. The inequality join supplies groups already collected.

[Flow.lean](../../proofs/flow/Flow.lean) proves the unique decomposition for positive capacities and ordered finite rows, successful and failing traces, and state at the producer and consumer boundaries. It assumes stable rows and a stateful sequential interface. The 12 results require no axioms and 16 altered versions failed. [The executable check](batches.mjs) compares the generated loops to an independent slicing specification including 511, 512, 513, 1,023, 1,024 and 1,025 rows. A first harness gave the Bun transpiler an unused function expression, which it discarded. The check now transpiles a named declaration with TypeScript, checks that it exists and actually executes its generated body. Changing the send threshold from inclusive to strict fails from 512 rows onward.

## Evidence and cost

* [The complete build](system.mjs) matches the 497 input files, all 469 built files and 57 published files under the [pinned package argument](../parity/report.md#what-the-package-proof-means). It passes the six workload comparisons. The runtime, solver, public syntax and proof obligations are unchanged.
* [Eight changes](system.mjs) each affect exactly the intended places. One threshold reaches all three batching loops. Five dispatch and read changes each reach both paths. Two changes of join implementation remain confined to one path each. The two named join executors therefore remain charged.
* [The counter](origins.mjs) assigns a distinct character to every non-space literal position that emits code. Restoring those characters must reproduce every source character. Charge a generated node once per origin and syntax kind. Statements with the same head and different children can share a head under this convention. Their variable parts remain charged. Source sharing alone does not prove semantic independence.
* Of 64 original sites, 33 distinct sources generate the decisions, six used once, 23 twice and four three times. Add nine controls in the generator and five applications to obtain 47. Count every emitted copy separately and total controls increase from 29,310 to 29,324. The favorable charge gives 29,293. The generator's own syntax including string literals gives 580,324 raw nodes compared with 580,803. Charging the 486 nodes of embedded code gives 580,810. The forecast of fewer nodes failed. The Lean proof adds 267 lines and 9,884 bytes.

This case supports sharing the dispatcher at its compilation boundary. It does not justify removing either join executor. The next comparison must apply the same origin accounting to complete candidates. A local effect on a few dozen decisions cannot establish whole-language simplification.

```sh
d=.lion/research/flow
bun "$d/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
scratch=$(mktemp -d)
bun "$d/system.mjs" emit "$scratch/lion"
bun run --cwd "$scratch/lion/source" ./generate.mjs "$scratch/again"
diff -qr --exclude dist "$scratch/again/packages/core" "$scratch/lion/restored/packages/core"
bun "$scratch/lion/restored/eval.mjs" '["begin",["relation","p",["v"]],["fact",["p",1]],["query",["p","?x"]]]'
```
