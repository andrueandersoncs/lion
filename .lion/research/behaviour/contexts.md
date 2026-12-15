# When can two Lion expressions replace one another?

**For total Boolean questions with conditionals and local changes, agreement in every reachable database is necessary and sufficient.** This is a theorem about a small language. Adding a single operation from today's Lion, verification of a fixed proof, exposed a distinction invisible to that model. We could remove that distinction in a test session by changing when the verifier reads its database.

[Run the example](../../proofs/contexts/example.json) · [Read the Lean proofs](../../proofs/contexts/Context.lean) · [Explore the edits](explorer.html) · [Previous question about machines](report.md)

The [prior-art review](prior-art.md#what-changes-for-proof-identity) distinguishes this theorem from a general theorem about contextual equivalence. [Pitts and Shinwell, Theorem 10](https://www.cl.cam.ac.uk/~amp12/papers/genun/genun-popl.pdf) justify a class of tests for their language with fresh names. [Turi and Plotkin, Corollary 7.5](https://homepages.inf.ed.ac.uk/gdp/publications/Math_Op_Sem.pdf) require a compatibility structure between syntax and behaviour. Neither result discharges the obligations for Lion’s proof consumers.

## The smallest counterexample we used

Start with grant `a` and a proof of that grant. In an `assuming` that removes it, ask whether the old proof is valid for the same claim. Both guards below yield true for every possible value of the unrelated grant `b`.

| Guard before verification | Grant during preview | Old proof accepted during preview |
| --- | --- | --- |
| `true` | false | true |
| `["cond",[["grant","b"],true],["else",true]]` | false | false |

The surrounding expression is `["cond",[GUARD,["proof/valid?","old",["quote",["grant","a"]]]],["else",false]]`. Neither guard quotes the expression under test. The original grant survives the preview. In the reverse experiment, adding the missing grant, the literal rejected a proof that the other guard accepted.

The difference has a cause we can intervene on. [Assuming](../../../packages/core/src/evaluation/special-forms/logic.ts#L762) builds a question before installing its hypothetical database. A [conditional](../../../packages/core/src/evaluation/special-forms/cond.ts#L47) with a known guard can enter a branch immediately. One with a database question as guard can suspend the entire expression. [Verification](../../../packages/core/src/modules/proof.ts#L365) can read the database during that first stage. Instrumentation observed precisely these two call sequences. The verifier's arguments still matched when both arms selected the identical proof. Making only verification wait produced the target answer in both cases. This draws on the earlier `TRACE.world` and `TRACE.defer` experiments.

The distinguishing observation is an accepted proof. Timing becomes visible through **which database answers**, without clocks, code inspection or external state. Even a function of both starting and hypothetical databases would assign the same truth value to these guards. It would therefore lose a distinction their consumer can observe.

## What the mathematics establishes

### The Boolean fragment

The [grammar](../../proofs/contexts/Context.lean#L6) consists of Boolean literals, ground questions, binary `cond` with an else branch, and `assuming` with one total, deterministic scoped edit. Fix any set of worlds, any interpretation of the questions as total Boolean functions and any family of edits from worlds to worlds. Observe the final Boolean at a fixed base world. A context has exactly one hole in any expression position. There are no escaped effects.

For every context C there is a sequence of edits on the path to its hole. At each starting world w, there is a unary Boolean function h such that

```
answer(C[p], w) = h(answer(p, apply(path(C), w)))
```

The [normal form and composition proofs](../../proofs/contexts/Context.lean#L60) are by induction on that grammar. Side branches become constants at the world where they run. Even an unused hole works because the function may ignore its input. If a context separates two expressions, keeping only its nested edits still separates them. Conversely, every permitted edit sequence is itself expressible around the hole. This gives both directions of [full abstraction](../../proofs/contexts/Context.lean#L81) for this fragment at arbitrary finite depth.

The categorical content is concrete. One-hole contexts form a monoid under plugging, with the hole as identity. Each acts on the space of answers indexed by worlds. Composition concatenates edit paths, and composes the outer result function with the inner one evaluated **at the world reached by the outer path**. The [sequential law](../../proofs/contexts/Context.lean#L102) checks that change of world. Agreement restricted to the reachable worlds is exactly the equivalence preserved and distinguished by these contexts. This identifies a minimal representation up to renaming. It does not require storing the entire table.

### What changes when verification can occur anywhere

If an observer can also detect whether an ordinary Boolean expression is ready before the database is supplied, [one additional bit is necessary and sufficient](../../proofs/contexts/Context.lean#L140). A ready answer is constant. A pending answer may still be constant after evaluation. This result covers the original grammar with a stronger observer.

Now allow verification **inside** expressions. Specialize to one grant, one fixed successful proof of it and edits that set or clear it. A proof is valid exactly when that grant is present. In the [second model](../../proofs/contexts/Context.lean#L193), for each starting database a term can yield either a ready Boolean or a delayed function of the database eventually supplied. A suspended conditional runs afresh at its destination. A scoped edit changes the supplied database.

| Model | Distinguishable meanings | Reason |
| --- | ---: | --- |
| Verification may read while the question is being built | 36 | At each of two origins there are two ready answers and four delayed Boolean functions. Both choices can vary independently, giving 6 × 6. |
| Verification waits for the database | 4 | Only a function from one grant bit to one answer bit is observable. |

These are exact counts for the models. [Every combination can be expressed](../../proofs/contexts/Context.lean#L251). A verifier in the guard selects a different branch at each origin. [Tests from one fixed start distinguish every combination](../../proofs/contexts/Context.lean#L207). One test chooses the origin, two reads recover the answers, and a conditional with verification in both arms exposes readiness. The [substitution lemma](../../proofs/contexts/Context.lean#L327) connects these tests to syntax. Under the waiting policy, [induction proves independence from the origin](../../proofs/contexts/Context.lean#L278) for uniform inputs, including closed terms. Every remaining Boolean function can be expressed and distinguished.

## What ran on Lion

Of 561 pairs of expressions, 20 agreed on all answers. A check of a proof separated four of those pairs.

- The [first comparison](../../proofs/contexts/native.jsonl) used two independent grants. We generated all 16 Boolean functions in both variable orders and added both literals. Of the 34 terms, 289 pairs differed immediately, 216 needed one edit and 36 needed two. The [initial prediction](../../proofs/contexts/protocol.json) of 40 at depth two double-counted the extra literal representatives. The [pre-run correction](../../proofs/contexts/correction.json) predicted 36. We checked all 21 words through length two from each of four worlds. A shortest path changes exactly the differing bits. All 5,832 conditional triples and 72 scoped edits over the 18 representatives matched the stated observations.
- The first harness confused a raw ground goal with its Boolean answer. A top-level call can return a question object. The corrected harness asks for a field containing the answer and records both raw output types. Goal evidence remains richer. The grant and a conditional returning its truth agreed in every world yet only the former produced a proof marked as a given fact. Quotation could also distinguish different syntax. Neither observer is part of the Boolean theorem.
- For one grant and one proof, the number of different results was 36 before the change and four with the change. The [second comparison](../../proofs/contexts/timing.jsonl) used the same syntax on both runs. The Lean definitions generated predictions for 36 representatives, 72 edits and 46,656 conditional triples. Two origins, two policies and three observations per case gave **561,168 Boolean comparisons, with zero disagreements**. These are operation tables over representatives. Different syntax for a representative could still reveal another native behavior. The tests and proofs share a choice of observations. The Lean kernel does not verify the translation to Lion, the runtime, or the host comparison.

## Decision and next falsifier

I prioritized preserving the database selected by the program, then minimizing what an expression's consumers must know. This is an inferred research priority under `OBS.1`. Preserving the current timing distinction accounts for today's results but makes a tautology simplification unsafe. Delaying a database read removes that distinction in this experiment and changes observable results for existing programs. It can also defer work or errors. No migration, performance claim or production change is implied.

**The design hypothesis is that an operation which reads a database has that database as an input, even when its written arguments are known.** The next test should distinguish a proof that can be checked independently of any database from one whose result depends on membership, rules or revision. Reuse identical values across direct evaluation, nested assumptions and rule bodies. Compare every result to checking in a fresh target database, preserve failure behavior, and reject blanket waiting if it changes a genuinely independent result. This would test where the dependency belongs before proposing a language rule. History, open terms, recursion, divergence, incomplete input, effects and all of Lion's evidence observers remain outside the present theorem.

## Reproduction and scope

Run from the repository root with the workspace dependencies. Full comparison uses Lean 4.21.0 on PATH or the temporary toolchain linked in this checkout. It requires no global installation in this checkout while that temporary directory exists.

```sh
bun run packages/cli/src/bin.ts .lion/proofs/contexts/example.json
bun .lion/proofs/contexts/replay.mjs
bun .lion/research/behaviour/replay.mjs
```

The [transcript](../../proofs/contexts/transcript.jsonl) ties the measurements to the source tree and input digests. The [Lion receipt](../../proofs/contexts.lion.json) checks the recorded facts and rejects a missing observation, changed count, stale revision and wrong claim. The replay also checks that Lean rejects removing an edit or imposing waiting on the model that permits early reads. The [explorer](explorer.html) uses archived measurements and offers a choice of edits. Its rebuild rechecks the small example separately from the full comparison.

The project database records `CONTEXT.result` and `CONTEXT.timing` against `MATH.result`. Of 25 predictions, one disagreed as described above. The corrected prediction is retained separately. No stale or missing observation was reported by the reasoning model. The broader question of substitution for Lion as a whole remains open.
