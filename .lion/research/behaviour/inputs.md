# What does the next question get to see?

**The same fact can give one distinct answer and two matches.** Moving a variable from outside an `or` into each arm preserves the distinct answers in the fragment below. It preserves the count exactly when the arms have no witness in common. A rewrite justified solely by logical equivalence would change programs today.

[One-fact example](../../proofs/inputs/witness.json) · [Lean proofs](../../proofs/inputs/Bindings.lean) · [Explore the cases](explorer.html) · [Earlier Boolean model](contexts.md) · [Replay](../../proofs/inputs/replay.mjs)

[Green, Karvounarakis and Tannen, §§2–4](https://www.cs.ucdavis.edu/~green/papers/pods07.pdf) give the algebraic baseline for membership and multiplicity. The Lion-specific observation here is when the evaluator removes duplicate binding maps. It does so before projecting away private witnesses. See the [comparison with provenance semantics](prior-art.md#what-to-compare-the-evaluator-against).

## The smallest example

The entire database contains `edge("u","v")`. The two arms below are intentionally identical. Each form asks for the starting point of an edge.

| One shared witness | Each arm owns a witness |
| --- | --- |
| ∃y. (edge(x,y) ∨ edge(x,y)) | (∃y. edge(x,y)) ∨ (∃y. edge(x,y)) |
| `query` → `[{"x":"u"}]` | `query` → `[{"x":"u"}]` |
| `find` → `["u"]` | `find` → `["u","u"]` |

```json
["find","?x",
  ["exists",["?y"],
    ["or",["edge","?x","?y"],["edge","?x","?y"]]]]
```

```json
["find","?x",
  ["or",
    ["exists",["?y"],["edge","?x","?y"]],
    ["exists",["?y"],["edge","?x","?y"]]]]
```

Lion [opens each binder with fresh names](../../../packages/core/src/logic/compile.ts#L286). Where alternatives meet, [the evaluator removes duplicate matches](../../../packages/core/src/logic/model.ts#L715) using [the whole binding map](../../../packages/core/src/logic/terms.ts#L882). One shared `y` gives one key. Separate private variables give two keys, even when both hold `"v"`. Only then does `find` project the starting point and sort the values. This is observable without reading the syntax or any proofs.

Moving the variable into each alternative changed the list in 175 of 256 databases. All 256 pairs of binary relations on two values were included. Each possible edge can belong to neither relation, either one or both. Of 4⁴ pairs, 3⁴ have no common edge. Renaming one local variable changed zero lists. Duplicating a branch with its own existential changed the list in all 240 cases with a nonempty first relation. With a shared visible variable, repeating the arm changed zero lists. These controls distinguish ownership of the variable from its spelling and from simply counting branches.

| Shared edges | Pairs | Different lists | Different query answers | Different named rule results |
| ---: | ---: | ---: | ---: | ---: |
| 0 | 81 | 0 | 0 | 0 |
| 1 | 108 | 108 | 0 | 0 |
| 2 | 54 | 54 | 0 | 0 |
| 3 | 12 | 12 | 0 | 0 |
| 4 | 1 | 1 | 0 | 0 |

For each output x, let A and B be the sets of matching witnesses y. Shared names contribute |A ∪ B| copies of x. Private names contribute |A| + |B|. Their difference is |A ∩ B|. The [finite proof](../../proofs/inputs/Bindings.lean#L185) establishes the equation and its exact zero condition for arbitrary lists of possible keys. The [experiment](../../proofs/inputs/distribution.jsonl) tests whether these two key conventions describe Lion. The accompanying [support theorem](../../proofs/inputs/Bindings.lean#L210) holds on infinite domains as well. The count theorem assumes finite enumeration.

## Deriving the model from observations

The previous theorem asked when one **ground Boolean** can replace another. The question here is what a goal between two other goals means. Suppose a consumer can ask “can I continue with any output satisfying P?” Fix a world w, incoming bindings x and possible outgoing bindings y.

1. Write T(w,x,P) for the answer. If T preserves arbitrary unions of accepting predicates, including the empty union, reconstruct R(w,x,y) by asking T about the singleton {y}.
2. Every P is the union of its singletons. Therefore T(w,x,P) holds exactly when some y satisfies R(w,x,y) and P(y). Conversely every such relation preserves those unions. [Lean checks both directions and uniqueness](../../proofs/inputs/Bindings.lean#L61).
3. To compose R then S, take the union over possible intermediate bindings. Equivalently, ask R about the predicate “can S reach an acceptable output?” At fixed w this sends a relation X → Y to a map from predicates on Y to predicates on X. The order reverses. [Lean checks the equation](../../proofs/inputs/Bindings.lean#L53).
4. Asking only whether R succeeds suffices for a given P on **every** possible R exactly when P is constant on outputs. If P distinguishes y and z, the singleton relations returning y and z both succeed and that consumer separates them. [Proof](../../proofs/inputs/Bindings.lean#L119).

This derives a relation as the unique representation of those observations. It explains the choice of mathematical structure. The objects are binding types. An arrow X → Y is a family of relations indexed by worlds. Identity passes through the input. Composition uses the **same world** in both steps. A scoped edit precomposes the family with a world change and preserves identities and composition. These are the [category and functor laws](../../proofs/inputs/Bindings.lean#L7). The predicate interpretation above is contravariant. Agreement on all such tests is equality of arrows. The claim assumes every singleton test is available. Restricted languages or restricted reachable worlds can have a coarser equivalence.

For enumeration there is a second category, with arrows returning finite lists and composition by `flatMap`. Sending a list to its support preserves identity and composition [by proof](../../proofs/inputs/Bindings.lean#L136). This explains why erasing repetitions can be sound for an entire chain of existence questions. It irreversibly loses information needed for counting. In fact a sum of nonnegative per-occurrence costs factors through support for all lists exactly when every cost is zero. Compare `[y]` with `[y,y]`. This abstract enumeration model does **not** specify Lion’s order or define `or` as list concatenation. The shared-witness case rules out that definition.

### What the finite tests ruled out

A test for success missed 42 of 120 pairs of relations. For each input, success records one bit, yielding four classes among 16 binary relations. Their sizes are 1, 3, 3 and 9. Tests accepting just one chosen output separated all 120 pairs. All 256 compositions through a two-step rule matched relational composition.

The first model of success missed 35 results because it ignored repeated values. I had asked `find` for the inputs with a hidden witness and treated its result as if it recorded distinct inputs. It produced nine classes and missed ten pairs. Seven discrepancies occurred directly and 28 during scoped single-edge changes. None occurred through a named rule. The [original failure](../../proofs/inputs/bindings.jsonl) remains in the record.

The [follow-up](../../proofs/inputs/projection.jsonl) used all 64 combinations of relation and accepting predicate, directly and under each of four edits. In all 320 cases, `query`, `aggregate/unique` and reading a unary derived relation matched distinct outputs. `find` matched the multiplicity of the original join, including when the witness was local. Reversing fact order changed zero of 64 direct lists, contrary to my prediction and consistent with the [documented sort](../../../docs-model/pages/reference/logic-forms.json#L3372). [Run the two-match example](../../proofs/inputs/matches.json).

## Why delaying verification did not solve substitution

An always true question lost a binding in 72 of 96 tests. Replace the literal `true` in a `cond` by a question whose two arms are both true. Both branches of the enclosing `cond` are `["member","?x"]`. With one member, the literal returns `[{"x":"u"}]` and the question returns `[{}]`. The latter succeeds with an empty binding. The difference requires no proof checker. [Run it](../../proofs/inputs/example.json).

The [documented rule](../../../docs-model/pages/reference/logic-forms.json#L118) lets a known condition enter an arm while building a goal. A [waiting conditional](../../../packages/core/src/evaluation/special-forms/cond.ts#L47) acts as a filter. It can test a previously supplied x. A relation can supply x. For a total, ground, read-only condition g, relational choice is derivable as `(g ∧ L) ∨ (¬g ∧ R)`. A [guard](../../proofs/inputs/Bindings.lean#L41) passes through the input when its test holds. The two alternatives can bind outputs. This specification deliberately asks for the selected branch’s rows. Disagreements with that specification include documented filters and safety errors.

For each cell we used all 32 combinations of two unary relations on two values and a grant bit, six guards and three scopes. The six guards were a literal, an always true question, accepted and rejected numeric bounds, a grant proof and an absence proof. Scopes were the original world, a flipped grant and a nested reversal. A fresh target session checked against the bit model supplied the reference. Each cell counts differences, including errors, from that task.

| Verification when building the goal | Form | Guard /576 | Query /576 | Find /576 | Prebound query /576 | New rule /192 | After write /accepted |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Current | `cond` | 64 | 120 | 144 | 48 | 32 | 48/160 |
| Current | Guarded alternatives | 64 | 48 | 48 | 48 | 0 | 48/192 |
| Always wait | `cond` | 0 | 360 | 480 | 0 | 160 | 0/32 |
| Always wait | Guarded alternatives | 0 | 0 | 0 | 0 | 0 | 48/192 |
| Wait on attempted read | `cond` | 0 | 216 | 288 | 0 | 96 | 0/96 |
| Wait on attempted read | Guarded alternatives | 0 | 0 | 0 | 0 | 0 | 48/192 |

The after-write column excludes rules rejected for unsafe heads. Prebinding x isolates filter behavior. Making every verification wait lost 144 of 192 query results on numeric bounds alone. Waiting only on attempted reads avoided all 144. The [test wrapper](../../proofs/inputs/forms.mjs) calls the verifier with a proxy that throws on property access while building the goal. It preserves the current arguments-only marker, assumes valid arity, bypasses the ordinary service lookup at this stage and observes only property reads on executed paths. This is a diagnostic for these inputs. It cannot certify that arbitrary checks are independent of the database.

### Which world belongs to a proof?

A proof passed even though checking its premise separately failed. Derive `allowed(u)` from `grant(u)`. Now declare an empty grant relation and leave `allowed` undeclared. Verification of the parent reconstructs its private premises. Verification of the child by itself consults the empty live grant. Declaring an empty `allowed` relation changes the parent to false without adding or removing a fact. In a second control, adding a rule with no matches invalidated the previous absence proof while a new absence proof passed.

The [root test](../../../packages/core/src/logic/proof-replay.ts#L143) and [replay path](../../../packages/core/src/logic/proof.ts#L585) explained all ten declaration and rule variants, including a rule with a duplicated premise. Both numeric bounds returned without reading the database. The positive, negative and mixed-array cases tried to read it. A proof check can depend on the declaration, the actual derivation and the scope of replay. One truth bit for the claim is insufficient. These atomic cases leave other proof families open.

## A second obligation for maintained results

[Run the stock example](../../proofs/inputs/rules.json). With the grant absent, a rule chooses `["u"]`. Restore the grant. The proof is valid and the body now selects `["v"]`. The existing rule still returns `["u"]`. The [language reference](../../../docs-model/pages/reference/logic-forms.json#L120) allows computing known calls when writing a rule. Treating stored rules as fresh questions after every change is a proposed design criterion. The example alone does not establish a violation of the current contract.

The next tests used both polarities of the proof across all 32 states. Twelve of the sixteen pairs of branch relations differ, so 48 of 64 flips can affect the answer. We compared against the directly evaluated body, the bit model and, for the sibling case, a freshly installed copy of the rule.

- Stock Lion kept the old answer in all 48 sensitive cases even with `grant ∨ ¬grant` as a sibling. With the selective waiting wrapper, I predicted that this mention would be enough. The grant elsewhere in the rule still left 38 of 64 results wrong. Sixteen matched the old answer, 22 matched neither old nor fresh. One changed from `["u"]` to `["u","v"]` instead of `["v"]`. Calling all 38 stale would hide the latter failure.
- The two ways to read the grant agreed in all 512 observed calls. Supplying the grant as a function argument and verifying from just that bit, or ignoring the argument and reading the current service, both worked on all 128 changes. That refuted the prediction of a discrepancy between the two views. Substituting the bit for proof verification broke when the same row came from a rule instead of a fact.
- A read of an unrelated relation inside the test also worked when the rule mentioned the grant elsewhere. We forced evaluation of an extra value in stock Lion by selecting the first element of an array containing the certificate followed by the read. The certificate remained equal. With only that unrelated read, 48 failed. With the grant inside the argument, zero failed with or without the sibling. With the unrelated read and the sibling, zero failed instead of the predicted 38. This isolates the placement of the read.

[Rule selection](../../../packages/core/src/logic/maintain.ts#L176) checks whether a change reaches a rule group. [Candidate selection](../../../packages/core/src/logic/weights.ts#L2655) keeps purportedly stable filters when finding affected rows. If a verifier reads through the database service, its arguments can conceal both the dependency and the possibility of a different filter result. That suggests two independent interventions.

| Disposable evaluator with selective waiting | Hidden grant read /64 | Same read plus sibling /64 |
| --- | ---: | ---: |
| Original maintenance | 48 | 38 |
| Exclude non-atom filters from candidate selection | 48 | 0 |
| Recompute reached `chosen` group | 48 | 0 |
| Force that group to be reached and recomputed | 0 | 0 |

Checking every reached rule again fixed 38 errors and left 48 when the read was hidden. All initial, unrelated-write, undo, direct-relation and unmarked-verifier controls agreed in these interventions. [The copies](../../proofs/inputs/frontier.mjs) change one mechanism at a time and are discarded. Removing all filters can admit unsafe candidates. Recomputing everything can cost work. Neither intervention is a proposed implementation.

The [cache theorem](../../proofs/inputs/Bindings.lean#L216) makes the obligation precise. Assume selected rows are recomputed correctly and all others retained. The result is exact **if and only if** every row in the symmetric difference of the old and new results belongs to a reached group and is selected. Both additions and removals matter. Lion’s differential engine is more general. This theorem supplies a test for a strategy with that contract, without proving the engine implements it.

## What I would keep in a clean design

The priority inferred from `OBS.1` is substitution that preserves the observations promised to callers. Keep the ability to express today’s distinctions while testing how much structure can be derived. The following is a research proposal. It changes no recorded language rule.

| Candidate | What it buys | Lost observation or remaining cost | Decision and check |
| --- | --- | --- | --- |
| World → Boolean | Exact for the earlier ground fragment | Forgets bindings and repeated values | Derive existence by accepting every output. Require the constant-consumer law before using it alone. |
| World-indexed relation on bindings | Derives filtering, choice, joins, support and local edits | Loses match counts if projected too early | Use for distinct answers. Check singleton continuations and scoped edits. |
| Multiset of visible outputs | Keeps counts for a fixed projection | Equal counts cannot say whether two arms share the same match. Two singleton arms can have one witness in common or none. | Retain the witness key until the last operation that compares it. Check both sharing and renaming. |
| Matches with scoped bindings, then explicit observation | Derives distinct answers and projected counts in these fragments | Needs a precise identity for a match across scopes. It still omits proof structure and evaluation phase. | Use as the next hypothesis. Do not equate witness keys with proof trees. Compare repeated arms, named rules, proofs and scoped edits. |
| Recompute the requested observation from the chosen world | Independent reference for stored results | Retains dependencies or incurs recomputation. Current staging can be observable. | Treat incremental evaluation as an optimization requiring coverage. Keep an independent fresh evaluator as the reference. |

This separates **what constitutes a match**, **which distinctions a consumer retains**, and **when a stored result may be reused**. The distribution law above holds after taking support. Rewriting before that step requires a proof that the next observer cannot see the lost information. None of the evidence requires a new surface primitive yet.

The next discriminating experiment is to hold the visible output, count and witness values fixed while changing how they were derived. Compare a shared subgoal, duplicate rules and alternative premises under `why`, proof replay and retraction. Predict equal distinct answers and projected counts but at least one difference in evidence. Reject scoped bindings as a complete model if two cases with equal binding keys have observably different continuations. This remains open along with recursive goals, error order, divergence, effects, mixed proof families and general language contexts.

## Evidence and replay

The project database links `OBS.1`, `CONTEXT.result` and `READER.result` to `INPUT.result` and `INPUT.maintenance` at core tree `8ab60b59eb5a07004e31010e3f433c34aac569be`. The protocols include replications, controls and predictions informed by earlier probes. Of 91 recorded metric comparisons, eight differed. They are correlated checks, not independent estimates of reliability.

| Protocol | Run | Predictions that failed |
| --- | --- | --- |
| [Choice](../../proofs/inputs/protocol.json) | [36 cells](../../proofs/inputs/choices.jsonl) | None |
| [Replay scope](../../proofs/inputs/replay-scope.json) | [Certificates](../../proofs/inputs/scope.jsonl) | None |
| [Dependency](../../proofs/inputs/repair.json) | [Four strategies](../../proofs/inputs/repair.jsonl) | Sibling errors 0 → 38 |
| [Database view](../../proofs/inputs/views.json) | [Two inputs](../../proofs/inputs/views.jsonl) | Predicted both ambient failures and disagreements. Neither occurred. |
| [Placement](../../proofs/inputs/placement.json) | [Stock evaluator](../../proofs/inputs/placement.jsonl) | Unrelated argument with sibling 38 → 0 |
| [Candidate selection](../../proofs/inputs/frontier.json) | [Disposable copies](../../proofs/inputs/frontier.jsonl) | None |
| [Relations](../../proofs/inputs/bindings.json) | [First measurement](../../proofs/inputs/bindings.jsonl) | Classes 4 → 9, missed pairs 42 → 10, discrepancies 0 → 35 |
| [Projection](../../proofs/inputs/projection.json) | [Separate consumers](../../proofs/inputs/projection.jsonl) | Reversing fact order changed no list |
| [Distribution](../../proofs/inputs/distribution.json) | [All overlaps](../../proofs/inputs/distribution.jsonl) | None |

Run from the repository root with the locked Bun dependencies and Lean 4.21.0. The first command requires only Lion. The second checks the [transcript](../../proofs/inputs/transcript.jsonl), source hashes, [Lean output](../../proofs/inputs/law.txt), negative controls, native runs, project comparisons and [Lion proof](../../proofs/inputs.lion.json). The proof verifies the exact conjunction of recorded observations and revision stamp. Re-execution binds them to the implementation. The third command rebuilds the research view from the archived observations.

```sh
bun run packages/cli/src/bin.ts .lion/proofs/inputs/witness.json
bun .lion/proofs/inputs/replay.mjs
bun .lion/research/behaviour/replay.mjs
```
