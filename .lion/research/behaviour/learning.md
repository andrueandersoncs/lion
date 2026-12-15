# What is the difference between learning a fact and making it true?

**A step turns a question about the future into a question we can answer now.** The new answer describes what to do for each report we might receive. It must work for every outcome the step can produce. This connects [what counts as an answer](answers.md) to [what can happen next](foundation.md) without fixing an evaluator.

## A difference you can act on

Suppose exactly one of Alice and Bob grants access. We do not know which. Each grant independently suffices. Adding or removing one person's grant leaves every other grant alone. The premise about exactly one grant describes the starting situation. It is not a constraint on future states.

| Operation | Grants possible afterward | Will revoking Alice alone always end access? |
|---|---|---|
| Learn from a reliable test that Alice grants access | Alice alone | Yes |
| Add Alice's grant | Alice alone, or both | No |

The first operation tells us something about Bob because of what we knew **before** the test. The second can give Alice access while leaving Bob's grant intact. Both establish the same statement about Alice. A question about the next action distinguishes them.

Now step back to **before** the test. Can we guarantee ending access with one removal? Consider two lamps. Both can be lit or dark. Neither changes the grants.

| What the lamp tells us | If lit | If dark | A plan with one removal |
|---|---|---|---|
| Lit exactly when Alice grants access | Alice alone | Bob alone | Lit → revoke Alice. Dark → revoke Bob. |
| Either reading possible in either state | Alice alone or Bob alone | Alice alone or Bob alone | Impossible |

The same possible states and the same possible reports can support different plans. **Their correlation is what makes information useful.** Deciding once before seeing the lamp misses the first solution. Letting the decision depend on the hidden state invents a solution for the second lamp.

The [Lion example](../../proofs/learning.lion.json) encodes those outcomes, derives which removals are safe and checks a proof separating the cases. It also includes a partial test available only when Alice grants access. Its one possible report has a safe response, yet we cannot guarantee being able to run it. A real device that reports failure needs that outcome represented explicitly.

## How this follows from prior work

* [Van Ditmarsch and Kooi, Definition 5](https://arxiv.org/pdf/cs/0610093#page=4) give events preconditions and assignments. In their account an announcement can leave facts unchanged. We restrict attention to one observer and ordinary facts, omitting beliefs about other agents.
* [Bonet and Geffner, §2](https://bonetblai.github.io/reports/JAIR14-belief-tracking.pdf#page=4) require applicability in every possible current state and use a report to narrow the possible successors. We ask what happens when the goal admits several acceptable answers. The model below also allows a report to depend on the earlier state.
* [Blass, pp. 1–2, 5–6 and 13](https://arxiv.org/pdf/math/9309208#page=1) treats problems as relations between instances and correct replies, with later questions allowed to depend on replies. [ANS.1](answers.md#what-follows-mathematically) fixed the world throughout. Here the state can change.
* [Dijkstra, EWD418 §3](https://www.cs.utexas.edu/~EWD/transcriptions/EWD04xx/EWD418.html) reasons backward from a postcondition through a sequence. [Hirsch, Mikulás and Stokes, equations 2–3](https://arxiv.org/pdf/2009.12081#page=2) give the corresponding restriction on paths when every branch must continue, known as demonic composition. We keep the visible reports and require a valid answer as well.

## A proposed foundation for this fragment

Use relations for both specifications. Write `Q(v, a)` when a is an acceptable answer in state v. Write `T(w, o, v)` when a step from w can report o and leave state v. We must specify which values are visible to the person who chooses. Giving them the pair (o, v) would silently grant access to hidden facts.

**Forward, after seeing o.** Starting with possible states S, collect the compatible successors.

    After(T, S, o) = { v | some w in S satisfies T(w, o, v) }

**Backward, before taking T.** Turn Q into another question. Its candidate answer f maps each report to an answer to Q.

    Before(T, Q)(w, f) =
        (some o, v satisfy T(w, o, v))
        and (for every o, v, T(w, o, v) implies Q(v, f(o)))

The [first theorem](../../proofs/learning/Step.lean#L17) connects the views. One f works throughout S exactly when T is available in every starting state and each reachable report admits a single answer valid throughout its group of successors. The proof groups outcomes by report in one direction and chooses a witness per group in the other. A total function needs a default for unreachable reports. Lean uses a nonempty answer type and classical choice. With finite enumerated sets the witnesses can be found directly. We treat an empty starting set as inconsistent. The bare universal formula alone would be vacuous.

| Concept | How it arises |
|---|---|
| Constraint or factual assumption p | Keep the states satisfying p. This can be read as the true branch of a reliable test. It gives no guarantee that the test will return true. |
| Observation | A step reports a value and leaves the state unchanged. Learning a particular value selects a branch. A plan made beforehand must cover all reachable branches. |
| Edit | A step supplies a successor by an explicit change rule. A silent deterministic edit e has just the outcome (unit, e(w)). Pulling Q back along it gives Q(e(w), a). |
| Hypothetical edit | Ask about the successor while retaining the original state for subsequent work. A snapshot preview can do this without executing a host action. Treating a factual premise as a hypothetical write would lose the distinction in the first table. |
| Evidence or plan | A reply can be a witness, certificate or permitted action. Its validity comes from Q. A conditional plan is an answer to Before(T, Q). |

**Two steps.** For fixed steps T and U retain the pair of reports and require that U be available at every successor of T. The [second theorem](../../proofs/learning/Step.lean#L34) shows that reasoning through this composite is equivalent to reasoning backward twice. Choosing an answer from the report pair (o, p) is equivalent to choosing a function of p after seeing o. The theorem covers fixed operations and retained reports. It does not assume the second operation was selected adaptively.

**Why a plain path can mislead.** Suppose the first step can leave the system ready or waiting. The second can finish only from ready. Enumerating completed paths returns success. The waiting branch has disappeared. A guarantee must retain that obligation. For a question about whether success is *possible*, the successful path is sufficient. These are two questions about the same steps.

**Read-only special case.** If a total question R reports any correct answer o and preserves the state, the [third theorem](../../proofs/learning/Step.lean#L52) reduces the criterion to `R(w, o) implies Q(w, f(o))`. This is exactly [the earlier rule for translating answers](answers.md). Both the composition and read-only theorems are axiom-free.

## Why these tests and what happened

The criterion for choosing a question under `UNIFY.1` was whether the result changes the information a language must make available to a later choice. Learning versus writing is already distinguished by prior work. Either lamp alone leaves two of the three decision rules tied. Together they distinguish all three. The blocked continuation is a separate control on sequencing. The [project database](../../../factory/project.json) records six candidates, the prior work, forecasts and review under `STEP.1`. No probabilities over designs were assumed.

| Independent check | Forecast | Observed |
|---|---|---|
| Revoking Alice suffices after a positive observation or an addition | Yes, no | Yes, no |
| One removal suffices with informative or uninformative lamp | Yes, no. Three distinct pairs of predictions across the decision rules. | Matched |
| Enumerate policies vs intersect acceptable answers by report | 0 differences in 12,288 cases | 0 |
| Read-only criterion vs determination over groups of states | 0 differences in 144 cases | 0 |
| Ordinary paths vs guaranteed continuation | 48 errors in 512 cases | 48 |
| Require continuation from every intermediate state | 0 errors in 512 cases | 0 |

The [finite check](../../proofs/learning/check.mjs) includes all 256 relations on two inputs, two reports and two successors, all 16 relations from successors to two answers, and all three nonempty groups of inputs. The read test compares 9 total source relations with 16 targets. The sequence test uses two silent binary relations and a final goal that is always true. Of 16 × 16 × 2 cases, the first relation can reach both states from a selected start in four ways. The second permits exactly one of those states in six ways. Hence 4 × 6 × 2 = 48 false guarantees. These are exhaustive counts for tiny domains, with no claim about frequency in practice.

Run `bun .lion/proofs/learning/replay.mjs` from the repository root with a built workspace, Bun 1.4.3 and Lean 4.21.0. [Replay](../../proofs/learning/replay.mjs) checks the [transcript](../../proofs/learning/transcript.jsonl), all twelve forecasts, the three partitions, the Lion proof and Lean results. It tests an incorrect claim, a missing continuation requirement, a partial action and restriction of the starting states.

## Consequence for the design

For this fragment, learning, editing and conditional planning can use ordinary data, functions and relations. We can derive the two directions of reasoning. **The distinction between what can happen and what the chooser can observe must remain explicit.** One relation with roles for the report and successor suffices here. The examples do not establish minimality. Real execution, authority, divergence, probability, multiple observers and unbounded strategies require further assumptions.

**[Follow-up on goals and preservation](choice.md).** A desired fact alone leaves the transition unspecified. Starting with Bob, adding Alice and replacing Bob with Alice both achieve “Alice grants access.” Only one preserves Bob. What must be supplied to turn a declarative goal into a change, and which obligations to preserve other facts can be derived? This matters to the meaning of constraints, updates, repair and planning independently of the evaluator.
