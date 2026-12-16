# Which possibilities keep an answer out of reach?

**GF.CONFLICT** · A cooperative has one data set to publish. Each possible importer can handle two layouts. Any pair of importers agrees on a layout. The whole group cannot agree. Two groups of three already suffice to make a choice impossible. Learning one fact, such as ruling out the eastern importer, can remove both obstacles. If a fact cannot be learned for free, the same calculation tells us what an action must achieve before any layout can be guaranteed.

[Independent task and agreed observations](held.json) · [Program](language.mjs) · [Ordered plans](backend.mjs) · [Tests](checks.mjs) · [Planning proof](../../proofs/conflict/Conflict.lean) · [Disclosure proof](../../proofs/conflict/Disclose.lean)

## One rule for several questions

Represent failure by a collection of finite sets. One set in the collection means that having **all** of its members still possible is enough for failure. One failing set suffices. Discard duplicates and supersets of smaller failing sets.

* For each possible answer list the worlds where it is wrong. To rule out every answer, pick one witness from each list and take their union. Keep every minimal such union. With no available answers, every nonempty belief fails. An unreachable branch needs no answer.
* To find out what would restore agreement, pick one member from each failing set. Excluding all those members breaks every obstruction. A valid exclusion requires an observation or a permitted operation. Assuming a world away is not evidence.
* Take a command with possibly many outcomes. One possible start with no transition defeats it. Otherwise, consider each public reply separately. For a later failure to occur after that reply, every member of a later failing set must have a possible predecessor giving **that same reply**. Pick a predecessor for each member. A single predecessor may suffice for many members. Use the same union and minimization. Combining destinations across different replies would miss conditional plans.
* With one more step available, defeat every immediate answer and every command. This repeats the same rule. Stop when the families describe the same upward closed set. On n states at most 2ⁿ−1 nonempty beliefs can change from losing to winning. Each can change only once.
* To explain an observed result, record how each rival with a different answer differs on the tests one is allowed to fix. Select one test per rival by the same construction. A rival with no observed differences makes explanation in those terms impossible. When there are no rivals the empty explanation works.

Concretely, write down three worlds. Each answer is valid at two of them. A read reports whether the current world is 0 and leaves it unchanged.

```sh
bun .lion/research/conflict/language.mjs '{"states":3,"initial":[0,1,2],"answers":[[0,1],[1,2],[0,2]],"commands":[[[0,1,0],[1,0,1],[2,0,2]]]}'
```

At depth zero only {0,1,2} fails minimally. Excluding any one world suffices. At depth one there are no failing sets. On reply 1 return either of the two answers valid in world 0. On reply 0 use the one valid in both 1 and 2. Replacing the first 1 in the transition list with 0 hides the distinction and makes a plan impossible at every depth.

## What the proof adds

The old [common answer observation](../behaviour/unified.md) already gives the three-world counterexample. The new result is an executable way to propagate a **family** of those counterexamples through changes of state and repeated observation. A finite list of commands, replies, answers and worlds supplies the universe. `Arena.noPlan` relates the result at any budget to [the original strategy](../../proofs/strategy/Strategy.lean) on a complete presentation with the right goal and represented belief. The offset of one accounts for the final return. `Arena.stop` justifies the one-direction containment check used in execution. `sufficient` derives agreement from separating tests. `converse` recovers the upward closure of the original failures from sufficient sets by complementing membership. The [audit](audit.mjs) checks 26 axiom-free statements and rejects 24 type-preserving changes. Lean verifies these laws on the mathematical representation. Translation to JavaScript, validation of the universe and correspondence with the actual Lion observations are separate obligations.

This representation loses labels and order. Reversing the three answers above initially looked like a test that would change the ordered plans. Both output trees and every cost row remained identical. The two permuted answers agree on both reachable reply sets. The basis of the certificate changes. Swapping the first two answers instead changes a returned tree. Reversing the edges changes branch order. Adding one duplicate edge preserves the trees but adds a path on replay. Each case has the same failure families. Keep the original labels, order, multiplicity and basis for these observations.

## Independent comparisons

* The [held-out case](hold.mjs) uses an importer with no index. The plan must stage and activate one before inspection. Initially {indexed north, east, west} and {unindexed north, east, west} block agreement. At budgets one and two only the second remains. At three neither remains. Removing the staged activation transition leaves that conflict forever. An independent evaluator used the earlier history enumerator to fix depth, all trees and all ordered traces, then checked each of 15 initial subsets for each case. Exact agreement includes all ten optimal plans and seventy traces. The input and expected output are pinned together.
* [Public compositions](observers.mjs) predict the selected record using the producer policy, then apply the consumer on that record. The eight combinations of fact, hypothetical fact, union and intersection with two orders agree. Structural equality gives one class. Reading keys gives two, the proof projection three, the explanation projection four and a higher-order key reader two. Each complete proof and explanation groups these cases into six classes. The five projections have 0, 16, 20, 24 and 16 minimal conflicting pairs respectively. Testing all 32 subsets confirms the derived sufficient projections. Retaining the first or last record is still a producer policy. The [reference defect](../witness/report.md) is retained.
* Every Boolean function on three features at each actual world gives 2,048 questions. Exhaustive comparisons give 2,720 minimal sufficient feature sets and 3,856 minimal changes. There are 3,312 cases where a proposed change contains a minimal change but restores the original answer. The family describes whether an allowed set of edits **contains** a successful edit. Always check the actual resulting state.
* [The game census](compare.mjs) matches all 131,072 two-state cases and 292,420 reachable belief rows, including 23,177 winning starts, all 25,386 optimal trees and 70,240 ordered traces. The verifier rejects 131,072 altered prices as well as altered commands and missing branches. Four selected indices agree in a family with 2²⁵⁶ plans. An eight-answer question with disjoint pairs of rejecting worlds requires 256 minimal conflicts. In general n such pairs give 2ⁿ. Time and storage for the full family can be prohibitive.

## What became simpler

There is one calculation for the minimal obstacles to a common answer, for removing them, for evidence sufficient to rule out all counterexamples and for failure after a public action. The planner can derive feasibility for all starting beliefs together. In the [matched implementation](backend.mjs) the new calculation replaces the price producer. The signed solver is still needed by the existing rule API. The signed checker, public rule readers, output ordering, certificate and indexing remain. With those contracts the total increases from 3,266 syntax nodes, 185 control and comparison sites and 14,179 bytes to 3,948 nodes, 199 sites and 17,477 bytes. The one-time builder adds 300 nodes, 2 sites and 2,079 bytes. The additional explanation outputs have no matching routine in the old price producer. The comparison supplies no evidence of an overall implementation reduction or preservation of unrestricted Lion.

[Prior work and the recorded choice](../parity/prior-art.md#gfconflict) compare reasoning about individual distinctions with the more discriminating test of shared action. [Javdani et al., theorem 1](https://proceedings.mlr.press/v33/javdani14.pdf#page=4) address overlapping decision regions. [De Wulf, Doyen and Raskin, theorem 12](https://lsv.ens-paris-saclay.fr/~doyen/papers/Games_of_Imperfect_Information.pdf#page=6) compute safety with imperfect information. Here the aim is finite successful termination. [Ignatiev et al., theorem 1](https://alexeyignatiev.github.io/assets/pdf/inams-kr21-ea.pdf#page=2) relate sufficient conditions to minimal changes. [Gatterbauer and Meliou, section 2](https://www.usenix.org/legacy/events/tapp11/tech/final_files/Gatterbauer.pdf) discuss witness selection. [Ranzato and Tapparo, theorem 5.4](https://www.math.unipd.it/~ranzato/papers/esop04.pdf#page=11) relate preservation to the admitted operations. Pairwise distinction works for the single-valued projections but cannot capture the shared layout decision. Keep the derivation and its scope. A new complete implementation must delete existing policy and charge its replacement.

```sh
bun .lion/research/conflict/hold.mjs
bun .lion/research/conflict/checks.mjs
bun .lion/research/conflict/verify.mjs
LION_RUNS=3000 bun x vitest run --config .lion/research/conflict/vitest.config.mjs
```
