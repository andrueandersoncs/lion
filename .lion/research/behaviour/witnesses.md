# Can a question recover its own explanation?

**Sometimes. We can state the exact condition for a fixed program under fact removal.** A record of every possible answer to question A suffices to reconstruct the corresponding answers to B precisely when every fact B can still use is also a fact A can still use, in every starting database. The selected proof and the explanation of a failure are two different choices for B.

[Run the example](../../proofs/witnesses/example.json) · [Try the release graph](explorer.html) · [Check the mathematics](../../proofs/witnesses/Retraction.lean) · [Previous study of matches](inputs.md)

The test for recovering one observation from another uses [query determinacy](https://lsv.ens-paris-saclay.fr/Publis/PAPERS/PDF/NSV-tods10.pdf#page=6) applied to future profiles. For a true monotone Boolean question, the facts retained under deletions are precisely [actual causes under a contingency](https://www.vldb.org/pvldb/vol4/p34-meliou.pdf#page=3). For positive Boolean Datalog these are the [union of minimal abductive diagnoses](https://cdn.aaai.org/ocs/12915/12915-57721-1-PB.pdf#page=3). This coincidence concerns the truth observer. The [source comparison](prior-art.md#which-rows-explain-an-answer) shows where the selected proof departs from it.

## Start with a redundant rule

A person can use a path if they have a link to it. Put a more restrictive rule before the ordinary one. It requires a badge as well. Either way, the path must be open.

```json
["rule",["via","?x","?y"],["link","?x","?y"],["badge","?x","?y"]]
["rule",["via","?x","?y"],["link","?x","?y"]]
["rule",["access","?x"],["via","?x","?y"],["open","?y"]]
```

Take two databases with the same link from `u` to `a`, and the same open path `a`. Only the second has a badge. In both, the complete binding of the last rule is `{x:"u",y:"a"}`. After **any common set of fact removals**, both still return the same bindings. Either the path survives on both sides or it disappears on both sides.

Yet Lion selects the first applicable rule. The proof without a badge uses the second rule. The badge makes the first rule win. The old proof fails `proof/valid?` for the very same live claim. Removing the badge restores validity. This isolates a distinction in the data with identical rule text, variable names and binding values. The difference lies behind the `via` call.

There is a second separation. Start with no links and no open paths. Now supply one link to a closed path. Neither state can ever produce a successful answer under removals. In one, `why` explains the missing link. In the other, it records a successful prefix before the failed gate. The previous absence proof stops passing even though the claim stays true. A model that stores only complete successful matches misses this difference.

The earlier hierarchy needs a correction. **Matches and selected proofs can be incomparable.** Two open paths can give the same selected reason as the first path alone while exposing different successful bindings. The badge example goes the other way. The criterion below tells us when one observation does determine the other.

## The smallest database for a question

The least representative also follows by order duality from the [finite union congruence construction recalled by Järvinen, §3](https://cyber.bibl.u-szeged.hu/index.php/actcybern/article/download/3555/3539#page=4). Intersecting both worlds with any mask preserves the equivalence. Their class therefore contains its intersection.

Fix a finite universe of named, independently removable facts. Keep rules, declarations, external inputs and any other facts fixed. A world W is the subset currently present. An observer O is a total, deterministic function on these worlds. Its result can be a Boolean, a sorted list, a proof tree, an error represented as data or any other value with a specified equality.

An action keeps the facts in a mask M. Removing a missing fact has no visible effect. Two successive masks act by intersection. Thus the entire behavior under arbitrary sequences, including no change, is the function

    profile(O,W)(M) = O(W ∩ M).

A **retained fact** is one that can still make a difference. Define

    K(O,W) = { f | some S ⊆ W has O(S) ≠ O(S without f) }.

Consider the question “is any path open?” With two open paths, neither one is critical at the moment. Both are retained because removing the other makes each critical. Conversely an isolated link to a path that is closed forever can be ignored for that question.

### What Lean verifies

| Law | Consequence |
| --- | --- |
| [Least representative](../../proofs/witnesses/Retraction.lean#L98) | K has the same profile as W and is contained in every world with that profile. It is uniquely least by inclusion. |
| [Exact equality](../../proofs/witnesses/Retraction.lean#L102) | Two worlds have equal profiles exactly when their retained sets are equal. |
| [Updates](../../proofs/witnesses/Retraction.lean#L111) | Apply another mask to the retained set and reduce again. This gives the same representative as updating the original world. |
| [Pairing](../../proofs/witnesses/Retraction.lean#L115) | K((A,B),W) = K(A,W) ∪ K(B,W). The two observers must share an action vocabulary. |
| [Recoverability](../../proofs/witnesses/Retraction.lean#L130) | The A profile determines the B profile exactly when K(B,W) ⊆ K(A,W) for every W. |
| [Projection](../../proofs/witnesses/Retraction.lean#L196) | Under that condition K(B,K(A,W)) = K(B,W). The richer representative is a sufficient input for the second computation. |

**Why it works.** If f matters in S and another world lacks f, compare the masks S and S without f. The other world must answer identically to both masks. W must give different answers. Hence every equivalent world must contain f. Conversely, after any mask, delete every unretained fact one at a time. Each intermediate state is another subworld of W. By definition none of these steps can change the result. Finiteness lets us finish. This argument needs no monotonicity of O.

The order-theoretic statement clarifies what “minimal” means. Order worlds by inclusion. K is monotone, lies below its input and applying it twice has the same effect as applying it once. Call a world canonical if it equals its own K. For any canonical C,

    C ⊆ W  ⇔  C ⊆ K(O,W).

This is the [adjunction](../../proofs/witnesses/Retraction.lean#L178) between inclusion of the canonical worlds and the reduction K, viewed as maps between posets. K is the **greatest canonical subworld** of W and the **least world equivalent** to W. Those are different comparisons. The canonical worlds also represent the quotient by equality of removal profiles. Their update operation is intersection followed by reduction. This gives a concrete instance of the action model in [the earlier composition study](report.md).

A representation may encode a canonical world more compactly than a list of its facts. The result says nothing about the minimum number of bytes, the cheapest query plan, or the speed of computing K.

## Testing what counts as evidence

Five programs used the same last rule and two potential paths, each with a link, badge and gate. The submitted rules for `via` varied **between** programs. Each comparison used a single fixed program. We generated all 64 databases per program, including empty and full states. Each entry below counts distinct profiles across the 64 states, after every common deletion mask. A positive proof observer returns the chosen tree on success and a single null on failure.

| Rules for `via` in priority order | Truth | Last body bindings | Positive proof | Full `why` |
| --- | ---: | ---: | ---: | ---: |
| Link alone | 4 | 4 | 4 | 9 |
| Link alone, repeated verbatim | 4 | 4 | 4 | 9 |
| Link and badge, then link | 4 | 4 | 9 | 25 |
| Link, then link and badge | 4 | 4 | 4 | 9 |
| Link, then independent badge | 16 | 16 | 16 | 49 |

In one program 78 pairs gave the same matches after every removal but could give different positive proofs. This is the badge-first program, out of 2,016 unordered pairs. Another 522 pairs agreed on every selected positive proof or null but differed in a full explanation under some removal. With the ordinary rule first, a badge never wins and the extra positive distinction disappears. With independent sources, the ability to remove either source makes both observable even to a truth question. The [measured partitions](../../proofs/witnesses/key.jsonl) confirm the implications, which equal class counts alone would not establish.

The [native run](../../proofs/witnesses/native.jsonl) covered 10,080 unordered comparisons across five programs, 960 single-fact removals and their inverses, and 2,816 checks of a previous certificate in a target world plus the same number with the opposite claim. Identical source certificates were grouped by content within each program. All answers and bindings matched the independent bit calculation. Every stored proof was checked against a declared live relation with the claim that actually held, including explicit negation. Acceptance agreed with equality of the recorded `why` trees here. No opposite claim passed. The [live verifier](../../../packages/core/src/logic/proof.ts#L620) checks the currently selected evidence. A failed replay can leave the logical conclusion true.

### Where a forecast failed

I predicted that a second identical rule would give a second failed branch. [Registration](../../../packages/core/src/logic/database.ts#L1857) ignores a rule with an existing snapshot key. A second copy changed no explanation. Changing the name of one variable in that copy changed 16.

The [follow-up](../../proofs/witnesses/duplicate.jsonl) inspected snapshots of all 64 databases. An exact copy added zero rules. A copy changing only `?y` to `?z` added one in each database. Matches and selected positive reasons stayed the same. In all 16 states with neither link, failure reached both rules, and the old absence certificate failed. This sharpens the earlier result about renaming. The change can matter even when the added rule never wins.

## A recursive example from Lion

The [engineering example](../../../packages/examples/engineering-dev-graph.json) asks whether a pull request can affect a release. We used its declarations, fixed data, recursive `impacts` rules, four chain edges and its optional shortcut. We added one test edge from Migration back to the pull request. The program and the graph outside those six optional edges stayed fixed.

    PR → Migration → Checkout → Billing → Release
    PR ───────────────────────→ Billing
    PR ← Migration

[An ordinary Lion rule](../../proofs/witnesses/keep.lion.json) computed K from the observations, subset relation and single-edge removals. It was given no information about paths, cycles or proof structure. The [independent comparison](../../proofs/witnesses/graph.mjs) used simple paths to the release and reachability from the starting node.

The release graph had four classes for the answer and 23 for the full explanation. The selected positive proof had the same four representatives as reachability. They were the empty set, either successful route on its own, and their union. For full explanations the retained edges were exactly those whose tails were reachable from the PR. The return edge changed 11 current failure explanations and no positive proofs.

All 12,288 comparisons of original and reduced states under further masks agreed, as did 63 scoped previews against fresh evaluation, their restorations and 64 certificate checks on the reduced databases. These graph-specific characterizations are observations on the stated graph. The theorem about K is general.

## How much search does it take?

Direct tabulation of n facts uses 2ⁿ worlds. We checked every three-valued observer over three facts against an independent search for least representatives. All 6561 tables gave the same smallest sets as full search. All 65,536 ordered pairs of Boolean observers agreed with the pairing and recoverability laws. The [control cases](../../proofs/witnesses/key.jsonl) reject using only immediate sensitivity or only a fixed list of globally relevant inputs.

There is a conditional shortcut. Suppose that for **each** S there is a reason R of size at most d such that R ⊆ S and every T between R and S gives the same answer as S. For a fact f that matters in S, take a reason for S and a reason for S without f. Their union still distinguishes the two results on removing f. [Lean proves](../../proofs/witnesses/Retraction.lean#L152) that testing subsets of size at most 2d is sufficient. This bounds the number of worlds by the sum of binomial coefficients through min(n,2d). A proof tree with d leaves does not by itself establish the required stability.

With reasons of size four a test needed 8 facts. The [sharp example](../../proofs/witnesses/bound.mjs) uses disjoint d-fact sets A and B. Return true when all of A is present, otherwise false when all of B is present, otherwise true. Removing an A fact is visible only when both A and B were complete. The bound was attained at every d from one to four over 340 native states. Returning three different branch names made d sufficient in these examples. Erasing distinctions can make a dependency harder to discover.

## Design consequences and limits

I prioritized exact substitutability for a stated observer, following `OBS.1`, over reducing storage or introducing syntax. The alternative of always retaining the entire database is a valid reference for every question. It obscures which distinctions are actually necessary. The following choices remain research conclusions.

| Choice | What it gives | Where it fails or needs a condition |
| --- | --- | --- |
| Keep complete successful bindings at the public boundary | Preserves access results, multiplicity and path values in the experiment | The badge can affect proof selection. The caller cannot reconstruct failed prefixes. |
| Keep only a selected proof | Can explain the chosen success | Omits alternate bindings and can lose the next reason after removal. Store or recover the distinctions needed by future actions. |
| Keep the smallest representative for each observer | Gives an exact shared criterion for truth, matches and evidence | Requires a fixed program, observable equality and action set. Use the complete table as a reference until a cheaper method has a proof. |
| Make proof trees a new language primitive | Would expose the distinction directly | These results establish an information requirement. A fixed evaluator can regenerate evidence from sufficient facts and rules. No necessity for a new construct has been shown. |

**Where it breaks.** A database containing only Migration → Checkout and an empty database agree on every full explanation from the PR under removals. Add PR → Migration to both. The failed searches now diverge. A removal receipt reporting whether a row existed would likewise distinguish states our model identifies. Restricted permissions, atomic groups of changes, new rules, effects and nontermination need their own action or observation model. The result also depends on finiteness. On an infinite universe the question “are infinitely many facts present?” has no single critical fact but distinguishes an infinite world from the empty one.

The next experiment is to derive the comparison between proof and answer requirements from rule structure before enumerating worlds. The two priorities of the redundant badge rule are a discriminating control. A method based only on relation names sees identical inputs. It must predict different requirements for selected proofs while keeping answer requirements equal. The separate extension to mixed additions and removals must recover the graph counterexample above.

## Reproduction and records

The project records `KEEP.result`, `KEEP.least` and `KEEP.next` link to `INPUT.result`, `TRACE.result`, `TRACE.limit`, `TRACE.guards`, `FOLD.reuse`, `OBS.repair`, `MATH.result` and `NEED.edits`. These experiments extend the earlier evidence without changing the language, evaluator, proof policy or existing decisions.

The protocols for [fixed rules](../../proofs/witnesses/protocol.json), [general observers](../../proofs/witnesses/key.json), [duplicate registration](../../proofs/witnesses/duplicate.json), [width](../../proofs/witnesses/bound.json) and [recursive graphs](../../proofs/witnesses/graph.json) record 62 predictions. One failed and is retained. The [transcript](../../proofs/witnesses/transcript.jsonl) pins the inputs and logs to revision `081721ec48e9253b2f1f0053904eb6c1df39e9e1`. The [Lion proof](../../proofs/witnesses.lion.json) verifies that exact conjunction of measurements and revision, with omission, substitution, stale revision and wrong-claim controls. The [replay](../../proofs/witnesses/replay.mjs) checks those measurements against fresh executions, the project database and the [Lean output](../../proofs/witnesses/law.txt). It also rejects three mutations to the formal development. Lean verifies the abstract laws. It does not certify the TypeScript interpreter.

From the repository root with the locked Bun dependencies and Lean 4.21.0, run

```sh
bun run packages/cli/src/bin.ts .lion/proofs/witnesses/example.json
bun .lion/proofs/witnesses/replay.mjs
bun .lion/research/behaviour/replay.mjs
```
