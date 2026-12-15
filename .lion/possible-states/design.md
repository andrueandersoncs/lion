# Lion as questions over possible states

Design sketch at `081721ec4`. The notation below describes meaning. The [executable demo](demo.lion.json) uses today's Lion. No syntax or implementation change is proposed for immediate adoption.

## 1. A semantic core small enough to execute by hand

Assume immutable finite data, exact scalar operations, Boolean case selection, structural equality on data and lexically scoped pure functions. For reasoning, require totality on the declared domain or make failure explicit. Do not compare arbitrary closures for equality. Bindings connect repeated references to the same choice.

Add finite sets with four operations.

| Operation | Meaning |
|---|---|
| empty | No members |
| insert(x, S) | Add x, keeping equal members once |
| fold(S, z, f) | Start with z, process every distinct member once. Results must be independent of enumeration order. |
| equality | Reuse structural data equality, extended to sets by membership |

Equality is inherited from the value layer. Thus the collection interface adds three operations. A surface language can use a commutative reduction or require evidence of order independence. Restricting a public interface to safe reductions avoids making arbitrary fold order part of the promise. Sequences and duplicate occurrences have ordinary positions or IDs. An explicit order may be a value.

This is a practical basis for the finite fragment. Lists and structural recursion could implement sets too. Exposing set semantics makes order independence visible and permits joins, indexes and symbolic plans. A scalar Lisp unrestricted enough to implement an interpreter can encode every one of these operations. Counting that encoding as the language design would hide the important obligations.

## 2. Derivations

In the following notation a fold step receives the accumulated result first.

    singleton(x)      = insert(x, empty)
    union(A,B)        = fold(A, B, (acc,x) → insert(x,acc))
    bind(A,f)         = fold(A, empty, (acc,x) → union(acc,f(x)))
    where(A,p)        = bind(A, x → if p(x) then singleton(x) else empty)
    project(A,f)      = bind(A, x → singleton(f(x)))
    exists(A,p)       = fold(A, false, (acc,x) → acc or p(x))
    every(A,p)        = not exists(A, x → not p(x))
    count(A)          = fold(A, 0, (acc,x) → acc + 1)
    join(A,B,p)       = bind(A, a → project(where(B, b → p(a,b)), b → (a,b)))

Tuples over named columns make relations. A variable binding is a row of an environment. Join compatible bindings for conjunction. Union alternatives with matching columns. Project private variables away for existential quantification. A schema is a membership predicate. A constraint restricts the admissible assignments. A key constraint forbids two different rows with the same key. A replacement policy is an extra choice about transitions. It does not follow from uniqueness alone.

For positive recursive rules, let U contain every candidate ground tuple and let F produce the next approximation monotonically on subsets of U. Begin with the empty set. The ascending chain can grow strictly at most |U| times. Thus

    least(F,U) = fold(U, empty, (known,unused) → F(known))

The step ignores which member was visited, so the result is order independent. The [closure example](reach.lion.json) seeds the start node and uses one round per node. A production implementation can stop at convergence and propagate only new tuples. Apply negation only to settled lower strata in this fragment. Unbounded value invention, arbitrary recursive negation and infinite traces need more semantics.

## 3. What a question means

A world is an assignment of data to all inputs needed by the question. Keep observed host results as inputs. Let W be the states consistent with current evidence. For a pure question q, retain the correspondence

    answers(W,q) = { (w,q(w)) | w ∈ W }

The tags can be implicit in shared structures or symbolic constraints. Never combine values drawn from unrelated assignments as if they came from one assignment. If x is one Boolean hole, x equals x in every completion. Independent sets of possible values for the two uses lose this fact. Correlation is also what separates “someone grants access in every world” from “one specific person grants access in every world”.

A new observation q = v filters W to matching worlds. An intervention maps each world to its permitted successors. If a change can fail, model failure as an outcome or require applicability in every relevant world. Dropping inconvenient worlds silently turns a risky action into a guarantee. Unchanged fields need an explicit preservation rule. History is a relation over identified events and states. State equality cannot reconstruct missing events.

A question partitions W by equal answers. Question q determines another question r exactly when there is no pair of worlds that agree on q and disagree on r. This single test gives a criterion for cache keys, projections, adequate diagnostics and information loss. It also gives a counterexample to show the user.

For a decision, full knowledge of r may be unnecessary. Let Good(w) contain the actions meeting the goal, cost and safety constraints at w. Observing q is sufficient to choose an action exactly when, for every answer q can return, the intersection of Good(w) over its matching states is nonempty. That gives a policy mapping each observation to a safe choice. With three states whose acceptable choices are {A,B}, {B,C}, {A,C}, every pair shares a choice yet the whole group shares none. A pairwise test alone cannot certify decision sufficiency.

## 4. What stays explicit

- **Coverage.** A witness establishes possibility. A counterexample defeats necessity. Establishing absence needs complete coverage or a sound proof. Distinguish an empty admissible family, a false proposition, divergent answers, and an unfinished search.
- **Evidence.** A value can be supported by different derivations. Preserve rule identity and input references or recover a canonical reason against the pinned state. A proof certifies a specified inference with a trusted checker. The original execution trace needs separate recording.
- **Authority.** A verified plan is data. A host may commit it against an authorized, still-current basis and record the outcome. The pure language cannot make a host observation or grant itself permission.
- **Beyond finite data.** An intensional domain can denote its members by a predicate. General quantification over that domain calls for a witness generator, exhaustive enumeration when possible, or inference rules and independently checked certificates. A finite fold never establishes an unbounded claim without a separate argument.

## 5. Checks and decisions

The [grant program](questions.lion.json) uses lists to represent sets with distinct members. The finite reference model has two potential grant sources and four edits, each a subset of those sources. Cost is the number of sources targeted, even when a target is absent. Revoking an absent grant is permitted and has no effect. Individual edits preserve unrelated facts. Source observation is exact, free and made before the edit. If those assumptions change, the minimum can change too.

The [runner](check.mjs) checked all 16 possible families of source sets in two orders against a bit-mask calculation. It also checked all 512 directed graphs on three named nodes, self-loops included, from three starts in two edge orders against independent matrix closure. All 3,072 closure comparisons agreed. These checks establish finite examples of expressibility. They give no speed bound for large inputs or universal minimality proof. The first exploratory session tried to reuse a local definition across evaluations. The runner now supplies its pure function directly in each expression.

Run from a built checkout with `bun run packages/cli/src/bin.ts --read-only .lion/possible-states/demo.lion.json` or rerun the checks with `bun .lion/possible-states/verify.mjs`. [Results](seen/cases.txt) · [Transcript](transcript.jsonl) · [Finite evidence proof](../proofs/possible-states.lion.json).

Design priorities are simplicity and equivalent behavior under composition, following U.1c–d and methodology 4.5–4.10 and 5.4 in [the project database](../../factory/project.json). DEC-DATALOG-HOLES-001 and DEC-AUDIT-CORE-003 motivated the uncertainty and authority controls. The opportunity to reconsider those decisions is distinct from authorization to change them.
