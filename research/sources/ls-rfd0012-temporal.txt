# RFD0012 - Branching paths and bounds in changes of state

- Feature Name: `branching-properties`
- Status: Draft
- Start Date: 2026-12-04

## Summary

A spec can ask **what is still possible** at a reachable state, not just what happens on
each behavior. For instance, `always(possibly(State::healthy))` means recovery remains
possible, not that every run recovers. `within(3) { inevitably(State::healthy) }`
requires recovery on every progressing path after at most three changes of state. These
are checks on the full finite graph, in the engine used by both native backends, not
translations to the linear-time checker in [RFD0006](RFD0006-liveness.md).

## Motivation and guide

Consider [a pending transaction](../../specs/recovery_choices.spock). Its two exits are
settling and rolling back. A model that leaves out rollback still has a perfectly good
run to settlement. Conversely, it need not have a run that takes **both** exits to
satisfy this requirement:

```rust
fn both_exits() -> Temporal {
    always(State::pending ==> (possibly(State::settled) && possibly(State::cancelled)))
}
```

Each `possibly` can choose a different continuation of the same pending state. Run
`spock test specs/recovery_choices.spock` to check the model with both exits and the
models expected to fail.

## Reference

The contract is [`Branching.lean`](../../formal/TypedTLA/TypedTLA/Branching.lean)
(`Holds`, `SpecHolds`, `ProgressValid`) and
[`Bounded.lean`](../../formal/TypedTLA/TypedTLA/Bounded.lean)
(`possiblyWithin_iff_bfs`, `inevitablyWithin_iff_dp`, `leadsToWithin_iff_dp`).
The proofs concern mathematical transition systems, **not the Rust implementation**.

A branching property holds when it holds at **every** initial state. At a state:

| Formula | Question |
|---|---|
| `possibly(P)` (EF) | Is a state satisfying P reachable, including this one? |
| `always_branch(P)` (AG) | Does P hold at every reachable state? |
| `inevitably(P)` (AF) | Must every progressing path reach P? |
| `potentially_always(P)` (EG) | Can some progressing path stay in P forever? |
| `possibly_next(P)` (EX) | Is there an actual successor **different from this state** satisfying P? |

A progressing path is valid and weakly fair to Next. It may stutter finitely many times
anywhere, and forever only where there is no state-changing successor. Thus a deadlock
outside P fails AF(P); a self-loop alone does not satisfy EX(P). `deadlock = true` remains
an independent safety check. Ordinary `eventually(P)` still quantifies over the original
linear behaviors with their original fairness. It is **not** a spelling of AF(P).

State predicates may be named functions or closures of one state returning Bool.
`!`, `&&`, `||`, and `==>` compose state formulas. `always` around a branching formula
means AG; an ordinary `always` with no branching context stays linear. Do not mix step
predicates, domain binders over branching formulas, or arbitrary LTL and CTL in the same
expression. Quantification *inside* a state predicate is fine.

### The clock

`within(k) { formula }` is a scope: EF, AG (including `always`) and AF operators inside
it use the nearest bound, including in a named formula expanded there. Write a literal
from 0 through 4294967295. A bound of zero examines only the current state run. In
`within(k) { leads_to(A, B) }` the deadline belongs to the **response**, not the trigger:
check unbounded AG(A ⇒ AF≤k B). Nesting a new `within` shadows the outer bound. Raw
tick counts, bounded linear `eventually`, bounded EG/EX and bounded past operators are
not part of this first source slice.

### Decision and evidence

The initial safety pass already finds the reachable states. Once it finishes, label its
exact, non-stuttering graph with the closed state predicates. As with RFD0006's temporal
atoms, a predicate must evaluate to a Boolean on the reachable states; put a guard for
a partial operation in the predicate (`|s: State| s.n == 0 || 10 / s.n > 0`). An
evaluation error or a search limit is **not** a negative or positive reachability result.

In reverse BFS, the EF rank is the minimum number of changes to reach a target. In AF
the targets have rank zero; a predecessor with at least one successor acquires a rank
only after **all** its non-stuttering successors have one, one more than their maximum.
Unranked states never enter the fixed point. A bound compares the rank to k; the checker
does not take four billion rounds for a two-state graph. AG and EG are the corresponding
duals. Nested operators compose their truth sets.

A violating AG can name a shortest path to a failing state. A failing AF can show a
deadlock, cycle or prefix that misses the deadline. No single run proves that a goal is
*unreachable*: a finite diagnostic is labelled as such (JSON `trace_kind:
"branching_prefix"`), not described as a lasso or as an exhaustive witness. A successful
EF currently reports the verdict, not a witness trace.

## Scope and alternatives

- With symmetry, views, model fairness, state or step constraints, do not silently check
  a different graph. These combinations and `possibly_fair` are not implemented in
  this slice. A finite logged trace cannot by itself answer this question either.
- The GPU falls back to the CPU for branching models; the SMT safety tools list the
  properties as unchecked. Neither backend approximates branching with an invariant.
- Raw universal reachability on TLA paths would make AF(P) equivalent to P at the initial
  state, since any state can stutter forever. Progress is the distinction that makes the
  property useful. Counting machine transitions would make bounded answers depend on
  arbitrary stutters.

## Asking about the past

[A shipping model](../../specs/shipping_history.spock) reaches `Ready` either with or without
sign-off. `always(State::shipped ==> once(State::signed))` requires a sign-off on **that
shipment's own history**. It does not suffice for some other path to have visited `Signed`.
`spock test specs/shipping_history.spock` checks both versions.

In the first history fragment a whole property is `always(H)`. H is built from closed state
predicates, Boolean connectives and the following operators
([`Past.lean`](../../formal/TypedTLA/TypedTLA/Past.lean), `SatisfiesAt`):

| H | At the initial state | After a step |
|---|---|---|
| `once(P)` | P | P now or once(P) previously |
| `historically(P)` | P | P now and historically(P) previously |
| `since(P, Q)` | Q | Q now or (P now and since(P, Q) previously) |
| `previously(P)` / `weak_previously(P)` | false / true | P at the previous index |
| `prev_distinct(P)` | false | P at the last index of the previous **distinct** state run; false if none |

The checker searches pairs of a full user state and its packed monitor bits. Unlike the
ordinary graph, the product must consider an *implicit stutter at every state*, even
where Next emits nothing: on a stutter the user state stays equal but `previously(P)` can
change. A failed check reports a shortest history of user states, including repeated
states if a stutter matters. `--max-distinct` separately bounds the base and product searches;
without an explicit limit this product stops at one million pairs. Reaching the limit is
an error, not proof. The state count in the report still counts user states.

The first slice does not mix past with arbitrary future/branching/bounded formulas or
lift it into `invariants = [...]`. Symmetry, view, constraints, fairness and trace checking
are not supported with these properties. GPU and SMT follow the same fallback/unchecked
policy as branching questions.

## When retries are random

In [a retransmitting sender](../../specs/retrying_delivery.spock), every attempt has a
positive chance of delivery and a positive chance of returning to the waiting state.
If retrying is the only choice and each attempt uses the same distribution, delivery
is almost sure. If the scheduler can instead **choose to park**, it can keep parking
forever: delivery is still possible but not guaranteed even to have positive probability.

```rust
random ack in {false, true} {
    if ack { State { status: Delivered } } else { self }
}
```

`any { ... }` offers its enabled arms to the scheduler. Within the chosen arm,
`random x in SET { STATE_EXPR }` gives each member of a finite set strictly positive
probability; an empty set disables the arm. A repeated or self outcome stays in the
same support. The checker neither samples nor attaches probabilities to ordinary
`any` choices. At a deadlock with no enabled choices, the state stays put. The
ordinary deadlock check is independent.

| Whole property (P is a closed state predicate) | Meaning at **each** initial state |
|---|---|
| `almost_surely(eventually(P))` | Every scheduler reaches P with probability one. |
| `positively_all(eventually(P))` | Every scheduler reaches P with positive probability. |
| `positively_exists(eventually(P))` | At least one scheduler reaches P with positive probability. |

In this first fragment `next` is one arm or a top-level `any` of arms, at least one
with a draw. Each arm has optional pure lets and guards, then one state or one draw
returning a pure state. Use a pure conditional *inside* the outcome to compute a state;
post-draw guards, action calls, nested choices and draws in `init` are not supported.
Ordinary state and step safety still run first. We do not combine model fairness,
views, symmetry, constraints or unrelated temporal properties with a random model.
Packed GPU checks fall back to CPU; SMT and trace checking explicitly refuse these models.

The contract is [`Probability.lean`](../../formal/TypedTLA/TypedTLA/Probability.lean):
`positivelyExists_iff_supportReach` and `almostSurely_iff_no_trap_before_target`.
After a complete safety search, replay the compiled action once per state. Each arm
has a single emission site, so independent arms stay separate, including explicit
self outcomes. Do **not** reuse the union of unlabeled graph edges or add a scheduler
choice to stutter. A finite attractor identifies the states from which every choice
has a positive route to P. Its complement is a trap. Almost-sure reachability fails
if some path can enter that trap before it hits P. No floating-point calculation is
needed. Replay stops with an error past 2²⁴ outcome incidences on native or 2²⁰ in
wasm. A failed property identifies a losing initial state (JSON
`trace_kind: "probability_initial"`), **not** a single run of nonzero probability
or an extracted adversarial strategy. Numerical probabilities and scheduler witnesses
are not produced by this fragment.

## Fixed-width work

Fixed-width types are specified in [RFD0001](RFD0001-spock-language.md#types),
separately from these temporal questions. [The packet sequence
model](../../specs/packet_sequence.spock) exercises checked and wrapping arithmetic
in source; [`BitVec.lean`](../../formal/TypedTLA/TypedTLA/BitVec.lean) gives its
numeric contract.
