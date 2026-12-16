# What does a recursive question guarantee?

A program with an available success and a possible infinite delay can succeed without guaranteeing success. A blocked program can have no infinite counterexample and still fail to supply an answer. [GF.CYCLE](questions.mjs) makes each distinction executable.

## One recursive law

Mark every returned answer that meets the postcondition. Then admit a pending state when some successor is admitted and, for guarantee, every successor is admitted. Take the least closed predicate. The existential premise rules out success by blockage. A self-loop alongside a successful exit is enough to refute use of an arbitrary closed predicate. The greatest one would admit the self-loop.

[Total.lean](../../proofs/cycle/Total.lean) proves substitution of one graph for another's returned answer, for each mode and arbitrary graphs. The successor predicate required before the handoff is precisely the obligation of the continuation on that answer. A separate bridge imports [the original model](../../proofs/unified/Core.lean) and proves both observations for each well-founded public request tree with its world. Program control must still respect public history. The graph by itself does not enforce secrecy.

The first reading is exactly a finite path to a successful return. Total guarantee requires both well-foundedness of active steps and progress at every reachable state, including an acceptable result at each return. A uniform bound in natural numbers suffices for finite branching. For possible success the finite bound requires no branching restriction. [Apt and Plotkin](https://ir.cwi.nl/pub/10281/10281D.pdf#page=1) motivate the countable counterexample. The first reply selects an arbitrary natural. Every countdown to zero ends and satisfies the goal. There is no one finite bound on all the countdowns. Thus finite iteration alone would lose a valid guarantee.

The graph theorem assumes no fairness. For [fair progress](https://lamport.azurewebsites.net/tla/book-02-02-28.pdf#page=124), use infinite executions to ask if every occurrence of P eventually encounters Q. This follows the production convention that a step must change the state to count as enabling or taking an action. Continuous enabling requires eventual execution under weak fairness. Repeated enabling suffices under strong fairness. The possibility of waiting without changing the state is separately selectable.

## Independent test against Lion

[Fixed point model checking](https://lics.siglog.org/1986/EmersonLei-EfficientModelCheck.html) motivates interpreting cyclic behavior separately. The independent test tries each subset of the non-Q states. Seek a reachable P followed by a path to that subset avoiding Q. Check if the set admits a closed tour covering every member and internal edge, subject to fairness. On a finite graph the states that recur indefinitely are eventually the only ones visited, with paths between every two. A required changing action on such a path lies within that set. Conversely, a tour visiting every internal edge can be repeated indefinitely. This is an exponential executable criterion for finite graphs. The Lean totality results do not prove the implementation of this fairness test.

Three states have six directed off-diagonal pairs. Each can carry no transition, work or wait. Start at zero with P equal to zero and Q equal to two. [The native run](native.mjs) uses each of 729 graphs under six settings. The number of proved progress claims is as follows.

| Can wait in place | No fairness | Weak work | Strong work |
|---|---:|---:|---:|
| No | 405 | 414 | 450 |
| Yes | 0 | 126 | 126 |

On the supplied edges alone, 594 graphs have some way to reach Q and 270 guarantee reaching Q. Among the 405 progress cases in the first cell, 135 can block without reaching Q. [The comparison](cross.mjs) agrees on all 4,374 verdicts. Each of 1,521 native successes passes native replay and the [independent check](evidence.mjs) against the supplied graph. All 2,853 native negative examples and all 2,853 new ones have valid prefixes, actions and fair repeating cycles. Changing Q to the entry invalidates each. The 2,070 differences between cyclic state lists require [a separate treatment of order](../walk/report.md).

[Public programs](public.mjs) exercise 15 cases and 11 certificate edits through the installed evaluator. With work enabled only at state zero of a toggle between zero and one, weak fairness permits the toggle forever. Strong fairness requires the changing work action. Enabling a self-transition labeled work at one leaves this distinction intact. Directing that action to the goal instead makes weak fairness sufficient. [Decoding the input programs independently](project.mjs) reproduces all 15 truth values and checks the supplied evidence.

An internally consistent shorter graph checks in isolation even though its certificate is for a different system. The optional second argument to proof/valid? rejects even the same live liveness question in these examples. The one-argument call accepts a changed holds field or empty elimination history with proved still true. Reversing proved fails. Binding the intended graph and validating asserted fields are distinct obligations. The new checker binds graph and claim fields. It does not certify search diagnostics.

## Run

```sh
d=.lion/research/cycle
bun "$d/questions.mjs" '[{"states":[0,1],"initial":[0],"pIndices":[0],"qIndices":[1],"edges":[]}]'
bun "$d/public.mjs"
bun "$d/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
```

In the first example zero appears in neither success set. Progress on infinite runs holds. The program and its evidence checker cost 2,078 syntax nodes, 87 control sites and 9,078 bytes. The proof adds 470 lines and 16,633 bytes, including 21 checks without axiom dependencies. All 11 mutations are rejected. Five properties ran at 3,000 trials each. This subset search is an oracle for small finite inputs, with no claim of a practical bound on general input.
