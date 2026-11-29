# What Can Lion Adopt from the Lean 4 Theorem Prover?

**Run:** `lean-prover` (steps `67-ln-frame` to `69-ln-sources`)  
**Lion version probed:** `@lionlang/core` 0.21.0 / `@lionlang/cli` 0.20.0 at commit `81d6542`  
**Primary sources:** 6 chapters of *The Lean Language Reference* (`lean-grind`, `lean-grind-cc`, `lean-simp`, `lean-termination`, `lean-typeclasses`, `lean-tactics-overview`) + 7 executable Lion probes (`research/probes/ln-*.json`, saved in `research/sources/lion-probes-ln-2026-11-28.txt`).

## Executive Answer

Earlier research (`exact-numbers` and `self-improvement`) already brought Lean 4's exact integers/rationals, `omega`-style linear arithmetic with remainder-by-literal, `ring` polynomial normalization, nonlinear arithmetic, and structural/snoc-fold induction into Lion 0.21.0 (reaching **57/57** on the public capability corpus). This run weighs the **next frontier** of six Lean 4 mechanisms Lion does not yet have:

| Rank (in run) | Candidate | Gains | Verdict | Primary Caveat |
|---|---|---|---|---|
| 1 | **`grind-congruence`** — Congruence closure, E-matching, and cooperating equality whiteboard | 3 | Worth adopting | Combinatorial SAT blowup in congruence-closure search |
| 2 (tie) | **`typeclass-law-bundles`** — Law-carrying algebraic bundles (ACI user merges & CALM) | 2 | Worth adopting | None recorded (highest near-term leverage!) |
| 2 (tie) | **`bv-sat-certificates`** — CDCL SAT solving with verified LRAT proof certificates | 2 | Worth adopting | External/CDCL solver complexity (kernel stays tiny) |
| 2 (tie) | **`simp-rewriting`** — Extensible conditional term rewriting (`@[simp]`) | 2 | Worth adopting | Non-terminating / looping directional rewrite rules |
| 2 (tie) | **`termination-measures`** — Well-founded & lexicographic termination (`termination_by`) | 2 | Worth adopting | Slower kernel reduction of well-founded proof terms |
| 2 (tie) | **`proof-tactics-holes`** — Compositional lemma chaining & kernel-checked subgoals | 2 | Worth adopting | — |

## What the Lion Probes Proved at `81d6542`

1. **No uninterpreted functions or congruence closure (`ln-congruence.json`)**: Asking Lion to prove `x = y => f(x) = f(y)` fails with `Unsafe goal ... ?f must first be bound`. Adding a bidirectional congruence-closure + E-matching whiteboard (`grind-congruence`) lets Lion combine opaque/abstract functions, constructors, user lemmas, and its existing linear/ring solvers.
2. **No equational term rewriting for list/record laws (`ln-simp-laws.json`)**: Proving `rev(rev(xs)) = xs` over arbitrary integer lists fails (`The solver cannot reason about array/concat over a list whose length the solver does not know`). An extensible `@[simp]`-style conditional rewriter (`simp-rewriting`) plus congruence closure unlocks general algebraic library proofs without hardcoding every function in `symbolic.ts`.
3. **Boolean SAT proofs emit 0 certificate steps (`ln-boolean-sat.json`)**: Surprisingly, Lion *does* prove a 6-variable Boolean CNF formula unsatisfiable (`proved: true`, `proof/valid?: true`), **but** emits `"because count": 0` — trusting brute-force finite enumeration rather than emitting a compact, independently checkable resolution/LRAT certificate (`bv-sat-certificates`).
4. **Non-structural recursion lacks explicit decreasing measures (`ln-termination.json`)**: Proving `gcd(a, b) > 0` fails (`The solver cannot reason about number/remainder by an unknown`) without explicit `termination_by` / lexicographic well-founded measures (`termination-measures`).
5. **Proved lemmas cannot be passed as premises (`ln-lemma-chain.json`)**: `proof/prove` returns a valid kernel-checked certificate (`proof/valid?: true`), but Lion has no compositional `have` / lemma-chaining mechanism to pass a proved lemma into a subsequent proof (`proof-tactics-holes`).
6. **Biggest near-term surprise — Lion ALREADY proves ACI laws for user merge lambdas (`ln-custom-merge-aci.json` & `ln-custom-merge-relation.json`)**: Lion proved commutativity (`true`), associativity (`true`), and idempotence (`true`) for a user-defined `join-pair` lambda with zero new solver code, yet `relation { merge: { v: "join-pair" } }` rejected it (`a merge combines values with an aggregate, such as "aggregate/sum" or "aggregate/min"`). Adding **law-carrying merge bundles** (`typeclass-law-bundles`) immediately unlocks user-defined CALM-confluent CRDT/lattice relations certified by Lion's own solver.

## Assumptions Tested

- **Overturned (`ln-congruence-exists`, witness `ln-p1`)**: Lion does not yet support uninterpreted functions or congruence closure.
- **Overturned (`ln-sat-emits-certificate`, witness `ln-p4`)**: Lion's Boolean SAT refutation emits `0` certificate steps (`because: []`).
- **Overturned (`ln-custom-merge-accepted`, witness `ln-p8`)**: `relation { merge }` currently rejects user-defined merge lambdas even when proved ACI.
- **Confirmed (`ln-aci-provable`)**: Lion's solver already proves commutativity, associativity, and idempotence of user merge lambdas.

## Recommended Build Sequence for Lion

1. **Lawful User-Defined Merge Bundles (`typeclass-law-bundles`)** — smallest implementation cost, immediate payoff for `annotate` (semiring/lattice relations) and `calm` (user-defined CRDTs).
2. **Congruence Closure + E-Matching Whiteboard (`grind-congruence`) + Compositional Lemma Chaining (`proof-tactics-holes`)** — unifies uninterpreted functions, constructors, proved lemmas, and existing arithmetic/ring solvers into one cooperating engine.
3. **Verified CDCL/LRAT SAT Kernel (`bv-sat-certificates`) + Conditional Rewriting (`simp-rewriting`) + Well-Founded Measures (`termination-measures`)** — scales combinatorial Boolean proofs with non-empty LRAT certificates and generalizes algebraic/non-structural induction.
