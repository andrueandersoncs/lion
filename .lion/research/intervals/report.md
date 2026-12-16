# Which facts keep the answer true?

**GF.INTERVALS** · [Full assessment](../parity/report.md) · [Program](offers.json) · [Calculation](intervals.mjs) · [Lean](../../proofs/intervals/Intervals.lean)

The conditions for an answer also give every change of least cost that makes it true. This works for stable choices from independent facts with a separate nonnegative cost for each allowed insertion or removal. The implementation derives those conditions by calling the ordinary Lion rule on small groups. It has no second definition of who wins a bid.

In [the example](offers.json), three vendors are active. V3 bids 6, V4 bids 3 and V1 bids 8. The ordinary query returns V4 and V1. Any set containing these two among the nine available offers gives the same result. To make V7 and V1 win, V7 must participate, V4 and V5 must stay out and V1 must participate. V8 can bid the same price as V7 because the lower vendor number wins. Only two changes are needed from this starting point. Remove V4 for 1 and add V7 for 2. The other offers stay as they are. [The independent check](native.mjs) also uses Lion's public planning, verification and replay functions on positive prices.

## What is shared

Call the ordinary answer to world X the value f(X). A world is a set of rows. An interval [L,U] contains every world that includes L and is contained in U. A family of labelled intervals is exact if it covers every world and every interval gives the right answer everywhere inside it. Overlap is harmless.

1. For each L of at most k rows compute f(L). Include row i in U precisely when f(L ∪ {i}) = f(L). Save [L,U] with label f(L). The empty group has its own label, null.
2. For a complete world read the labels containing it. Each matching interval explains a sufficient set of facts to retain and competitors to exclude. A sufficient explanation need not be minimal.
3. For an incomplete or hypothetical world [A,B], require A ⊆ B. Retain the labels where L ⊆ B and A ⊆ U. The union A ∪ L witnesses intersection. A possible outcome passes a test on at least one label. A guarantee requires a nonempty result and success on every label. An inconsistent input gives no labels, distinct from the one null answer of the empty group.
4. For a target, keep the intervals with that label. From the current set S, add L ∖ S and remove S ∖ U. Discard the interval if a required change is forbidden. Every other edit costs at least zero. Keep every interval attaining the least cost, fixing optional bits at their current values except where changing them is free. This describes all cheapest endpoints. It does not enumerate orders of executing a sequence.
5. Check the materialized cover against the original question by reconstruction. Check a proposed repair against the current question, starting state, allowed changes and prices. The executable compares canonical records. It grants no authority to perform the actions. A fresh session must revalidate native plans.

## Why the small queries suffice

[GF.BREADTH](../breadth/report.md) establishes that one winning occurrence per distinct stable selection suffices to reproduce a result. That alone says nothing about the other rows that can be added. [Kempner and Levit, theorem 2.18](https://arxiv.org/pdf/2107.08556#page=7) characterize interval partitions for uniquely generated violator spaces. Hiding a winning key can identify outputs from several different intervals. We tested a cover that permits this overlap before considering a more general decision diagram.

[The proof](../../proofs/intervals/Intervals.lean) separates two conditions. A cover with lower sets of size at most k exists exactly when each world has such a subset preserving the answer on every intermediate world. Constructing the upper sets by single additions is exact precisely when that support property holds and the additions harmless separately at each small set are harmless together. With fixed orders, retain one winner for each field. To prove the second condition, take the winner of a field in the enlarged group. It wins already on the lower set plus that row. Its separate displayed value must therefore agree with the old one. This argument survives hidden keys. It requires the observation of each field separately.

Apply the target test **after** building the cover. The predicate that both permits are present stays false when either is added alone to the empty set and becomes true when both are added. Also, two singleton groups both displaying depot 17 can diverge on adding the same competing contract. One stays at 17 and one chooses 31. [The held-out example](held.mjs) retains both supports.

[Makhija and Gatterbauer](https://arxiv.org/pdf/2212.08898#page=1) relate deletion of query witnesses to resilience. Here an insertion can supply the very witness we need to keep, alongside deletions blocking rivals. [Huang and Darwiche](https://users.cecs.anu.edu.au/~jinbo/05-aaai.pdf#page=5) compute minimum cardinality across alternatives and decomposable conjunctions. Within one interval the changed coordinates are disjoint. The least-cost claim follows from the forced coordinates, including asymmetric prices, forbidden directions and all zero-cost ties. A bundled action can achieve both changes for 3 where the separate prices total 4. An action model is essential.

## Scope and measurements

The [input check](../breadth/groups.mjs) admits a direct relation, a single group of distinct safe integer tuples and fields built from min, max, argMin and argMax. Keys, values and tie order must stay fixed under restriction. A general effectful computation, integrity constraint or join has no such guarantee. The checker counts distinct field expressions for k. Repeating the same selector repeats the same output. The Lean list theorem takes one slot per selector. The proof concerns mathematical operations, not a refinement of the host, the JSON parser or the JavaScript evaluator. [The audit](audit.mjs) checks 25 axiom-free results and rejects 21 type-preserving changes.

| Workload | Observation |
|---|---|
| One complete input | One ordinary query is enough |
| All possible nonempty labels only | 45 ordinary queries on groups of size one and two |
| Reusable cover | 129 distinct nonempty inputs up to size three, 46 intervals, 42 labels including null |
| Exhaustive oracle | 512 complete worlds, 19,683 consistent partial worlds and an inconsistent control |
| Positive directional prices | 21,504 reachable requests, no tied endpoints |
| Prices including zero | 21,504 reachable, 12,672 with ties, at most 32 endpoints |
| Restricted directions | 4,960 reachable out of 21,504, no tied endpoints |
| Independent second application | 64 worlds and 11 fixtures |
| Live native comparison | All 512 displays, four verified reachable requests and one verified impossible request |
| Invalid inputs and evidence | 16 rejected changes including stale rule, omitted interval and fabricated price |

[The oracle](compare.mjs) scans all endpoints and compares sets, including ties. Native costs must be positive and its sample uses its own price schedules. Native verification was not run on all 64,512 mathematical requests. Six property checks ran 3,000 trials apiece. The twelve recorded forecasts agreed with the observations. The reduction in query inputs applies to building the complete table. It makes no elapsed-time claim. For n facts, construction may require every subset through size k+1. The lookup scans the resulting intervals. At high width an exhaustive table can be cheaper.

Retaining [the previous system](../breadth/report.md) and adding this calculation costs 995 more syntax nodes, 70 control and comparison sites and 4,590 bytes. [The full build](system.mjs) reaches 563,054 nodes, 25,087 sites (25,119 conservatively) and 4,675,809 bytes against 580,803, 29,310 and 4,691,475 respectively. It reconstructs the existing package with 469 compared files and 57 published files under the same assumptions as [GF.SEED](../seed/report.md). That equality covers the inherited implementation. This new client leaves the general planner, proof checker and evaluator intact. An equally factored native client could use the same calculation. The result justifies sharing a definition for this domain. It supplies no evidence that independent implementation rules disappeared across Lion. A stronger comparison must displace existing mechanisms and charge their replacements.

## Reproduce

Run from the repository root with the built workspace, Lean 4.21.0 and Bun.

```sh
bun .lion/research/intervals/intervals.mjs .lion/research/intervals/offers.json
LION_RUNS=3000 bun x vitest run --config .lion/research/intervals/vitest.config.mjs
bun .lion/research/intervals/verify.mjs
```
