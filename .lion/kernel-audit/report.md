# How small can Lion be?

**A stress test of questions across possible states · 14 December 2026 · `081721ec4`**

[Search the derivations](catalog.html) · [Language and proofs](logic.md) · [Time, storage and change](systems.md) · [Applications and engineering](hosts.md) · [Reproduce the evidence](#reproduction-and-trust)

## The answer

The most important change I would make to the [original design](../possible-states/design.md) is to move **equality** ahead of sets. Before two values, answers or worlds can be collapsed into one, we need to know which differences the next question is allowed to observe. If a program can act, that includes the consequences of its next action.

In fact, **we can remove primitive sets** from a minimal implementation. Traversable finite data, lexical functions, application and case analysis give us a way to build them. I would still give relations a first-class place in the language. They express facts about which operations preserve meaning that a compiler cannot easily infer from arbitrary code.

I would make three separate promises.

1. **Finite questions.** There is a small total reference language. Given all relevant inputs, it can evaluate bounded observations, hypothetical changes and finite evidence checks. Every collapse of alternatives must preserve the observations still allowed.
2. **Open computation.** The full Lisp can run indefinitely. An evaluator exposes steps and unfinished work. Evidence can sometimes establish a result for an entire unbounded domain. A proof of that extent has to say why.
3. **Interaction.** Lion can describe a requested action. A host supplies observations, identity, authority and execution. An approved change can still fail. Its observed outcome becomes new input.

The distinction between these promises explains more of the project than counting keywords. Queries, modal operators, joins, schemas, mutation, time travel, search, explanation, continuations and planning need no separate fundamental computation operators. Their **inputs, laws and evidence obligations** still matter.

## A counterexample to the proposed primitive

Take three fields a, b and c, all with value 1. Construct the six possible field orders.

- [Lion’s equality](../../packages/core/src/logic/terms.ts#L862) sorts record keys to compare ground data. All 36 ordered pairs compared equal.
- [Key enumeration](../../packages/core/src/modules/object.ts#L274) exposes field order. It distinguished 30 of those 36 pairs.
- Assert all six records as facts of a unary relation, then ask for the keys of its member. I ran [every permutation](seen/representatives.txt) of the six assertions. Every one of the 720 programs returned one row. The result always followed the first inserted representative. Each of six key orders occurred 120 times.

The proposed rule “insert each equal member once” leaves the value of that program unspecified. Even an order-independent final fold cannot recover distinctions discarded by insert. This has a stronger consequence than “arrays need indices.” **Substituting an equal value inside an ordinary expression can change the answer.** A relation containing the same logical facts can expose different observations.

| Design | Preserves | Cost and discriminating test |
|---|---|---|
| Preserve current behavior | One logical row, plus the selected representative | Keep indexed supports with their payloads. Group by the logical key, select the first eligible support for this case, and expose its record. Matched 720/720. Removal, merge and reload need their own representative rules. |
| Canonical record semantics for a new language | One logical row and interchangeable records | Every public record observation, including enumeration and serialization, uses the canonical representation. Represent intentional order as a sequence of field occurrences. Fixed alphabetical order would change 600/720 answers here. |
| Make field order part of record equality | Original enumeration for each distinct input | Six rows instead of one in all 720 cases. Joins, keys, proofs, caches and existing facts change meaning. |

For a greenfield Lion I would choose canonical records and separate ordered sequences. For an exact compatibility implementation I would retain the representative. This is a design recommendation only. The checkout’s behavior has not changed.

## The smallest practical basis

“Primitive” means an operation or input contract assumed by the model. An encoding must supply an algorithm, its domain and a way of observing the same result. Calling the entire current evaluator from a primitive named “ask” would explain nothing. I count computation, evidence and external facts separately.

| Layer | What I would assume | What that buys |
|---|---|---|
| Data | Finite tagged trees with ordered fields, empty and nonempty constructors, case analysis and structural recursion. One possible encoding uses empty, bit and pair nodes. | Bits encode numbers, text units, names and tags. Pairs encode lists, syntax, environments, maps and certificates. Recursion visits supplied structure. Exact arithmetic and text libraries can be efficient native implementations of specified operations. |
| Functions | Lexical abstraction and application with an explicit evaluation strategy. Restrict recursion in the total fragment. | Local binding, composition, branching by cases, predicate combinators, higher-order iteration and interpreters for bounded computations. If functions are encoded as code plus environments, application moves into the interpreter. |
| Identity | A specified equality on data respected by permitted observations. Equality of arbitrary functions by behavior is excluded. | Structural comparison is derived by traversal. New local identities use a threaded counter. Foreign identity and unforgeable handles cross a boundary. The laws governing equality remain essential even when equality is computable. |
| Partial computation | For unrestricted programs, permit repeated machine steps until completion, possibly forever. Expose fuel or suspension when bounded. | General recursion, dynamic evaluation, potentially unbounded search and streams. Unrestricted self-application already suffices for recursion. Adding another fixed-point keyword is unnecessary in that case. |
| Trust | A specified interpretation of the domain and a small checkable set of inference rules. | A finite derivation can support an unbounded claim. The checker is a computation. Its soundness and the translation of the claim are separate obligations. |
| Host | An interpreter for permitted requests, supplying observations and receipts against an identified basis. | Real clocks, entropy, I/O, storage consistency, live identities, provider calls, approval, commitment and observable failure. Host authority cannot be constructed by manipulating ordinary data. |

This is a sufficient basis for the constructions here. I have no absolute minimality theorem. Untyped functions can encode data, but that encoding also admits divergence. A first-order instruction machine could encode functions, but still needs application behavior. I would keep the distinction visible because it lets us say where a total answer is promised.

### Two equivalent ways to get finite collections

Start with lists and their structural fold. Insert x by checking equality with existing elements and adding it if absent. Two representations are equivalent when their members agree in both directions. Expose only operations respecting this equivalence. A commutative monoid reduction after deduplication is sufficient. A more general fold is safe when swapping any adjacent pair of steps leaves the reachable accumulator equivalent. Idempotence is required if duplicate inputs might enter a reduction intended to ignore them. Count is a valid set operation after deduplication.

Start instead with the earlier sets. Encode a sequence as a set of unique rows (i, value), with indices exactly 0 through n−1. Derive ordered reduction as follows.

    start = (0, seed)
    advance((i, state), ignored) = (i+1, f(state, lookup(rows, i)))
    result = second(fold(rows, start, advance))

The fold advances once per member. Every traversal performs identical steps. A scan per lookup costs quadratic work, and a position index recovers linear traversal after construction. [Tests](seen/kernel.txt) covered every word of length 0–4 over {1,2,3} and every enumeration of its indexed encoding. For the noncommutative step x−accumulator, all 2,128 comparisons matched Lion. In 22 of the 35 groups formed by forgetting order but keeping multiplicity, results disagreed.

Two qualifications change the original proposal.

- If strings are opaque atoms with equality alone, a program treating two fresh strings interchangeably cannot know their lengths. Any renaming of atoms fixing its finite constants preserves its Boolean and numeric answers. Lion gives “A” length 1 and “😀” length 2, while both yield one character. Supply traversable code units and the promised decoding rules. Likewise an integer as an uninterpreted label does not give a fold of that length. Provide digits, structural iteration, an applicable bound or repeated computation.
- A pure fold over opaque functions does not admit a general test for order independence. Use restricted reducers, a checked law or explicit order. A deterministic trace of external calls is a sequence even when the final arithmetic happens to commute.

This is why I would implement one structural traversal at the bottom and give the optimizer a relational representation above it. For exact arithmetic, [noninteger power](../../packages/core/src/numbers/exact.ts#L406) in the current library already depends on a floating approximation. Reproducing that means specifying the numeric algorithm or supplying the host result.

## What “possible state” has to mean

Start with histories of inputs, observations and decisions. A state is the information a future question can still use. For a deterministic interface, two histories may share a state precisely when every permitted future input sequence yields the same observable behavior. For a single read the weaker test is sufficient. Whenever the projection agrees, the read must agree. For a reusable state abstraction P the following local condition suffices by induction.

    P(s) = P(t)  implies  enabled(s) = enabled(t)
    For each enabled input a
        output(s,a) = output(t,a)
        P(next(s,a)) = P(next(t,a))

For nondeterministic branching, matching the allowed labeled successors both ways is a sufficient compositional test. Preserve probability mass if the observation asks for a distribution. If all we need are trace languages, stronger branching agreement may retain unnecessary detail. There is no single smallest state independent of the interface.

[Four classifier histories](seen/quotient.txt) make this measurable. Start a graduated TypeSafe proxy at a 25% audit rate, give it zero, one, two or three identical local calls, then keep asking with a deterministic in-process teacher. All four exported snapshots and predictions agree.

| Calls before saving | Next four routes in the original process |
|---:|---|
| 0 | local, local, local, audit |
| 1 | local, local, audit, local |
| 2 | local, audit, local, local |
| 3 | audit, local, local, local |

Predicting the present label requires one class on this sample. Predicting the next route needs two, the next two need three, and the next three need four. The [routing code](../../packages/typesafe-ai/src/shadow-proxy.ts#L445) uses a call counter. Under these fixed conditions its residue modulo four suffices. Four distinguishable continuations require at least two bits. That is an actual minimum for this scheduling example. There is no need to retain every past request. A checkpoint intended only to restart a classifier has a weaker contract.

The same idea explains [341 database histories](seen/systems.txt). Forget the order of assertions and retractions and 29 of 70 event multisets permit different final states. Indexed events recovered every final state. Forget history after that and two of four final states cannot tell whether a was ever asserted. Equal vector-index generation digests also gave different top-ranked rows under a tie. Equal database snapshots verified the same live plan only in the session that generated it. Current facts, ranking order and live authority are different observations.

## How the language falls out of this

Use the following as semantic notation. It proposes no new public syntax.

    evaluate(term, env, state) → done(value, state′) | failed(reason) | suspended(machine)
    solve(goal, state, bindings) → supported bindings, undecided cases, evidence
    step(state, action, observation) → outcome, successor, requests

The first is an interpreter. The second is a question about compatible environments. The third describes an interaction whose effects require a host. In a bounded run all three can be encoded by traversing finite data. Keep a world identifier, or an equivalent shared constraint, while composing answers.

| Existing family | Construction | Where a tempting shortcut fails |
|---|---|---|
| Lisp, scope, mutation, promises, delimited control | An environment maps names to cells. Thread the store, suspension status and continuation stack through evaluation. Capture frames up to a delimiter for shift. | A nonmemoized delayed increment runs twice. The probe recorded 0, 1, 1, 1, 2 for initial value, two forces, final value and evaluated addition. Dynamic code can create further work. |
| Query, relations, quantifiers, unification | Begin with one empty binding. Join compatible assignments, union alternatives, constrain repeats and project local columns. Use canonical witness identity when a rule invents an existential. | A ground success yields one empty binding. Two distinct bindings can project to the same value twice. Keep the binding until the caller chooses whether to deduplicate. |
| Aggregation and graph algorithms | Group indexed observations. Compute reachability by positive closure, components by mutual reachability, dominators by removal, paths by bounded extension and cost by reduction. | A list supplied to a scalar sum differs from values across satisfying bindings. Enumerating simple paths can take factorial work. Approximate ranking needs tie and precision rules. |
| Updates, history, reactivity, distribution | A change maps an old state to permitted successors. Add preconditions and preservation obligations. Hypotheticals are isolated evaluations. Replay versioned events, compute differences and propagate affected support. | Restricting the old possibilities cannot create a new value. Deletion may leave a second support. Real publication needs an atomic host operation or a stated weaker consistency contract. |
| Explanation, proof, optimization | Retain a derivation or reconstruct one from pinned inputs. Seek a refutation, a feasible witness, or an excluded better solution. Check evidence for the exact claim. | One witness cannot certify completeness. Over rationals 0 < x < 1 has an upper bound 1 and no maximum. A valid report of incomplete search exists. |
| UI, contracts, agents, compiler, Factory | Treat syntax, dependencies, layouts and policies as inspectable structures. Derive decisions, patches, predicted consequences and requests. Re-enter with the observed result. | A proposed patch gives no evidence of actual delivery, focus, provider output, agreement or authorization. Projecting away the consumer before rejoining a change can associate it with unrelated consumers. |

## Three places where “all possible worlds” gives the wrong answer

### 1. A fully specified world can have undecided propositions

Consider the rule “x wins if x has a move to a position y that does not win.” With just a→b, a wins. Add b→a. There are two classical fixed points, one with each winner. In both, “a wins or a does not win” is true. **Lion returns no bindings for that disjunction**, or for either arm. There are no missing game inputs.

For this rule let C(S) be the positions having a move to somewhere outside S. Starting with L empty, iterate L ← C(C(L)) once per vertex and set U = C(L). The true positions are L, the false ones are outside U, and the undecided ones are U minus L. For a general finite normal program C also computes positive closure of admitted rules. See the [derivation and limitations](logic.md#the-database-has-more-than-one-kind-of-closure).

The step is computable by folds. Choosing well-founded semantics is an additional interpretation. [The graph comparison](seen/kernel.txt) checked positive, negative and disjunctive questions at every vertex on every three-vertex directed graph, including self-loops. Of 1,536 atom positions, 1,134 were undecided. All 4,608 answers matched Lion. This tests one rule family, not all recursive programs.

### 2. The result of a search and the extent of a search are independent

A single result flag cannot encode all of the following.

| Situation | Information to preserve |
|---|---|
| Different admissible inputs give different answers | Which bindings or constraints go with each answer |
| A proposition is undecided within one world | The lower and upper interpretation in that world |
| No world satisfies the premises | Inconsistency or vacuity, including the scope of the premises |
| Work stopped before coverage was established | What was actually explored, the limit and any independently established bounds |
| The answer was proved against an earlier basis | What was proved and the dependencies that must still agree |
| A program threw an error | The failure and its specified effect on the enclosing state |

With r(b) and r(h) for a hole h, ask whether the length of the values found is one. [The actual evaluator](seen/logic-probes.txt) returned incomplete inline, yet returned a nested successful proof when the same list was named first. The containing evaluation remained incomplete. Filling a gave false and filling b gave true in both expressions. Thus the nested answer cannot be promoted to an unconditional result. This reproduces the [earlier finding](../first-principles/analysis.md) in the proposed model’s terms.

The smallest useful preservation rule is to retain the dependence of the **collection’s membership** on h across binding, projection, counting and proof. Merely attaching uncertainty to existing elements cannot represent a missing row. A stronger implementation can discharge dependencies when all admissible completions agree, such as a proof of the presence of b. A blanket “incomplete input invalidates everything” policy would lose that fact.

For infinite domains, separate a finite proof object from the extent it establishes. A checked base case and arbitrary inductive step can cover every list length. A fair-cycle test can cover infinite traces of a finite system. Neither conclusion follows from a long successful prefix. Distinguish the laws the checker assumes from the tactics that construct candidate proofs. [Proof modes and examples](logic.md#what-each-proof-engine-adds) cover these cases.

### 3. Knowing what could work is weaker than knowing what to do

Let Good(w) be the actions available at w with at least one allowed outcome and with every permitted outcome meeting the goal and preservation requirements. Cost and approval are additional constraints when relevant. For every indistinguishable group B of worlds the policy needs a nonempty intersection of Good(w) over B. An action may depend on the observation, never on hidden state still unavailable at decision time.

With three worlds permitting {A,B}, {B,C}, {A,C}, every pair shares a safe action and the triple shares none. I enumerated all 343 ordered triples of nonempty subsets of three actions. Exactly six passed every pairwise test while lacking a common action. For an observation distinguishing world 3 from the other two, the intersection test matched enumeration of all nine policies on every triple. This is a finite calculation, with no claim about the optimal information-gathering policy in general.

The same principle applies to relational provenance. In [30 contract-change cases](hosts.md), 25 impact trace inventories differed from the consumer/change pairs declared by the same report. There were 173 traces for 49 declared pairs. Whether the intended measure is direct impact or broader exposure is a separate product question. The two relations cannot simply be interchanged.

## Decisions and alternatives

The inferred priority order is preserving observable meaning and sound evidence, exposing a small set of independent concepts, then retaining efficient physical implementations. The order is open to revision. A minimum number of tokens or implementation files would favor a universal interpreter while providing no test of safe substitutions.

| Recommendation and goal | Alternative, gain and cost | Mitigation and discriminating check | Target and observation |
|---|---|---|---|
| Specify canonical records for a new design so substitution works. | Keep order in equality or keep a representative. The first splits joins, the second makes the chosen support observable. | Keep indexed display data for ordered input. For compatibility, retain the supported representative. | A compatible model must match all 720 permutations. The first representative does. Sorting changes 600. |
| Keep one traversable data basis with finite sets as a relational interface. | Unordered sets without positions are compact but lose noncommutative behavior. Lists alone expose accidental order. | Encode occurrences, check order independence and optimize lookup separately. | Target zero mismatches. Zero in 2,128 ordered reductions and 341 traces. No performance result. |
| Preserve uncertainty inside a world and between worlds. | Boolean completions simplify some optimizations but mispredict cyclic negation. A single unknown flag obscures evidence. | Use bounds for well-founded truth, shared bindings for completions and a separate coverage judgment. | Target zero mismatches for the finite game. Zero in 4,608. The existing named-hole probe still disagrees. |
| Define state relative to continuations and admissible actions. | Saving all history is sufficient under full replay assumptions and retains irrelevant and potentially sensitive information. Saving current output alone loses future distinctions. | Compare responses and successor classes. Preserve only the necessary history summary and live basis. | Four predicted classes at three calls, four observed. Pairwise policy checks failed six times. |
| Check evidence and keep actual effects at a capability boundary. | An oracle returning a verdict is simple to call. It hides assumptions, incomplete search and stale authority. | Bind claims, domain, revision, verifier and authority separately. Refuse missing evidence. Preserve specialized solvers and execution engines. | The local receipt must reject four corruptions. All four rejected. No claim of verifier soundness or deployment success. |
| Audit named capabilities independently of catalogs. | A single catalog is easy to browse but lags source. File counts give no semantics. | Reconcile runtime, source, tasks, package outputs and reference entries. Keep stale and unverified results separate. | Target zero missing, extra and duplicate assignments in the checked sets. Observed zero. Detector found one omission and two signals for a substitution. |

These checks discriminate between the proposed models without changing a language rule. The [project database](../../factory/project.json) supplies U.1c–d, U.3, methods 4.5, 4.8, 4.10 and 5.4, DEC-DATALOG-HOLES-001 and DEC-AUDIT-CORE-001/003. They motivated interoperation, explicit evidence and guarded effects. The user requested reconsideration and analysis. No project decision was superseded, and the parallel agent-enforcement work was excluded.

## Coverage and gaps

Use [the index](catalog.html) to look up each name, its construction and the extra information or rule it depends on. The [raw entries](rows.json), [inventory](inventory.json) and [reconciliation](coverage.json) make the scope inspectable. These inventories overlap.

| Inventory | Result at the pinned revision |
|---|---|
| Core | 31 special forms, 210 callable library names across 16 namespaces and 14 symbol bindings. The built and source name sets matched. 18 form options and 62 DSL builders were mapped separately. Ordinary application, literals, scope and imports also appear in the evaluator and API sections. |
| Proof | 11 object dispatch modes and 27 kind keys including the explicitly rejecting finite-exhaustion key. Direct goal forms and non-kind evidence also exist. Keys are not a count of independent trusted rules. |
| Interfaces | 50 UI bindings including the node predicate, 10 UI skills, 11 TypeSafe bindings, 12 top-level CLI commands, 5 MCP tools, 15 lint outputs, 20 policy identifiers and 21 local gates. |
| Packages and domains | 918 runtime export occurrences on 56 explicit .mjs subpaths, grouped as 684 distinct package/name pairs in nine packages, plus 26 module API-spec entries. The [host appendix](hosts.md) maps 438 tracked files to 31 families. The [systems appendix](systems.md) covers storage and core infrastructure. |
| Programs and corpus | 99 spec modules with 742 declared functions and 623 stated theorems indexed as source. 21 showcase entries. 40 atlas sections in 14 families. 90 reference workload constructions. |
| Existing Lion tests | All 65 public and 25 suite reference tasks passed. The 142 × 18 grid recorded 2,372 equal results, 182 skipped cells, two documented refusals and zero differences or absent rows. The two refusals concern a list aggregate in a rule head, including one that invents a value. |

**Missing, extra and stale.** Relative to the checked runtime bindings the atlas lacks ui/node? and the lint outputs escaped_capability, delay_capture_escape and impure_transition_capture. For kind dispatch the atlas alone lists calc, rewrite, rewrite-eq, transport and lion-release-certificate. The dispatch tables alone list calm, finite-exhaustion and finite-state-check. There are 16 unresolved family source paths. A moved file, different dispatch route or separate release checker can explain a discrepancy. It does not establish that the capability is absent. The core form and callable lists agree despite stale narrative claims.

**Unverified.** A recipe is an argument about implementation, with explicit assumptions. Most recipes have no independently implemented counterpart here. The 90 workload solutions and grid exercise today's Lion. They establish a baseline only. The index is exhaustive over its listed registries, not every reachable combination, error wording, CLI flag, private helper, generated overload, wildcard export, toolchain, protocol trace or external provider. The declaration paths, non-module assets and wildcard are retained in the raw inventory. The 623 theorem names have no additional proof credit here. No production deployment, migration, global speed comparison, independent proof of all theories or agent-enforcement audit was performed.

## Reproduction and trust

From a built checkout at the pinned revision run `bun .lion/kernel-audit/verify.mjs`. It regenerates inventories, runs the focused probes, existing grid and reference programs, and tests the offline HTML in Chromium at 390 and 1,280 pixels. It compares retained logs and generated inputs, then checks the [Lion receipt](../proofs/kernel-audit.lion.json) with its claim. A mismatch or a changed tracked checkout invalidates reproduction. Chromium and the built workspace are required for full replay.

[Transcript and input hashes](transcript.jsonl) · [Verifier](verify.mjs) · [Receipt output](verify.log) · [Question model](checks-result.json) · [Derivations of the recorded observations](why.json) · [Grid cells](grid.json) · [Capability log](seen/capability.txt)

The receipt derives the conjunction of finite measurements from recorded facts tied to the revision and transcript. It proved and validated, with no vacuity. Removing a required measurement, substituting another number, adding a contradictory number or changing the revision each defeated the claim. The script checks bytes and executes the probes. The Lion program alone cannot observe that a process ran.

One test harness failed before correction. The first [policy experiment](seen/finite.txt) repeated the a–c overlap test and omitted b–c. It counted 36 cases against the predicted six. The [original harness](first-attempt.mjs) and [corrected harness](kernel.mjs) are retained. Restoring all three distinct pairs yielded six and the independent policy enumeration agreed. The prediction model was recorded in stages. Some preliminary examples were already known before broader checks. The recorded results should not be read as a preregistered trial.

## Where I would start

Build a reference interpreter for a single path through the proposed design. Use two records with the same fields in different orders, two distinct supports with the same projected value and one unresolved input. Compare direct and named queries, removal of one support, a hypothetical edit, a snapshot round trip, a provenance question and a proof of the resulting count. Vary the rule-head aggregation context as well.

For each step, require the same observation under substitutions the model permits, and a witness for each distinction it deliberately preserves. Test completion by both a and b. A true membership fact must remain usable even while the count is unsettled. A proof of the count must never survive a refuting admissible fill. A verified plan must never acquire permission from an equal-looking snapshot. These tests would determine whether the proposed semantics genuinely compose before committing to a replacement engine.
