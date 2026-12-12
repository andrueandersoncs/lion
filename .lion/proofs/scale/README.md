# Checking families of changes

Implementation `16fbfdebb` was checked against `b42652311`. The full local suite ran on the implementation commit. The proof, independent cut and view probes and log reconciliation were added separately. From the root with the workspace built, run the following commands.

```sh
bun .lion/proofs/scale/check.ts
bun .lion/proofs/scale/cuts.ts
bun .lion/proofs/scale/views.ts
bun .lion/proofs/scale/oracle.ts
bun .lion/proofs/scale/bench.ts
bun packages/cli/dist/bin.mjs packages/core/src/modules/tests/family-model.json
bun packages/examples/make-true.ts
bun run verify
```

## Why the certificate works

The problem fixes an initial view, positive integral prices and single-use edits. In the supported fragment the chosen subset determines each base tuple. An insertion can provide it, a retraction can remove it, and opposite effects on a tuple disqualify the fragment. Each tuple in a recursive rule has a Boolean condition. Conjunction combines matches, disjunction combines derivations and negation observes a completed lower stratum. Specializing to any one assignment recovers the ordinary relational operations. Iterating from the facts yields the least fixed point by induction on derivation depth. Only consumers of changed tables are rescheduled, though their joins still scan complete inputs. A fixed variable order shares equivalent suffixes. Costs and ties retain every original action identity.

A safe final state can be unreachable. The solver computes the family reachable by adding one unused edit through safe prefixes. If safety is downward closed, all subsets of a safe state are safe and every safe state is reachable. Price minimization keeps every cheapest goal assignment, including the requirement that a skipped variable be absent at positive price. Reverse closure identifies prefixes of these winners. Taking the first possible next action in input order gives the first minimum-cost sequence.

The separate [checker](../../../packages/core/src/modules/planning/check-cuts.ts) accepts two sets A and B encoded as a shared decision diagram. It checks the following conditions without calling the optimizer.

1. A contains the empty assignment, is safe, and contains every safe one-edit successor of its members. Induction on prefix length puts every reachable state in A. The minimum price over goals in A is a lower bound. If there are none, the goal is impossible.
2. A concrete witness must achieve this bound. A fresh Lion session replays the edits, checks each constraint and reconstructs each consequence and the final proof. Together the lower bound and witness prove optimality.
3. B lies inside A, covers every goal at the bound and includes all predecessors in A of its members. Reverse induction puts every optimal prefix in B. A lexicographically earlier winner must first differ at an earlier unused action leading into B. The checker rules out each such choice. Strictly positive prices exclude proper extensions tied with the witness.
4. Exact reachable sets and the reverse closure of tied optima satisfy these checks. Extra states in an inductive certificate can make the lower bound too weak or obscure the tie order, in which case the checker refuses it. Impossibility requires an empty B.

The checker reconstructs the model and checks closure by fixing each action bit. It shares the compiler, tuple translation and Boolean primitives with the solver. A bug in those components could affect both. The kernel proof in coverage checks the inventory of obligations. Verifying a proposal requires the full checker. The [behavioral model](../../../packages/core/src/modules/tests/family-model.json) separately checks additive price induction, a bounded variant with an injected missing payment detected at depth one, fair progress and a five-state two-order refinement. These models do not formalize every line of the implementation.

## Independent checks

* For three edits the optimization oracle compares 98,304 objectives, initially safe guard tables and price combinations with permutation search. It found 36,675 changes, 49,152 already true and 12,477 impossible. Then 96 independently seeded four- and five-action Lion programs matched the full ordered solver on status, cost and witness, including intermediate consequences. Both answers were checked. The reference visited 1,730 prefixes.
* For two edits the cut oracle submits every pair of Boolean cuts, every path or impossibility claim, every goal, every initially safe guard table and three price profiles. Of 589,824 submissions, 806 were accepted and 589,018 rejected. Every accepted answer matched an independently computed optimum and all 384 problems had an accepted proof.
* The view probe uses 32 alternatives and checks scoped rules, query, find, why, proofs, assumptions, historical and filtered reads, isolated replay, merged snapshots, partial reads and journal excision. The mutation sample rose from 10 of 20 caught to 20 of 20 after strengthening the properties. It samples changed lines. The decision review used an independent local reviewer. No external model or paid worker ran.
* The [Lion receipt](../scale.lion.json) checks that all expected observations are accounted for. The checker matches the 18 local commands, checks row hashes, removes each observation in turn and injects unexpected, failed and conflicting observations. It rehashes saved captures and checks [research](../../research/scale/report.md) against source excerpts, implementation anchors and the seven requested methods. Passing a local capture directory rehashes the remaining workspace, browser, property and research logs. A receipt cannot establish that an arbitrary log is truthful.

## Workloads

Apple M4 Max, Bun 1.4.3, five timed samples after a warm-up in each of two runs. Each cell with paired times gives the two medians in milliseconds. Planning includes its own certification. Verification starts from the public proposal and includes replay. Sizes are UTF-8 bytes of serialized coverage and of the entire proposal respectively. The complete samples are in [run one](bench2.log) and [run two](bench3.log). The runner gained explicit array bounds checks and formatting between runs. Both produced identical non-timing, non-memory observations.

| Workload | Choices | Result | Plan ms | Verify ms | Coverage bytes | Total bytes |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| All required | 128 | 128 edits | 158.7 / 154.6 | 157.6 / 152.0 | 2,977 | 165,842 |
| All required | 256 | 256 edits | 471.7 / 465.7 | 459.6 / 462.2 | 4,001 | 389,970 |
| Reverse prerequisites | 32 | 32 edits | 252.7 / 237.4 | 250.7 / 238.5 | 2,827 | 308,967 |
| Shuffled weighted path | 100 | 53 edits, cost 181 | 229.2 / 202.0 | 201.2 / 186.5 | 3,316 | 81,245 |
| Circular prerequisites | 32 | impossible | 5.0 / 4.8 | 3.6 / 3.4 | 2,509 | 2,788 |
| Lion import graph | 28 | 5 edits, cost 59 | 39.0 / 40.4 | 34.0 / 31.5 | 2,612 | 49,308 |

The ordered reference on an unavailable goal took 1,957 prefixes and 873,168 bytes at six edits. At seven edits it stopped at 2,048 prefixes with an incomplete answer. These are single reference probes. Both symbolic answers proved impossibility, each recording only the root prefix. The family solver still performs symbolic work. The logged subset counts are unconstrained upper bounds. For example, 32 bits describe 4,294,967,296 subsets but only 33 prefixes of the reverse chain are reachable.

The weighted path optimum was checked by a separate graph recurrence. The Lion import workload used 1,001 imports from 215 core files, projected onto eight components with 28 directed intercomponent pairs. Enumerating all 40,320 component orders independently confirmed the minimum cut price. Replay preserved reachability from logic to errors and removed cycles in this graph. It does not certify a TypeScript rewrite.

The Factory run injected seven bypasses and three unresolved worker references into a temporary copy of the repository workflow. With 23 permissions it found ten edits at cost ten. End-to-end medians including full projected verification were 925.4 and 915.4 ms. The coverage was 2,879 bytes and the proposal 127,521 bytes. All eight obligations passed. The approved replay left the file unchanged. Permissions for worker replacement must be explicit. Full Factory verification can reject a graph optimum. Approval yields a snapshot and never starts workers.

## Costs and limits

After each paired sample the process RSS ranged from 211 to 347 MiB across the runs. These whole-process snapshots include other work. They cannot isolate solver memory or establish a peak. Core grew by 870 non-test lines, 90 functions and 250 paths through functions with four additional host files. The interop grid gained 18 matches and retained its two exceptions. All 25 documentation examples agreed. A separate general benchmark saw the goal-as-value workload go from 49.9 to 54.0 ms (0.92×) in one comparison. The run does not establish causation or sustained throughput.

The request limit is 256 actions and 2,048 concrete prefixes. Up to three edits retain ordered traces. Unsupported forms such as keyed relations, computed relations or opposite writes, exhausted diagram budgets and insufficient witness budgets return to ordered enumeration. A diagram context bounds node identifiers below 200,000, charges up to four million work units and limits intermediate join rows to 50,000. Sandbox exhaustion propagates. Width, joins, replay and evidence can grow rapidly, and arbitrary problems can remain exponential. An incomplete answer cannot authorize replay. Use trusted input programs and recheck against the exact current view, revision, permissions, prices and constraints.
