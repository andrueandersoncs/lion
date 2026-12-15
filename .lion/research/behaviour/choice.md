# What does a goal determine about a change?

**A goal tells us which results count as answers. To compare changes by what they preserve, we need to know which other answers matter.** Sometimes that is enough to derive a least change without any prices. Sometimes no change preserves everything that can be preserved individually.

This study follows [what counts as an answer](answers.md) and [how steps transform questions](learning.md). The aim is `UNIFY.1` in the [project database](../../../factory/project.json). The examples concern possible meanings of a new design. They do not establish a preference for any user's actual change.

## Two equally informative descriptions disagree

Only Bob grants access. The request is *make Alice grant access*. Assume that both adding Alice and replacing Bob with Alice are permitted. Here are two ways to represent the same four states. Each column below holds two bits.

| State | Does Alice grant? Does Bob grant? | Does Alice grant? Is there exactly one grant? |
|---|---|---|
| Neither | 00 | 00 |
| Bob alone, the start | 01 | 01 |
| Alice alone | 10 | 11 |
| Both | 11 | 10 |

Both descriptions answer every question the other can answer. Given Alice's bit and the second bit on the right, recover Bob's bit by exclusive-or. Yet changing the fewest stored fields gives **both people** on the left and **Alice alone** on the right. Even comparing the *sets* of changed fields by inclusion gives opposite winners.

The problem is deeper than storage. Write a function that accepts a state and the desired value of Alice's bit. Require that it successfully sets the bit, writing its existing value leaves the state alone, and the last of two writes has the same effect as doing just that last write. The [exhaustive check](../../proofs/choice/check.mjs) starts with 4⁸ = 65,536 functions. Success leaves 256, stability leaves 16, and overwrite leaves 2.

Two update functions passed all three laws. Only one preserves the earlier grant in our example.

One keeps Bob's answer fixed. The other keeps the answer to “exactly one?” fixed, flipping Bob's bit whenever Alice's changes. In either representation, asking to preserve **Bob's grant** selects the same result. This is a difference in the meaning of the request that an encoding alone cannot settle.

## Why a unique choice cannot follow from the goal alone

Temporarily forget everything except the initial state, the desired value of Alice's bit and the set of two permitted results. Swapping the two Alice-granting states fixes all that supplied information. A deterministic choice respecting that symmetry would have to pick a result that does not move under the swap. Neither result qualifies. [Lean checks the fixed-point argument](../../proofs/choice/Preserve.lean#L51). A named preference, an ordering or a condition that Bob's grant must survive adds information and can break the symmetry.

This matters in an existing Lion example. [Three recorded changes](../../proofs/intent-trial/review.log#L47) let Bo deploy for cost 2. Both changing the contractor role directly and making it inherit release permit a future contractor to deploy. Assigning the role to Bo individually leaves the future contractor unable to deploy. The [scenario](../../proofs/intent-trial/priority.mjs#L33) uses a hypothetical new hire to ask about this consequence. A useful preservation question can concern **future behavior**, even if the person affected does not yet exist. This is historical evidence. Replay reads the receipt without granting any permissions.

## One rule for least change

Start with a known state s and a nonempty family C of **permitted successful candidates**. Apply hard requirements first, including authority, intermediate safety and any nonnegotiable preservation conditions. Here each candidate has a definite result x. Choose a family of named questions Q with exact observable answers. For a change, record the questions whose answers differ.

    changed(x) = { q in Q | q(x) differs from q(s) }
    forced     = intersection of changed(y) over y in C

A candidate x is **least** if its changed set is contained in every candidate's changed set. It is **minimal** if no other candidate has a strictly smaller changed set. Several minimal candidates can be incomparable. A least candidate can also have several implementations.

**A candidate is least exactly when it changes only the forced answers.** The intersection is contained in every change. A least change is contained in the intersection, giving equality. Conversely, realizing the intersection makes the change least. The [proof](../../proofs/choice/Preserve.lean#L16) needs no finiteness assumption. A program claiming a change is forced still needs complete coverage or a proof. Failure to find an alternative is insufficient.

For a finite family, this also characterizes the candidates optimal under **every** assignment of strictly positive additive weights to changed answers. Inclusion implies no larger sum. If a competitor avoids a change x makes, weight that one answer more heavily than all the others combined. The competitor then wins. This argument is about costs of changed answers. User-specified prices on actions may express something else.

Two consequences follow.

* **Preserve the meaning of questions across representations.** The [transport theorem](../../proofs/choice/Preserve.lean#L23) needs only a surjection preserving the answers and preserving and reflecting admissibility. With that correspondence, recoding cannot affect leastness. The first table violates the correspondence when the second bit itself becomes the preservation objective.
* **Treating every conceivable question as a separate objective destroys comparison.** For distinct changed results x and y, “is the state x?” changes only on the way to x among these two. The test for y does the reverse. Neither change includes the other. This [incomparability theorem](../../proofs/choice/Preserve.lean#L41) assumes all Boolean predicates are available. It also applies whenever the relevant separating tests exist. Keeping every question *askable* is different from trying to preserve all their answers independently.

In the grant example track Alice, Bob and “exactly one?” together. Only Alice's answer is forced to change. Keeping Bob requires both people. Keeping “exactly one?” requires Alice alone. Neither realizes just the forced change. This is where a language can show which objectives conflict instead of silently choosing a winner. See the [executable Lion model](../../proofs/choice.lion.json).

## Prior work and choice of test

| Source | What it contributes and where the analogy ends |
|---|---|
| [Bancilhon and Spyratos, §§4 and 6](https://cs.uwaterloo.ca/~david/cs848s18/constant-complement.pdf#page=14) | The extra information kept constant when writing a database view can encode an update policy. An arbitrary family of preservation questions need not be a complement. |
| [Foster et al., pp. 6–7](https://www.cis.upenn.edu/~bcpierce/papers/lenses-full.pdf#page=6) | GetPut, PutGet and the optional PutPut law constrain writing through a view. We test all three on total functions. |
| [Marquis and Schwind, Proposition 8](https://www.cril.univ-artois.fr/~marquis/marquis-schwind-ijcai11.pdf#page=5) | Counting changed coordinates can depend on a reversible translation in belief change. Here even inclusion between sets of field differences reverses. |
| [Lopatenko and Bertossi, Example 1](https://people.scs.carleton.ca/~bertossi/papers/laaic06v2.pdf#page=1) | Minimizing the number of changed tuples and minimizing by set inclusion can give different repairs. Here questions can observe much more than tuple membership. |
| [Abiteboul and Vianu, p. 158](https://abiteboul.com/gemoReports/AbiteboulVianu91.pdf#page=8) | Database transformations can respect renamings that fix distinguished constants. Our symmetry acts on candidate states with only the specified structure fixed. |

For `CHOICE.1` the main alternatives concern what Lion should retain **before** a user supplies additional priorities. The third test starts with no grants and allows exactly two results, Alice alone or Bob and Carol together. The three direct grant bits are the observed fields. Each entry shows all candidates retained.

| Comparison | Direct bits | Recoded bits | One change against two unrelated changes |
|---|---|---|---|
| Only require success | Both options | Both options | Both options |
| Minimize by inclusion on the named people | Add | Add | Both options |
| Minimize by inclusion on stored fields | Add | Replace | Both options |
| Minimize the number of stored fields changed | Add | Replace | Alice alone |

The recoded case leaves two interpretations tied, the tradeoff case leaves three, and together they separate all four. The direct case supplies a control. The remaining candidates on the research agenda concerned the setter laws and path safety. The laws provide an independent check. The [earlier step study](learning.md#how-this-follows-from-prior-work) and the existing deployment requirements already justify keeping safety obligations during execution. The present calculation starts after enforcing those requirements. It changes none of `DEC-MAKE-TRUE-006/011/013` or `DEC-DISCOVERY-004/008`.

## Checks and limits

All 15 forecasts matched. The four setter counts above and zero setters invariant under the swap matched prediction. So did the four policy signatures, the reversal under raw encoding and the stable result under named observations.

On four states, the 16 Boolean questions reduce to seven nonconstant distinctions up to negation. A question and its negation always change together. We used each of the 128 families, four starts and fifteen nonempty sets of candidates. Among the 7,680 cases, 1,224 had no least candidate. The forced-change and weight tests had zero disagreements with direct comparison. Giving one question weight 8 and the others 1 suffices to expose any missing inclusion. Carrying the questions through all 24 permutations gave zero differences in 184,320 checks. With all distinctions tracked, all 16 cases with at least two candidates excluding the original state had only incomparable outcomes.

Run `bun .lion/proofs/choice/replay.mjs` with the built workspace, Bun 1.4.3 and Lean 4.21.0. The [replay](../../proofs/choice/replay.mjs) checks the [recorded results](../../proofs/choice/transcript.jsonl), forecasts, question partitions, historical receipt and four Lean statements. The Lion proof checks opposite preferences. Removing a question destroys that distinction. Imposing a hard condition can restore a least result. The general Boolean proof uses classical choice for arbitrary state equality. The other three proofs are axiom-free. This is a design study of exact answers and known starting states, with no new runtime behavior or selected public policy.

**[Follow-up on choosing one answer](selection.md).** When may Lion choose one solution to a request before seeing the next request? Preserving the locally least change can discard an option a later requirement needs. The open issue is what information about alternatives must survive composition to justify an early choice. This concerns how functions, logic, optimization and plans fit together.
