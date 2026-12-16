# One rule for an answer, its witness and its change

GF.DELTA and GF.ORDER ask what the small program calculus can actually derive in Lion's logic engine. A single program supplies successful answers, paths justifying them, support changes, stale evidence rejection and ordered hypothetical and committed views for the cases below. Production Lion remains unchanged.

## Try it

Run from the repository root under the [same toolchain](../parity/report.md#evidence-and-replay).

```sh
d=.lion/research/delta
bun -e 'import { schedule } from "./.lion/research/delta/project.mjs"; console.log(schedule([], [["fact",[0,1]],["fact",[1,0]]]))'
bun "$d/verify.mjs"
LION_RUNS=3000 LION_HISTORIES=300 bun x vitest run --config "$d/vitest.config.mjs"
```

The example adds two directed edges. The initial answer is empty. The preview finds (0,0) first. The committed query finds (1,1) first. Both find two answers.

## Authoring the question

A program either gives an answer or requests a public reply and continues from it. Bind composes the continuations. Here is the [program](examples.mjs) for a walk of two edges.

```js
const pair = bind(lookup("edge"), ([x,y]) =>
  bind(lookup("edge", y), ([,z]) => give([x,z])))
```

A read is a finite ordered offer of possible answers. Returning no rows blocks that path. The comparison assumes deterministic pure continuations and immutable distinct tuples of natural numbers with a stable identity. A negative read must check the matching positive rows again. Absence supplies the empty tuple exactly when no such row exists. Failing a negative read blocks only that continuation. The reachability program can stop at a reached vertex or visit an unseen neighbor. Removing repetitions preserves existence of a path. This bound cannot enumerate all walks.

[The evaluator](trace.mjs) retains a continuation tree. On an edit it traverses shared prefixes, resumes new replies and removes subtrees lost with their replies. It rechecks child questions even when the parent reply survives. A later read may have changed. The explanation records the ordered requests and replies. The independent replay path follows each request in the claimed world and checks its answer. A cached tree is trusted internal state. The checker accepts well-formed evidence inputs and grants no authority over any later world. Unsupported types, impure code, timeouts, unbounded paths, failure reports and adversarial host identity are outside the model.

### Why each witness changes just once

For additions, use the earliest read in source order whose reply was absent before. Prefix replies are common to the two worlds. The suffix uses the final world. For removals reverse the worlds. This is the ordered counterpart of [the bilinear change law in DBSP](https://mihaibudiu.github.io/work/budiu-vldb23.pdf#page=5). A single newly inserted loop can be read twice to give a two-step walk. Counting both reads overstates the change even though the projected set has just one member.

[Observe.lean](../../proofs/delta/Observe.lean) proves this for arbitrary well-founded dependent programs with ordered alternatives. Encode the question in each response token so different reads cannot share an accidental validity bit. The common-order theorem uses one order of potential responses per question. Reordering siblings in JavaScript still permits reuse by key. That extension has an executable check.

* `ordered`, `common`, `splitWeight` and `integrate` recover the signed change for any integer weighting of complete paths. Weight one chosen answer to count its supports.
* `runBind` and `updateBind` give compositional equations for the result and its derivative. `unique`, `permutation` and `event` prove that inspecting positions in any permutation still finds exactly the same owner if each plan supplies the same complete path with its original labels. The planner's production of such paths is a separate obligation.
* `least` shows that finite grounded ranks characterize the least closure of rules with finitely many premises. A self loop without ground support refutes a justification based only on a positive count. [Motik and colleagues](https://www.cs.ox.ac.uk/people/ian.horrocks/Publications/download/2019/MNPH19a.pdf#page=1) address the broader recursive maintenance problem. The simple path program only answers reachability.
* Six counterexamples distinguish owners, double counting, interleaving, changed explanations, absence and cycles. [The verifier](verify.mjs) corrupts six parts of the Lean definitions and rejects each before rechecking the original. This does not formalize the whole TypeScript implementation.

## Which observations matched

| Check | Measured scope | Result |
|---|---|---|
| [Independent enumeration](oracle.mjs) | 256 directed graph transitions and 65,536 transitions with separate exclusions | 136,000 signed changes. 82,368 touched multiple reads and 28,672 first changed at the negative read. |
| Grounding | 4,096 graph and source transitions | Same reachable sets as least fixed point iteration. 48 last-source withdrawals on unchanged graphs give no answer. |
| [Production planner](binding.mjs) | All 512 transitions on two vertices for two and three consecutive edge reads | The derived algorithm and independent enumeration match the production multiset including sign, path and owner on 2,112 changes. |
| [Public API](native.mjs) | 16 graphs, 256 signed deltas, 240 edits | Every distinct pair agrees. Separate histories check exact selected explanations under support removal, toggling an exclusion, removing and restoring a ground for recursion. |
| [Property tests](trace.test.mjs) | Four properties at 3,000 runs each | Signed witness paths on four vertices, grounding, composition, stale and malformed replies all passed. |

The planner probe extracts ten private declarations from weights.ts, uses the actual model and changedEach, and observes inputs to the sink before projection. The three-read plan beginning at the third occurrence was [2,1,0]. Reversing the guard changes 1,344 owners. Testing physical positions or dropping the guard gives 1,856 extra candidates. Dropping recovery of the stored tuple fails in 326 cases. The comparison leaves within-plan enumeration and subsequent settlement outside the probe. The first independent comparison accidentally depended on object field order in the oracle's envelope. An explicit sequence of every question, reply and answer fixes that test without sorting the evidence path.

## Public order

An ordered projection must choose what survives a change in multiplicity, as illustrated by [Amarilli and colleagues, example 35](https://a3nm.net/publications/amarilli2016possible.pdf#page=1). [The new projection](project.mjs) enumerates the current proof tree in source order for a fresh preview. For the maintained relation it keeps each existing position until the last support is lost. Added supports arrive by the occurrence that owns the change, then the changed edge, then the remaining read. Each edit runs separately.

[The comparison](order.mjs) starts with a materialized query for each graph, restores after preview, performs the edits, queries again and compares to a fresh database in the resulting input order. The 240 initial, preview, restored, committed and freshly rebuilt sequences all agree with the corresponding interpretation. Recomputing the committed sequence from scratch fails 67 times. Combining the edits into one batch fails 35 times. [Longer histories](order.test.mjs) passed 300 random trials of 8–16 changes on three vertices. An initial test used an unsupported asynchronous callback. It now runs in an Effect property. No general theorem about all table histories follows from this sample.

## Cost and implication

Counting the runtime, ordered projection, data source and programs with the [same parser](../parity/cost.mjs) gives 583 + 397 + 395 = **1,375 nodes**, 53 control sites and 6,923 bytes. All programs use the same fold. The test harness, Lean proof and production probe are measured separately from runtime code. The full language still needs its other algorithms and would have to pay for any part of this evaluator kept beside them. No deletion is credited.

On a complete graph with n vertices there are n² public keys and n³ distinct two-edge paths. At n = 32 this prototype retains 32,768 successful paths. Deleting (0,0) invalidates 63, resumes zero continuations and requests 1,024 row lists. It walks surviving structure and scans the input for each request. The prototype trades retained paths and scans for a simple algorithm. A production-sized replacement would need a representation that shares common suffixes or reconstructs evidence from indexed rows. Retaining only the projected keys loses the withdrawal counts and selected reason. Restricting the order comparison to membership loses the two-edge witness.
