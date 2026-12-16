# Can symbolic Lion inherit ordinary calls?

**GF.LIFT** · [Coverage](coverage.mjs) · [Execution order](schedule.mjs) · [Full study](../parity/report.md)

A symbolic execution has to preserve which computations the current solver inspects and when it refuses a problem. Concrete values alone do not determine this. [Torlak and Bodik](https://homes.cs.washington.edu/~bodik/ucb/Files/2014/rosette-pldi2014.pdf#page=1) describe lifting a small host subset into a language of constraints. Our test asks which existing Lion observations such a replacement has to retain.

## Run

```sh
d=.lion/research/lift
bun "$d/coverage.mjs"
bun "$d/schedule.mjs"
bun "$d/probe.mjs" basis collections scalars
```

The [95 names](../requests/inventory.mjs) come from the separate installed, source and compiled inventories. For each operation construct an expression e(x) using a symbolic integer. See [Boolean, value and function operations](basis.mjs), [collections](collections.mjs) and [scalar operations](scalars.mjs). Some return a result through a further observation such as conversion to metres.

At n = 0, 1 and 2, evaluate e(n) ordinarily to obtain v. Then ask Lion for counterexamples among integers to both claims.

1. If x = n then e(x) = v. Expect no counterexample.
2. If x = n then e(x) differs from v. Expect precisely x = n.

[An instrumented copy](instrument.mjs) logs the actual symbolic handler after the concrete shortcut, inlining and arity checks. Every result, including errors, must match an ordinary run of the original installed package. Tracing a name does not show the handler alone caused a final answer. The independent ground test and queries use the same production package, so they can share a bug.

| Programs | Names reached in both directions at every input | Names also passing both claims | Number of solver errors |
|---|---:|---:|---:|
| Direct expression | 92 / 95 | 90 / 95 | 12 / 570 |
| Local definition of the same result | 95 / 95 | 93 / 95 | 12 / 570 |

All 285 ground results agreed between the two versions. Direct tests of array/make, schema/fits? and func/partial gave the expected rows while bypassing the target. The second version binds the result with a local define for every expression. The solver then entered every named handler. Both runs remain in the [evidence](../../proofs/parity/evidence.log).

* For array/range from zero to x, all three ordinary results are well defined. The handler [asks for two concrete endpoints](../../../packages/core/src/logic/symbolic.ts#L3370). It rejects the symbolic application even under guards restricting x to 0–2. The surrounding query reports infinitely many values. A membership proof using a different solver would not reproduce this refusal.
* For time/fromParts at the start of 1970 with x seconds, ordinary evaluation gives 0, 1000 and 2000. The solver [requires a guarantee on the parts](../../../packages/core/src/logic/symbolic.ts#L853). In this test the claim guarding equality with one integer was insufficient. A nested conditional supplying only an upper bound also failed. Adding the lower bound inside the expression repaired all six queries. This does not show that the original premise was mathematically too weak.

## A decisive answer followed by a failed computation

Give array/some? the list [x,"bad"] and ask each element v whether v ≥ v numerically. Every Lion integer x answers true immediately. For array/every? use v < v. The first answer is false. [The ordinary loop](../../../packages/core/src/modules/array.ts) exits in both cases. Integers compare with themselves at zero, including exact integers by cancellation of equal numerators. Reversal reaches the invalid argument. The controls include both safe integer extremes and the exact integer 9007199254740993.

[Symbolic quantification](../../../packages/core/src/logic/symbolic.ts#L1169) evaluates the predicate for the whole list. The trace sees the decisive first answer, then the invalid element. Both unbounded counterexample queries fail. A variant that stops collecting at the decisive formula produces an empty list of counterexamples. The reverse still fails. A replacement with valid integers works. An open first formula still needs the next callback. A separate query with a genuine counterexample returns x = 0 under both schedules. A bounded success query returns all integers from −2 to 2. The intervention changes only an in-memory module in another process.

This refutes a blanket identification of ordinary and symbolic interpretations. The cost of replacing 95 handlers is still unknown. No removed semantics, parity or size credit is inferred from these examples. A shared interpreter must account for both how it evaluates a condition and which operands it is obliged to inspect.
