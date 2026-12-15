# What must survive a change in Lion?

**A first-principles review of Lion at `081721ec4` · 14 December 2026**

## The finding

Lion already has a rule for spelling a concept once. It needs an equally strong rule for **when two things may count as the same**. A query result, a reason for that result, a certificate for the reason, and the cheapest change that would reverse the result can each stay the same while another changes.

That distinction suggests a coherent purpose for the project. **Let someone ask a question about a specified state, see what supports the answer, explore what would change it, and check the result before acting.** The Lisp expresses computations. Relations describe the state. Logic derives consequences. History and assumptions select the state under discussion. Proof and planning test different claims about it. Factory is a demanding application of that loop. This is my interpretation of the design opportunity. It does not change the goals of the general-purpose language.

I would prioritize three changes to the design, in order.

1. **Preserve the conditions of a claim through ordinary computation.** A partial list can contain genuine members while its length is still unknown. Today naming the list can turn an incomplete proof about its length into a successful one.
2. **Give each observation an explicit scope.** Keep the answer connected to the resolved inputs, relevant state, and evidence it came from. A historical read must say which history it can recover. Displaying a reason must spend zero additional external calls.
3. **Consolidate the operations that preserve meaning.** Resolve binding and argument roles once. Encode values once per transport crossing. Derive reports from one keyed relation. Require source, compiler output, and consumers to agree on independently chosen cases. Keep an independent way to find mistakes.

I would start with one path through partial evaluation, `find`, `define`, `proof/prove`, and `why`. It has a concrete premature proof, two completions that settle it differently and a positive result that must keep working. Shared historical views are the best parallel experiment. Both can be tested before choosing a public API.

**Reading guide** · [The experiment](#the-experiment) · [A design test](#a-design-test) · [Where meaning changes](#where-meaning-changes) · [State and history](#state-and-history) · [What to consolidate](#what-to-consolidate) · [Alternatives and rollout](#alternatives-and-rollout) · [Scope and reproduction](#scope-and-reproduction)

## The experiment

Consider one rule. A document is allowed if at least one source grants it. Alice and Bob are independent sources. All permitted edits remove one grant at cost one. There are no rule edits.

| Question | Only Alice grants it | Alice and Bob grant it |
|---|---|---|
| Is the document allowed? | Yes | Yes |
| What does the selected `why` tree show? | Alice | Alice |
| Would removing Alice’s grant reverse the result? | Yes | No |
| What is the cheapest reversal? | Remove Alice, cost 1 | Remove Alice and Bob, cost 2 |

The two `why` trees were identical down to the serialized premises. A single derivation is sufficient to establish the row. Changing the row may require breaking **every independent derivation**, subject to authorized edits, costs and constraints. A premise in the displayed explanation need not be necessary. A change to one shared premise can also break many derivations. Counting branches is insufficient.

I repeated this with four possible sources. I enumerated all **15 nonempty grant sets** and tried all **16 removal subsets** in each with `assuming`. All 240 results matched an independent four-bit set calculation. Lion found and verified the minimum in all 15 cases. The actions, costs and goal stayed fixed. Among the 105 unordered pairs of starting states, all agreed on the answer, 35 agreed on the entire selected explanation, and **all 35 of those required different edits**. In 28 of the 35, even the minimum cost differed. These are complete counts for this finite example. They say nothing about the prevalence of such cases in production. [Probe](causes.mjs) · [15 states](worlds.json) · [Output](seen/causes.txt) · [Lion proof of a distinguishing pair](../proofs/first-principles.lion.json)

I then watched one database through the change. This time the question was what should be invalidated.

| State | Result | Selected reason | Original proof replays | Fresh proof succeeds | Cumulative answer notifications |
|---|---|---|---|---|---:|
| Two grants, revision 4 | a | Alice | Yes | Yes | 0 |
| Remove Alice inside `assuming` | a | Bob | — | — | 0 after returning |
| Back at revision 4 | a | Alice | Yes | Yes | 0 |
| Remove Alice, revision 5 | a | Bob | No | Yes | 0 |
| Remove Bob, revision 6 | Empty | Neither | No | No | 1 |

This is useful behavior. The [watcher](../../packages/core/src/logic/watch.ts#L112) compares answer membership. [Live proof replay](../../packages/core/src/logic/proof.ts#L619) also compares evidence. An editor which keeps a displayed proof fresh using only answer notifications would be stale at revision 5. Conversely, notifying every membership subscriber on every evidence change would discard valuable selectivity. A second case changed a `find` output from `[1]` to `[1,1]`. No membership callback fired until a new distinct value appeared. A list renderer cares about multiplicity. A presence indicator can ignore it. [Probe and output](seen/observations.txt)

There is a related distinction within planning. The [existing example](seen/plans.txt) found the same two actions at cost 2 with budgets of four and five visited prefixes. Four yielded `incomplete`. Five established `optimal`. The same candidate supports different conclusions depending on what was ruled out.

**Product implication.** On an answer, offer three separate questions in the same place. “What supports this?” shows a derivation. “Would it still hold without this?” previews an intervention. “What permitted change would reverse it?” invokes the planner. Use the exact same selected state and goal for all three. Keep “checked”, “optimal”, and “approved” distinct. A user should be able to move from one question to the next without reconstructing the program or inferring causation from a tree.

## A design test

Take any proposed common representation `P` and a downstream question `Q`. Look for two valid inputs `x` and `y` such that

    P(x) = P(y)    and    Q(x) ≠ Q(y)

One such pair proves that no function of `P` alone can always answer `Q`. Either retain the missing distinction, keep a way to consult the original state, restrict the promise, or report that the answer is unavailable. This test works equally well on optimization keys, wire formats, generated code, views, proof summaries, and product terminology. It gives a stopping rule for consolidation. When a separating pair exists, changing the implementation of the downstream function alone cannot recover the lost information.

Run the test in the other direction too. If an allowed transformation preserves the question, the two paths should agree. Renaming a relation, introducing a local name for a pure expression in a fixed state, transporting an exact number, and reading a supported saved snapshot are all candidates. A difference needs a declared reason.

| Proposed shortcut | Information lost | Smallest useful replacement |
|---|---|---|
| Answer rows identify a proof | Grounds and negative premises | Bind the evidence to the original goal and supporting state |
| One proof identifies a repair | Other supports and permissible edits | Check interventions against the full relevant state |
| Partial data is an ordinary smaller database | Whether unseen rows can still arrive | Track which observations are stable under completion |
| A revision number identifies the past | Which log, rules, instance, valid time and retention | Resolve the requested view and report any missing capability |
| A query can be rerun to explain it | Actual host observations | Capture the inputs used or decline replay |
| A graph edge is just two endpoints | Role, source identity, multiplicity and direction of change | Keep typed relations until the last projection |
| Two compiler stages agree | Both can implement the same wrong translation | Compare executable source and emitted behavior against independent cases |

### Why this accumulated

The [Git path history](seen/coverage.txt) shows the order in which these questions entered the implementation. Weighted maintenance and watching arrived November 19–20, proof November 23, immutable tree snapshots November 26, self-hosted compilation November 30, transaction views December 1, incomplete execution December 7, the UI explanation helper December 9, distributed references and shared MCP handling December 11, planning and deeper partial logic December 12, and the current project checkpoint December 14. These are first additions at the inspected paths, which can include moves. The history supports a sequence of local additions. It cannot establish what the authors considered.

Several ideas already exist in the code. [Weights](../../packages/core/src/logic/ENGINE.md) separate support from presence. [Planning views](../../packages/core/src/logic/planning-view.ts) retain inherited constraints and mark partial databases. [The planner](../../packages/core/src/modules/planning/native.ts#L41) binds an instance or commit root, revision, transaction position, excisions and scope. [The methodology](../../factory/project.json) explicitly calls for canonical representation, general principles and equivalent behavior in 4.7–4.10. The missing connection is to make **the particular observation a consumer depends on** central to deciding equivalence. No historical claim of novelty is needed.


## Where meaning changes

### 1. Separate a known member from a complete collection

Start with relation `r`, known member `b`, and one unknown fact. Let `rows` be `["find","?x",["r","?x"]]`. Ask whether the length is one. The only difference between the proof requests is substitution of the pure expression for its name in the same database.

| Input | Visible rows | Inline proof | Proof through `define rows` |
|---|---|---|---|
| Unknown second fact | b | Incomplete | **Proved true**, trivial proof |
| Fill with a | a, b | False | False |
| Fill with b | b | True | True |

The visible row b is genuine in both completions. Its membership and the exact length of the collection have different requirements. This is a reproducible counterexample to the idea that an expression becomes safe to certify because it returned an ordinary value. [Runnable program](partial.mjs) · [Output](seen/partial.txt)

A separate case found a second route to the same problem. With `ok(x) ← node(x) ∧ ¬high(x)`, a missing fact blocked the dependent `ok` proof. Renaming the declared relation to `item/high` let the nested proof report success under an explicit absence assumption. Both outer reports remained incomplete. The positive join still returned b and an unrelated proof succeeded under both names. Filling in a rejected the earlier certificate during live replay. Filling in b preserved it. This is a problem in determining when to certify partial results. The live checker distinguished the completions correctly. [Controls and results](seen/semantics.txt)

**Mechanism.** [Partial logic analysis](../../packages/core/src/evaluation/incomplete-logic-analysis.ts#L96) excludes every head containing a slash and [walks arrays](../../packages/core/src/evaluation/incomplete-logic-analysis.ts#L256). [Proof blocking](../../packages/core/src/evaluation/incomplete-logic.ts#L163) looks for matching strings. [Definition lowering](../../packages/core/src/evaluation/incomplete.ts#L363) remembers a direct hole ID. A partially known collection can carry no such ID. The [compiled analysis](../../packages/core/src/logic/strata.ts#L99) already distinguishes reads, questions, and opaque subterms. It is a useful starting point, but by itself cannot account for uncertainty carried through an ordinary runtime value.

**Design.** Make certainty a property of a question about a value. A result is guaranteed if all admissible completions agree on it. For the complementary case, preserve two completions that disagree when practical. Runtime execution can conservatively report unknown without enumerating completions. Track positive witnesses, reliance on absence or completeness, and opaque observations through bindings and calls. In the first slice use evaluator-owned metadata on bindings and result positions. Equal scalar values produced by different expressions can have different support, so a global map keyed by the scalar value would be unsound. Keep public JSON values unchanged.

Use positive membership only where the actual operator preserves it. Replacement by key, negation, top-k selection, exact counts, filters and aggregation require their own conditions. A monotone lower bound can justify “at least one” while “exactly one” remains open. A hidden row in a permission-filtered view may be irrelevant to a claim explicitly scoped to that view. Never reveal its existence in a diagnostic. The same dependency facts can feed distributed convergence analysis, incremental invalidation and partial evaluation. Each asks a different question and needs its own decision rule.

### 2. Resolve what a form does once

Three independently observable inconsistencies occur before any sophisticated reasoning is needed.

| Probe | Observed result | Conflicting interpretations |
|---|---|---|
| Add a valid numeric return contract to an uncalled lambda with a local definition | The outer bare string `"local"` changed from literal data to `UndefinedYetError`. Calling the function returned 42 either way. | [Schema](../../packages/core/src/schemas/evaluation.ts#L163) accepts three or four slots. [Hoisting](../../packages/core/src/evaluation/hoisting.ts#L31) recognizes three. [Top scope](../../packages/core/src/evaluation/evaluate.ts#L97) predeclares a name from the body. |
| Use an all-arguments parameter instead of two named arguments | Strict returned `[1,2]` both ways. Incomplete mode accepted the fixed form and rejected the valid variadic form. | [Partial lambda handling](../../packages/core/src/evaluation/incomplete.ts#L600) requires an array. |
| Put a temporary fact inside `assuming` | Runtime read empty, then a, then empty. The query grammar rejected the valid hypothetical and accepted a malformed Boolean change. | [Generated grammar](../../packages/core/src/logic/json-schema.ts#L548) reuses a general expression slot while excluding fact. [Runtime schema](../../packages/core/src/schemas/evaluation.ts#L240) understands the change position. |

[Lambda probes](semantics.mjs) · [Grammar probe](grammar.mjs) · [Grammar result](seen/grammar.txt). The grammar experiment uses the repository’s bounded schema matcher. It demonstrates a constrained-generation mismatch and says nothing about a runtime permission bypass.

A small shared parsing and scope-resolution pass should identify the bound name, parameter convention, optional contract, source position and role of each child. Distinguish literal data, a term, a binder, a goal, a hypothetical edit, and code explicitly requested as data. A bare string may depend on lexical scope. Preserve unresolved or dynamic heads as such. Emit a tolerant result for unfinished editor input, and let the strict path reject invalid input. Keep the Lisp’s higher-order calls, Scheme scope, explicit quotation, exact arithmetic and the logic engine’s delayed goals. Converting every program to static Datalog would discard those distinctions.

The central choice is where to stop sharing. A common vocabulary of resolved operations should feed compilation, diagnostics, dependency collection, the editor and schema generation. A single interpreter for all of them would make a shared parser mistake harder to discover. Maintain independent semantic examples that do not derive their expected results from that vocabulary.

### 3. An explanation should concern the evaluation that occurred

With a one-row relation `r(1)`, an injected local function `next()` returned successive integers. The query `r(next())` succeeded. Asking the UI helper to explain that result called the function again and explained why **r(2) was absent**. The database revision stayed at 2. A real editor logging binding logged once during a query and again during explanation. A constant query and a host call made before the query were clean controls. [Probe](surfaces.mjs) · [Results](seen/surfaces.txt)

[The UI helper](../../packages/ui/src/why-answers.ts#L118) substitutes row bindings and constructs a new question, then [evaluates it against a database copy](../../packages/ui/src/why-answers.ts#L243). Both [REPL](../../packages/repl/src/editor/use-editor.ts#L532) and [site](../../packages/site-runtime/src/evaluate.ts#L152) use it. Copying the database cannot clone the world behind a host function. This also clarifies two different promises. “Give a canonical derivation in this state” is a legitimate new question. “Explain this returned row” must preserve the inputs that produced it. It need not promise an execution trace of every optimizer step.

**Design.** For inspectable queries, let the evaluator optionally retain the grounded question, relevant bindings, selected view and support references. Reconstruct pure evidence lazily from the pinned state. When an external observation cannot be reused safely, display “explanation unavailable for this evaluation”. Require explicit action to make a fresh observation. No default logging of raw arguments, credentials, hidden rows or provider outputs. Avoid retaining a whole database for each displayed row. Expire references with their scope and invalidate on revocation or excision.

The effect boundary needs more precision too. The [REPL scan](../../packages/repl/src/editor/environment.ts#L8) marked quoted `typesafe/models`, local `typesafe/wilson` and the network call alike. That flag feeds [key and live-run decisions](../../packages/repl/src/editor/use-editor.ts#L245). Conversely, the [TypeSafe classifier](../../packages/typesafe-ai/src/index.ts#L104) calls a known non-network member pure, including `driftAudit`, whose [implementation](../../packages/typesafe-ai/src/shadow-proxy.ts#L346) updates mutable state. A useful distinction is whether a call reads outside state, writes state, and is safe to repeat under the given inputs. A resolved effect declaration can aid previews. Actual permission checks belong at the host operation. Unknown host calls should never be repeated automatically.

### 4. Make each translation responsible for its result

**Compiler.** Across the [99 manifest entries](../../policy/spec-targets.json) I found 16 generated table lookups with a nullish fallback in 11 targets. Six matched a deliberately narrow executable comparison for an exported single-string function. I evaluated each source body as a Lion lambda and called the generated function on seven keys. All six agreed on an ordinary missing key and the empty string. All six disagreed on **each of five inherited property names**, for 30 discrepancies in 42 targeted comparisons. For example, `isLatticeAggregateKind("toString")` returned a JavaScript function in place of the Lion Boolean false. [Functions, inputs and results](seen/generator.txt)

The [bootstrap emitter](../../packages/metrics/src/extract-ts-core.ts#L1185) and [self-hosted emitter](../../specs/lion-compiler.lion.json#L20173) both produce ordinary JavaScript objects and indexed fallback lookups. [One emitted result](../../packages/core/src/logic/aggregate-kernel.ts#L24) shows the mechanism. Compiler agreement can preserve the same error. Require own-key semantics and test legitimate nullish entries separately from missing entries. Compare with direct source evaluation, including exact rationals, quoted keys, errors and short-circuiting for other optimizations. A test that only compares generated text between stages cannot settle semantic equivalence. This sample is deliberately adversarial and gives no population defect rate. Reachability through upstream input restrictions varies by function.

**Transport.** Both MCP hosts declared five identical tools. For a hole-free exact one-third, one normal transport decode returned an exact number in strict mode. In incomplete mode the top-level value decoded as an object while `holeReport.partialResult` in the very same response decoded as an exact number. Integer 42 survived. An escaped literal accumulated extra wrappers. [CLI](../../packages/cli/src/mcp.ts#L143) and [server](../../packages/server/src/session.ts#L516) each encode a partial value before the [common MCP layer](../../packages/server/src/mcp-core.ts#L135) encodes the whole result.

Keep domain values internal and encode each response once at its actual transport edge. Share evaluation result construction after each host has resolved its own branch, replica and consistency rules. Use the [wire contract](../../api_spec/v1/modules/wire.json) and a common fixture corpus across TS and [Python](../../clients/python/lion_client/wire.py). Preserve intentional differences in host types. A Python Fraction and Lion Exact may represent the same number. Escaped user objects must remain objects. The Python path was inspected only.

**Application views.** For a message with consumers A and B, removing A produced a summary naming A and a trace also naming B. Removing both produced four traces for two actual change-consumer pairs. Removing a message or a producer correctly implicated both in this fixture. [Per-change code](../../packages/contracts/src/arch-diff.ts#L348) already knows the affected consumer. [The trace builder](../../packages/contracts/src/contracts-diff.ts#L137) drops that identity and joins via message alone. The [resulting derivation](seen/contracts.txt) makes the overbroad join particularly clear.

Retain `(change identity, service)` as the fact that summaries, team lists and explanations share. If “potentially exposed” is useful, derive that broader relation separately. An operation change with undecided compatibility produced a different summary and detail scope too. Keep that case open until the intended meaning is settled. No proof system can infer the intended service from a projection that discarded it.


## State and history

### The word “revision” hides several coordinates

In a fresh in-memory journal I declared `items` and `links` and asserted A. Then I added the rule `links(x) ← items(x)`, replaced A with B, and finally committed a constant with an idempotency key. [Probe](history.mjs) · [Results](seen/history.txt)

| Operation | Journal revision | Database revision | Last fact transaction | Content root |
|---|---:|---:|---:|---|
| Declare and add A | 1 | 3 | 1 | 92dbbf… |
| Add the rule | 2 | 4 | 1 | a3f792… |
| Retract A and add B | 3 | 6 | 3 | efd9e8… |
| Record a keyed constant | 4 | 6 | 3 | efd9e8… |

Asking for links in the current state gave B. Applying the present rule to transaction 1 gave A. Checking out journal revision 1 gave no links because the rule did not exist then. All three are meaningful. “What did we know then?” and “What would today’s model infer from what we knew then?” are different features worth exposing side by side.

[Transaction replay](../../packages/core/src/logic/datomic.ts#L176) reuses a structure and selects datoms. [Journal checkout](../../packages/core/src/logic/journal.ts#L1128) reconstructs a revision. [Compaction](../../packages/core/src/logic/journal.ts#L1120) optionally keeps transaction history. In this memory-store fixture, compaction and reopen with retention preserved A. With retention disabled, the same transaction-1 expression returned B, while journal checkout still gave no links. This demonstrates a hazardous ambiguity after the original fact log is unavailable. It does not establish how every storage adapter behaves.

[Cross-database reference resolution](../../packages/core/src/logic/reference.ts#L147) also accepts selectors that the backing source may be unable to honor. With a single row present, an unknown commit returned the current row through the database registry and failed through the distributed store. A transaction-1 selector found the row in the database and gave an empty list from the distributed copy. The distributed [commit sequence](../../packages/core/src/logic/distributed-ops.ts#L128) was 1 while the [materialized copy](../../packages/core/src/logic/distributed-rows.ts#L405) had zero transaction records. A matching integer is insufficient evidence that these clocks can substitute for each other. [Results](seen/refs.txt)

**Proposed rule.** Resolve every requested coordinate or return a specific unavailable result. Reserve an empty answer for a successfully evaluated question. A caller may explicitly choose current-state fallback, but the historical answer must never silently become that fallback. This would change visible behavior and requires a decision before implementation. Keep existing temporal forms distinct. An internal resolved view should account for the source instance or immutable root, rule/definition version, fact cut, valid time, hypothetical changes, retained history, visibility, excisions and any required external observations. Pay for the dimensions the question uses. Never compare unrelated local counters as a global clock.

### A working option for DB.2

The Studio task's positive criterion is recovery of the exact prior value and its connections. Keeping only a digest is the explicit negative. I loaded every version of the shared checkpoint found by Git path history into a fresh in-memory Lion distributed store. After writing all five, I reopened each by its returned commit ID and compared it with direct evaluation of its Git blob using the same current evaluator.

| Git revision | Base facts | Project items | Project links | Role-bearing register links | Direct load log → restored log |
|---|---:|---:|---:|---:|---:|
| 33c55de92 | 6,680 | 2,514 | 22,821 | 3,828 | 5 → 0 |
| f7b8e773c | 7,116 | 2,731 | 26,947 | 3,828 | 8 → 0 |
| 100fe007e | 7,444 | 2,731 | 26,947 | 3,828 | 9 → 0 |
| 7e556a251 | 7,461 | 2,731 | 26,948 | 3,828 | 9 → 0 |
| 081721ec4 | 7,692 | 2,731 | 26,948 | 3,828 | 9 → 0 |

**Exact set and keyed-row comparisons passed in 5/5 for all four columns.** The first transition had 68 changed, 218 added and one removed item, with 4,144 added and 18 removed links. Two of the four adjacent comparisons had identical projected item/link views despite different base facts. Those pairs are useful controls against using a UI projection as a revision identity. Direct-load logs reflect loading the programs. They cannot establish the original sequence of human edits. [Base and view comparisons](seen/restore.txt) · [Register comparison](seen/projection.txt) · [Actual deltas](seen/archive.txt)

Start with direct Git-blob queries as an inexpensive reference implementation for shared history. The experiment makes the existing immutable store a credible **rebuildable index** if repeated access, branch comparisons or offline access justify it. Measure cold and warm query times and stored bytes before deciding to persist an additional copy. Retain the original source and its evaluator identity. Keep [private task transactions](../../packages/factory/src/project.ts#L261) separately scoped. A historical shared checkpoint joined to today's private tasks would describe a synthetic state. Present it only as an explicitly selected comparison. Old private states, exact historical runtimes, retention terms and complete past transactions remain unverified. No new authoritative journal is justified by the five snapshots alone.

### One source of truth can support many projections

In the current [project database](../../factory/project.json#L340), 255 bare identifiers occurred more than once across 2,731 project items. The pair `(kind,id)` had zero collisions. DB.2 itself appears as both a goal and a task. `register_link` preserves roles. [The navigation projection](../../factory/project.json#L475) intentionally discards them and excludes self-pairs. For example, S15 both references and traces to K04. A navigation link cannot tell which role was present. Option references also map back to the enclosing decision. Two register rows touch a superseded intent whose active goal is absent, consistent with [the supersession](../../factory/project.json#L8027). This is expected scope loss in a current view. Reconstructing historical facts from it would turn that into data loss. [Inventory](seen/map.txt) · [Join analysis](seen/links.txt)

Keep native relations such as typed register links and per-change impact facts authoritative for their own questions. Share the machinery for identities, projection and comparison. A universal `node/edge` table would trade checkable domain semantics for flexible navigation. Use it for navigation if useful. Never require an audit, proof or import to reverse a lossy projection.

## What to consolidate

### A small common foundation

The smallest useful abstraction I see is a **question evaluated against a specified state**. The result may expose a value, how complete that value is for this question, and an optional reference to its support. This is a conceptual contract. Making it a mandatory serialized wrapper around every Lion value would complicate equality, exact numbers, recursion, collection operations and the existing wire protocol.

| Capability | Common operation to reuse | The distinction worth preserving |
|---|---|---|
| Lisp, schemas, rules, diagnostics, hole preview | Resolve names, argument roles, value flow and opaque calls | Executing, checking well-formedness and conservatively predicting differ |
| Query, `find`, watch, aggregates and UI | Observe a declared projection with a stated equality | Set membership, a bag with duplicates, ordered pages, and support can change separately |
| `why`, proof, solver and trace | Bind a precise claim to the relevant state and premises | A selected derivation, a counterexample, a bounded check and a universal proof support different claims |
| `assuming`, time travel, branches and optimistic reads | Evaluate in a selected state with explicit changes and visibility | A hypothesis can violate a live invariant for exploration. A pending write, a historical fact and a committed change have different authority. |
| Planning, realization and Factory | Compare consequences under allowed actions and preserved conditions | Feasibility, minimum cost, concrete verification, human choice and execution stay separate |
| Wire, generated code, snapshots, editors and clients | Compare the observable result before and after representation changes | Physical formats and host types can differ for legitimate reasons |

One implementation consequence is to replace several ad hoc **yes/no questions about a whole program** with questions about a particular use of a result. Does the query read a relation? Does it rely on that relation being complete? Will a new fact invalidate a displayed witness, a count, a cached membership test, or an approved plan? A conservative answer may be “unknown”. Share the underlying resolved dependencies and incrementally refine their precision. Keep the consequences specific to each consumer.

### The same question in several possible states

There is a deeper opportunity than sharing code. Hold the question fixed and vary the states in which it is asked. Many Lion features are already close to this pattern.

| User question | States to consider | What suffices to answer |
|---|---|---|
| Is this true here? | The selected state | Evaluate the goal under that state's rules |
| Can I rely on it despite a hole? | Completions allowed by the input contract | Agreement over every completion, or a sound argument implying it |
| Is this premise necessary here? | The state after the specified intervention | Re-evaluate after removal, with other inputs held fixed |
| How do I make the goal true? | States reachable through allowed edit sequences | One feasible witness. Claiming optimality additionally excludes all cheaper sequences. |
| Could an unresolved choice matter? | Admissible alternatives under the chosen policy | Two alternatives with different declared observations, or evidence that none exists in scope |
| When did the answer change? | Retained historical states on the selected lineage | A comparison at the requested resolution, with any gaps disclosed |

This explains why an unfinished search can already refute a universal claim with one counterexample yet cannot establish universal agreement by finding no counterexample so far. Treat an empty set of admissible completions as an inconsistent input before awarding certainty. Keep those semantics separate from a valid empty query result.

An immediate experiment would reuse the planner's existing [observable consequences](../../packages/core/src/modules/planning/consequences.ts) and the [Factory comparison of alternatives](../../packages/factory/src/discover-intent.ts#L26) as a small, independent test oracle for holes with a finite domain. Enumerate legal fills, partition them by the user's requested observation and return the smallest separating pair to the editor. In the list example, the editor can show that either fill preserves b, while a changes the length and b does not. In a larger program, skip asking about a hole that no relevant observation depends on. Keep it visible as unfinished work.

The distinction that matters here is between **all legal completions** and **all minimum-cost plans**. A cheap fill can hide a more expensive counterexample. Enumerate all completions in the small oracle. For an open domain, use conservative analysis or a suitable solver and allow unknown. This is a candidate for reusing the question and comparison logic, with no requirement to run an optimizer inside the evaluator.

### What this would remove

| Current overlap | Consolidation candidate | Evidence required before deleting the old paths |
|---|---|---|
| Shape and scope checks in hoisting, partial execution and schema generation | One description for binding forms and child roles, consumed by strict and tolerant readers | Both lambda controls, malformed inputs, shadowing, quoting, recursion and temporary edits pass independently |
| Raw relation-name scans plus compiled reads | Reuse resolved dependency facts and propagate the missing evidence through values | Renaming and inlining preserve certainty. Unrelated proofs stay live. Positive witnesses survive. |
| CLI and server reconstructing the same partial response | One typed result builder and one serialization at each transport edge | All 12 host × value × mode probes agree with source meaning. Keep independent branch and consistency tests. |
| Reconstructing impact via message membership | Keep per-change consumer facts once and project them | Declared impacted pairs match returned traces in both directions |
| Two implementations of structure encoding | Extract the five shared relation, schema, definition, rule and invariant encodings from [Prolly](../../packages/core/src/logic/prolly.ts#L477) and [distributed commits](../../packages/core/src/logic/distributed-ops.ts#L148) | Byte-for-byte identical structural entries, roots and historical reads. Keep different fact layouts and writer contexts. |
| UI running parts of the program again | Reuse evaluated inputs and an optional evidence reference | Zero new host observations when inspecting results. Explicit unavailable state where capture is unsafe. |

The last three are good tests of whether the architectural ideas remove real code. I would count the number of independent places that can disagree about a rule and the regressions found by an independent test. A lower package count or a larger generated percentage alone would be weak evidence of progress.


## Alternatives and rollout

### Which architecture would I choose?

I give highest weight to preserving meaning across changes, then to independent verification and comprehensibility. I infer that ranking from the request, project goals U.1c–e and K.priority. Existing data compatibility, permissions, exact arithmetic and scoped approvals constrain any implementation. The cost that matters for a new abstraction is what it makes harder to observe, verify, run or explain.

| Alternative | Gain over today | Cost and deciding evidence | Recommendation |
|---|---|---|---|
| Fix each mismatched condition locally | Small direct repairs, especially for table lookup and duplicate encoding | Accepting slashes cannot fix the independent named-list proof. More matching string scans would keep the same blind spot. | Do this for isolated translations. Stop at the first independent failure of the same contract. |
| Normalize everything into one graph, one evaluator and one revision | Fewer visible concepts and one place to inspect state | The 35 identical explanations, two same-view history pairs and multiple clocks show exactly what a flattened representation can lose. A lossless universal structure would have to carry the distinctions back in. | Reject flattening. Reopen only for a specific projection with demonstrated preservation. |
| Make a versioned database the sole product and lower the whole Lisp into it | A strong center for persistent facts, temporal queries and navigation | Lexical scope, closures, evaluation order, host observations and dynamic code would need explicit encodings. A proof engine also needs a precise obligation beyond current fact membership. | Keep the database as a state model and preserve general computation. Test this alternative on a pure bounded fragment if it removes a real parallel interpreter. |
| **Resolve semantics once, keep distinct consumers and verify each translation** | Addresses both information loss and repeated interpretation. Allows narrow migrations. | Common mistakes can spread across consumers. Extra metadata can be expensive. | **Preferred.** Start opt-in for support collection, keep independent examples, and require measured savings or a removed correctness defect for every shared abstraction. |
| Give every answer a fully persistent history with every derivation | Strong retrospective debugging when the data is available | Branches, recursion and duplicate derivations can multiply storage. Retaining host observations can conflict with privacy and excision. | Use selective retention and references. Pay for full recording only in a separately scoped workload with demonstrated need. |

**A more radical simplification is possible at the product level.** Teach the user a single sequence of questions. What holds? On what grounds? What if something changed? Which changes achieve the goal? Which claim was checked? The first example, CLI, editor, server and Factory can demonstrate the same tiny case. Put a second grant into the tutorial so readers see *why* a valid explanation can fail as a repair. Keep `why`, execution plans, proof and optimization separate in the language. Reusing the same question across them would reduce what users must learn without giving any one operation a misleading promise. A useful test would ask unfamiliar users to predict the second grant’s effect and distinguish a feasible plan from an optimal one. No usability study was performed here.

### A sequence of falsifiable changes

These are proposed targets. None is a claim that a repair has landed.

| Order | First deliverable | Measured baseline | Success and stop condition |
|---|---|---|---|
| 1 | Preserve dependencies through a partial collection and its bindings, then feed proof eligibility | One inlining disagreement and one name-dependent negative answer | Both partial lengths remain undecided. Both completed variants agree. All three tested names preserve the positive join and unrelated proof. Reject a fix that simply disables proof on all partial programs. |
| 2 | Share resolved roles for lambda, quote, relation and hypothetical change slots | Contract and variadic discrepancies, one valid change rejected and one invalid change accepted in query grammar | No change of outer scope, fixed/variadic parity, valid hypothetical accepted, direct persistent mutation and malformed edit rejected. Include shadowed and dynamically selected calls. |
| 3 | Repair compiler dispatch, MCP encoding and contract projections independently | 30 of 42 selected dispatch comparisons differed. 2 of 2 partial rational hosts disagreed internally. Four traces for two removals. | Zero wrong outputs on the existing matrix, then generated unseen inputs and withheld controls. Require parity for literals as well as numbers. Test multiple messages, ownership and missing owners. |
| 4 | Bind explanation to the original observation and maintain it separately from row membership | Two of four explanation cases replayed host behavior. One proof went stale with no membership event. | No extra effects. Original grounded goal or an explicit unavailable notice. No stale proof displayed, no extra membership change. |
| 5 | Resolve historical views explicitly. Prototype DB.2 behind a read-only query. | 5/5 shared checkpoints recovered. 0/5 transaction logs restored. Missing selectors could yield current or empty. | Reproduce all sets and original rule-dependent answers. Withheld history, unknown commits, wrong evaluator, partial materialization and excised data yield no false historical answer. Reuse Git alone if an index brings no measured benefit. |
| 6 | Share structure encoding and compare end-to-end workflows | Two encodings of five structure classes. Documented architecture command failed in this checkout. | Zero byte or root changes for existing fixtures. Exercise the supported entrypoint from a fresh consumer. Retire stale guidance or choose explicitly to expose the internal operation. |

Steps 3 and 5 are independent of the first slice. Step 4 can start with a conservative replay guard. A new general public API, a change to membership notifications, a new history retention default, or a broader meaning of contract impact would need a separate decision. Nothing in the experiments authorizes one.

**Cost and interaction checks.** Before promoting a prototype, measure the same fixed workloads before and after for cold compilation, repeated hot queries, update latency, peak retained memory, serialized bytes, writes per commit, and solver steps. Separate trace-enabled from ordinary execution. Try independent supports, many duplicates, recursive paths, replacement by key, repeated reads of an unchanged state, and removals. Keep exact-number and solver comparisons deterministic. Compare unordered answers as the promised set or multiset and explicitly ordered pages as sequences. Require unchanged stored bytes where compatibility is the contract. No speed, size or maintenance gain is claimed.

Exercise `assuming` without leakage, `db/as-of` and `db/since` at retained and unavailable cuts, `db/filter` under the same permissions, `why` and live `proof/valid?` after changes to support, and `excise` against retained evidence. Compare memory, LSM and lazy Prolly paths with the same requested view. Maintain CALM convergence checks separately from certification of a partial observation. Reject accidental network replay, extra host writes, access to unobserved private data, and changes to a live plan’s approval scope. The report tests a subset of this matrix. The other cases are requirements for a proposed change.

## Scope and reproduction

### Basis for the review

- The request was for open-ended analysis. I treated existing decisions as constraints on an implementation and as hypotheses that could be reconsidered in this report. No project decision, schema, approval, source file or tracked documentation was changed. The [concurrent thread](thread://01a2754b-ddb9-72a1-9de5-35418d953eba?hostId=local) owns mechanical enforcement of knowledge application for agents and Factory. Its in-flight code, private session inventories and decision audits are outside this analysis.
- [Project source](../../factory/project.json) · G.1–3 and U.1c–e motivate a simpler design with demonstrable consequences. U.3a–e and methodology 4.1–4.10, 5.4 require a reason, measurable result and counterexample for each abstraction. K.recall, K.priority, K.search, K.experiment and K.evidence guide comparison. The definitions for equivalence, projection, claim, evidence, provenance, revision and proof informed the tests. The prior research entries `clm_calm_monotone_open_world`, `dh_bitemporal` and `obs_datomic_asof_replay` are context. The current probes carry the runtime claims.
- DEC-CANONICAL-001 and DEC-DATALOG-HOLES-001 set expectations for name-independent and conservative partial evaluation. DEC-AUDIT-CORE-001, 003, 005 and 006 concern premise binding, planning context, exact transport and semantic comparisons. DEC-MAKE-TRUE-001, 006, 009 and 012 separate bounded search, consequence coverage, independent checking and reuse. DEC-AUDIT-STORAGE-001–005 constrain durability and excision. DEC-PROJECT-001, 005–007 and DB.2 / ENF.7 motivate historical recovery. The [Studio task query](seen/map.txt) links DB.2 to DEC-PROJECT-006, S17, S18, S21 and C23. This is related context. A proposed check is still unassessed.
- The [inventory](seen/coverage.txt) included 1,986 tracked paths, all 13 workspace manifests, 561 non-test TS, TSX and MJS files under package `src` directories, and the separate examples root. There were 219 selected core files and 47 core generation targets. Of 99 manifest entries, 98 matched generated headers inside the selection. The one outside is [the root examples target](../../packages/examples/cloudflare-do-kernel.ts). The path inventory is exhaustive within those filters. The mechanism traces are selective.
- The internal [architecture verifier](../../packages/arch/src/index.ts#L10) passed 40 anchors and 27 import edges with zero issues. The manifest comparison had five extra declared workspace dependencies, four development-only. Import and package graphs have different purposes. The [architecture skill’s CLI invocation](seen/arch.txt) exited 1 with unrecognized flags. I used the repository verifier and kept that failure visible. [Integrity](seen/integrity.txt) reported 99 targets, 623 theorems and 78 invariant entries. Those counts describe its inventory. I did not rerun those theorems as a suite.
- The strongest negative finding about generalization is the limited test domain. There is no estimate of defect prevalence, runtime overhead or human benefit. There was no production traffic, real provider call, live browser interaction, cross-version evaluator recreation, full regression or release verification. The current branch of the other session may differ from this pinned checkout.

### Evidence and controls

Run commands from the checkout root using Bun. A fresh worktree initially lacked installed and built workspace imports. I ran a frozen install and the build, which reported 13 successful package tasks, 12 cached. Knowledge retrieval then succeeded. Studio was started for the local project view only and stopped. All probes are local. The transcript contains commands for the 19 recorded observations, their status, script hashes where applicable and log hashes.

```sh
bun .lion/first-principles/verify.mjs
bun run packages/cli/src/bin.ts --read-only .lion/proofs/first-principles.lion.json
bun .lion/first-principles/causes.mjs
bun .lion/first-principles/observations.mjs
bun .lion/first-principles/partial.mjs
bun .lion/first-principles/semantics.mjs
bun .lion/first-principles/restore.mjs
```

[Recorded commands and log hashes](transcript.jsonl) · [Scope checker](verify.mjs) · [Lion receipt](../proofs/first-principles.lion.json) · [Evidence derivations](derivations.json) · [All probe logs](seen/)

The checker compares the pinned revision and tracked worktree, file inventory, log bytes, recorded quotes and selected metrics. It uses the saved records. The Lion program derives the 35, 28 and 35 pair counts from the 15 recorded cases, validates a specific separating pair and checks the expected evidence rows. For the recorded inventory there were zero missing, unexpected, stale or conflicting entries. Deliberate omission, a different exit result, a stale revision, a conflicting digest and an unexpected ID all produced a gap. The one observed CLI failure is expected in the receipt as a finding. No failed product case was credited as a passing behavior. The proof checks these finite records and their internal consistency. It does not establish universal correctness, the trustworthiness of an external source or the success of any proposed change.

The accompanying archive uses paths relative to the repository root. It includes the analysis, evidence, scripts and proof. To replay in a separate checkout use the pinned revision with its Git history, install locked dependencies and build first. The optional link breakdown reads a local projection produced by running `map.mjs` before `links.mjs`. The archive omits that generated copy of project data and the Studio page.
