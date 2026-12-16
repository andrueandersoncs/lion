# Which question is supposed to change?

**GF.ABSENCE and GF.PREMISE** · [Whole comparison](../parity/report.md) · [Rule](search.mjs) · [Compiler](project.mjs) · [Programs](clients.mjs) · [Reproduce](verify.mjs)

An item can be released when it has no holds. Now change the rule to require a hold. In one experiment the query, proof and explanation agreed with the changed rule in every case and **all 16 planning requests failed**. A second experiment changed the premise where the rule was defined. All 16 changed plans verified and replayed. Both experiments use the same signed question. The difference is which decisions it governs.

The first experiment intervened in how the implementation handles negative relational premises. The planner also uses such premises to check its own work. The second intervened in a single application rule while leaving the meaning of logical denial intact. Native Lion already lets an author make this local change once.

## From one witness to the edit sets that allow it

The question asks for either a first match or exhaustion. The input is an ordered sequence of occurrences, with one visible flag, one interruption flag and one match flag per possible edit set. The same occurrence can be visible only in some of them.

Let R be the sets of edits still searching before a row. V is where the row exists, E where its probe would stop with an error or block, and M where it would match.

1. Read in D = R ∩ V.
2. Report the interruption in F = D ∩ E. Report the witness in H = (D ∖ E) ∩ M.
3. Continue in R ∖ (F ∪ H).

The residual after the last row gives exhaustion. The demand masks give the complete observed prefix at each assignment, including the index of a repeated row. An interrupted search has no verdict. Thus a count of zero is enough only after establishing that the count represents a completed search. Even two copies of the same incoming answer both disappear on a single successful denial test. Subtracting one witness from multiplicity two would leave a copy.

[Absence.lean](../../proofs/absence/Absence.lean) proves projection, interruption, count, sign and bound laws. On total inputs a single bit for whether the prefix has matched suffices to compute the verdict. The [compiler](project.mjs) specializes a scalar question, a count test, a relation on edit sets, the requested truth bound, the explanation or refutation and dependency information. It computes the empty prefix and all four Boolean extensions of an accumulated match bit with the [transition](search.mjs). Of conjunction and disjunction, only disjunction realizes that transition. The resulting planner combines matching alternatives from zero with union and complements the result for exhaustion. Resetting a single transition is a failing control.

The existing implementation supplies the occurrence streams, binding scope and the physical order and cost of each algorithm. The planner can drain a pure stream to compute its union. A scalar call may stop before a throwing probe. Computing every demand mask with the actual [decision diagrams](../../../packages/core/src/modules/planning/families.ts) cost 768 charged units for a repeated 100-row input. The union alone cost 256 and gave the same exhaustion verdict. These are charges in batches of 256 on one input. No runtime speedup follows. The build keeps both schedules and both compilers.

## What the compiled terms mean

For an ordinary lower-bound question a denial must rule out **possible** witnesses. Conversely a possible denial needs to exclude only definite witnesses. The [cycle](cycle.mjs) has a single rule making r(0) true if r(0) is absent. The lower bound is false and the upper bound is true. A query for r(0) and a query denying r(0) both return no answers. Its explanation says undecided. If the lower bound is reused in both places the denial returns a spurious answer. A definite-only view remains observable in [the planner](../../../packages/core/src/modules/planning/world.ts#L275). It calls the same test with a different input. The compiled path says open, the direct prefix says goal, and planning fails with a prefix evidence error. Forcing agreement would change the language. This test preserves the [earlier finding](../trace/world.mjs) and catches a change confined to the direct path.

These are the five modules of the implementation actually rebuilt. The [migration](migrate.mjs) removes the old expressions in the authored files. Generation takes its question from [request.json](request.json). The independent source, compiler and client comparison are in [system.mjs](system.mjs).

| Caller | Consequence of an exhausted search | Retained caller responsibility |
|---|---|---|
| [Model](../../../packages/core/src/logic/model.ts#L4301) | Reverse the bound given to the child and complement the returned truth | Obtain matches, memoize, handle recursion and errors |
| [Fast filter](../../../packages/core/src/logic/fast-operators.ts#L399) | Retain the incoming binding precisely at count zero | Check eligibility, bind variables and perform the indexed read |
| [Explanation](../../../packages/core/src/logic/explain.ts#L404) | Ask for absence on success and a positive witness on refutation. Preserve uncertainty | Explain supported subgoals, attribute evidence and order it |
| [Edit conditions](../../../packages/core/src/modules/planning/lineage.ts#L103) | Record negative dependency and complement the union of matching plans | Ground alternatives, stratify, charge and solve |
| [Direct preview](../../../packages/core/src/modules/planning/world.ts#L282) | Complement the answer returned by the preview | Choose a definite-only query and its order |

The complete scoped implementation can be emitted from the checkout. Here is the editable occurrence in the planning code.

```ts
return $seek.family(d, plans, plan => truth(plan.body, env));
```

It generates the following original expression from the search law, with the compiler choosing the seed, operation and outer sign.

```ts
return d.not(
  plans.reduce((answer, plan) => d.or(answer, truth(plan.body, env)), 0)
);
```

Scope matters even here. The host combinators, two-valued projections for one assignment and purity of this particular occurrence stream are assumptions. Unrestricted negation, implication desugaring, symbolic solvers, authorization and generation of the occurrence stream have not been eliminated. The global reversal below is a fault injection into those eight positions only. No claim of consistent new semantics across every form follows.

## Which observer sees the mistake?

The [first comparison](clients.mjs) uses item 1, a second item with an unrelated hold, two possible holds for item 1 and costs 1 and 3. A rule uses either a scoped existential or a named relation for the same test. Edits toggle the two holds. Adding two unrelated permitted edits of costs 7 and 11 activates the family algorithm. Successful proposals must show the correct method, cost and action set against a separate exhaustive oracle. Verification and replay happen under the issuing authority. We evaluate the returned program again in a fresh session.

| Intervention | Query and preview | Signed explanations | Planning |
|---|---:|---:|---|
| Original and regenerated | 8 of 8 | 8 of 8 | All 16 optimal proposals verified and replayed |
| Reverse the shared search globally | 8 of 8 under the changed test | 8 of 8 | 16 incomplete search certificate errors |
| Same reversal with stale explanation code | 8 of 8 under the changed test | 0 of 8 | No successful changed plans |
| Only reverse the planner’s edit conditions | 8 of 8 unchanged | Original rules retained | Ordered results unchanged. All eight family calls failed on the replay goal |

In the stale case the validity responses still agree in all eight examples. The checker requires the first concrete hold for a named witness. A successful existential check can expose only a check node under the global intervention. The results preserve this distinction.

The [coverage program](../../../packages/core/src/modules/planning/plan-coverage.json) computes the symmetric difference between required and visited names. Replacing each denial with a positive test turns the difference into intersection. [Scope.lean](../../proofs/absence/Scope.lean) proves the effect for arbitrary Boolean membership tests and gives a singleton counterexample. Here is the independent executable intervention with two names.

| Required names | Visited names | Original missing | With global reversal |
|---|---|---|---|
| root, second | root, second | none | root, second |
| root, second | second | root | second |

On equal inputs the proof and validity response both say true in both runs. The changed proof establishes the fact that root is missing. [Withdrawing the root visit](../../../packages/core/src/modules/planning/coverage.ts#L35) reveals the wrong member. Comparing just the number of missing entries after withdrawal would let this fault pass. This explains the failed global price forecast. All sixteen proposals failed before issuance. No changed cost can be credited there.

## The scoped intervention

[GF.PREMISE](scoped.mjs) leaves the coverage program and the meaning of the language fixed. Its [local question](premise.mjs) takes an already scoped child, for example `["exists", ["?id"], ["hold", 1, "?id"]]`. On a request for exhaustion it denies the child. On a request for a match it returns the child. No new binder or alternative spelling is added to public Lion. The native control edits that one position in the rule defining `clear`. The direct and generated inputs are byte-identical as compact JSON for each condition. [Scope.lean](../../proofs/absence/Scope.lean) proves equality for any observer of that same term in a fixed context.

| Existing holds on item 1 | Cost to require none | Cost to require at least one |
|---|---:|---:|
| none | 0 | 1 |
| 0 | 1 | 0 |
| 0 then 1 | 4 | 0 |
| 1 then 0 | 4 | 0 |

Both shapes and both planning methods pass for all four inputs. In the reversed case a zero-edit replay preserves the insertion order 1 then 0, while evidence selects hold 0. The direct positive existential now identifies the hold as well. The six public values per input include the returned answer, preview, restored facts, explanation, proof and validity response. All 96 measured step totals match their native controls across 32 plans for making, verifying and replaying. Changing the premise itself can change work. For the direct two-hold family case the three totals went from 934, 649 and 961 to 806, 521 and 705. This excludes source translation and loading the session. The comparison retains plan summaries, evidence and errors. It omits fresh authority tokens and digests from the comparison between processes.

## Evidence and decision

The [research record](../parity/prior-art.md#gfabsence) compares this test with schema inversion, changing the planner and testing ordinary answers alone. The [follow-up](../parity/prior-art.md#gfpremise) isolates the failed planner forecast before changing the scope.

* [Chu et al., definition 3.1](https://www.vldb.org/pvldb/vol11/p1482-chu.pdf#page=4) treat negation of a sum as conjunction of negated terms. Our occurrence proof adds first witness and interrupted prefixes. [Amsterdamer et al., proposition 3.4](https://arxiv.org/pdf/1105.2255#page=4) show why difference laws need algebraic hypotheses. The arithmetic example above tests the choice of operation on multiplicities separately.
* [Bourgaux et al., `3.2](https://proceedings.kr.org/2022/10/kr2022-0010-bourgaux-et-al.pdf#page=6) distinguish trees produced by different evaluation methods. [Bogaerts et al.](https://proceedings.kr.org/2026/19/) study justification with negation. Retain witness identity and the bound even when only a Boolean would be sufficient for another client.
* [Lifschitz and Turner, `3](https://www.cs.utexas.edu/~ai-lab/pubs/splitting.pdf#page=4) separate definitions closed under dependency. [Lifschitz, Pearce and Valverde](https://www.cs.utexas.edu/~vl/papers/ht.pdf#page=1) distinguish equivalence in isolation and under extensions. Their answer-set assumptions do not establish Lion equivalence. Here source equality in the local experiment supplies the stronger guarantee.

The [executable checks](checks.mjs) cover all 15,625 six-row sequences of five probe kinds for one assignment plus varying additional assignments. Projected traces include 65,351 visible reads, 14,098 interruptions, 22,454 hits and 2,509 exhausted searches. The two audits check 30 axiom-free Lean declarations and reject 47 typed mutations. Nine properties run 3,000 trials each, with cached native cases in the client properties. These checks do not count as a proof of JavaScript, arbitrary rule compilation, scheduler costs or solver soundness.

Review changed the implementation. The initial diagram fold detached its methods and lost their receiver. A real two-bit call failed at the first charge. The corrected fold uses the planner object directly. Repeated reading of a match flag and expansion of a count under an unparenthesized negation also gave wrong results on new inputs. The new checks read the flag once, reject ambiguous contexts, reject dropped calls in compile-time roles, and test swapped witnesses. The projection validates a restricted syntax and assumes stable lexical bindings. It does not type-check arbitrary source or revalidate all hypothetical compiler edits. Review also found that the first staged version left the union policy in the caller. The current one derives that policy from the transition table. All costs below include the repairs.

| Authored scope | Nodes | Control and comparison sites | Bytes |
|---|---:|---:|---:|
| Native core and extraction | 580,803 | 29,310 | 4,691,475 |
| Previous committed exits | 572,317 | 24,911 | 4,728,418 |
| With shared search | 573,762 | 25,023 | 4,736,679 |
| Including local adapter | 573,810 | 25,029 | 4,737,111 |

The main count charges all eight applications, seven projection roles, the question and the additional compiler control. Charging each former decision again brings the final count to 25,682. One-time migration totals 4,751 nodes, 190 sites and 22,888 bytes. The new Lean sources add 503 lines and 18,252 bytes. Existing 52 specifications, 328 proof obligations, compiler checks and solvers remain. All 497 restored inputs, all 469 package files including 57 published files, six comparisons and public work thresholds 1,346, 814 and 1,053 match the [pinned reference](../parity/report.md#what-the-package-proof-means). This preserves arbitrary clients there via substitution. The historical inventory still has 40 unresolved bundles. Production is unchanged.

Keep the signed transition as a derivation and counterexample. It removes independent specification of several related choices in the experimental implementation. The implementation grew by 1,493 nodes compared with [its parent](../commit/report.md). Native single-rule sharing already has one edit site and yields the same inputs. The next opportunity is to derive the stream of candidate bindings, its observable order and its checks across real algorithms. A shared answer test alone leaves those obligations in the callers.

## Replay

Use the repository toolchain and Lean 4.21.0. The last commands use a fresh directory and regenerate Lion from its editable candidate.

```sh
d=.lion/research/absence
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
bun "$d/checks.mjs"
bun "$d/verify.mjs"
scratch=$(mktemp -d)
bun "$d/system.mjs" emit "$scratch/lion"
bun run --cwd "$scratch/lion/source" ./generate.mjs "$scratch/again"
diff -qr --exclude dist "$scratch/again/packages/core" "$scratch/lion/restored/packages/core"
bun "$scratch/lion/restored/eval.mjs" '["begin",["relation","hold",["id"]],["relation","clear",["id"]],["rule",["clear",1],["not",["hold",1]]],["query",["clear",1]]]'
```
