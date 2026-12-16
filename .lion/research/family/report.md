# Sharing inference between queries and weighted plans

**GF.FAMILY** · The same [rule interpreter](closure.mjs) now handles sets of worlds encoded either as columns of bits or as decision diagrams. This removes the explicit enumeration of all assignments from the planning path. It does not preserve public resource limits. The production implementation remains unchanged.

## A small program that distinguishes the implementations

The [recursive example](cases.mjs) asks how to reach vertex 0 from itself by a nonempty path. Edits add edges 0→1, 1→2, 0→2 and 2→0 for prices 1, 1, 5 and 1. With no outer limit both engines pick actions 0, 1 and 3 for cost 3. A direct edge to vertex 2 would cost more. For the same live database, request, proposal and digest, [the public evaluator](public.mjs) gives these thresholds.

| Expression | Minimum maxSteps in Lion | Minimum in candidate | Candidate error actual at Lion's minimum |
|---|---:|---:|---:|
| plan/make-true | 1,346 | 2,370 | 1,584 |
| plan/verify? | 814 | 1,326 | 1,052 |
| plan/replay | 1,053 | 1,565 | 1,087 |

Each trial checks both thresholds and their immediate predecessors with evalLionSync and the Effect interface, including the final metrics on error. The [planner factory alone](limit.mjs) takes one fewer step on the first call. The target of the single replaced binding changes inside a fresh Bun process. The public functions retain their identity, arities and execution environment. The unmodified installed package independently checks the baseline. The resource disagreement already suffices to reject full parity. The tests do not decide equality of stack observations, timeouts, cancellations or every other limit.

## Decision and predictions

Keep ordinary signed queries and the earlier public games working through one derivation procedure, then ask whether that procedure can also solve planning examples with up to 256 edits. The 32 input slots of the earlier explicit interpreter already exceed what is practical to enumerate. Another small finite reachability study would exercise fewer new observations. A symbolic representation risks large diagrams, changes in grounding and extra work in the caller. Retain the existing optimizer and ordered replay to isolate the contribution of the truth calculation. Charge for them on both sides. The earlier name, assumptions, forecasts and later critique are in [the project index](../parity/prior-art.md#gffamily).

The forecast was agreement on the earlier tests, every seeded assignment, proposal, order and scale result, a projection theorem, differences in work and larger joint source. The last forecast failed on both syntax nodes and bytes. It holds for control and comparison sites alone. The original belief did not fix which source measure would decide a split, so the ledger gives it no credit.

## Construction and prior work

* [Shahin, Akhundov and Chechik, theorem 1](https://d197for5662m48.cloudfront.net/documents/publicationstatus/160998/preprint_pdf/9474a1cfcf079295d6144f1e84eca331.pdf#page=6) connect presence conditions with projection for positive Horn rules. Negating a derived premise needs an additional argument. Give each action a distinct input even for two edits to the same tuple. Lift union, intersection and complement to sets of assignments. Keep the earlier alternating treatment of negative premises.
* [Deutch and colleagues](https://openproceedings.org/2014/conf/icdt/DeutchMRT14.pdf) give a polynomial circuit bound for positive Boolean provenance in theorem 2. That bound does not transfer to decision diagrams. Here a node answers a membership question. A canonical membership function cannot identify the first proof, all of its occurrences or their costs.
* [Burch and colleagues](https://www.cs.cmu.edu/~modelcheck/ed-papers/smctsab.pdf) motivate a symbolic fixed point. [Bryant, theorem 1](https://www.cs.cmu.edu/~bryant/pubdir/ieeetc86.pdf) is the direct reference for uniqueness under a fixed order. The earlier signed study already cites this theorem. Its application here was checked during review. We require one manager with exact interning. No small diagram bound follows.
* [Wehrle and Helmert](https://ai.dmi.unibas.ch/papers/wehrle-helmert-icaps2012.pdf) distinguish conditions for discarding orders. Definition 2 separates commutativity from a weaker noninterference condition. The original forecast's general language about independence is too strong. The experiment uses just the concrete implication that sharing an endpoint does not entitle us to discard a prefix. A safe endpoint may have no safe order.
* [Dold and colleagues](https://ai.dmi.unibas.ch/papers/dold-et-al-icaps2025.pdf) exclude strictly cheaper plans in theorem 1. We also need the same choice among ties. Keep the existing cost, proof of coverage and basis checks. A path of the right cost alone would be an inadequate observation.

[Grounding](ground.mjs) computes candidate tuples from positive joins before instantiating negative tests. It can expand impossible combinations. It supports compiled scalar relations, equality on bound values, stratified negation, existential queries and compatible invariants. It defers unsupported shapes and opposed writes to the existing bounded search. [The adapter](model.mjs) constructs the Boolean columns, requires both truth bounds to agree and preserves safety for protected rows. Observing a row alone imposes no safety requirement. The [proof](../../proofs/family/Family.lean) checks pointwise projection, the ordered scan over heads and bodies, fixed-order reduced trees, equality for early stopping and a prefix counterexample. Thirty results use no axioms. Twenty targeted changes fail. The proof assumes the algebraic operations and input wiring. It does not verify the JavaScript grounder, diagram caches, pricing, search, clocks or budget behavior.

## Independent observations

[Earlier programs](previous.mjs) run in a temporary module tree without the original signed interpreter. All recorded observations agree, including 6,144 ground queries, 15,360 edit requests, 131,072 binary games and 421 grant inputs. The [comparison](compare.mjs) also checks full proposals, both verifiers in both directions, an altered cost and a changed revision. Of 111 cases, 110 used symbolic models on both sides. The opposite-write control used the ordered fallback.

| Input | Public results with no outer step limit | Independent check |
|---|---|---|
| 96 seeded problems | 63 changes, 19 already true, 14 impossible, 114 edits | All 2,304 assignments agree on goal and safety with the truth table. Every ordered exhaustive result agrees. |
| Nine controls | Includes recursive joins, negation, different prices for duplicate actions, protected rows, forbidden prefixes and incomplete search | 128 assignments agree between engines, with outcomes and order checked against independent expectations |
| 256 required edits, 32 reversed prerequisites | Costs 256 and 32 | Prescribed paths and all coverage cuts |
| Circular prerequisites, unavailable goal | Both impossible | Forced blocked order or missing producer |
| 100 weighted choices | 53 actions costing 181 | Independent path cover recurrence checked against all subsets on small inputs |
| Core import graph at 377bac0c | Five edits costing 60 among 28 actions | All 40,320 component orders, retaining the required dependency |

The seeded model calculation charges 91,648 steps in Lion and 405,504 here. Charges differ on all 96. The native diagram manager bills batches of 256, including operations used by later search. The grounder itself does unmetered work. The manager's cache, allocated nodes and position in a batch can affect the next operation and its fallback. Installing the final Boolean roots cannot reproduce those observations by itself.

## What the implementation costs

[Count](cost.mjs) all core inputs and extraction support, plus the same signed adapter, game compiler, game checker and grant adapter on each side. Replace only lineage.ts and the earlier signed evaluator. Keep the rest of the core including the solver, replay, optimizer and diagram manager. The new CLI and temporary linking harness are separate, with a second total charging both solely to the candidate. Verification and fixtures are separate from the delivery count. No public syntax or user obligations disappeared.

| Scope | Syntax nodes | Control and comparison sites | Bytes |
|---|---:|---:|---:|
| Core and extraction | 580,803 | 29,310 | 4,691,475 |
| Same combined scope before | 584,721 | 29,563 | 4,710,578 |
| Combined scope after | 584,688 | 29,572 | 4,710,551 |
| Including CLI and test linker | 584,987 | 29,579 | 4,712,513 |

Seven alternating timed batches after a warmup ran makeTrue on the 105 seeded and control inputs. Medians were 1,032 and 1,006 ms with overlapping ranges of 947–1,160 and 928–1,113 ms on this machine during concurrent work. Timing is separate from charged steps. No performance gain is established. The cost comparison concerns the measured scope only. A 33-node saving here cannot satisfy either full parity or substantial simplification.

## Reproduce

Run at the repository root with built packages and Lean 4.21.0 on PATH. The CLI verifies proposals without applying edits.

```sh
d=.lion/research/family
p=$(bun -e 'import {controls} from "./.lion/research/family/cases.mjs"; console.log(JSON.stringify(controls().recursion))')
q=$(bun "$d/run.mjs" "$p")
bun "$d/run.mjs" "$p" "$q"
bun "$d/public.mjs"
bun "$d/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
bun "$d/cost.mjs"
```

Eight properties passed at 3,000 trials each. The installed prefix property caches at most 72 distinct inputs. The public comparison has twelve pairs of caps. The full test suite includes negative and duplicate inputs. The first test generator referenced an unavailable tuple constructor and ran no tests. It was replaced with the schema generator before counting trials.

For the next comparison, derive the observable order and charges from one description of each transition. A second native run solely to supply billing retains the original implementation and duplicates work. Require the recursive example, including its errors, as a control for any replacement. Apply the same test to operations beyond the planner before giving the design whole-language credit.
