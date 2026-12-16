# When a question gets its answer

**GF.REQUEST** · [Run the interpreter](lion.mjs) · [Kernel](kernel.mjs) · [Lean](../../proofs/requests/Scoped.lean) · [Full comparison](../parity/report.md)

The interpreter runs unmodified Lion JSON on an independent in-memory implementation. Its current domain is finite questions over named relations of ground scalar tuples, ordered matches, fact additions and removals, lexical existential variables, records, conditionals, ground fact proofs and hypothetical edits. This is a separate interpreter from the source generator. Its results give no additional credit to that generator.

```sh
d=.lion/research/requests
bun "$d/lion.mjs" "$(cat .lion/proofs/contexts/example.json)"
bun run packages/cli/src/bin.ts -e "$(cat .lion/proofs/contexts/example.json)"
bun "$d/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
```

## The model

A computation starts in a world. It gives a value now, or waits for a world in which it can give an ordered list of replies. For a value available now, build its consumer in the starting world. For a delayed reply, build and run its consumer in the world that supplied the reply, once per occurrence. A local edit changes the world in which a body is forced. After the edit ends, a consumer of its result runs in the enclosing world.

* A relation request extends every compatible binding and appends the matched fact to its path. Conjunction composes requests. Disjunction offers the replies of the arms in order. An existential binder allocates one private position in the plan regardless of how many times that plan runs. A negative test succeeds on an empty reply list.
* Complete bindings supply the identity of a match. Existence observes whether any remain. A query projects and removes duplicate public records. A find maps the full matches to values and sorts, keeping repeats. For a single ground atom a path identifies the asserted fact. An empty path set for this closed database yields an absence explanation. Verification of a positive fact asks for a matching claim and evidence and a matching live row at the consumer's basis.
* Construct all record fields in the same starting world. If any must wait, collect the fields when asked. A conditional enters the chosen branch immediately for a ready guard. For a waiting guard it reevaluates that guard at the destination before choosing. This is the additional reopening rule. Treating every conditional as an ordinary substitution would miss it.
* Native operations are deterministic reads, allocating private names, immutable table updates, finite ordered iteration, tuple comparison, sorting, lexical lookup, and JSON data construction. The implementation uses JS maps and JSON keys for the scalar domain. The public examples use the original syntax with no annotations or extra proofs.

[Hanus](https://www.informatik.uni-kiel.de/~mh/papers/POPL97.pdf#page=1) distinguishes computing with constraints from waiting for missing input. [Carette, Kiselyov and Shan](https://doi.org/10.1017/S0956796809007205) interpret one typed expression in several ways. Here even a question with all variables supplied can defer a consumer. [Prior work on bindings](../behaviour/inputs.md) and [guard timing](../behaviour/contexts.md) each identified one distinction. We combined them before checking the new evaluator.

## What the proof covers

In [Scoped.lean](../../proofs/requests/Scoped.lean), each ordered reply is paired with the world where its consumer starts and where that consumer's pending result is forced. All one-step consumers agree exactly when these lists agree. The separating consumer returns the reply and both worlds. This assumes unrestricted world observations in the model. A less powerful interface can identify additional cases.

The proof checks substitution, both identity laws, associativity, scope restoration, reopening and the exact condition to move a fixed continuation across an edit. It also proves that deduplicating projected keys too early preserves the projected occurrence list precisely when the projection is injective on the full keys that occur. A final deduplication of the projected keys hides that difference. Payload selection is separate from key order. The 23 reported results depend on no axioms. All nine deliberate changes failed. The proof models pure total readers with finite ordered replies. The JS code implements these equations by hand. Equality with arbitrary JS or all Lion programs is unproved.

## What ran

[The input generator](cases.mjs) takes all 256 pairs of binary relations on two numbers and five independent bits. The bits select one shared or two private binders, a ready or waiting guard, a second grant, a nested scope, and a throwing inactive alternative. The old fact proof is created before removing its only supporting fact. The nested scope restores the fact, verifies and explains it, then ends. The [cross-check](cross.mjs) compares the entire output record, including row order, multiplicity, ground proof validity and explanations, to the installed Lion.

| Observation | Result |
|---|---:|
| Complete programs matching the original | 8,192 of 8,192 |
| Nested previews matching | 4,096 of 4,096 |
| Both relations empty | 32 |
| Pairs where moving a binder changes the list | 2,800 of 4,096 |
| Pairs where moving a binder changes the rows | 0 of 4,096 |
| Pairs where changing guard timing changes validity | 4,096 of 4,096 |
| Programs changed by dropping private positions early | 7,008 |
| Programs changed by always deferring verification | 4,096 |
| Failed restorations | 0 |

[Six properties](lion.test.mjs) passed at 3,000 trials each, including changing names, insertion order and the order of arms. Error controls exercise a thrown continuation. The three implementation files cost 2,214 syntax nodes, 80 control sites, 325 lines and 10,005 bytes including the experimental switches. There is no net saving credited against the full implementation. The direct algorithm scans relation contents and materializes complete replies. The interpreter omits unbounded recursion, the optimizing planner, general evidence validation, unknown truth and most production host operations. Its input contract excludes malformed forms, non-scalar relation keys, invalid proof objects, and effectful re-entry. It is not a validator for untrusted claims.

## How far the same rules might reach

The [inventory](inventory.mjs) checks the loaded library against source, historical identities and reachable compiled registrations. There are 210 callable names, 201 in the safe environment, plus 14 symbols and 31 special forms. There are 81 symbolic built-in entries. Thirteen value predicates and array/make bring the total to 95 direct named routes. No two installed names share function identity. Two symbolic equality entries refer to the same handler. Eleven forms have special symbolic expression entries. Other routes include concrete evaluation, deferred goals, lambdas, partial applications and schema construction. Absence of a named entry leaves those possibilities open.

The routing checks found no missing or extra names in the corresponding inventories. Five fault controls failed as expected. A registration gives no behavioral guarantee. The [next comparison](../lift/report.md) therefore instruments actual symbolic dispatch and compares both accepted and rejected claims.
