# Deriving a selected answer from the order of replies

**GF.WALK and GF.EMIT.** The [new indexed search](progress.mjs) returns the same serialized success certificates and the same counterexamples as Lion on all 4,374 inputs of the [recursion study](../cycle/report.md). It has 36.2% fewer JavaScript syntax nodes and 47.3% fewer control sites in this operation. Some production helpers serve other clients too. These savings apply to this slice of behavior. They cannot be subtracted directly from the whole package.

## Why truth leaves something unresolved

A graph with a single edge from zero to one, no outgoing step at one and a goal at two admits both the constant zero loop and a path to the constant one loop when waiting is allowed. An implementation must decide which to show. Reversing component order changes 234 reports. Reversing member order changes 1,836. For tied paths via one or two to a loop at three, reversing the first two outgoing edges switches the prefix from [0,1,3] to [0,2,3]. Even object key order differed initially on the empty graph. The corrected emitter preserves the sequence of fields, and the [test](cross.mjs) compares serialized responses as well as deep equality.

The [ordered interpreter](walk.mjs) takes one request per newly observed vertex. Nested work finishes before its parent continues. Queued work starts in order of arrival. A record of the first reply reaching each vertex supplies a shortest prefix in the queued interpretation. Nested evaluation records when a vertex was first visited and when its children finished. The distinction between traversal effects and their order follows [work on staged traversal](https://www.cs.ox.ac.uk/people/jeremy.gibbons/publications/traversals.pdf#page=1).

[Tarjan and Zwick](https://arxiv.org/pdf/2201.07197#page=3) discuss the two orders in depth-first search and algorithms for finding components. The new interpreter runs a second traversal over the reversed edges, beginning with the vertex that finished last. Each new seed gives a class of mutually reachable vertices. To recover the original order, reverse the list of classes and put their members in reverse order of discovery in the first traversal. Only the first pass requests neighbors from the caller. The second uses retained replies. This traversal needs storage for the transposed graph.

For an outstanding obligation, search the non-goal region in this order. A component must have a cycle. If an action required by fairness cannot occur in the component, weak fairness excludes the entire component when the action is always enabled. Strong fairness removes the enabling states and reopens the remaining question. For a surviving component, visit the first required changing edge or a point where that action is disabled, then return to the starting state. At least one edge must be traversed. The same scheduler, with queued work, selects the connecting paths.

## Evidence

[Order.lean](../../proofs/walk/Order.lean) proves equality of ordered lists under explicit conditions. The first depth-first traversal supplies valid nested intervals, correctly examined edges and leaders with the earliest entry in each class. Each second traversal must visit exactly the still available vertices reachable in the transpose. The stack comparison assumes pushes in discovery order, correct leader detection, one close per leader, only members of the right class popped at that close and an empty final stack. These obligations are not discharged for arbitrary TypeScript executions. Sixteen checks use at most propositional extensionality and quotient soundness. Twelve substituted faults fail. The proof adds 420 lines and 18,268 bytes.

[The graph check](graphs.mjs) compares the exact sequences of members and classes on all 65,536 directed four-vertex graphs, self edges included. It also checks membership independently by mutual reachability. The 262,144 requests for targets have the original order. Member reversal changes 56,848 answers. Class reversal changes 39,840. Both a 30,000-vertex path and ring work without recursive calls on the host stack in the component traversal. The fairness algorithm can still nest calls when it prunes vertices. All 15 public cases agree by value after converting their concrete step tables to indexed graphs. Eight properties passed 3,000 trials each, including iterator cleanup, effects on an unread target and evidence under different state names.

## What it costs

[The counter](cost.mjs) follows referenced values from the indexed checker. It includes the complete production functions even where several callers share a helper. The new code includes its command-line entry. Each operation assumes an already indexed valid graph. Input exploration, validators, symbolic search, general temporal logic, refinement and tests are separate. The JavaScript comparison removes static types from both programs.

| Indexed search | Source nodes | JavaScript nodes | JavaScript lines | Control sites | Cognitive score |
|---|---:|---:|---:|---:|---:|
| Current Lion | 2,834 | 2,441 | 351 | 91 | 119 |
| [First traversal program](initial.mjs) | 1,689 | 1,689 | 259 | 48 | 75 |
| [Reusing reachability](progress.mjs) | 1,557 | 1,557 | 237 | 48 | 74 |

The first answer builder scanned all edges once for each reached vertex and searched an action list for each edge. The revised one retains membership from the initial search and assigns action indices on the first visit in input order. In [the work test](emit.mjs) a 512-state chain goes from 262,654 source edge reads to 1,022, even with distinct names and reversed declaration order. These are array slot reads. They exclude work on the adjacency structure, which can be revisited in the fairness and path searches.

Each [timing run](bench.mjs) alternates the first implementation, discards three warmups, then takes the median of 11 samples per operation. Short cases are batched. Values below are milliseconds for 4,096 states on the local host with other work in progress. A fresh run can differ. The two reference columns show the corresponding baselines.

| Input | [First baseline](../../proofs/walk/initial.json) | First | [Second baseline](../../proofs/walk/reuse.json) | Revised |
|---|---:|---:|---:|---:|
| Chain | 2.2354 | 15.1587 | 2.5630 | 2.4670 |
| Chain with reset | 2.2104 | 1.9732 | 2.3215 | 2.3099 |
| Chain with weak fairness | 3.0473 | 16.1306 | 2.8282 | 3.8592 |

The fair chain still takes about 36% longer. The verifier checks the retained workloads and result digests, without treating elapsed times as a proof. This implementation has no general proof of full object identity, callback reflection or resource behavior in place of production Lion.

## Replay

```sh
d=.lion/research/walk
bun "$d/progress.mjs" '[{"states":[0,1,2],"initial":[0],"pIndices":[0],"qIndices":[2],"edges":[{"from":0,"action":"work","to":1}]}]'
bun "$d/verify.mjs"
bun "$d/bench.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
```
