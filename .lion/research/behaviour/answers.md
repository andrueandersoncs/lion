# What counts as an answer?

**Lion's design problem is how to reason from what is known to what can be concluded, shown or done.** This is an interpretation of the user's aim to unify Lion's concepts. It is open to revision. The goal, correction and study are `UNIFY.1`, `S25.A1` and `ANS.1` in the [project database](../../../factory/project.json).

I let the investigation of observational equivalence narrow the goal to preserving existing behavior. The [branch study](branches.md) exposed a real compatibility issue. Whether unrelated history changes a particular proof is a poor guide to what a new language should promise. **For this investigation, start with a question that would survive replacing the entire evaluator.** Identify two plausible meanings and a consequence for a user. Consult implementation evidence to test a claim about feasibility or compatibility. A discrepancy by itself cannot decide the intended meaning.

## One situation, three questions

Access is granted if Alice or Bob grants it. The only possible states in this example are Alice alone, Bob alone and both. A name is valid evidence of access here because there is just one rule and the named grant can be checked.

| What is known | Is access granted? | Name one source of access | List all sources |
|---|---|---|---|
| Exactly one grants it, identity unknown | Yes | Unresolved | Unresolved |
| Alice grants it, Bob might too | Yes | Alice | Unresolved |
| Both grant it | Yes | Alice or Bob | Alice and Bob |

Knowing all sources of access suffices to name one. Knowing one suffices to establish access. Both comparisons fail in the other direction.

A deterministic function can return the set of all valid names. That changes the obligation. In the second row you can answer the middle question without knowing that set. Picking a preferred name in advance also changes the obligation. An Alice-first rule would require more information if Bob were certain and Alice unknown.

The same issue arises in **planning**. Assume we may revoke either or both grants, each removal costs one and removing an absent grant is harmless. Revoking both always works. To give a plan that is cheapest in the actual state we must know all sources. In the first row a one-removal plan exists in every state, but there is no single such plan we can name. Revoking both is the cheapest plan guaranteed to work *given the information available*. That differs from a guarantee of achieving the minimum in every state. This distinction already appears in [Lion's earlier grant example](../../possible-states/design.md#3-what-a-question-means).

## A common meaning

Write `Q(w, a)` for “a is a correct answer to Q in state w”. Given a nonempty set S of states compatible with what we know, a usable reply satisfies

    ∃ a. ∀ w ∈ S. Q(w, a)

Reversing the quantifiers allows the reply to depend on hidden facts. Learning something first can make that dependency legitimate. An inconsistent premise, an unresolved question and an unfinished search require separate reporting.

| Lion concept | What must be true of a proposed reply |
|---|---|
| Ordinary computation | It equals the function's specified result where the function is total. |
| Query for one witness | The binding satisfies the goal. |
| Complete query | Every returned binding satisfies the goal and every satisfying binding is represented, with any promised multiplicity. |
| Explanation | The evidence establishes the requested kind of reason, such as a sufficient derivation. A claim of necessity requires a different test. |
| Proof | A stated checker accepts the certificate for this claim under these assumptions. Soundness of the checker is a separate obligation. |
| Plan | The change is permitted, terminates and ensures the goal under all specified outcomes. Minimality adds a comparison with alternatives. |

The relation states what is required. It does not compute a solution, supply a proof system, give a transition its effects or confer authority. Writing down an arbitrary correctness predicate would hide all the work unless each language construct also tells us how to build and combine those predicates.

## What follows mathematically

[Ciardelli, examples 13–14](https://www.ivanociardelli.altervista.org/wp-content/uploads/2014/01/QMRC.pdf#page=11) explains why requests for one example can have overlapping resolving answers. [Blass, pp. 1–2 and 5–6](https://arxiv.org/pdf/math/9309208#page=1) relates problem instances to correct replies and distinguishes per-instance answers from a uniform answer. [Dijkstra, EWD418 §3](https://www.cs.utexas.edu/~EWD/transcriptions/EWD04xx/EWD418.html) supplies the condition on programs for guaranteed termination with a postcondition. These ideas predate this study.

Say Q determines R if every nonempty information set on which Q can be answered also admits an answer to R. This holds exactly when a translator f can turn **any** valid Q reply into a valid R reply without consulting the hidden state.

    ∀ w a. Q(w, a) ⇒ R(w, f(a))

This is the case of Blass's category with an identity map on instances. The forward argument takes a possible reply a and gathers all states where it is correct. That whole set admits a, so it admits some common R reply. Choose that reply for f(a). The reverse argument simply applies f. Translators compose by ordinary function composition. The [Lean proof](../../proofs/answers/Answers.lean) uses classical choice and a nonempty target type for a total translator on unused answers. The existence proof makes no general computability claim.

For questions with a single exact answer q(w) and r(w), the same criterion reduces to the [earlier test](../../first-principles/analysis.md#a-design-test).

    q(w) = q(v) ⇒ r(w) = r(v)

This is where observational equivalence enters. For the request to name one source, Alice alone and both share an answer, and both and Bob alone share an answer. Alice alone and Bob alone share none. Sharing an acceptable reply is not transitive. No partition of states captures that test. Even agreement on every pair can miss a failure on a whole group, as the [earlier three-action example](../../kernel-audit/report.md#3-knowing-what-could-work-is-weaker-than-knowing-what-to-do) demonstrates.

**Limit.** Mutual determination means each task can be solved with the other task's answer. It does not mean the answers are interchangeable unchanged. For instance, a Boolean and its negation determine each other but give opposite replies. Preserve labels, effects and evidence when an observer requires them. This is a candidate semantic basis for specifying questions. No new evaluator primitive follows.

## Research choice and checks

The two uncertain rows above each leave two of three interpretations tied. Together they distinguish asking for existence, a complete list and a usable witness. Each could change what a query, proof or planner must deliver. This comparison uses no invented prior probabilities. The history question concerns an existing engine. The question of where the possible states come from is separate and remains open.

All ten forecasts matched. In the order existence, complete list, one example, the two rows gave yes/no/no and yes/no/yes. The other eight predictions concern the direction of translation between tasks. The [Lion model](../../proofs/answers.lion.json) derives the three-way distinction and checks a proof against its claim. [Replay](../../proofs/answers/replay.mjs) checks all 25 ordered pairs of five tasks against an independent calculation over all seven nonempty groups of the three states. It also checks the [recorded results](../../proofs/answers/transcript.jsonl), the Lean proofs and the rejection of a reversed implication. Run `bun .lion/proofs/answers/replay.mjs` with the built workspace and Lean 4.21.0.

**[Follow-up on learning and change](learning.md).** What distinguishes learning a fact from making it true? If we know Alice does not grant access, learning that she already grants it contradicts the premise. Granting access now can produce a perfectly consistent successor. A unified account of assumptions, updates and plans needs to explain both cases, including what a later choice may depend on. The earlier [possible-states sketch](../../possible-states/design.md#3-what-a-question-means) already separates filtering and changing states. The open issue is how those operations compose with requests for answers.
