# What follows from selecting an answer?

**GF.PREFERENCE** · [One executable ordering rule](../../../specs/aggregate-kernel.lion.json#L394) · [Compiler](order.mjs) · [Lean](../../proofs/preference/Preference.lean) · [Reproduce](verify.mjs)

Suppose a vendor offers the best price. To prove a property of the winning vendor, what must hold of the offers? For unrestricted nonempty lists drawn from the eligible offers, the exact condition is that **the returned part of every eligible offer satisfies the property**. Every winner is such an offer. In the other direction, any offer could be the only one. This is the `transfer` theorem. The choice of winner can affect which vendor we report without changing this obligation. Restrictions on which offers can coexist, or which singleton lists can occur, can weaken it.

## Where this matters today

[Run the public comparison](induction.mjs). A relation admits only the key 1 and the value 2. It contains that pair. A rule returns the value from the pair with least key. The proposed schema requires the answer to be 1. On the original package at `377bac0c4`, `proof/prove` returns a successful induction certificate. Both `proof/valid?` and the check supplying the name of the target relation return true. The query returns `[{"answer":2}]`. The row fails the proposed schema. Supplying the wrong relation name does fail. That check binds a name, without separately binding the schema.

```sh
bun - <<'REPLAY'
import {evalLionSync} from "@lionlang/core"
import {program} from "./.lion/research/preference/induction.mjs"
const expr=program("argMin",1,2,[[1,2]],1)
console.log(JSON.stringify(expr))
console.log(JSON.stringify(evalLionSync(expr)))
REPLAY
```

[The fold](../../../packages/core/src/logic/aggregates.ts#L147) returns field 1. [Induction](../../../packages/core/src/logic/proof.ts#L1212) reads field 0. In 22 examples covering both directions, six false claims passed and six matching claims were rejected. Changing that projection in an isolated process restored agreement on all 22 examples. All 44 wrong relation controls failed. A matching row in a larger dataset would not establish a universal property. The singleton counterexample is sufficient to disprove one. The intervention supports the diagnosis. General soundness of the repaired implementation remains unproved.

## How much follows from the same rule?

The [earlier study](../grouping/report.md) used aggregate rules to specify a change of display. It made independent search budgets observable. This study asks which decisions determining an answer are already specified elsewhere. Function signatures could unify an arity check without catching a wrong answer. A preference change and a singleton claim can distinguish disagreements in selection and proof. [The research record](../parity/prior-art.md#gfpreference) compares the assumptions behind both questions and identifies the forecasts made after inspecting the projection code.

* [MPI 4.1 section 7.9.4](https://www.mpi-forum.org/docs/mpi-4.1/mpi41-report/node133.htm) uses a second component to break ties in parallel reductions. [MiniZinc’s arg_min and arg_max](https://docs.minizinc.org/en/stable/lib-globals-math.html) pick the first tied index. For Lion the result is the value attached to the chosen key. An equal key prefers a smaller value. Equal ranks of both fields retain the earlier occurrence.
* [Farzan and Nicolet, proposition 5.2](https://victornicolet.github.io/papers/pldi19-extended.pdf#page=8) explain why a compositional summary that retains every input is an insufficient saving. Here each nonempty adjacent block needs just its winning pair. A projected result alone can lose the key needed for a later comparison. A winning pair alone cannot determine the answer after withdrawal. Both limitations have counterexamples in Lean.
* [PostgreSQL operator strategies](https://www.postgresql.org/docs/18/xindex.html) give the implementation of an order a fixed set of interpretations. Here a [compiler](order.mjs) first checks that the decision uses only Boolean combinations and comparisons to zero of the key and value orders. It interprets all 18 sign cases with the [existing seed](../seed/seed.mjs). A formula that mentions a magnitude outside this grammar is refused even if it agrees at every representative. The table must be lexicographic, use opposite key directions, and retain earlier exact ties.
* [Lee, Ahn and Yi, main theorem](https://ropas.snu.ac.kr/~jwahn/pepm26-paper.pdf#page=1) derive an abstract interpreter by specialization under soundness assumptions. A transferable lesson here is to check coverage of each concrete projection, including on a singleton. That paper gives no verification of the current implementation.

The comparison determines the update of a current best, the winner when two adjacent blocks merge, and which symbolic key comparisons must hold. Sort the candidates stably by preferred value. The candidate at position i wins exactly when its key beats every earlier key strictly and is at least as good as every later key. [Lean](../../proofs/preference/Preference.lean) proves this for decidable total preorders, including a theorem for any stable ordering with identifiable positions. It verifies ordered regrouping, explains why reordering inputs matters, and shows how retaining original positions as a final tie break restores the original winner under reordering. The [audit](audit.mjs) checks 24 axiom-free results and rejects 21 type-preserving changes. It assumes the order laws and exact comparison outcomes. Neither JavaScript nor the solver is formalized here.

### The failed window forecast

The mathematical statement requires ordered regrouping or stable positions. [The implementation](../../../packages/core/src/logic/window-segment-tree.ts#L233) can read the right fringe of a window before the complete blocks to its left. [The public program](window.mjs) asks for positions 0 through 16. All keys are 1. The record at position 16 has its fields in the reverse order from the rest. All records compare equally.

| Source rows | First tied occurrence used | Lion `object/json-stringify` of the answer |
|---|---:|---|
| 31 | 0 | `[{"a":1,"b":2}]` |
| 32 | 16 | `[{"b":2,"a":1}]` |

The additional row is **outside** the requested range. At 32 rows the implementation changes algorithms. A range through 15 gives the first record in both runs. Putting the distinct record at position 0 reverses the observation. The comparison works in both directions. Preserving current behavior retains traversal as a separate decision. Moving an original index through the tree would change a public observation. The compatibility build therefore retains the current order.

### Changing one definition

[Assembly](assemble.mjs) removes eight expressions in three modules before compilation. The scan already calls the kernel. The symbolic value order and window tie test used to be authored separately. [The experiment](system.mjs) changes only the value comparison of the kernel definition in a second source tree. The original extraction theorem for that tie is expected to fail. The alternate execution runs the unsigned bodies already generated for the test, with no approval or parity credit.

| [Vendor test](held.mjs) | Prefer smaller value | Prefer larger value |
|---|---:|---:|
| Least price of 12, direct and grouped | 240 | 410 |
| Greatest capacity of 18, direct and grouped | 90 | 240 |
| Winning price test for vendor 240 | x ≤ 12 | x < 12 |
| Winning capacity test for vendor 240 | x > 18 | x ≥ 18 |
| Numerical window tie, both directions | 1 | 2 |

Withdrawing a stronger offer from vendor 730 in a hypothetical query gives the corresponding winner. Returning to the original database restores 730. The competing symbolic assertions have one counterexample each at the tie. Symbolic values of unknown identity still cause a refusal even under a uniquely winning key.

## Cost and scope

| Whole authored system | Syntax nodes | Controls and comparisons | Bytes |
|---|---:|---:|---:|
| Current Lion | 580,803 | 29,310 | 4,691,475 |
| [Previous combined system](../optima/report.md) | 560,697 | 24,903 | 4,664,778 |
| With shared preference | 561,239 | 24,964 | 4,667,648 |

Eight uses and five generated decisions are charged. The stricter inherited accounting adds another 32 sites. The three affected modules lose 19 nodes before compiler costs. The full change adds 542 nodes and 61 sites. The one-time migration is reported separately. The Lean development has 496 lines and 16,637 bytes. Existing output obligations and 328 proof checks remain. No reduction in the number of public forms, required data, solver restrictions, work budgets or runtime instructions is claimed. The existing language can reuse a helper for the concrete pair comparison. The symbolic ordering and guard require their own derivation.

The normal build compares all 469 package files, including 57 published files, with a fresh reference. The same six client comparisons and the planning thresholds 1,346, 814 and 1,053 agree. The [package argument](../parity/report.md#what-the-package-proof-means) transfers at the same host and inputs. It preserves the counterexamples too. The alternate order, the experimental correction to induction and the mathematical traversal repair are separate interventions. No production file changed.

One of 13 forecasts failed. A comparator shared across executions says nothing about the order in which a tree presents tied rows. Consult the observable result including serialization. Keep the order contract, proof projection and historical compatibility behavior explicit. The next comparison should cover an entire class of proof obligations with a shared projection and count the cases where the baseline has to remain an exception.

## Replay

From the repository root with the [pinned dependencies](../parity/report.md#evidence-and-replay) and Lean 4.21.0 on PATH, run the following.

```sh
d=.lion/research/preference
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
bun "$d/induction.mjs"
bun "$d/window.mjs"
bun "$d/verify.mjs"
```

To keep the authored and generated trees use `bun "$d/system.mjs" "$(mktemp -d)/candidate"`. Only `restored` has been compared with the reference. The deliberately changed build in `alternate` fails the original extraction theorem and is only an experimental control.
