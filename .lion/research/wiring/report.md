# How much does one shared value determine?

**GF.WIRING** · [Greenfield design brief](../behaviour/greenfield.md) · [Research record and six primary sources](../parity/prior-art.md#gfwiring) · [Reproduction](verify.mjs)

Consider an approval. A conflict exists when the submitter also approved the same case. Here is the whole policy.

```json
["rule", ["conflict", "?case"],
  ["approval", "?case", "?actor", "?actor", "?event"]]
```

The repeated name requires one actor to fill both roles. Change only the second occurrence to `"?approver"` and the policy covers every approval. Add `["not", ["=", "?actor", "?approver"]]` and it covers only delegated approvals. A new name by itself permits the same actor.

This is an example of the test for **substantially simpler** in [S33](../parity/report.md#what-would-make-lion-substantially-simpler). Which decisions can a user predict from the statement above, and which can an implementer stop writing and verifying separately? If two implementations honor the rule and disagree on an observable result, the rule needs more information to settle that result. A new implementation must also improve on what an ordinary named Lion rule already does. In this example either version takes one edit. The earlier [finite interpreter](../greenfield/report.md) and [full package comparison](../parity/report.md#what-the-package-proof-means) retain their separate scopes.

## From a question to an answer and its check

In the [unified semantics](../behaviour/unified.md), take a world to contain the table and supplied bindings. An acceptable answer names an occurrence and assigns values to the variables, extends the supplied bindings, and reproduces the row when read back through the names. For this experiment, rows are ground, finite, of fixed width and compared using one equivalence. Equal occurrences of a name form a block. Use distinct private names for anonymous occurrences and private supplied names for constants. The resolver that assigns these names stays outside this calculation.

- A block with a supplied value gives one index condition per column. Each unsupplied block yields one value and comparisons with every remaining column of that block. Agreement with a single member implies pairwise agreement by transitivity and symmetry. The assignment is unique up to the given equivalence on the specified names. Different rows can still qualify.
- The [executable relation](binding.mjs) emits the supplied values and one first representative per fresh name. It checks a proposed binding by reconstructing the row and requiring the exact answer domain. Indexed traversal keeps the order and multiplicity of qualifying occurrences. [Count.lean](../../proofs/wiring/Count.lean) proves the filtering statement for ordered lists with ordinary equality. Applying it to structural keys requires that key equality be an equivalence on these inputs. The tests use Lion's actual equality.
- For a fixed bucket of candidates, a zero count settles absence exactly if a nonempty bucket contains at least one full match. For **every** possible table on at least two values, a function of count alone suffices precisely when every free name occurs only once. Otherwise, on a repeated free pair, one row containing equal values and another containing unequal values yield singleton buckets with opposite answers. This rules out any function of the count alone.
- The [application](decision.mjs) uses the same rule to compute the first reason and cheapest withdrawal set. Each matching occurrence has its own unique event, all prices are positive, edits only remove individual events, and deleting them leaves the item in place. Every match must go and no other deletion helps. The particular explanation order is supplied explicitly. Sharing an action between events, recursion, adding facts or a different permission policy would require new reasoning.

## Which tests force the rule?

Restrict the alternatives to all partitions of the same fixed positions, with no hidden guards, constants or effects. A test supplies one complete Boolean row and expects a yes or no. [Teaching.lean](../../proofs/wiring/Teaching.lean) proves that the following conditions are necessary and sufficient for the target to be the only partition compatible with the labels.

1. Every two different blocks must be assigned different values in some accepted row. Otherwise merging them survives all tests.
2. For every unordered split of any one block into two nonempty parts, some rejected row must break just that block in that way. Otherwise making just that split survives all tests.

For sufficiency, the accepted rows force a rival to refine the target. If the rival has a proper refinement in one block, isolate one of the smaller parts against the rest. The corresponding negative row would pass the rival. This argument also rules out rivals that split several blocks at once.

The exact number of tests follows by counting. With b nonempty blocks, t accepted rows give at most 2ᵗ distinct signatures. Assigning distinct binary codes realizes this bound using ⌈log₂ b⌉ rows. A block of size k has 2ᵏ⁻¹ − 1 nontrivial splits when the first position stays false. Each rejected row can cover at most one such requirement over all blocks. Set its indicated part true and everything else false. Add these counts, or take zero for an empty list of positions. The structural criterion and uniqueness of a covered split are formalized. This cardinal arithmetic is a paper argument.

For example, the four columns of the approval rule have three blocks of sizes 1, 2 and 1. Two positive rows can give the blocks codes 00, 01 and 10. One rejection separates the two actor columns. Six occurrences of a single name need 31 negative rows to distinguish the rule from every rival using this interface, although checking one assignment takes only five equality comparisons. This distinguishes verification effort from the size of a definition. It also explains why a different question interface could change the verification cost.

[The generator](examples.mjs) and [independent pairwise oracle](partitions.mjs) agree on all 279 targets through six positions. Every one of 504 positive and 1,054 negative rows is necessary in its generated suite. Deleting a row admits an alternative. Replacing it by a redundant row or adding a contradictory label also fails. Enumerating 65,814 possible subsets of tests across arities zero through four independently confirms the minima. This counts subsets once per arity, evaluated against every target.

## What the real operators observe

[The differential check](actual.mjs) passes all Boolean rows through the original [probe compiler and walker](../../../packages/core/src/logic/fast-operators.ts#L40) for every partition through five positions and every partial assignment to its blocks. A simple scanning table implements the lookup and count callbacks. It separately checks the direct binder, the reconstructed answer, reversed traversal, a table with no full hit and the native fast negative filter.

| Observation | Result |
|---|---:|
| Distinct patterns and supplied inputs | 2,248 |
| Candidate charges on the complete tables in forward order | 10,909 |
| Matching rows on those tables | 6,325 |
| Inputs with multiple matches | 1,669 |
| Cases with a singleton counterexample to the count shortcut | 744 |
| Additional cases where Lion declined a mathematically sufficient shortcut | 624 |

The current [negative filter](../../../packages/core/src/logic/fast-operators.ts#L372) can decline whenever any variable repeats and any variable remains free. With x supplied in `r(x,x,y)` only y is free. The count suffices, and the existing filter still charges for the attempt before declining. Replacing this decision would require preserving work and fallback behavior. The comparison does not cover computed terms, storage construction, scheduling or the whole evaluator.

For objects A and B with the same two entries inserted in opposite orders, [Lion equality](../../../packages/core/src/logic/terms.ts#L898) accepts both. On the rows (0,1), (A,B), (B,A), (A,B), the query with a repeated variable charges four candidates and returns representatives A, B, A. Supplying B up front charges three candidates and retains B three times. First keys distinguish A and B in the host. The checker accepts an equal replacement. A producer must preserve which object it returns. The [planning binder](../../../packages/core/src/modules/planning/lineage.ts#L27) uses a restricted scalar domain. The object test makes no claim for that path.

## One edit across the application

The [native client](clients.mjs) has two self approvals, events 10 and 20, a delegated approval 30, and an unrelated approval for a second case. The candidate withdrawal prices are 1, 3, 5 and 7 respectively. Three actions use ordered search. Adding the unrelated action enables the family algorithm. Each plan must retain the item. The original and independently rebuilt package agree on both insertion orders.

| Rule | Conflict | Selected event | After withdrawing that event | Cheapest deletions | Price on both routes |
|---|---|---:|---|---|---:|
| Same actor | Yes | 20 | 10 | 10 and 20 | 4 |
| Either actor | Yes | 30 | 20 | 10, 20 and 30 | 9 |
| Different actors | Yes | 30 | None | 30 | 5 |

Reversing insertion changes ordinary row order. It preserves these explanations. All twelve proposals pass verification and replay in their original sessions. Executing each replay program in a fresh session produces the expected answers and remaining facts. Only the original policy accepts its supplied proof in a reordered database. Even policies citing the same event have different supporting rules.

The hypothetical withdrawal reproduces a distinction [previously observed on direct facts](../requests/report.md) with derived proofs. In all six cases the new query and explanation under `assuming` agree with a fresh session containing the actual edit. In the same expression `proof/valid?` still accepts the **old** proof. Applying the edit to a separate database makes that proof fail. The [body is evaluated in writing mode](../../../packages/core/src/evaluation/special-forms/logic.ts#L774) before interpretation under the hypothetical change. [Validation reads the current database immediately, while goal proving creates a delayed form](../../../packages/core/src/modules/proof.ts#L365). This is an observed compatibility requirement. The experiment does not endorse it as the desired design. The [property tests](clients.test.mjs) include a price tie, permutations, damaged explanations, altered actions and replay with a missing unrelated fact.

## Can a local rewrite meet the goal?

[The counter](scope.mjs) independently reconstructs the two site totals for [GF.PREMISE](../absence/report.md). Across all 199 TypeScript inputs it counts 14,564 ordinary sites, 4,655 calls, 962 open responses and 1,013 definition sites. The stricter charge adds 653. Both keep 3,835 sites for the 52 specifications, support and operations. The result is 25,029 or 25,682 against the 29,310 baseline. The provisional quarter reduction requires at most 21,982. This is a screening threshold chosen for this research.

Allow deletion of every operation in a region and every definition with no caller outside it. Give the hypothetical replacement zero cost. Keep all other files, shared compilers, public behavior and applications fixed. This greatly overstates any saving available from a binder alone.

| Region | Maximum removed, open responses charged | Remaining gap | Maximum removed, all exits charged | Remaining gap |
|---|---:|---:|---:|---:|
| Model, fast operators, worst case join, self join aggregate and planning lineage | 1,234 | 1,813 | 1,287 | 2,413 |
| Also proof, terms, explanation, fast semijoin, as of join and inequality join | 2,875 | 172 | 3,004 | 696 |

**The wider forecast failed.** Even the second region cannot pay for the required reduction under either count. That result rules out a compiler confined to those eleven modules as a complete solution under the stated accounting. It says nothing about changing the common machinery or even additional callers such as [fast single queries](../../../packages/core/src/logic/fast-single-query.ts#L51) and [explanation plans](../../../packages/core/src/logic/explain-plan.ts#L94). The baseline here retains both compilers. The [smaller compiler experiment](../seed/report.md#full-cost) lost an [independent check on future changes](../evolution/report.md). The one application edit ties a normal named rule. Retain the mathematical result and the independent evaluator. Stop adding local compilers to this path.

The evaluator costs 449 syntax nodes, 27 sites and 2,597 bytes. Its approval calculation adds 333 nodes, 21 sites and 1,528 bytes. The test generator and criterion cost another 488 nodes, 34 sites and 2,579 bytes. The two proofs cost 467 lines and 17,418 bytes with 22 axiom-free declarations and 35 rejected mutations. Nothing is deducted from the full package for these separate experiments. The native package supplies general search, explanation, verification, replay and safety limits on the compatibility path. The small calculation does not implement those facilities. No historical capability changes status. The [1,668-entry inventory](../seed/coverage.json) still has 40 broad entries without independent credit.

## Reproduction

Use [the pinned environment](../parity/report.md#evidence-and-replay) with Lean 4.21.0 on PATH. Run from the repository root.

```sh
d=.lion/research/wiring
bun "$d/partitions.mjs"
bun "$d/actual.mjs"
bun "$d/clients.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
bun "$d/verify.mjs"
```

The last command regenerates the scoped package, runs the approval clients against both versions, computes both ceilings, compares binding behavior and checks both Lean files and their mutations. The [overall verifier](../parity/verify.mjs) checks the complete evidence for the open goal separately.
