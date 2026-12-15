# A common basis for Lion

**What can I promise to deliver from the information and actions I have?** A question says which answers count. A program turns an answer I have into one I need. The crucial design constraint is that the program can choose using only what it has seen, while its promise must hold in every situation consistent with that information.

This is a proposed semantic foundation for [Lion's research goal](answers.md). It is a mathematical specification. It leaves the existing language, evaluator, evidence policy and authorization rules in place.

I take Lion's aim to be letting someone ask what follows from what they know, see what supports the answer, explore what would change it and check the result before acting. This interpretation follows the [first-principles question](../../first-principles/analysis.md#the-finding) and the correction recorded as S29.A1. The criterion for keeping a concept is what someone must be able to ask or guarantee even if the language were built again.

**Example.** “Clear this flag and tell me whether it was set.” A silent write settles the first part and can destroy the information needed for the second. The [combined proof](#a-single-program-about-the-past-and-the-future) verifies the order “read, then clear” and proves when recovery becomes impossible. This example shows why neither asking only what is true now nor comparing only final states is sufficient.

**Reading guide** · [Category and universal property](#what-category-theory-contributes) · [Derivations](#what-becomes-derivable) · [What a client can distinguish](#one-semantics-for-both-questions) · [Logic and functions](#where-logic-and-ordinary-functions-enter) · [Failed prediction and correction](#correction-and-stopping-point)

## The smallest starting point this study supports

Take ordinary typed data, functions and well-founded recursion as given. Supply two kinds of domain information.

1. **Acceptance** Q(w,a) says when a public answer a is valid in world w. A world includes the basis relevant to the question. An answer can be a value, binding, witness, list, certificate or plan. An exact function is the special case a = q(w).
2. **Interaction** T(c,w,r,v) says which public reports r and next worlds v are possible for command c at w. Fix the available commands and their reply types. No transition means the command is blocked. Include every real outcome. For partial failures alongside success, encode the failed outcome too, for example as a report leading to a blocked continuation.

A program tree has two constructors. Return an answer, or issue a command and continue as a function of the reply. The code gets the reply. The interpretation carries the hidden state. A program promising a guarantee must handle all starting states where its input is valid. This is stronger than supplying a different program for each hidden state.

The resulting [category of programs and questions](composition.md) has a precise use. Given a later question Q and a particular program f, there is a weakest condition on the input that justifies running f. The formula specifies that condition even when no algorithm can decide it.

    Given P(w,a), the program f(a) must deliver a result satisfying Q(v,b).
    In symbols, P ⇒ f*Q.
    For a sequence f then g, the required question is f*(g*Q).

For guaranteed answers, a call needs an outcome and **all** its continuations must succeed. For possible answers, one successful continuation suffices. Both interpretations pull questions backward. They answer different questions about the same program. Keep the choice of interpretation explicit.

## What category theory contributes

For each fixed command interface, take the [Kleisli category of programs](../../proofs/unified/Core.lean) and its contravariant action on ordered predicates. The **Grothendieck construction** gives a category with objects (answer type, acceptance predicate). An arrow carries a program and the proof of the implication above. Forgetting the proof and predicates gives a functor back to programs.

The [cartesian lifting theorem](../../proofs/unified/Structure.lean) says more than the two category laws. Suppose a verified program h factors as g followed by f when we erase the specifications. There is a **unique** verified arrow over that particular g to the question f*Q whose composite with the lifted f equals h. Thus an intermediate question can be derived at any cut in a plan. Nothing here implies uniqueness of the plan or of implementations of g. This specializes [Moeller and Vasilakopoulou, §2, pp. 3 and 7](https://arxiv.org/pdf/1809.00727#page=7). The [preceding study](composition.md#where-the-category-comes-from) explains the sources for the program and predicate constructions.

There is one construction parameterized by interface and observation. Composition requires matching intermediate questions within the same category. For example, a world consisting of a price ceiling and a future request is different from a world containing a live grant database. The common law alone supplies no conversion between them.

## What becomes derivable

The [Lean comparisons](../../proofs/unified/Bridges.lean) import earlier definitions directly. The evidence and visibility results are in [Examples.lean](../../proofs/unified/Examples.lean).

| Concept | Derived construction | Necessary qualification |
|---|---|---|
| Knowledge | Start with the unit answer valid on possible states S. A pure arrow chooses one answer valid throughout S. | Every pair of three worlds can share an answer with none shared by all three. Empty S makes the implication vacuous. Report inconsistency separately. |
| Determination | A pure arrow translates any correct answer without consulting the state. For exact functions this is inclusion of equivalence relations on worlds. | A total translator may need a default on unused inputs. Existence by classical choice does not establish an algorithm. |
| Queries and constraints | Supply an acceptance relation on bindings. Ask for one, existence or a complete collection. Reusing an answer variable shares the witness. | Counting and order require occurrences or positions in the answer. A successful proof of one binding gives no proof of completeness. |
| Evidence | Project (claim, certificate) to claim exactly when acceptance entails truth on the same basis. | Lean rejects both an indiscriminate checker and one checking an old bit. The projection need not have a pure inverse. Proof policy can observe the witness. |
| Read and conditional plan | One call followed by a return recovers the earlier policy theorem. For every visible report choose an answer common to its possible successors. A total, state-preserving read recovers pure translation. | The call theorem uses a shared type for initial and final worlds. Total response functions may need a default for unreachable reports. |
| Changes | Fix permission and goal, then require one permitted result preserving every observation that any permitted result can preserve. This is exactly the earlier least-change order. | Include permission even when no observation can be preserved. A least result can fail to exist. |
| Optimization and search | Take future request and budget as hidden state. A pure arrow from original candidates to retained ones exists exactly when every request keeps its optimum. | A finite retained subset, fixed natural prices, truth and closure under finite conjunction are required here. Candidate subtypes remove the anticipated nonempty-list assumption. The general determination corollary still assumes a nonempty target. |
| Substitution | Compare the results of all allowed continuations at an explicit terminal test. | Extending the interface can invalidate equality. This is a sequential result for the modeled programs. |

A checked proof implies its claim only with the right theorem. Compare the concrete [LRAT soundness statement, p. 10](https://arxiv.org/pdf/1612.02353#page=10), which assumes a well-formed formula and valid refutation. We prove the obligation on Lion's proposed interface. We do not assume a proof of soundness for every existing checker.

## One semantics for both questions

The previous experiment defined two backward calculations. To see whether that duplicates meaning, independently give a tree a relation of leaves. A leaf is a successful pair (world, answer) or a blocked path ⊥. Composition passes each successful pair to the continuation and carries ⊥ forward. There is always at least one leaf for a well-founded tree. This adapts [Hirsch, Mikulás and Stokes, §2.1](https://arxiv.org/pdf/2009.12081#page=4) to blockage. Their extra outcome includes possible nontermination.

[Outcomes.lean](../../proofs/unified/Outcomes.lean) proves both directions. Possibility is existence of an acceptable leaf. Guarantee is acceptance of every leaf, with ⊥ rejected. Conversely singleton possibility tests recover all successful pairs. Guarantee of the constantly true predicate detects whether blockage is absent. Therefore equality of the leaf relations is **exactly** agreement on both kinds of tests for arbitrary final-state predicates.

| Observer | Distinguishes {0} from {0, ⊥} | Distinguishes {0, ⊥} from {1, ⊥} | Classes on all seven nonempty leaf sets |
|---|---|---|---:|
| Some return exists | No | No | 2 |
| Every possibility test | No | Yes | 4 |
| Every guarantee test | Yes | No | 4 |
| Both | Yes | Yes | 7 |

The finite test uses one world and two return values. The [Lion proof](../../proofs/unified/profiles.lion.json) checks the two separations. Each probe leaves two pairs of observers tied. Together they separate all four. The project records encode **agreement** on each probe, so their Boolean values are the reverse of the distinction columns.

**Where equality changes.** One program writes a private zero, another a private one. Both acknowledge the write. Without a read, Lean proves that every available continuation gives the same possibility and guarantee of returning true. Enable the read and there is a distinguishing continuation. Full final-state equality would have separated them from the start.

Following the idea of [may and must contextual testing](https://lmcs.episciences.org/8749/pdf#page=4), fix a terminal test and quantify over arbitrary continuations built from the interface. The [substitution and coarsest theorems](../../proofs/unified/Structure.lean) show that agreement is preserved by any program before or after the comparison, and every sequentially compatible comparison respecting the terminal test is contained in it. The result is relative to that observer and ranges over semantic continuations. It does not claim every such continuation can be written in JSON Lion.

## What this changes for a language design

Keep value construction, functions, shared binding and structural recursion. Make it possible to specify an acceptable result and an allowed interaction. Derive tests for possibility, guarantee, answer translation, observation and conditional response. Expose queries, proofs and planning as specialized requests. Supplying the relation for an actual action, the interpretation of recursive rules, the verifier for a proof, the priority between two solutions and the authorization for a real change remain substantive design choices.

This is a sufficiency result for the stated fragment. The two probes show why erasing either successful results or blocked paths fails for these observers. They do not establish an absolute minimum syntax. The [earlier inventory](../../kernel-audit/report.md#coverage-and-gaps) provides examples and further obligations. The theorems do not derive all 1,668 overlapping entries, solve unrestricted divergence, specify semantics for cyclic negation, or certify the TypeScript evaluator. A complete leaf relation is a mathematical object. A search stopped early does not establish its completeness.

## Reproduction and research review

The [project database](../../../factory/project.json) preserves the prior art, candidate questions, forecasts and review for six rounds. We prioritized preserving the distinctions users depend on, then reducing the number of independent semantic rules. The scores below count preregistered forecasts. They are dependent observations, so a fraction of forecasts matched is not an estimate of confidence.

| Round | What the result changed about the next test | Matched |
|---|---|---:|
| [SELECT.1](selection.md) | Witnesses for separate requests need not serve a shared request. Require laws for composition. | 13/13 |
| [UNIFY.C](composition.md) | Several interpretations obey the category laws. Check the meaning against independent definitions. | 13/13 |
| [UNIFY.U](../../proofs/unified/Bridges.lean) | The reductions use different interfaces. Combine a read, a change and evidence in **one** interface. | 20/20 |
| [UNIFY.F](../../proofs/unified/History.lean) | A logical reference to the past creates no new observation. Derive the role of logical variables and pure substitution. | 9/9 |
| [UNIFY.L](../../proofs/unified/Logic.lean) | A blocked computation made two tests agree. Require a positive witness and retain the failure. | 15/19 |
| [UNIFY.R](../../proofs/unified/Progress.lean) | Prove the exact exception and repeat the failed comparison on an expanded domain. | 13/13 |

Run `bun .lion/proofs/selection/replay.mjs` for the first study. Its [interactive example](selection.html) lets you decide what future requests a choice must preserve. The remaining commands are given with their results below.

Run `bun .lion/proofs/unified/replay.mjs` and `bun .lion/proofs/unified/basis.mjs` in the built workspace with Bun 1.4.3 and Lean 4.21.0. The [second replay](../../proofs/unified/basis.mjs) recompiles the earlier modules in a temporary directory, checks the [receipt](../../proofs/unified/basis.jsonl) and rejects four changes. These let a blocked leaf pass, allow illicit reads, replace guarantee with possibility or omit the unconditional permission requirement. The proofs use standard Lean axioms for extensionality, quotients and classical choice where indicated in the receipt.

All 20 forecasts for UNIFY.U matched. The two tests together distinguish all four observers. The evidence, three-world, private-bit and earlier-definition checks passed. This step replaced agreement between examples with equivalences against prior definitions and a universal property. It also showed that safety of early selection extends to an empty retained list when inputs are restricted to actual candidates.

**Review.** Pure information transfer and a change of state have different consequences even when they inhabit the same category. A pure function cannot recover a hidden bit from the unit answer. With write permission a program can set the bit and report its new value. The current question alone does not protect a claim about the past. The next check must put observation, evidence and a change in the same example and make the time of the claim explicit.

## A single program about the past and the future

Suppose Lion must clear a flag and tell us whether it **was** set. The flag could start either way. A silent write acknowledges completion without revealing the old value. A read reports the current value. The task allows the write. In a real application this permission must be supplied.

| Program | Ends clear | Reports old value | Ends clear and reports new value | Ends clear and reports old value |
|---|---|---|---|---|
| Clear and say false | Yes | No | Yes | No |
| Read, clear, return reading | Yes | Yes | No | Yes |
| Read and return reading | No | Yes | No | No |

Any two rows leave two requirements tied. All three separate them. In the [Lion experiment](../../proofs/unified/history.lion.json) restricting the starting state to false lets all three programs meet the last requirement. The goal concerns the resulting state. A requirement to actually perform a write would need a different test.

[History.lean](../../proofs/unified/History.lean) puts all three parts in the same category. Extend the world with an immutable reference h. At entry h equals the bit. After the read, the answer equals h. The write retains the answer while clearing the bit. The category composes the two verified arrows, proving the combined claim. The read supplies evidence about the past. Its reliability is an assumption of this interface.

[Hoare's swap example in Software Foundations](https://softwarefoundations.cis.upenn.edu/plf-current/Hoare2.html) uses logical values in preconditions and postconditions. [Lamport and Merz, PDF p. 16](https://lamport.azurewebsites.net/pubs/auxiliary.pdf#page=16) require history variables to leave the underlying behavior unchanged. Here we can prove the precise cost of keeping that reference. Adding and erasing it give inverse translations of program trees. For every interface and fixed h, both observations are unchanged when h is substituted into the requested postcondition. The program has no new information.

**After the silent overwrite no program can always recover the original bit.** Even arbitrary subsequent reads see the same world. The general proof takes two different reference values with a common current world and a common continuation. Its erased tree has a leaf. The two guarantees would require that leaf to succeed and its single answer to equal both values.

All nine forecasts for UNIFY.F matched. Run `bun .lion/proofs/unified/history.mjs` for the [replay](../../proofs/unified/history.mjs) and [recorded evidence](../../proofs/unified/history.jsonl). Allowing the reference to change or replacing the saved reading with false broke the proof.

**Review.** Combining arrows at one interface caught a question the separate reductions concealed. A guarantee about a current answer and a guarantee about its origin are different. No history command was necessary. One more test of the foundation is warranted. We used logical quantification freely in every definition. Derive its connection to the question construction and check when a witness can be chosen without learning the world.

## Where logic and ordinary functions enter

The history example used quantifiers without explaining their connection to programs. Let π return the first component of a pair, dropping a possible witness. The ordinary return program for π gives the same substitution π* for possibility and guarantee. Over the predicates already used for questions, [Logic.lean](../../proofs/unified/Logic.lean) proves two adjunctions. Here ≤ means implication at every world and answer.

    ∃π P ≤ Q    exactly when    P ≤ π*Q
    π*Q ≤ P     exactly when    Q ≤ ∀π P

These characterize existential and universal quantification by their role in substitution, following [Lawvere, pp. 8 and 12](https://conceptualmathematics.wordpress.com/wp-content/uploads/2023/04/adjointness_foundations.pdf#page=12). Apply the same two quantifiers to the relation of outcomes. Possibility asks for a leaf satisfying the test. Guarantee asks that membership in the leaf relation implies passing the test. This derives both program observations using one relation and ordinary logic. The proof uses the predicate orders of this model. It does not derive logic from the bare category axioms.

**Existence can discard precisely the information needed to act.** For every hidden bit there is a matching answer. If the input is just the unit value, no pure function can provide that bit in both worlds. A read changes what a program can supply.

**When may an interaction become an ordinary function?** For all final-state and answer tests, exactly two conditions are needed.

1. Every execution must leave the state unchanged and return successfully.
2. For each public input, one answer must be guaranteed across all possible initial states.

The forward direction tests the promises of a pure return. In reverse, every leaf must be the unchanged world paired with the common answer. At least one leaf exists. Thus the program and that return agree on every possibility and guarantee test. Choosing the function in general uses classical choice. This addresses mathematical substitutability, without promising computable synthesis or preserving unobserved intermediate effects.

| Program | Always succeeds | Possibility and guarantee agree on every test | Guarantees no change | One guaranteed answer across worlds |
|---|---|---|---|---|
| Return false | Yes | Yes | Yes | Yes |
| Read the bit | Yes | Yes | Yes | No |
| Clear and return false | Yes | Yes | No | Yes |
| Return either bit without changing state | Yes | No | Yes | No |
| Block | No | **Yes** | No | No |

**A failed prediction.** I predicted that agreement on every test meant one successful outcome per starting world. A blocked command makes both tests false for every predicate. The [counterexample in Lean](../../proofs/unified/Logic.lean) rules out that prediction. This is related to [Dijkstra's caution about lost information in a guarantee](https://www.cs.utexas.edu/~EWD/transcriptions/EWD04xx/EWD418.html), with blockage here in place of nontermination.

The [enumeration](../../proofs/unified/substitution.mjs) gives each of two starting worlds any nonempty subset of four successful state and answer pairs and a blocked outcome. Among 961 relations, 25 passed the agreement test and only 16 had one successful outcome per world with no blockage. The difference was nine cases. Of the 961, 225 guaranteed success, nine guaranteed preservation, 18 guaranteed one answer across worlds and two were equivalent to pure functions. The proposed test for pure substitution had zero errors.

Run `bun .lion/proofs/unified/logic.mjs`. The [replay](../../proofs/unified/logic.mjs) preserves the [old predictions and actual observations](../../proofs/unified/logic.jsonl) separately. Four of 19 forecasts failed for the same reason, affecting the blocked signature, agreement count, error count and determinacy claim. The five programs still gave five different signatures. The review exposed a problem with using agreement alone as a success criterion. The repair must explicitly test that an outcome is possible before identifying a unique successful answer.

## Correction and stopping point

[Progress.lean](../../proofs/unified/Progress.lean) proves the exact classification for a fixed input and world. If possibility and guarantee agree for every final predicate, there is either one distinct successful outcome with no blockage or only blockage. Conversely either case makes the two tests agree. To exclude the second case, require that **some success is possible**. Take that successful world and answer as a singleton test. Agreement then requires every leaf to equal that pair. Several paths may still produce that same pair.

The [distinction between a stuck computation and a result](https://softwarefoundations.cis.upenn.edu/plf-current/Smallstep.html) motivated checking progress separately. The three negative controls are blockage alone, one success with blockage, and two different successes. They distinguish agreement alone, some success, guaranteed return and the corrected rule. A single successful outcome passes all four tests.

All 13 forecasts for UNIFY.R matched. An [independent bit-set check](../../proofs/unified/progress.mjs) reproduced all nine errors on the original 961 relations. The corrected rule made zero errors. It also made zero errors on the 1,023 nonempty sets of nine successful pairs plus a blocked outcome, testing all 512 predicates for each set. Exactly nine of those sets had a single successful outcome with no blockage. Run `bun .lion/proofs/unified/progress.mjs` for the [receipt](../../proofs/unified/progress.jsonl).

**How the method changed.** From now on in this investigation, every proposed equivalence between two tests must face the cases where neither, just one or both can succeed. Preserve the unsuccessful forecast separately from the new result. Here the counterexample changed the criterion for a single successful result. The replacement theorem for pure functions already required guaranteed success and survived unchanged.

**Why stop here.** For the aim recorded in UNIFY.1, S29 and S29.A1, we now have a common notion of a valid transformation of answers, laws for composing it, and independent derivations for logic, evidence, learning, preservation, early selection and action. We checked a complete example under one interface, changed the available observations and recovered the original failures as theorems. Further tests of these same finite cases cannot establish a stronger implementation claim. A different semantic goal, such as comparing infinite or concurrent interactions, would require an additional observation model and new evidence. This conclusion is about the concepts of a possible Lion.
