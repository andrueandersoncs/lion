# A reference Lisp for finite questions

[Run the examples](report.md#replay) · [Interpreter](language.mjs) · [Library](library.json) · [Policy theorem](../../proofs/finite/Fold.lean)

A question is an ordinary predicate. Supply all relevant alternatives, keep their identities until a projection is justified, and compute the answers. Given two possible grant sources, this expression asks for sources that explain every supplied world.

```json
["$where",["list","A","B"],["fn",["s"],
  ["$all","$worlds",["fn",["w"],["=","$s","$w.source"]]]]]
```

On [these inputs](grant.input.json) the result is `[]`. Every world has a source. There is no single source that explains both. Universal quantification over an empty list is true. A request for knowledge needs a separate consistency check. The [complete program](programs/grant.json) performs that check and also asks what an observation could make possible.

## Expressions

Source and inputs are in-memory JSON. The CLI takes a program path, an optional input object path and optionally a nonnegative expression allowance. It returns a completion status and the number of expression visits, plus a value only on completion. Use the `evaluate` entry point for arbitrary expressions. The `run` helper executes a named example without a work allowance.

| Form | Contract |
|---|---|
| Scalar | Null, Boolean, safe integer or string. Strings beginning with a dollar sign denote references. Double the first dollar to write such a literal. |
| `"$x"` | Lexical lookup. Names match `[A-Za-z][A-Za-z0-9_]*`. Inputs bind names. Library and local bindings can shadow them. |
| `{"k":e}` | Evaluate field values. Keys are literal. A record is independent of insertion order. |
| `["fn",["x",…],body]` | Capture the defining environment. Require distinct formal names and exact arity on application. Closures can appear in intermediate structures only. |
| `[f,x,…]` | Evaluate the operator and arguments by value, left to right. Primitive names are bare in operator position. A computed operator must yield a function. |
| `["if",b,x,y]` | Require a Boolean. Evaluate only the corresponding arm. Ordinary library calls, including `$and` and `$or`, evaluate all arguments. |
| `["let",["x",a],["y",b],body]` | Expand sequential bindings to nested applications of unary functions. Later bindings see earlier ones. |
| `"$x.key"` | Expand to `["get","$x","key"]`. Use computed access for keys outside the name grammar. |

Applications have nine primitive operation contracts.

| Head | Meaning |
|---|---|
| `=` | Structural data equality. Lists compare in order with multiplicity. Compare records by key and value. Zero and negative zero coincide. Comparing functions, even in a record, is an error. |
| `<` | Compare two integers or two strings in UTF-16 code unit order. |
| `+` | Add two safe integers. Both inputs and result must be within ±(2⁵³−1). |
| `list` | Construct a list from zero or more values. An unheaded JSON array in expression position is invalid. |
| `concat` | Append two lists, preserving every occurrence. |
| `get` | Own field by string key or present zero-based integer position. Absence is an error. |
| `keys` | Produce record keys in the same string order used by `<`. |
| `range` | Given natural n, enumerate 0 through n−1. The implementation materializes the array. |
| `fold` | `["fold",xs,z,f]` threads an accumulator left to right. Start at z and call f with the current accumulator and item for each position. |

The counted core is the first six expression clauses and nine operations. The two expansions save 315 task nodes. Input parsing, expansion, canonicalization, the interpreter stack, host resource limits and work accounting are separate implementation obligations. A syntax or type error is a diagnostic. An exhausted expression allowance is `open`. Neither is a blocked outcome or a negative answer. Work counts calls of the expression evaluator after expansion, including loading all helpers. This does not bound allocation, sorting, expansion or the native call stack. A host failure earns no evidence. For example `range` at 2³² exceeds the array length bound. The evaluator is untyped and admits self-application. Only total functions and finite traversals qualify for the laws. Even short expressions can require excessive resources. Use trusted inputs.

## Deriving questions and programs

* A list of rows represents a finite relation with explicit occurrences. The library's `bind` folds concatenation over a function returning lists. Map uses singletons. A filter emits one or zero rows. Nest two bindings and filter compatible fields for a join. Project only after sharing the witness variable. Count with an incrementing fold, sum with a user projection, sort by stable insertion. A set is the result of explicitly ignoring duplicate occurrences. The order of first occurrence remains observable in the list representation.
* Existential and universal questions fold Boolean tests, starting at false and true respectively. The functions supplied to `all`, `any` and `observe` must return Booleans. This is a semantic premise, with no type checker. In particular an ill-typed last predicate can escape as a non-Boolean. Test consistency of the entire family separately. Tracking the same completion through a computation preserves correlation, including uncertainty about how many rows exist.
* A hypothetical edit constructs a different value. Apply the same predicate to both values. A sufficient observation must never agree at a pair where the target differs. Evidence consists of the claim, basis and sufficient witnesses, plus a sound check. Proof identity and permission can be observed separately. A table of possible actions supplies no authority to execute them.
* A labeled graph supplies a list of moves per state. `walk` folds breadth-first rounds, retaining a path to each distinct state. At exit, all pending states must already be visited to establish closure. If there are N possible states, N rounds from the initial frontier suffice. A shortest path is simple and has at most N−1 edges. For positive impact, each reachable destination has an incoming edge, so the edge count bounds the number of reached states. A pair comparison uses at most N² states. For the counter example in consensus, c and pending range from 0 to depth+1. The candidate uses (depth+2)² rounds. Check the directed step obligation on every reachable edge, including stutters.
* Deterministic bisimulation compares both readings and enabled labels at every reachable pair, synchronizing equal labels. A mismatch supplies a distinguishing path. If none exists and all pairs are covered, induction on path length gives equal observations for every finite path. Arbitrary nondeterministic matching would require different evidence.

### Interaction

Let T(c,w) enumerate all possible (reply, successor) pairs. Let H be the ordered history of public replies. A stage maps H to an early answer or a command. A final function returns an answer from H. All are chosen once for a given public input. A stage receives no world. The initial family of worlds is supplied to the interpreter. No real command is sent.

```text
return a at w       ↦ [success(w,a)]
call c at w         ↦ [blocked]                              if T(c,w) is empty
                     ↦ concatenate(rest(H ++ [r],v) for (r,v) in T(c,w)) otherwise
pass(blocked)       = false
pass(success(v,a))  = Q(v,a)
```

In [the library](library.json), reverse the stages and fold left, extending the remaining computation one stage at a time. Start from the terminal answer function. For each allowed start, possibility means some leaf passes and guarantee means every leaf passes. The explicit nonempty guard on `observe` rejects an externally supplied empty list as a guarantee. The tree interpreter never produces such a list per start. The grant claim uses a disjunction of possibilities and conjunction of guarantees over a **nonempty** family. The immutable original source enters the postcondition. Saving the public report is what lets the policy return it.

For f followed by g, replace each success (v,a) with the results of g(a) at v and carry each blockage forward. The continuation can receive a and earlier public data. It cannot select g by inspecting v. For either mode the precondition for the sequence is the pullback by f of the precondition for g. The [earlier composition laws](../behaviour/composition.md) justify this cut. They require the same interface and an actual proof of the implication at entry. The present language computes the finite obligations. It does not synthesize a proof of arbitrary totality or an optimal plan.

**Who supplies the program matters.** A trusted author can build one plan before iterating over starts, as in the grant example. A malicious expression can instead construct a closure inside the loop capturing the current hidden bit. The [counterexample](cut.mjs) shows that this different quantifier order succeeds without a read. An arbitrary expression returning true is never treated as an independently verified policy.

[Public tables](public.json) give a second, enforceable finite boundary. Supply only JSON data to that fixed program. Each stage has rows `{history,value}`. A value is `{done:true,answer:a}` or `{done:false,command:"clear"}`. The finish table gives the answer directly. Require exactly one row per reached history. The program routes any other count to an invalid index, which stops evaluation. Unreachable rows are immaterial. A string like `"$start"` in the table remains data. This enforces uniformity for the given table, with a trusted evaluator, fixed interface and complete starts. It cannot establish that a real sensor reports honestly. The number of histories can grow exponentially. [The driver](public.mjs) tests every binary terminal function and all 16 compositions with a pure continuation.

## Domains of the six programs

The [viewer](explorer.html) shows the actual sources and data. Inputs outside these domains carry no claim of equivalence. The comparison adapters supply the same cases to each implementation.

| Program | Data and assumptions |
|---|---|
| [Grant](programs/grant.json) | `worlds` contains records with `source` A or B, Boolean `allow`, and ordered `reports` drawn from A and B. Each world has one active source. A correct authorized revocation clears it. Wrong or unauthorized operations block. `each` asks if each world has some named support, independent of permission. For no worlds the pair of observations is false and the input family is inconsistent. |
| [Bisimulation](programs/bisim.json) | Finite, closed `slots` indexed by state then label, one successor per label, a reading in `labels` for every state, distinct queried `roots` and the distinguished pair n0,n1. |
| [Engineering](programs/engineering.json) | `before` and `extra` are lists of dependency records with string endpoints. Only positive paths from pr_418 count. |
| [Shipments](programs/ontology.json) | Two valid snapshots with unique keys, valid references, bounded integer quantities, region filter and distinct supplier names. Budget is counted once per visible supplier with shipments. |
| [Consensus](programs/consensus.json) | A nonnegative depth, Boolean fault flag, fixed zero initial state and a queued state with one pending entry. Certificate replay accepts only the external depth and fault configuration and reconstructs the initial state. |
| [Museum](programs/museum.json) | 0–4 objects, distinct allowed pairs in arbitrary order, coordinates from 0 through n−1. The [adapter](museum.mjs) maps the supplied pairs to records with fields i and j. Unlisted matches are forbidden. The empty assignment counts once. |
