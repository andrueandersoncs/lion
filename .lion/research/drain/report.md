# When to stop looking for answers

**GF.DRAIN** · One search for answers and evidence needs one fewer operation and 184 more syntax nodes. The isolated change passes all 1,144 core tests. Keep the search law and its counterexamples. The replacement costs more syntax and drops the previous proof by equality of the whole package.

## What determined the question

The [previous implementation](../seed/report.md) needs to eliminate 2,800 more sites to reach the provisional quarter reduction. Even free deletion of the compiler definition, meta evaluator and symbolic module together would remove only 2,786. An individual family of search routines might have very little effect too. The question with more reach was whether one ordering of requests could determine several answers, evidence and the decision to stop. We examined that law and bounded the opportunity across the whole implementation before proposing wider use.

Five primary sources informed the design. These checks cover selected passages.

* [Berghofer, Bulwahn and Haftmann, conclusions](https://isabelle.in.tum.de/~haftmann/pdf/turning_inductive_into_equational_specifications_berghofer_bulwahn_haftmann.pdf#page=15) explain why an executable mode alone gives no termination guarantee. Preserve the order of premises and record work.
* [Tollitte, Delahaye and Dubois, pp. 11–12](https://www.lirmm.fr/~delahaye/papers/relext-coq%20%28CPP%2712%29.pdf#page=12) discuss the possible loss of completeness when ordering overlapping clauses. Compare later answers and duplicates even when the first result has valid evidence.
* [Wei et al., definitions 3.1 and 3.2](https://www.cs.purdue.edu/homes/rompf/papers/wei-oopsla20.pdf#page=13) rely on exploration of every path and a sound and complete decision procedure in their proof sketch. Neither assumption is free for Lion. Keep the solver and incomplete searches in the comparison.
* [Kiselyov et al., definition 4.1](https://okmij.org/ftp/papers/LogicT.pdf#page=5) split a computation into an answer and the search still available. Separate retaining one answer from deciding whether to execute the rest. Compare the effects of doing so.
* [Gibbons, exercises 2.9.8 and 2.9.9](https://www.cs.ox.ac.uk/people/jeremy.gibbons/publications/acmmpc-calcfp.pdf#page=24) characterize folds by equality of summaries. Exercise 10 addresses unfolds. Look for two trees with the same available summary and different required observations.

## The law and its limit

A finite search ends, emits one observation, sequences two searches or asks for a reply before continuing. An observation identifies either a listing with its size or a leaf with a batch. A host can change state on each request, fail or report blockage. State can include a history. At each visit a consumer receives the pending computation. It may finish immediately or evaluate that suffix. There is no choice during execution based on unknown future replies.

[Drain.lean](../../proofs/drain/Drain.lean) proves the following criterion for a fixed deterministic host. Let a projection between results preserve failures and blockage with their successor states. Applying the projection to a whole search agrees with a new consumer for every search and every pair of related continuations exactly when this holds at every single visit and every such continuation. Necessity uses one emit. Sufficiency follows by induction, with the suffix as the new continuation in the sequence case.

The model gives three observations of a dynamic domain. The first nonempty batch is [3, 8] after two requests. Full enumeration gives [3, 8, 9] after three. Taking the head while finishing the search gives 3 after three. A later failure or blockage is then visible. An unlisted ground refutation and a listing containing just that refutation give identical flattened rows and work, yet a check requiring nonempty evidence from each child distinguishes them. An extra empty listing after a successful leaf also changes this check. These pairs prove the absence of a general projection from flattened results, even with the final request count.

[The audit](audit.mjs) checks 16 axiom-free results twice and rejects 20 mutations. The proof has 370 lines and 12,559 bytes. It covers the specified observations and a minimal supplied-evidence check. The rule does not identify all concrete certificates, cost computations or JavaScript executions with this model.

## Actual programs and counterexamples

[The replacement](replace.mjs) changes three declarations in a temporary core. [One traversal](fold.ts.txt) exposes the ordered list and recursively processes only requested children. A singleton tuple ends the loop even when its value is undefined. Ordinary solving stops at the first nonempty batch if requested. [Certificate combination](certificate.ts.txt) stops on missing or empty child evidence. [Exhaustion](exhaustion.ts.txt) treats ground evidence, a bounded box, an empty domain and incomplete coverage separately. Error handlers, readiness checks, induction and solver rules remain charged. The [builder](live.mjs) checks that the source from the smaller implementation expands to the same replacement as the direct edit. The TypeScript check uses the core project and queries diagnostics on the changed module.

[Public tests](native.mjs) run in fresh processes against the original and replacement. Both visit the first of two bounded integers twice when proving existence with an observing predicate. An explicit list visits 0, 1, 0, 1. Failing on the second visit to 1 changes the latter proof. An ordinary list read past its end supplies a second witness without a custom callback. Reversing the enumeration [0, 1] reverses both the query rows and two linear certificates. Each original certificate validates and each with its steps removed fails. The example in the selected explanation remains 0. A query's row order alone is insufficient to predict that example.

| Cases | Nested domain | Evidence reported | Direct proof valid |
|---:|---:|---|---|
| 0 | 0 × 1 or 1 × 0 | Vacuous | No |
| 1 | 1 × 1 | One case | Yes |
| 2,048 | 32 × 64 | 2,048 cases | Yes |
| 2,049 | 3 × 683 | 2,049 cases | Yes |
| 2,050 | 41 × 50 | No exhaustion | No |

The bound checks whether the count already exceeds 2,048 on entry. At 2,050 the direct result still reports success with an assumption. The nested explanation loses the exhaustion field. Preserving that behavior supplies no reason to trust an unvalidated result.

[The differential harness](simulate.mjs) executes the three actual declarations on each side with real error wrappers and scripted synchronous replies. The 142 different trees give 278 comparisons each for first, all and certificate, plus 291 for exhaustion. Zero of 1,125 comparisons differed and all 24 injected fault types ran. Ignoring early termination changes 280 observations, losing the empty listing changes two, binding against the older step changes 844 and moving the limit changes five. The check compares calls, order, failures, results and final exhaustion state. Scripted replies cannot certify the supplied solver, stack use, object identity or asynchronous interruption.

## What was saved

| Implementation | Syntax nodes | Control and comparison sites | Bytes |
|---|---:|---:|---:|
| Three native declarations | 582 | 36 | 3,470 |
| Direct replacement | 762 | 33 | 3,863 |
| Three declarations in GF.SEED | 568 | 29 | 3,532 |
| Replacement retaining shared leaf questions | 756 | 30 | 3,890 |
| Reusing two existing branch questions as well | 752 | 28 | 3,916 |
| Whole GF.SEED | 559,163 | 24,782 | 4,655,785 |
| Whole candidate on that source | 559,347 | 24,781 | 4,656,169 |

Each use of a named question costs one site. The shared library remains intact. Charging the additional directional selections gives 24,813. The first substitution increased the score on that source. Restoring the existing sharing on the two modified guards recovered two sites. The added interfaces and separate exit handlers dominate the syntax cost. No public syntax, user program, solver or evidence obligation was removed.

[The independent census](census.mjs) reconciles 24,782 sites. The 1,942 explicit loops and 763 direct exit guards cover only 2,705 sites even if a replacement costs nothing. Counting entire bodies, once per site, gives 6,821. Loops that own a syntactic exit account for 3,425 across 617 loops. One invocation per loop leaves at most 2,808, just eight sites above the target before paying for any definitions or retained tests. This is a ceiling for that grammar. It excludes implicit iteration and crosses neither function nor nested-loop ownership boundaries.

All ten recorded Boolean forecasts matched. The broad bound includes application logic and the model treats the leaf computations as supplied, so it overstates what a generic traversal could remove. Future selection should compare entire families of rules and ask what one input actually determines. Require an independent count of the choices left in arguments, branches and callers before expanding another local change.

## Reproduce

Use the [pinned environment](../parity/report.md#evidence-and-replay) at the root. The last command runs all 170 core test files in the isolated candidate. The three study test files contain 11 properties.

```sh
d=.lion/research/drain
bun "$d/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
bun "$d/live.mjs" --suite
```
