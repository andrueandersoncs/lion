# Run the same question against the code Lion ships

**GF.EXECUTED** · [Overall comparison](../parity/report.md) · [Observed failure](../evolution/report.md) · [Adapter](ask.mjs) · [Proof](../../proofs/executed/Executed.lean)

A proof about the source can miss a wrong implementation. One existing Lion question can check both the source and the function in the emitted module. On this revision 172 of 328 existing claims give a positive result on both executions with at least one relevant local export called in the second. The first attempt reached 158 and gave 14 disagreements. The controls below explain the entire change.

## What the programmer supplies

The [same client](../evolution/blind.mjs) asks whether 12 cups fill 3 cartons and 20 fill 5. Write that once.

```json
["and", ["=", ["cartons", 12], 3], ["=", ["cartons", 20], 5]]
```

Load the source functions as Lion definitions. Evaluate the claim. Then give the same names the generated implementations, instrument their returns and evaluate the unchanged claim. A false result, an exception, an unsupported statement and a passing assertion that never exercises the implementation are separate outcomes. [The client test](clients.mjs) gets all of the following from actual functions.

* Division passes. Extra spacing still passes. Multiplication fails on 12. An exception on 20 leaves just one completed call and an error.
* A faulty function returning 5 on 16 passes. Adding the question about 16 rejects it. In a real kernel, reversing the tie rule for `prefersByKey` fails the fourth of five cases. The original passes all five.
* Merely setting up the aggregate definitions calls three exported functions 63 times before the goal starts. The adapter marks the beginning of the goal and credits none of those calls. Evaluating literal true with that setup is an explicit negative control.

## How much of Lion does this actually check?

[An independent inventory](catalog.mjs) reads the pinned Git tree and compares specifications, export declarations and theorem headers. It finds 47 generated core files and five tool outputs among 99 repository specifications. The 52 supply 488 local functions, 295 exported and 193 private. Of 328 obligations, 189 use the default proof kind, 135 explicitly request a proof and four are invariants. A static name scan mentions 288 exports and eight private functions. [The dynamic runner](corpus.mjs) actually imports all 52 targets. The original extraction checks and fixed-package comparison remain separate.

The first unscored attempt passed a JavaScript number to a generated function expecting a bigint. In `lcm(4,6)` the integer loop uses `b === 0n`. A number zero never passes that test. The two isolated processes were stopped. The adapter now converts exact integers and rational fields according to declared parameter types and refuses unsafe conversions. This is an explicit input convention.

The first complete comparison missed both the prediction of at least 164 exercised claims and the prediction of zero true-to-false changes. Keep both misses. Replaying with either or both additional conventions isolated the cause.

| Conversion after exact integers | Exercised claims | True to false | Exported functions reached | Completed calls in passing claims |
|---|---:|---:|---:|---:|
| Neither | 158 | 14 | 166 | 687 |
| Declared null conversion | 168 | 4 | 177 | 738 |
| Synchronous Boolean callbacks | 162 | 10 | 170 | 703 |
| Both | 172 | 0 | 181 | 754 |

When `nullAsUndefined` is set, an absent argument represented by null crosses the boundary as undefined, and an undefined result comes back as null. An evaluated Lion lambda can return an Effect. A generated callback expecting a synchronous Boolean needs the resulting Boolean. The conversion checks the type. These adjustments apply to this measured interface. The resulting agreement cannot establish a general conversion for arbitrary nested records, asynchronous effects or higher-order calls.

* The 172 positive claims exercise 181 distinct exported functions in 47 modules. All 172 exercised a directly mentioned export. In 169 all syntactically mentioned local function names were exercised. Three had partial coverage. Private functions, source imports and constants may participate. The trace observes calls passing through the supplied bindings, excluding internal calls made by the generated module. Checking an answer can miss an incorrect intermediate result.
* 150 source expressions returned something other than a Boolean, including quantified formulas. Four invariant checks use a different protocol. Two successful Boolean evaluations made no observed target call. These 156 receive no target credit. In particular a symbolic expression is not a checked proposition just because it can be constructed.
* The [proof](../../proofs/executed/Executed.lean) models adaptive finite tests of total deterministic functions. To establish equality over a given family the reference must pass and every wrong implementation must be separated by a failed test. Such a test must reach a differing input on the reference trace. If arbitrary single-input changes are possible, every input must be covered. The converse needs the output test to distinguish the change too. [The audit](audit.mjs) checks 11 axiom-free results and rejects 22 type-preserving substitutions. Adding an explicit empty-suite rejection was necessary because a relative characterization alone survived changing the admission rule. This is no theorem about arbitrary effects or the JS interpreter.

## Decision and cost

[Polito, Tesone and Ducasse](https://rmod-files.lille.inria.fr/Team/Texts/Papers/Poli22a-InterpreterGuided-PLDI-22.pdf#page=2) compare interpreter and compiler behavior on common inputs. [Cheon and Leavens](https://www.cs.ucf.edu/~leavens/tech-reports/ISU/TR01-12/TR.pdf#page=2) use executable specifications as test oracles. [Le, Afshari and Su](https://web.cs.ucdavis.edu/~su/publications/emi.pdf#page=1) distinguish equivalence on chosen inputs from unrestricted equivalence. A fixed file comparison already detects the bad operator. Replaying the same claim was worth testing because it also accepts harmless output differences and measures how many existing questions actually reach the executable.

The adapter costs 730 syntax nodes, 55 control and comparison sites and 4,272 bytes. With the runner the totals are 1,424, 106 and 7,533. Including the separate inventory brings these to 3,026, 176 and 15,352. These are incremental measurements with existing evaluation, definitions and tool support retained. There is no new independent expected value for the two original carton inputs. Catching the third-input fault requires another observation or a law restricting the target. Retain the independent emitter given that gap. No full-language implementation saving follows from this extra test.

## Reproduce

From the repository root with the pinned dependencies and Lean 4.21.0, the following commands reproduce the inventory, exercised claims, seven properties and verified comparison.

```sh
d=.lion/research/executed
bun "$d/catalog.mjs"
bun "$d/corpus.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
bun "$d/verify.mjs"
```
