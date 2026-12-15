# Can the finite kernel express Lion’s evaluator, database and proofs?

This is a derivation audit of revision `081721ec4`. Its baseline is the [finite design](../possible-states/design.md). Its first test is whether the encoding preserves distinctions a caller can observe. Its second is whether it can *establish* the answer. Its third is whether its cost is acceptable. An executable finite reference sometimes passes only the first two tests.

[Runtime probes](logic-probes.mjs) · [Observed values](logic-results.jsonl) · [Special form registry](../../packages/core/src/schemas/evaluation.ts#L78) · [Project database](../../factory/project.json) (U.1c–d, DEC-DATALOG-HOLES-001). Reproduce after building from the repository root with `bun .lion/kernel-audit/logic-probes.mjs`. The script checks every current special form name occurs in a nonquoted input head and counts the callable names in four namespaces. It covers 31/31 heads and counts 15 schema, 21 aggregate, 12 graph and 8 proof verbs. Occurrence does not establish dynamic branch coverage. The examples below distinguish runtime observations from proposed reductions and source inspection.

## What is a state?

A finite input world fixes a program, external observations and one shared assignment to the unresolved inputs. Evaluation additionally carries a lexical environment, cells, pending delays, a database, and, for a transition, its predecessor. These are different coordinates. Projecting down to the current set of tuples is lossy.

    run(expression, environment, state) → Done(value, state′) | Error(reason, state′) | Suspended(continuation, state′)
    answer(goal, database, bindings) → relation of extended bindings, plus evidence and undecided cases

The first signature is a proposed explicit interpreter. An atomic operation can restore the old state on error. A bounded interpreter also returns an unfinished result when its steps run out. A logical goal can denote a symbolic restriction until enough of the bindings are known. Patterns, goals, constraints and expressions may all be finite tagged data. Giving the goal an arbitrary host callback that already answers it would evade the test.

### All 31 special forms

Each row names a form once as an entry point. Type-specific operations and ordered conventions in the right column must be fixed for equivalence. Plain lambdas, equality, selectors and unordered folds suffice for the bounded cases given finite traversals over the indicated input. A scalar integer alone does not supply an iterable set of that size.

| Form | Construction and failure of a simpler treatment |
|---|---|
| [`quote`](../../packages/core/src/evaluation/special-forms/quote.ts) | Return the subtree as data. A string can be a binding reference elsewhere. Preserve the phase distinction on replay. |
| [`lambda`](../../packages/core/src/evaluation/special-forms/lambda.ts) | Close the body over its lexical environment. To expose mutation represent captured bindings by cell IDs and call by extending that environment. Arbitrary extensional function equality is unnecessary. |
| [`define`](../../packages/core/src/evaluation/special-forms/define.ts) | Allocate a binding and initialize it. Reserve cells where forward references are permitted. Preserve scope, shadowing and the persistence option. The unrestricted definition of a recursive function can diverge. |
| [`begin`](../../packages/core/src/evaluation/special-forms/begin.ts) | Interpret the indexed sequence in order with shared bindings and thread each state into the next step. Preserve the final value, scope and tail position. Reordering independent set members is safe only for independent observations. |
| [`set!`](../../packages/core/src/evaluation/special-forms/set.ts#L37) | Look up the nearest cell and return an updated store. Enforce write restrictions on captured cells inside relational evaluation. Otherwise a new join plan could change a user-visible result. |
| [`cond`](../../packages/core/src/evaluation/special-forms/cond.ts) | Nest conditional selection in source order. Only evaluate the chosen arm. Eagerly evaluating every branch can introduce an error or divergence. |
| [`match`](../../packages/core/src/evaluation/special-forms/match.ts#L36) | Test schemas in order and apply the first matching handler, with the specified fallback or failure. Defer when the value still needs bindings. Overlapping cases make order observable. |
| [`delay`](../../packages/core/src/evaluation/special-forms/delay.ts#L29) | Allocate a shared cell holding expression and environment. Forcing moves through pending, running, then memoized success or failure. A second force shares the outcome. Detect re-entry. |
| [`eval`](../../packages/core/src/evaluation/special-forms/eval.ts#L28) | Decode data as syntax and invoke the same scope-aware interpreter. A finite input program can generate further code and self-apply. A total interpreter for a stricter fragment needs fuel, a termination argument or a restricted object language. |
| [`relation`](../../packages/core/src/logic/query-options.ts#L46) | Register column names, validation, key, merge and other declared policies with a finite set of rows. Uniqueness rejects a conflicting pair. It cannot by itself choose replacement, unification or a merge. |
| [`schema`](../../packages/core/src/modules/schema.ts#L27) | Bind a name to a structural descriptor with a membership interpretation. Keep the descriptor available for recursive references, diagnostics and symbolic reasoning. |
| [`fact`](../../packages/core/src/logic/ENGINE.md#L3) | Apply an ordered change to extensional support, then derive the new model and validate it. Ordinary duplicate facts collapse. Key collisions and unknowns invoke the declared policy. Store base support separately from inferred rows. |
| [`rule`](../../packages/core/src/logic/ENGINE.md#L5) | Map each satisfying environment to head candidates, combine by relation policy and close a recursive group. Existential, equality and aggregate heads need the constructions below. |
| [`retract`](../../packages/core/src/evaluation/special-forms/logic.ts#L648) | Remove the specified support, matching facts under a condition, rule or invariant as applicable. Recompute consequences. Removing one justification may leave a row derivable through another. |
| [`query`](../../packages/core/src/evaluation/special-forms/logic.ts#L683) | Start with a singleton empty environment. Return distinct satisfying bindings with the requested order, window, assertion and diagnostics. A successful closed goal has one empty binding. The plan and execution statistics require an instrumented evaluation. |
| [`find`](../../packages/core/src/evaluation/special-forms/logic.ts#L697) | Evaluate the result term once per distinct answer binding. Carry the binding as an occurrence ID through sorting and projection. Equal payloads can survive projection twice. |
| [`assuming`](../../packages/core/src/evaluation/special-forms/logic.ts#L762) | Fold the proposed edits over an isolated copy, evaluate in the resulting world, then return to the caller’s state. Preserve failed changes as outcomes. A successful hypothetical branch alone cannot authorize a commit. |
| [`was`](../../packages/core/src/evaluation/special-forms/logic.ts#L1126) | Select the pre-change database for this subgoal while retaining the same variable bindings. Two histories with identical end states may disagree on this question. |
| [`invariant`](../../packages/core/src/evaluation/special-forms/logic.ts#L945) | Register a query and a required answer condition. For each proposed transition evaluate that condition on its before/after pair, accepting or rolling back atomically. This monitors actual changes. An inductive proof has a wider quantifier. |
| [`snapshot`](../../packages/core/src/evaluation/special-forms/logic.ts#L1107) | Encode declarations, extensional inputs and durable definitions as a program, escaping names in scope. Replay must reconstruct the database. A snapshot need not contain the sequence of attempted changes. |
| [`exists`](../../packages/core/src/evaluation/special-forms/logic.ts#L815) | Locally bind names, conjoin type guards and project the owned columns away on success. In heads and facts create or reuse unknown witnesses under the chase policy. Merely projecting a variable cannot create a referenceable value. |
| [`forall`](../../packages/core/src/evaluation/special-forms/logic.ts#L877) | Place type guards in the antecedent. For a complete finite two-valued domain, test for the absence of a violating binding. Proof credit additionally requires evidence of a satisfiable guard when applicable. |
| [`some`](../../packages/core/src/evaluation/special-forms/logic.ts#L912) | Construct the canonical description of the owned existential variable in its grounded goal. Maintain its identity across uses. Choosing a fresh arbitrary satisfying scalar on each use loses joins. |
| [`why`](../../packages/core/src/logic/explain.ts#L682) | Recover a canonical derivation using pinned rules, bindings and support levels, or explain failed subgoals and undecided cases. Identical output rows can arise from different rules. |
| [`not`](../../packages/core/src/evaluation/special-forms/logic.ts#L997) | Boolean complement for a value. For an ordinary settled goal, keep compatible inputs with no matching answer. Under recursive negation consult both bounds below. |
| [`and`](../../packages/core/src/evaluation/special-forms/logic.ts#L1015) | Short-circuit plain Booleans. In goal mode join compatible bindings, threading shared variables and constraints. Two separate nonempty binding sets can have an empty join. |
| [`or`](../../packages/core/src/logic/compile.ts#L392) | Short-circuit plain Booleans. In goal mode combine alternative branches while preserving scope and answer shape. Do not infer a definite result from arbitrary classical rewrites of an undecided goal. |
| [`implies`](../../packages/core/src/evaluation/special-forms/logic.ts#L1127) | A false Boolean premise suffices. Retain premise and conclusion in a symbolic goal so the prover can test satisfiability and identify counterexamples independently. |
| [`=`](../../packages/core/src/evaluation/special-forms/logic.ts#L1071) | Test grounded values structurally. With variables, unify repeated occurrences, propagate constraints, or filter candidate assignments. In equality heads maintain supported equivalence classes. |
| [`!=`](../../packages/core/src/evaluation/special-forms/logic.ts#L1081) | Negate unification at the right binding scope. Unbound inputs can require a delayed constraint. |
| [`in`](../../packages/core/src/evaluation/special-forms/logic.ts#L1089) | Check list membership or join with the finite alternatives of the list when binding variables. Preserve the input-shape error. |

**Observed discriminator.** A delayed increment forced twice followed by an evaluated quoted addition yielded `[0,1,1,1,2]` for the initial cell, two forces, final cell and evaluated result. An ordinary unmemoized thunk would increment twice. A self-passing lambda called with itself and 9 counted down and returned 9 without needing recursive name lookup. Unrestricted self-application can also fail to terminate. Permitting it already commits the language to partial evaluation. Restricting it to preserve totality requires a structural recursion facility or explicit bounded interpretation for programs that rely on it.

**Observed transition.** For a keyed epoch of 4 an invariant forbidding decreases rejected 3. A hypothetical replacement read 5, a hypothetical retraction read no rows, and the live value was still 4. Representing the edit as a filter on the original singleton family cannot produce the epoch of 5. The map from an input to its permitted successors is indispensable information.

## The database has more than one kind of closure

### Grounding, recursion and negative cycles

Let G be a finite set covering all candidate ground atoms for the current recursive group, with all lower groups settled. With positive rules, start from the facts and repeatedly union all matching heads. A strict step adds at least one atom. Applying the step once per member of G, ignoring the member itself, is an order-independent fold. A compiler can optimize this via indexes, work queues, goal-directed evaluation or [incremental support counts](../../packages/core/src/logic/ENGINE.md#L3). Computing G requires an actual bound on generated terms. Finite input rows alone give no such bound.

A negative goal over a settled lower group is an anti-join. Inside a cycle, choosing every classically consistent completion changes Lion. For a finite normal program define C(S) as positive closure with a negative atom `not p` admitted when p is outside S. Compute

    T₀ = ∅                  U₀ = G
    Uᵢ₊₁ = C(Tᵢ)           Tᵢ₊₁ = C(Uᵢ₊₁)
    true = T                false = G ∖ U           undecided = U ∖ T

C reverses inclusion. T grows and U shrinks. There can be at most 2|G| strict information changes. Two passes over a tagged copy of G suffice as an iteration budget, with inner finite closures. This derives a three-valued semantics from sets and folds. The *choice* of that semantics is substantive. Lion uses an [alternating fixed point](../../packages/core/src/logic/model.ts#L3323) after [dependency analysis](../../packages/core/src/logic/strata.ts#L418).

The probe used `win(x) ← move(x,y) ∧ ¬win(y)`. Entries are the numbers of answer bindings for a closed query at a.

| Moves | win | ¬win | win ∨ ¬win | Explanation |
|---|---:|---:|---:|---|
| a→b only | 1 | 0 | 1 | b has no outgoing move |
| a→a | 0 | 0 | 0 | No Boolean fixed point exists |
| a→b and b→a | 0 | 0 | 0 | Two Boolean fixed points exist and both satisfy excluded middle |

Both cyclic negative proofs returned `reason.undecided`. Even preserving correlations across *all* consistent Boolean fixed points predicts the wrong disjunction on the last line. The right representation is a family of worlds, each of which can itself have an undecided atom. A question can return a partial interpretation in a completely specified world. See the [well-founded tests](../../packages/core/src/logic/tests/well-founded.test.ts#L65).

### Unknown witnesses, equality and updates

An existential body asks for a satisfying extension. An existential head asks the engine to ensure one exists. In a finite bounded chase, group matching heads by grounded description, check whether the requirement is already witnessed at the relevant stage, and otherwise allocate a symbolic representative for each owned variable. Keep the generating support. A key or equality rule can later equate two representatives. Compute equivalence closure over justified pairs, normalize rows, then repeat under the prescribed staging and collision policy. Distinct concrete constants cannot automatically be collapsed to solve a conflict. On retraction recompute classes from the surviving supports, since a class can split. See [chase and support](../../packages/core/src/logic/ENGINE.md#L5) and [existential tests](../../packages/core/src/logic/tests/existentials.test.ts#L538).

For a rule requiring every person to have a mother, the single input person a produced exactly the witness described by `["some","?m",["mother","a","?m"]]`. That value can participate in another join before any actual parent is supplied. It differs from an editor hole awaiting code. A hypothetical rule repeatedly inventing a fresh successor for each new individual illustrates why a finite bound on input persons cannot justify the earlier |G| proof. A system must restrict such programs, prove a bound, or allow partial search. This example makes no claim that Lion accepts every such rule.

### Multiplicity, ranking and graph algorithms

The probe asserted `cost(x,5)`, `cost(y,5)`, `cost(y,5)`. The query returned two bindings and the projection yielded `[5,5]`. An ordinary set image yields just one 5. Encode occurrences as pairs of distinct supporting bindings and values until the operation explicitly requests distinct payloads. For sequences use positions. For stable output, a total comparator lets an unordered fold compute a rank by counting strictly smaller keyed occurrences. Tie-breaking must agree with the contract.

| [Aggregate](../../packages/core/src/logic/aggregates.ts#L630) verbs under `aggregate/` | Reduction |
|---|---|
| `count`, `countUnique`, `sum`, `mean` | Count occurrences or distinct values, sum exact values, divide by count with the specified empty case. |
| `variance`, `varianceSample`, `covar`, `covarSample` | Fold counts, sums and products. Apply population or sample denominator and handle insufficient cardinality. |
| `median`, `quantile`, `histogram`, `binnedHistogram` | Select by ranks and exact R-7 interpolation or count by value or bin. Equal values retain frequency. |
| `argMin`, `argMax`, `min`, `max`, `shortest` | Select using the declared order. Equal extremal keys prefer the smaller payload. Equal lengths use the value order. |
| `collect`, `unique`, `union` | Sort occurrences, sort distinct values, or union collection members. |
| `lttb` | Rank chart points, then advance ordered buckets, selecting by triangle area relative to the prior selection and next bucket. A raw commutative sum loses the needed order. |

Recursive aggregates need a lawful order of approximation and a termination argument. An associative, commutative, idempotent merge allows duplicate-insensitive joins. That property alone permits infinite increasing chains. A count of current supports can decrease after a retraction. [Merge certification](../../packages/core/src/logic/verify.ts#L187) and [aggregate support](../../packages/core/src/logic/aggregates.ts#L196) address different questions.

| [Graph](../../packages/core/src/modules/graph.ts#L885) verbs under `graph/` | Finite construction |
|---|---|
| `components`, `stronglyConnected`, `cycles` | Close symmetric edges or intersect directed reachability with its inverse. Recover a cycle witness in cyclic components under the prescribed order. |
| `topologicalOrder`, `transitiveReduction` | Repeatedly choose an eligible source by deterministic order, or keep edges without an alternate route in the supported graph class. Retain cycle errors. |
| `dominators`, `lca` | Compare reachability with and without each candidate dominator, or join ancestor-distance tables and select the lowest common candidates. |
| `shortestPath`, `simplePaths`, `betweenness`, `influence` | Extend loop-free paths within the relevant bounds, rank by path cost, count participation in shortest paths, or sum products of weights. Preserve endpoint and weighting conventions. Exhaustive paths can cost exponentially more than dedicated algorithms. |
| `pageRank` | Iterate a rank vector over the graph with explicit damping, tolerance and a step budget. A finite approximation is a different observable from the mathematical limit. |

The [implementation constants](../../packages/core/src/modules/graph.ts#L873) include 0.85 damping, 100 iterations and tolerance 10⁻¹², with path caps of 10,000 for simple paths and 50,000 for influence. These parameters, arithmetic rounding and handling of exceeded limits are observable. They do not follow from graph reachability.

## Schemas and partial programs

| [Schema](../../packages/core/src/modules/schema.ts#L27) verbs under `schema/` | Reduction and boundary |
|---|---|
| `fits?`, `problems`, `assert` | Interpret the descriptor as a traversal accumulating violations by path. Test emptiness, return diagnostics, or reject and wrap higher-order contracts. Boolean membership alone discards the diagnostic. |
| `allOf`, `anyOf`, `arrayOf`, `recordOf`, `optional`, `open`, `scalarset` | Intersect or union predicates, quantify over indexed values or fields, encode absence and rest-field policy, and keep the finite scalar domain descriptor. See [builders](../../packages/core/src/logic/fit.ts#L1242). |
| `fn`, `dependent` | Construct a call wrapper checking inputs and outputs, with the resulting obligation able to refer to actual inputs. A contract on observed calls cannot establish the function’s behavior for every possible argument. See [contract checking](../../packages/core/src/logic/fit.ts#L886). |
| `inductive`, `elim` | Describe constructors and recursive fields. Evaluate handlers bottom-up on a finite input tree. Given the finite set of tree positions, one parallel round per position suffices. Traversing unbounded-depth nested data requires access to substructure or structural recursion. See [elimination](../../packages/core/src/logic/fit.ts#L1114). |
| `includes?` | Search for an element in one schema outside the other. Finite exhaustive coverage suffices on bounded domains. Symbolic [inclusion rules](../../packages/core/src/logic/inclusion.ts) need a justified entailment, especially for recursive schemas and predicates. |

### A reproducible loss of information under binding

A hole is an unknown input to a particular program location. A constraint on its fills restricts the initial family. Reuse the same choice wherever that location is read. A convenient reference for a finite family is to evaluate every filled program and retain `(assignment, result)`. A compact alternative attaches symbolic conditions to bindings and values. A cheaper conservative implementation propagates the dependencies of an unknown value without claiming exact possible answers. [Incomplete evaluation](../../packages/core/src/evaluation/incomplete.ts#L363) and [logic handling](../../packages/core/src/evaluation/incomplete-logic.ts#L163) operate on partial observations.

The probe defines `r(b)` and `r(hole h)`, binds `rows = find x where r(x)`, and asks whether the returned list has length one. It asks again with the same expression substituted for `rows`.

| Input | Named expression | Inline expression |
|---|---|---|
| h unresolved, incomplete evaluation | `proved: true` inside a partial result | `verdict: incomplete` |
| h filled with a | false | false |
| h filled with b | true | true |

The outer result says `complete: false`. The nested success can describe the observed subset `["b"]`. It cannot establish the claim over completions, as the concrete fill a disproves it. This is an observable disagreement under naming. It does not imply that live verification accepted an incomplete program. A proposed equivalence test would substitute names through projection, aggregation, closure capture, schema checking and proof, comparing both the outcome and its dependency on the hole. Reject any unconditional success with a refuting admissible fill. Preserve scope, type expectation, source location, blocked relations and diagnostic traces separately from semantic answers.

## What each proof engine adds

Let a claim identify its domain, program, assumptions, observation, quantifier and declared horizon. Require a proof or counterexample to bind to that claim. A finite set of success observations without a coverage argument proves possibility only. The [dispatcher](../../packages/core/src/modules/proof.ts#L103) has 11 object modes in addition to direct goal and formula cases. [Proof verbs](../../packages/core/src/modules/proof.ts#L362) expose several reductions over the same structures.

| Entry | Construction from a question | Extra assumptions or evidence |
|---|---|---|
| [`proof/prove` on a goal](../../packages/core/src/logic/proof.ts#L2486) | Search for a satisfying instance, a refuting assignment, or exhaustive support for the claim. Conjoin lemma premises or cover a partition by individually proved cases. | Identify which cases cover the original domain. For guarded universals establish antecedent satisfiability as a separate obligation. |
| `sat` | Fold over propositional variables to extend each partial assignment with both values. Filter by all clauses. A satisfying model is a witness. Emptiness establishes UNSAT if all assignments were covered. | Enumeration can require 2ⁿ assignments. Learned clauses and a replayable refutation can replace enumeration. Distinguish the polarity of a formula from that of the negated claim sent to the solver. |
| [`smt`](../../packages/core/src/logic/smt.ts#L2255) | Associate propositional atoms with theory claims. Refute inconsistent assignments by theory lemmas. Verify each lemma and the final propositional refutation. | Congruence, integer and rational arithmetic, polynomial nonnegativity, arrays, algebraic constructors, bit-vector expansion and quantified instantiation need domain laws. Finite instantiations refuting a universal theory can suffice. Failure to find a contradiction need not produce a model. |
| [`rules`](../../packages/core/src/logic/proof.ts#L1576) | Prove schema preservation for every rule head assuming its base schemas and inductive hypotheses for recursive premises. | Quantifies over admissible databases. A scan of one populated relation cannot establish this. |
| [`laws`](../../packages/core/src/logic/verify.ts#L242) | Instantiate the identities for associativity, commutativity and idempotence over an operation’s domain. A finite domain permits exhaustive pairs and triples. | A symbolic proof over infinite domains requires sound reasoning about the operation. Checking a restricted input type needs care about closure of intermediate results. |
| [`calm`](../../packages/core/src/logic/calm.ts#L194) | Analyze relation dependencies, effects and declared merges to certify when additional information preserves the order needed for coordination-free convergence. On a finite domain the semantic monotonicity test compares every ordered input pair. | The implemented static certificate follows specified inference rules. A failed sufficient test is weaker than a counterexample to semantic monotonicity. Distributed delivery remains external. |
| [`trace`](../../packages/core/src/logic/trace.ts#L333) | Check the initial state and each adjacent pair against named actions, permitted stuttering, state and transition predicates. | One accepted trace establishes conformance for that sequence only. A bag of its states loses adjacency. |
| [`bmc`](../../packages/core/src/logic/bmc.ts#L1824) | Unroll paths from initial states to depth k, looking for a failed state, transition, trace property or enabledness condition. A symbolic version commits to the same adjacent-state constraints. | No violation through k permits a violation at k+1. A reachability diameter bound or induction is needed to generalize. |
| [`invariant`](../../packages/core/src/logic/bmc.ts#L1650) | Prove initiation, preservation under each allowed action and implication of safety. Check transition properties and deadlock obligations as requested. | Strengthening, k-induction and IC3/PDR search for sufficient inductive arguments. Require non-vacuity where specified. A property can hold on every reachable state and still fail the bare induction step at an unreachable one. |
| [`liveness` and `proof/liveness`](../../packages/core/src/logic/temporal.ts#L1200) | Build a reachable finite graph, optionally paired with an automaton for the negated temporal formula. Look for a reachable accepting fair cycle. For leads-to, find a persistent violation after a trigger. | Weak and strong fairness differ for intermittently enabled actions. A repeating finite witness can describe an infinite counterexample only under the declared transition and acceptance semantics. Unbounded state spaces can use well-founded decreasing variants. |
| [`refines`](../../packages/core/src/logic/temporal.ts#L1519) | Map each reachable concrete initial state into an allowed abstract one. Check each concrete edge maps to an abstract edge or allowed stutter. | Provide the mapping and the permitted observations. Equal final states cannot establish simulation. Symbolic mode discharges universal obligations. |
| [`verify`](../../packages/core/src/logic/verify.ts#L747) | Build a contract question about a function and evaluate the available solver, cross-check and generated-test evidence. | Keep proven, fuzzed, failed, incomplete and assumed results separate. A passing sample cannot satisfy a requirement for proof. |
| [`proof/bounds`, `proof/optimize`](../../packages/core/src/logic/proof.ts#L2947) | Project feasible assignments onto the objective. For a finite nonempty domain select extremal values and keep attaining bindings. Certify no better result exists. | In the rationals `0 < x < 1` has supremum 1 and no maximum. A bound, an attained optimum, infeasibility and unboundedness require distinct answers. |
| [`proof/sensitivity`](../../packages/core/src/logic/proof.ts#L3120) | Retract candidate supporting facts in isolated worlds and re-ask the goal. Test single facts, then candidate pairs from alternative derivations if no single cut was found. | The implemented search has a limited candidate strategy. Three independent supports may require three edits. An empty returned cut list cannot establish robustness to arbitrary edits. |
| [`proof/facts`, `proof/assumptions`](../../packages/core/src/logic/proof.ts#L1685) | Traverse the selected explanation and deduplicate given facts and closed-world absence leaves separately. | Preserve the distinction between an observed absence and a solver-proved impossibility. A selected derivation omits alternative explanations. |
| [`proof/valid?`](../../packages/core/src/logic/proof.ts#L585) | Check the evidence by kind, bind the optional claim, and for applicable live goals replay against the database and compare evidence. | The checker and its interpretation of premises form the trust boundary. A self-consistent certificate can target a different claim, database or artifact. Replaying embedded premises alone cannot detect all such changes. |

**Observed non-vacuity test.** For integer x, proving `x + 1 ≥ 1` under `1 ≤ x ≤ 3` returned a proof accepted by the checker. Replacing 1 in the *lower bound* by 4 produced `vacuous: true`, `proved: false` and failed validation. Pure Boolean universal quantification over the empty family would return true. The proof policy is a conjunction of coverage and non-vacuity.

### Where infinity enters

A finite certificate can justify an infinite claim. For example, to prove a list property check the empty constructor and prove preservation for an arbitrary smaller list and next item. Treat the smaller list symbolically. The finite check gains universal force from the induction rule and the semantics of the data type. Lion has [structural and numeric induction](../../packages/core/src/logic/induction.ts#L2847), [arithmetic elimination and optimization](../../packages/core/src/logic/solver.ts#L1439), [theory encodings](../../packages/core/src/logic/smt-theories.ts#L212), and [theory certificate checks](../../packages/core/src/logic/smt.ts#L2444). Linear inequality combinations, integer splits, linear-fractional transformations and restricted quadratic arguments have distinct side conditions. For example, multiplying a fractional inequality by an unknown denominator requires splitting on its sign and excluding zero.

A fixed finite fold over observed integers never validates all of those laws by itself. Neither is a separate language primitive needed for every tactic. Represent a finite derivation as indexed nodes. Validate the conclusion of each node from the earlier premises using a small explicit set of inference rules. Require that the final node states the requested claim. This still leaves soundness of the rules, translation and checker to establish. The [solver limits](../../packages/core/src/logic/solver.ts#L2110) of 20,000 constraints, 4,096 cases and 100,000 listed solutions bound specific paths. They supply no general completeness guarantee.

## Decision under stress

The highest-priority invariant is interchangeability under composition. For ordinary finite observations keep the original design. Use explicit state passing for mutation and temporal adjacency, occurrence identifiers for repeated values, and lower and upper relations for partial truth. Each is definable over finite data. Their meaning must remain in the specification even when the user-facing representation is compact.

For unrestricted Lion, make the computation model explicit. A total language with ready access to finite positions can implement the bounded reference. A total language without that access needs a structural eliminator or equivalent traversal. Retaining unrestricted lambda application already admits partial computation. Restricting the proof fragment to total terms and returning explicit unfinished outcomes for bounded evaluation would keep logical negation meaningful. Unbounded proof requires domain-specific inference plus checked evidence. Host actions require authority outside a pure query. Adding an unrestricted `solve` operation with no evidence contract would conceal every one of these distinctions.

A compatibility test should first require agreement on the concrete controls above. Then check that naming preserves uncertainty, that removing final support collapses a positive cycle, that splitting a merged unknown restores distinct rows, that replacing a proof’s premise invalidates it, and that increasing a temporal bound can expose a delayed violation. The predicted result for the naming test is disagreement in today’s evaluator and agreement in a completion-aware design. The probes establish the first half. The latter is a design target. No replacement evaluator or performance comparison is claimed here.

[Focused test run](logic-vitest.log) on this revision passed 37 tests in five files. The selection was `bun x vitest run packages/core/src/logic/tests/{well-founded,non-vacuity,unified-proof-spine,smt,temporal}.test.ts`. This corroborates selected current behavior. It does not verify the proposed redesign.
