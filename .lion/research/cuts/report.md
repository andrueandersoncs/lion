# From a reason to a cheapest change

**GF.CUTS** · [Sources, assumptions and tests](../parity/prior-art.md#gfcuts) · [Study register](../../../factory/project.json) · [Combined assessment](../parity/report.md)

Every sufficient reason for a claim is an obstacle to making it false. If a proposal leaves the claim true, ask why. At least one fact in that surviving reason must go. This turns an ordinary positive answer into a condition on **every** successful change. It lets a search find every cheapest withdrawal without first listing all explanations.

The qualifier *sufficient* matters. A saved Lion proof can depend on a fact that does not appear among its leaves. Also, two proofs can answer the same question and behave differently after an edit. We kept production Lion and its choice of explanations intact. The experiment runs in memory against core at `377bac0c42ec2cbccbf5e6eecebe6adaeceb6390`.

## What the caller writes

```sh
q='{"supports":[[0,1],[1,2]],"prices":[1,2,1]}'
bun .lion/research/cuts/live.mjs "$q"
bun .lion/research/cuts/live.mjs "$q" 3
bun .lion/research/cuts/language.mjs "$q"
```

All facts start present. Each inner list is a conjunction sufficient for the claim. One intact conjunction suffices. Prices are indexed by fact. A caller specifies the positive rules and prices once. The [live client](live.mjs) generates ordinary Lion declarations. It asks the question, explains it, checks sensitivity and previews the effect of each winning edit under `assuming`. After each preview the original answers must return. A [separate comparison](plans.mjs) also requests, verifies and replays a native plan that keeps the monitor true. The third command evaluates the abstract question directly.

Here removal of fact 1 or removal of both 0 and 2 costs two. The first breaks both rules at once. The second breaks a different premise in each rule. Both sets must be returned. Sensitivity reports the singleton. Counting facts and adding prices answer different questions. After three requests the new procedure returns `unknown`. It finishes on the fourth. An empty family already fails and costs zero to defeat. An empty conjunction is unconditional and makes defeat impossible. The adapter uses `true` for that rule and accepts a missing facts field on a proof without leaves.

## Which rule disappeared?

The question is whether the rules that explain success can determine what must change without a second description of the domain. Answer fidelity and all ties take priority over a smaller search. Direct enumeration of withdrawals works without evidence and provides an independent reference. Computing every explanation first can expose exponentially many redundant choices. Testing just the first explanation misses alternatives. The [adaptive search](language.mjs) instead needs prices and a reader that returns either failure of the original claim or a sufficient reason among the retained facts. It combines this information with the [existing minimal hitting set enumerator](../conflict/language.mjs).

1. Begin with no conditions. Pick an untested cheapest proposal that removes a member of each reason learned so far. Its cost bounds the cost of any successful proposal from below.
2. If the claim survives, the reader must supply a sufficient reason disjoint from the proposed withdrawal. This condition is new because the proposal already touched all earlier reasons.
3. If the claim fails, the proposal attains the bound. Save it. A later sound condition cannot disqualify a successful proposal. Continue through the ties.
4. Stop when all cheapest proposals have succeeded or no proposal can touch every reason. Stop with `unknown` if the next read exceeds the budget.

This removes a separate domain rule for repair in this fragment. The allowable edits, price objective, permitted evidence and requirement to return ties remain independent choices. The search materializes candidate sets. It uses positive safe integer prices whose sum is safe. A zero-price extension could tie an inclusion-minimal answer and disappear from this enumeration. Ordering the comma-separated indices lexicographically makes the run reproducible and can place 10 ahead of 8. One read can require a fresh session, several Lion operations and a proof check. A call budget limits only reads. It places no bound on work inside a call, generating candidates or checking the result.

## Checking the argument

[The Lean development](../../proofs/cuts/Cuts.lean) proves that a sound new condition preserves valid alternatives, a successful minimum stays optimal and a closed history of valid steps recovers exactly the optima. For a finite search with the stated bounds, calls are bounded by the number of distinct possible reasons plus the number of optimal proposals. The proof of minimum existence uses a finite cover. The positive ground instance derives separation from a sufficient conjunction and includes counterexamples for an omitted dependency and a flat price.

The result checker binds the normalized problem and prices, checks that every learned condition contains a sufficient conjunction and tests each answer against every original rule. It branches on each member of an outstanding condition. Only strictly more expensive branches may be skipped. It checks that each remaining leaf is a supplied answer at the stated price. `Check.replay` proves exactness for a checked tree with valid, nonempty answers and the stated cost assumptions. The impossible case has a separate argument. The [audit](audit.mjs) checks 23 declarations and rejects 21 typed changes. Sixteen declarations use no axioms. Seven use propositional extensionality, including four that also use quotient soundness and two of those that also use classical choice. The transition proofs assume correct replies and choices. Compilation, the JavaScript implementation, the tree builder and general Lion proof sufficiency have no end-to-end proof here.

A valid mathematical certificate can survive deletion of its history. The first check for reported work accepted an omitted first call. We now [count actual reads externally and replay the ordered search](oracle.mjs) separately from checking the certificate. The tests reject all 3,087 single-call omissions and all 1,171 single-answer omissions in the small grid. Verification of an optimum alone cannot substantiate claims about execution cost.

## Forecasts and results

[All fifteen recorded predictions](../../../factory/project.json) held, including the predicted differences from Lion and the absence of a quarter reduction in implementation sites. The forecasts specified the three-fact grid and the boundary positions 1, 64, 65 and 72. We expanded the boundary test to all positions and chose the exact set of small native plans during implementation. The order experiment below followed the initial observations.

| Test run | Expected distinction | Observation |
|---|---|---|
| All 128 families of nonempty conjunctions on three facts, eight price vectors each | Match all subset minima, preserve ties, reject stale prices and withhold certification one read early | 1,024 matches, 141 cases with ties, 1,171 winning sets, 1,916 learned reasons, 3,087 reads, 1,024 stale rejections and 1,024 early unknowns |
| Native plans on all 18 nonconstant increasing three-input questions at eight price vectors plus six further cases | Match minimum price and include the verified native choice, catch altered costs | 150 matches, 150 verified replays, 150 altered costs rejected, 202 winners in 458 reads, 40 cases with ties including three with different set sizes |
| Place the unique defeating pair at every rank from 1 to 72 | Native success through 64, loss at 65 and 72, adaptive recovery throughout with fewer reads than subset enumeration | Native success at 1–64 and eight misses at 65–72. Five adaptive reads per case, 360 total. Lion previews tested 9,792 pairs. A separate direct check covered 9,437,184 subsets |
| Retain a saved certificate while removing its underlying grant | Displayed leaves need not suffice | The grant is required even though only the issued certificate appears as a separate proof fact |

The [boundary test](boundary.mjs) uses two conjunctions covering disjoint groups of eight and nine signals. Two more rules each require just one designated signal in a different group. Only the designated pair breaks all four. The [original sensitivity search](../../../packages/core/src/logic/proof.ts#L3057) limits pair tests to [64](../../../packages/core/src/logic/proof.ts#L3251). We checked the actual initial and replacement proofs. Rank 64 corresponds to signals 7 and 8. At 65 and 72 the native minimum size is null and its pair list is empty. At rank 72 the new search observes the first eight signals, then the other nine after removing 0, then singleton 7 after removing 0 and 10, then singleton 16 after removing 7 and 10. Removing 7 and 16 succeeds. That different public result rules out replacing native sensitivity under the current contract.

In the [grant example](plans.mjs), the rule reads an issued certificate and checks `proof/valid?`. The grant is embedded in the certificate data. Only the issued record appears as a separate proof fact. Across the four fresh databases the claim requires both records. Mentioning the grant explicitly makes that premise visible. A [separate price comparison](oracle.mjs) assigns cost one to the grant and two to the issued record. The observed truth table then gives a minimum of one. Relying on the displayed fact alone gives two. The checker requires a justified basis. The certificate covers only the normalized priced question. General Lion evidence and permission to act require separate checks.

## A subsequent test of explanation choice

[Reversing the two rules for each optional subgoal](order.mjs) preserved the answer across 252 assignments, giving 504 observations across both orders. Fact 0 is required and costs one more than all the optional facts combined. Each optional subgoal can use its own fact or fact 0. With local rules first the surviving proof mentions every retained fact. It excludes only withdrawals contained in the current withdrawal. All strict subsets were cheaper. With fact 0 first one answer suffices to exclude every cheaper alternative.

| Optional facts | 1 | 2 | 3 | 4 | 5 | 6 |
|---|---:|---:|---:|---:|---:|---:|
| Local rule first, reader calls | 3 | 5 | 9 | 17 | 33 | 65 |
| Shared rule first, reader calls | 2 | 2 | 2 | 2 | 2 | 2 |

`Waste.lower` proves the lower bound under this exclusion rule. With six optional facts the original saved proof still verifies in one of 128 worlds for the first order and 64 for the other. Initially both sensitivity results have the same critical fact and respectively six and zero redundant facts. Withdrawing fact 1 leaves the answer true in both. Five redundant facts now remain for the first order and none for the second. Only the second saved proof still verifies. The shortest sufficient reason could help the optimizer, but replacing the public proof would change the language.

## Cost and decision

The [same census](../match/census.mjs) counts authored syntax nodes, control and predicate sites, and bytes. The [baseline](../implicit/inventory.mjs) includes 255 authored files across core, specifications and extraction tooling. The comparison charges both imported research modules and the entire live bridge including scaffolding. Installed transitive dependencies are held fixed and excluded from these counts. No existing core code was removed.

| Component | Nodes | Sites | Bytes |
|---|---:|---:|---:|
| Core plus extraction tooling | 580,803 | 29,310 | 4,691,475 |
| Search and certificate | 1,077 | 84 | 5,384 |
| Imported libraries | 928 | 37 | 4,258 |
| Bridge and comparisons | 3,316 | 88 | 16,803 |
| Total | 586,124 | 29,519 | 4,717,920 |
| Increase | 5,321 | 209 | 26,445 |

Four additional verification and experiment drivers cost 4,431 nodes, 124 sites and 21,587 bytes. Lean adds 404 lines and 15,257 bytes. The property files are separate. The client above takes 14 JSON nodes and 43 compact bytes. The expanded native planning program has 278 nodes and 1,422 bytes. The certificate and log have 57 nodes and 180 bytes. A generator can produce the native request too, so the expansion ratio does not establish a user saving. The property suite reuses precomputed worlds and caches repeated scenarios. An initial timeout prompted caching of repeated price tuples in the varied-price test. The full grid and native comparisons run independently.

Keep the mathematical connection. Reject this implementation as a full replacement. The added machinery, changed boundary result and hidden dependency rule out claiming either goal. The most useful next distinction is between the evidence Lion promises a caller and the smaller sufficient information a checker could derive for search while preserving that evidence. Any saving must cover the cost of establishing sufficiency, including failed probes.

## Replay

Use the built checkout with Bun and Lean 4.21.0 on the path. The combined verifier also checks the registered forecasts and reviewed outputs.

```sh
bun .lion/research/cuts/boundary.mjs
bun .lion/research/cuts/plans.mjs
bun .lion/research/cuts/order.mjs
bun .lion/research/cuts/oracle.mjs
LION_RUNS=3000 bun x vitest run --config .lion/research/cuts/vitest.config.mjs
bun .lion/research/cuts/verify.mjs
bun .lion/research/parity/verify.mjs
```
