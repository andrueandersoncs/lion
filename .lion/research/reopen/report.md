# Which computation runs again when a question waits?

**GF.REOPEN · GREENFIELD.1 · S32 and S33.** A guard that has to wait can force a later run of the whole conditional. A selected branch can keep an earlier result while it waits for something else. This is observable with data and ordinary Lion alone.

## Two programs that distinguish the rules

Make a relation `g` containing 1. Name its proof `p` and preview removing that fact. In this expression `g(2)` is an independent question. Its two branches give exactly the same answer.

```json
["begin",
 ["relation","g",["x"]],
 ["fact",["g",1]],
 ["define","p",["proof/prove",["g",1]]],
 ["assuming",["retract",["g",1]],
  ["cond",
   [["cond",[["proof/valid?","p",["quote",["g",1]]],false],["else",true]],11],
   [["cond",[["g",2],true],["else",true]],22]]]]
```

The first arm fails during construction because the proof is valid. The second guard waits. On entry to the preview, Lion tries the first guard again. The proof is now invalid and the result is **11**. Move the second arm inside `["else",["cond", …]]`. The earlier conditional finishes selecting its else branch before that inner question waits. Only the inner conditional runs again, giving **22**. [Generate both programs](matrix.mjs) using `example()` and `example({kind:"split"})`.

The [earlier interpreter](../requests/lion.mjs) restarts only the guard and gives 22 twice. All 8,192 prior comparisons had missed the difference. The key intervention changes which expression owns the wait, with no change of grant, question, or alternatives.

## What follows from one rule

Three [roles](roles.json) describe the treatment of a non-final operand. Constructing a product closes over the inputs already made. Choosing a continuation waits for an answer. Sequencing waits for readiness even if it discards that answer. Both last operations reopen their active expression on a missing logic input. A result selected earlier has a scope of its own. These roles concern missing information during construction. A host effect that has started has its own continuation.

[The prior work and forecasts](../parity/prior-art.md#gfreopen) give the scope and dependency assumptions from six primary sources. The earlier alternatives were to restart the remaining tests, restart everything, or preserve the boundary of the active computation. Checking an initial waiting guard leaves those explanations tied. We chose a later guard and a separate proof dependency control because they distinguish otherwise identical final values. Agreement on readiness does not establish that a saved result remains valid.

[Lean](../../proofs/reopen/Reopen.lean) proves that retaining the original entry while traversing the remaining guards preserves the state and ready or pending result in every common caller. For **all** possible continuations, a prefix can be skipped exactly when running it at the destination falls through and leaves the complete observed state unchanged. For a particular continuation, compare the chosen result with the result of the suffix instead. When the state records work, even a guard that always fails can make a difference. The proof also gives a sufficient reuse condition using just the reads reached. It assumes a finite list of guards, supplied stateful interpretations and a stable meaning of the captured values. It does not verify JavaScript or dependency discovery. The [audit](audit.mjs) checks 18 declarations without axioms and rejects 24 typed substitutions.

## Two implementations and their limits

1. The [independent interpreter](lion.mjs) shares the finite ordered row engine with GF.REQUEST. The same traversal uses [the role rule](role.mjs) for records, calls, conditionals, sequencing and literal matches. It handles quoted evaluation in these examples. The inputs are trusted programs with scalar facts, ground certificates for given facts, integer division, single-argument literal match arms and a fixed lexical environment for proofs. There is no general recursive interpreter, solver or cache here. The first trial threw a division error immediately while building an expression. In [Lion](../../../packages/core/src/evaluation/special-forms/function.ts#L115) this failure can wait. In the `recovered` example the new world selects a different branch and the error disappears. Making this a pending call fixed the disagreement. The matrix checks the public error tag and message as well as the value cases.
2. The [complete compiler experiment](system.mjs) starts with [GF.PREMISE](../absence/report.md). It replaces seven choices in five authored files with applications of the roles. The [compiler](project.mjs) derives capture or reopening and answer or discard. Call sites still supply waiting triggers, expressions, callback signatures, error handling, scope variables and the actual consumers. The generated original code runs in place, preserving the physical stack. This reconstruction retains the original observable defects as well.

| Forecast | Observation |
|---|---|
| restart, captured, sequence | The two results above differ. An earlier proof check is true in a sibling field and false after an unresolved question in `begin`. Putting an earlier error in the reopened block can change success into failure. |
| old | Agreement was expected to fail. The suffix interpreter disagrees on 24 combined conditionals and 12 with a direct relation test among 216 comparable new programs. |
| independent, legacy | Agreement on 888 distinct new JSON programs including 294 arithmetic errors, and on all 8,192 earlier examples with the original digest. |
| laws, necessity | The proof and controls above passed. Discarding the required reply changed six of eight actual `cond` and `match` calls. Three other role changes were refused. |
| argument, visible | An unchanged proof supplied as data can change validity. A visible relation inventory can omit its support. Both negative forecasts held. |
| fresh, invariant | **Both positive forecasts failed.** Querying the saved state afresh can disagree with a warm query. An invariant requiring an answer can allow a change that leaves none. |
| identical, nested | Restored 497 inputs, including 413 package files. All 469 built and 57 published files matched in the fixed context. The [previous witnesses](../resume/report.md) again give 42 in both engines and 12 observed prototype requests, and the callback sees the original stack. Three step limits remain 1,346, 814 and 1,053. |
| smaller, quarter | Both negative forecasts held. |

## An independent failure in Lion

The [dependency comparison](dependencies.mjs) stores a proof of `grant(1)` as a fact `issued(p)`. A rule derives `ok(1)` from a bound proof and `proof/valid?`. Remove the grant while keeping the stored proof. The direct check fails and the query over the rule body has no answer. A previously evaluated ground lookup still returns one answer, while `why` reports absence. Warming the free query first can leave a row whose explanation says it was given. A new session loaded from the same snapshot has no row. This is a difference between two executions of the same program state beyond the earlier captured field.

The eight cases vary a direct or guarded check, binding the intended claim or supplying only the proof, and including an explicit grant atom. Each uses an unrelated change, reinstatement, eight fresh world assignments and a separate invariant over the body without an `ok` rule. Counts below are **agreements with fresh evaluation**, or successful rejection of an invalid withdrawal for the last column.

| Rule | Grant visible | Ground | Rows | Invariant |
|---|---:|---:|---:|---:|
| Proof check, four variants | 1/4 | 1/4 | 1/4 | 1/4 |
| Also require the grant | 4/4 | 1/4 | 4/4 | 4/4 |

The bound guarded lambda captures a relation read even under a quoted claim. An explicit occurrence and a read made by a verifier can carry different requirements. [The follow-up](../footprint/report.md) separates result maintenance from deciding to check the invariant. Preserve these findings without changing production Lion.

## Whole cost and decision

| Scope | Nodes | Control and comparison sites | Bytes |
|---|---:|---:|---:|
| Original | 580,803 | 29,310 | 4,691,475 |
| Whole earlier reconstruction | 573,810 | 25,029 | 4,737,111 |
| Whole with shared role compiler | 574,574 | 25,105 | 4,741,207 |
| Earlier independent evaluator and libraries | 2,214 | 123 | 10,005 |
| Revised independent evaluator and libraries | 2,640 | 158 | 12,755 |

The five edited modules alone drop from 2,611 to 2,571 nodes and keep 55 sites. The complete compiler adds 764 nodes and 76 sites over its predecessor. Counting every old choice again brings 25,682 to 25,765. Cumulative migration is 5,199 nodes and 198 sites. The separate probe costs 2,351 nodes and 91 sites. Lean adds 368 lines and 12,048 bytes. The independent count includes the whole previous kernel and question module, even unused parts. The two libraries have different capabilities. There is no simplification credit for combinations of their results. This preserves the published package at too high a cost. Keep the scope theorem and counterexamples. Do not deploy either experiment.

## Replay

With the locked build and Lean 4.21.0, from the checkout root, use a fresh destination for the final command. The independent evaluator accepts a JSON argument. The same command with `../requests/lion.mjs` gives the older result.

```sh
d=.lion/research/reopen
bun "$d/lion.mjs" "$(bun -e 'import {example} from "./.lion/research/reopen/matrix.mjs";console.log(JSON.stringify(example()))')"
bun "$d/dependencies.mjs"
bun "$d/system.mjs" faults
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
bun "$d/verify.mjs"
bun "$d/system.mjs" emit /tmp/lion-reopen
```

Ten properties passed with 3,000 trials each. The dependency tests reuse 40 distinct source and package scenarios. [Combined verification](../parity/report.md#evidence-and-replay) binds the forecasts, actual results and rejection checks.
