# Which part of a suspended computation is shared?

**GF.RESUME · GREENFIELD.1 · S32 and S33.** The same rule for continuing a traversal works for arguments, sequencing and conditional selection under an explicit interface. Replacing the actual loops in Lion exposes three differences outside that interface. Reject this implementation for parity. Leave the production system unchanged.

## What a user has to predict

Suppose an existing grant justifies a proof. Preview its removal. In that preview [ask the same question six ways](public.mjs#L132) about whether the earlier proof is valid. A direct check in a field says yes. Running its quotation with `eval` also says yes. Put an expression waiting on a different grant in a sibling field. The answer is still yes. Now put that expression before the check in a `begin`. It can be a conditional returning true in **both** arms. The answer becomes no. Selecting the check through that guard in `cond` or `match` also gives no. A nested preview that puts the grant back gives yes. Leaving the preview restores the original database.

An independent field can obtain a result before entering the hypothetical database. A dependent continuation may have to wait for a question first, even if it discards the answer. Value flow alone cannot determine when the proof was checked. The caller must supply that distinction. This is why replacing a repeated loop has removed **zero demonstrated user decisions**. For the broader criterion see [what would make Lion substantially simpler](../parity/report.md#what-would-make-lion-substantially-simpler).

## Decision and prior work

Prioritize usable semantics and preservation, then the number of independent decisions a programmer and implementer must make. Checking final scalar results cannot tell whether the runtime lost an earlier effect. Exact reconstruction already supplies a control for the existing call stack. Another reconstruction leaves open how much of the runtime can actually disappear. A [previous bound](../wiring/report.md) rules out meeting even the provisional implementation target by concentrating on eleven selected logic modules alone.

The [five sources, assumptions and recorded forecasts](../parity/prior-art.md#gfresume) compare derivation of machines from effectful evaluators, structural coeffects, scoped effect handlers, staged computation and stream fusion. Making the saved continuation explicit addresses the next action and its prior state. Scoped handlers and staging suggest retaining which question must be reopened in which world. Folding a stream gives an iterative traversal for long immediate prefixes. None of these constructions ensures that a JavaScript caller observes the same work.

Choose a direct replacement to measure the residual code and preserve any differences. [The installer](implement.mjs) replaces five modules in an isolated core package at `377bac0c42ec2cbccbf5e6eecebe6adaeceb6390`. It checks each source anchor. The [builder](system.mjs) compares all 413 original files against a Git archive and checks the other 408 files for byte identity. The new package retains the public API, the clients, both compiler paths, the 52 specifications and 328 existing theorem bodies, libraries, solvers, Effect and host services. It adds no new syntax or required annotation.

- [Scan](scan.ts.txt) runs each immediate operand once at the current depth. A pending effect saves its index and immutable prefix. A successful force supplies the reply at depth zero. Failure and interruption do not run the suffix. For applications the callee precedes the arguments and the arguments are collected in order.
- [Control](control.ts.txt) supplies the current expression for a missing logic input. A previous effect's completed value and a request that must reopen its scope have different consumers. [Sequence](begin.ts.txt) discards an intermediate result. [Conditional choice](cond.ts.txt) demands a Boolean or a query answer and stops at the first match. The newly selected result can itself wait.

## What the proof establishes

[Lean](../../proofs/resume/Resume.lean) compares direct continuation passing and a saved frame. For every finite reply script and common caller, the two return the same trace including entered positions, depths, forces, prior states and terminal events. An unanswered request ends the available prefix. A causal caller preserves that prefix as more replies arrive. Two successful resumptions can consume their own suffixes from the same saved state. The [audit](audit.mjs) checks 16 declarations without axioms and rejects 27 type-preserving mutations. The model requires equal consumer rules and stable saved values. It does not verify TypeScript, model every Effect instruction, bound native stack use or prove the absence of silent divergence.

## Forecasts and observations

All thirteen preregistered forecasts held on their specified measures. In particular, the explicit depth argument and the physical stack are different measures.

| Metric | Forecast | Reproduced observation |
|---|---|---|
| prefix, interrupt, repeat, depth | All agree | [2,208 scripts](paths.mjs) with 520 successes, 486 immediate exceptions, 486 effect failures, 486 interruptions and 230 invalid guards. 3,544 evaluations of suspended results, four cancellation and restart checks and 20 meter checks. |
| phase | Agree | Four proof timing cases vary given versus derived grants and the other grant. The [prior clients](../wiring/clients.mjs) agree on explanations, restoration, plan prices and stale proofs. |
| long | Pass | Eight flat traversals of 100,000 positions each. Four include 5,882 pending effects each. |
| suite | Pass | Both type checks and 1,144 tests in 170 files on each side. The [six tasks](../unit/client.mjs) and 14 presets agree including the held-out case. |
| public | Agree on specified checks | 210 library names, 31 empty forms, 14 traces, an asynchronous map and 65 work limits. The three earlier planner thresholds still equal 1,346, 814 and 1,053. Of the 210 zero-argument probes 200 test rejection and ten succeed. |
| untouched | Agree | All 408 retained package files agree. Six of ten published JavaScript entry files and 39 of 56 output files change. All ten entry declarations agree. |
| host | Different | A [caller](observer.mjs) tests for `runAll` in its first seven frames. `["look"]` gives false on both. `["value/identity",["look"]]` gives true and false, in both source and built packages on Bun. |
| smaller, sites, quarter | Smaller by both counts, short of a quarter | See the whole-program counts below. |

The first work oracle predicted an observable map callback after two ticks. In the original, calling the lambda also consumes one tick. The [corrected property](public.test.mjs) checks the charged entry before the callback. The tests include short and empty inputs, repeated forcing and changes that turn an early answer into an error. Six properties passed 3,000 runs each.

### Counterexamples added after the forecast

The fresh controls probe **composition** outside the model. They do not count as new successful predictions.

1. [Pure program](nested.mjs) using only Lion. The inner fold builds a sequence of true conditional arms with `eval`. The outer fold composes 95 functions ending in 42. One arm works on both implementations. With 18 arms on Node 26.7.0 (267 bytes of JSON), and 135 on Bun 1.4.3, the original gives 42 and the candidate throws a stack overflow. Each chosen branch executes while the saved traversal and consumer frames are still live. Lion restarts deep lambda calls at depth 100, but a conditional adds physical frames without incrementing that argument. The two depths are witnesses on these engines, not portable cutoffs.
2. A local proxy around a public `LogicVariable` counts prototype requests. Reading the variable in a sequence makes one request in both implementations. `["begin",["cond",["q",1]],["count"]]` gives 12 and 10 on both engines. The new path avoids two dynamic checks. The proxy returns the underlying prototype and changes no global state. Restoring function names would leave both differences.

## Cost and stopping decision

[The same census](../match/census.mjs) covers 255 authored or supporting inputs, including 199 TypeScript modules. A site is a counted control or comparison in executable code. Sites can repeat a policy and omit other costs.

| Scope | Syntax nodes | Sites | Bytes |
|---|---:|---:|---:|
| Five original modules | 2,881 | 124 | 22,580 |
| Five replacement modules | 2,778 | 107 | 21,644 |
| Whole original | 580,803 | 29,310 | 4,691,475 |
| Whole with replacement | 580,700 | 29,293 | 4,690,539 |
| Installer separately | 698 | 19 | 3,983 |
| Whole with installer | 581,398 | 29,312 | 4,694,522 |

The installer price includes its measurement helpers. Its five source fragments are already in the emitted program. The 362 lines of Lean add 13,703 bytes separately. No client edits were required. The ordinary immediate path now creates one link per argument before materializing the array. The previous path appended immediately and retained segments across waits. An additional linear pass and linear auxiliary storage are costs even where the step meter agrees. There is no speed claim.

Even eliminating the five modules for free would remove only 124 of 29,310 sites. The provisional quarter screen requires removing 7,328. A local fix to frame names or a trampoline for one type of branch cannot make this a sufficient design. Retain both nested depth and ordinary protocol calls as tests. Focus next on deriving several user decisions from the same supplied premises, checking when product fields can be formed independently and when an earlier question controls entry into another world. The physical behavior of those continuations must survive as well. No inventory row acquires general parity from this study.

## Replay from the checkout root

Use the locked dependencies, built workspace, Lean 4.21.0 and the engines above. The full suite command tests both isolated packages and emits the [receipt](../../proofs/resume/tests.json). The regular verification checks that receipt against both packages and support inputs and reruns the comparisons and Lean audit.

```sh
bun .lion/research/resume/system.mjs --suite > /tmp/lion-resume-suite.json
cmp /tmp/lion-resume-suite.json .lion/proofs/resume/tests.json
LION_RUNS=3000 bun x vitest run --config .lion/research/resume/vitest.config.mjs
bun .lion/research/resume/verify.mjs
bun .lion/research/parity/verify.mjs
```

For an independent run use `bun .lion/research/resume/system.mjs emit /tmp/fresh-lion` with a new directory. Its printed core path contains `dist/index.mjs`. Print the Node witness with `bun -e 'import {nest} from "./.lion/research/resume/nested.mjs"; console.log(JSON.stringify(nest(18)))'` and pass that JSON to `evalLionSync`.
