# The rule that decides when a planner has enough evidence

**GF.TRACE** · [Implementation](language.mjs) · [Lean result](../../proofs/trace/Trace.lean) · [Public tests](public.mjs) · [Counterexample to world agreement](world.mjs)

The search and its check agree on all 5832 tests with the same answers to each request. The same policy emitted Lion's original recursive search, decided which paths an iterative verifier should check and selected the obligations of completed searches. It reduced control sites in the measured TypeScript and JavaScript from 72 to 71 while adding at least 476 syntax nodes. This experiment is isolated from production.

## What one decision determines

Suppose either action makes the goal true. There is time to assess the initial state and the result of the first action. The planner wants the **first** cheapest plan. The [previous experiment](../forest/report.md) answered a different question about all public plans. In the present contract a tie cannot displace an earlier winner.

| Costs | Actual visits | Best observed cost | Status | Coverage |
|---|---|---:|---|---|
| 1, 1 | root, action 0 | 1 | optimal | root |
| 2, 1 | root, action 0 | 2 | incomplete | none |
| 1, 2 | root, action 0 | 1 | optimal | root |
| 2, 2 | root, action 0 | 2 | optimal | root |

[The policy](language.mjs) first excludes any pending path priced at least as high as the incumbent. Only a remaining assessment needs a budget check. A successful assessment replaces the incumbent. A blocked one ends that branch. An open one creates a child for each unused action in order. The recursive search and stack verifier share these choices. They retain separate implementations of recursion, stack order, price calculation, logging and the operations on data. Each guard has both a syntax and a value interpretation. The latter evaluates all the pure, total guard operands on already validated data. Only the chosen action can perform a read. For a finished run the same comparison determines the strict price range covered by the proof. The root is mandatory even at cost zero.

The [temporary planner](live.mjs) mounts the new source in a separate module. The [public comparison](public.mjs) mounts it only in a fresh test process. Both retain the independent world readers, the original coverage proof, the missing-root test, revision comparison, validation against a freshly restored world and the rule that only an approved verified optimum may produce a new snapshot. The family solver for larger problems remains untouched. The temporary modules are JavaScript research inputs. Nothing here installs them in the TypeScript package.

## Basis and forecasts

The [database record](../parity/prior-art.md#gftrace) contains the alternatives, assumptions, forecasts, results and critique. The existing bounds and optimization presentations already share the main computation. Ordered plan evidence offered three independent consumers and a test able to distinguish their stopping rules. Prior work changed the design in four ways.

* [Li, chapters 2 and 3](https://repository.upenn.edu/server/api/core/bitstreams/384f2b33-9a2e-4d59-a77f-434430ad652b/content#page=38) relates validation to producible interaction traces. Require a single consistent run. A verified prefix alone cannot certify an optimum.
* [Paraskevopoulou, Eline and Lampropoulos, §§4–5](https://lemonidas.github.io/pdf/ComputingCorrectly.pdf#page=8) derive producers and checkers from relations. Possible outcomes across sizes omit order, multiplicity and the exact point of interruption. Include the visit count and the transcript in the result.
* [Ager and colleagues, §1](https://www.brics.dk/RS/03/14/BRICS-RS-03-14.pdf#page=5) derive machines by representing continuations as data. Make pending siblings explicit and push them last to first.
* [McCreesh and colleagues, theorem 9](https://drops.dagstuhl.de/storage/00lipics/lipics-vol379-cp2026/html/LIPIcs.CP.2026.43/LIPIcs.CP.2026.43.html) require additional checks before a projected partial count becomes exact. Here the exactness argument depends on strict-price coverage and the maintained order. Neither their contradiction proof nor the earlier signed proof by itself establishes that condition for Lion.

The forecasts required identical emitted syntax, agreement throughout the two-action domain, distinguishing changes to the order and comparisons, rejected evidence, actual incomplete and complete approvals, preserved work thresholds for the new stack, increased work for repeated evaluation, larger total syntax and a conditional Lean proof. All eleven recorded indicators matched. The independent world disagreement below was found after forecasting.

## Results

* [All cases](compare.mjs) comprise 243 assignments of three verdicts to the five possible paths, four price pairs and six budgets. All 5,832 tests matched the [independent frontier](oracle.mjs) and the original executable Lion program. There were 7,197 visits, 4,125 completed runs, 4,952 coverage obligations, 1,707 interrupted runs and 63 interruptions with an incumbent. A separate full expansion in the properties checks the order and optimum. The larger random inputs use an independent entry for every one of the 65 ordered paths through four actions. The first generator inadvertently used only the last action for some verdicts and was replaced.
* Admitting equal-price competitors changed 240 results. Testing the budget first changed 102. Reversing action order changed 1,296. All three changes ran as valid Lion programs. In one tie all final prices agree and the third change picks action 1.
* All three implementations produced identical complete proposals and verified them across 49 problems with fixed revisions. Of these, 23 were optimal, 25 were incomplete and one was impossible. Incomplete proposals verified and failed the approval check. The solvers rejected 327 altered proposals with recomputed digests. Removing any one of five visited keys separately failed the coverage proof check.
* On the public two-action tie, the original and the new version both needed 240, 160 and 268 steps for proposal, verification and replay. Reusing the original Lion evaluator for validation instead needed 285, 205 and 313 steps. Each process checks the full value and digest at its own database identity. Across processes the comparison excludes revision, basis and digest. A distinct database rejects the proposal.
* [Trace.lean](../../proofs/trace/Trace.lean) proves the recursive and stack traversals agree on every finite ordered forest with pointwise equal deterministic assessment functions. A cut occurs exactly when the unbounded pruned traversal would make more assessments than the budget. A completed traversal selects the first minimum for nondecreasing child prices. Required and visited sets agree under an exact child relation and the final strict price test with a mandatory root. This is a statement about membership. Order comes from the separate transcript theorem. [The audit](audit.mjs) replays 26 axiom-free results and rejects 21 changes whose modified definitions type-check. The proof does not model JS evaluation, arithmetic overflow, the expression emitter, early rejection of a bad record, the world implementations, arbitrary callback effects, resource counters, external authority or executable proof objects.

## An actual failure of a premise

Declare the one-column relation r with only the rule `r(0) ← not r(0)`. Ask the planner to make `not r(0)` true with no actions and one visit. Both public queries, positive and negative, return empty arrays. [Instrumented assessment](../../../packages/core/src/modules/planning/world.ts#L371) sees no support for the negated claim and leaves the path open. [Direct assessment](../../../packages/core/src/modules/planning/world.ts#L282) turns absence of a positive row into Boolean false and negates it. It reports a goal. All three planners reject the evidence. The public call raises `LogicError`. A positive goal on the same rule and ordinary present and absent facts agree. Replacing the independent reader with the first one would hide the contradiction. The next question is how one account of positive, negative and unresolved support can distinguish these observations while preserving existing public behavior.

## Cost and replay

[The meter](cost.mjs) includes the complete affected modules and the original JSON. The original is 1,751 nodes and 10,693 bytes. With the generator, checker, adapter and comparison rival the loaded code is 2,283 nodes and 12,725 bytes. Omitting the rival's definition and import gives 2,227 nodes and 12,440 bytes. The 72 and 71 site totals count TypeScript and JavaScript controls and predicates. They exclude the 13 occurrences of the selected operators in the original JSON which the candidate still emits, and do not treat an operation expressed via a method or a table as an independent control site. No site saving at whole-language scale is inferred. The isolated deployment harness, tests and theorems are separate from both implementations.

Run from the root with locked dependencies and Lean 4.21.0 on PATH.

```sh
d=.lion/research/trace
bun "$d/compare.mjs"
bun "$d/live.mjs"
bun "$d/public.mjs"
bun "$d/world.mjs"
bun "$d/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
```
