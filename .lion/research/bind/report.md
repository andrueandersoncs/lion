# Can a binding determine the entire missing branch?

A variable can contain undefined or null as an ordinary successful result. A failed operation and an operation that never replies have different observable behavior. The [model](../../proofs/bind/Bind.lean) evaluates the producer once, includes the state and history in its result, then either resumes or exits. The absence test itself is pure. [Moggi](https://www.cs.cmu.edu/afs/cs/user/crary/www/819-f09/Moggi91.pdf#page=1) motivates the distinction between a computation and its value. [Plotkin and Pretnar](https://lmcs.episciences.org/705/pdf#page=1) describe the role of handlers in interpreting an effect.

**GF.BIND.** For an arbitrary continuation, delete the explicit branch exactly when the implicit behavior makes the same resume decision at every reachable reply and has the same outcome, including effects, wherever it exits. The necessity argument uses two distinguishable continuations, an ordinary return and a stopped computation. Failure and nonresponse pass through unchanged. The [execution checks](control.mjs) include a pair of exits which both return null and differ in their effects.

For a finite set of sites and one static tag per site, connect two sites if they disagree at any common required input. A shared handler is possible for each color class exactly when no edge has both ends in that class. To construct the handler, look up the first demand satisfied by the supplied input and use its response. For other inputs use a fallback. This makes the minimum number of handlers equal to the minimum number of colors. Reachable domains must be decidable and the handler must have access to the inputs used in the proof. The result counts tags and says nothing about the cost of implementing a particular handler.

## Independent census

[The counter](census.mjs) visits all 199 authored TypeScript inputs. It admits a direct strict equality in either order to null or undefined, immediately following a declaration initializing the subject or starting the body of a function or for loop with the subject as a parameter or loop variable. The generous syntax check can count a shadowed undefined. A fixed exit has no else and a single return from the [earlier literal list](../exit/coverage.mjs), an empty return or an unlabeled continue or break. Propagation returns the missing literal itself.

| Placement | Direct | Fixed | Propagated |
|---|---:|---:|---:|
| Initialized declaration | 351 | 193 | 115 |
| Parameter | 41 | 23 | 9 |
| Loop binding | 3 | 1 | 0 |
| Total | 395 | 217 | 124 |

The other 178 have 102 computed returns, 53 complex arms, 19 alternatives and four throws. Twenty repeated checks have differing fixed responses. For example lambda === undefined returns false while [marking a proven site](../../../packages/core/src/evaluation/special-forms/lambda.ts#L1133), and returns undefined while [seeking a bound](../../../packages/core/src/logic/solver.ts#L1512). The two variables have different producers. The observation alone leaves the handler undecided.

For this restricted problem [palette.mjs](palette.mjs) gives a handler only the missing sentinel and its tag. A response is a source action, distinguishing the empty return from explicitly returning undefined. Nine different actions at undefined form a clique. Five at null fit into the same nine tags. A single default with no tag can match at most 122 at undefined and two at null. No site saving is credited for this calculation. Even deleting every fixed exit free of cost would be short of the 622 additional control sites needed for the grouped quarter threshold in GF.IMPLICIT.

## Effect of spelling

[Pitts on nominal logic](https://www.cst.cam.ac.uk/~amp12/papers/nomlfo/nomlfo-jv.pdf#page=1) motivates testing the result under renaming. [The experiment](rename.mjs) removes the predicate spelling test from the exact prior compiler. It retains the reserved vocabulary and equality between subjects. Across the corpus, 130 of 3,905 proposals change. The number of correct predictions falls by 53 to 3,125. All original inputs still round trip through the new compiler. Fresh names at 174,005 identifier occurrences preserve every policy and arity. The specific isValid to valid failure also disappears. We are checking policy invariance. Renaming property keys can of course change JavaScript behavior. These tests do not prove preservation under arbitrary source edits.

## Replay

```sh
bun .lion/research/bind/verify.mjs
LION_RUNS=3000 bun x vitest run --config .lion/research/bind/vitest.config.mjs
```

Eight properties passed 3,000 runs each. Lean checks nine results without axiom dependencies. This is a feasibility test for one grammar. The highest-value question now concerns the costs of interpreting complete groups of requests and their continuations across the implementation.
