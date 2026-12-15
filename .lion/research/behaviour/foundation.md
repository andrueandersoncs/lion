# What Lion can safely forget

**A question is an ordinary computation. The design choice is what a caller can ask next.** Two states can share one representation if every permitted interaction gives the same visible replies. This gives us a test for removing distinctions. It does not require a universal representation of states or proofs.

## The example that changed the proposal

Give both programs the facts `a`, `b` and `c`. Each column lists rules for the same fact `q`, in order. All facts have the same argument `u`, omitted here.

| | Program 39 | Program 47 |
|---|---|---|
| First rule | q ← b, c | q ← b, c |
| Second rule | q ← a, b | q ← a |
| Third rule | q ← a | q ← a, b |
| Successful derivations now | a, ab, bc | a, ab, bc |
| Proof Lion chose now | bc | bc |
| Remove c | removed | removed |
| Successful derivations afterwards | a, ab | a, ab |
| Proof Lion chose afterwards | **ab** | **a** |

Two orders with the same facts, the same supports and the same selected proof can select different proofs after the same removal.

Even storing **all successful monomials plus the current winner** loses a distinction. If `why` promises today's selection behaviour after edits, retain enough information to compute the next winner. Keeping the program and recomputing is one implementation. A smaller state that predicts the same replies also works. When the program is fixed, order can live in the program shared by all worlds. The example ranges over programs, so a cache shared across them needs to account for this difference.

## What earlier work predicts

The six `research_basis` records for `BASIS.1` precede its hypothesis and forecasts in the [project database](../../../factory/project.json). The [previous review](prior-art.md) was retrospective. This comparison started from those results.

| Source and scope | Prediction for the example | What it leaves open |
|---|---|---|
| [Green and Tannen, conditional tables, p. 4](https://www.cis.upenn.edu/~val/LogicProbEPFL2011files/GreenTannen06.pdf#page=4) | An assignment is shared. Pair answers at the same input. | How many combinations do independent projections invent? |
| [Green, Karvounarakis and Tannen, §§2–4](https://www.cs.ucdavis.edu/~green/papers/pods07.pdf) | Positive alternatives add commutatively. Reordering the three rules leaves their polynomial unchanged. | Can it recover Lion's choice of one tree? |
| [Dannert et al., Proposition 7 and Definition 8](https://publications.rwth-aachen.de/record/810325/files/810325.pdf#page=9) | Absorption identifies a + ab with a. Moving a change of interpretation through their fixed points requires a fully continuous, top-preserving semiring homomorphism between fully chain-complete semirings. | Does dropping ab preserve what Lion displays? The finite example needs no recursive theorem. |
| [Nash, Segoufin and Vianu, §2](https://lsv.ens-paris-saclay.fr/Publis/PAPERS/PDF/NSV-tods10.pdf#page=6) | If one view determines another on a domain, no pair can agree on the first and disagree on the second. | Which views suffice on this domain? A rewrite in Lion requires a separate construction. |
| [Bonchi et al., §5](https://www.cs.mcgill.ca/~prakash/Pubs/BrzMin.pdf#page=9) | A deterministic machine with silent edits is compared by its outputs after every input word. | Do independently computed partitions compose under these edits? |
| [Rutten, The Method of Coalgebra, ch. 13](https://www.cs.cornell.edu/courses/cs4810/2022sp/Handouts/Rutten.pdf#page=190) | A transition can emit a reply. Reporting whether a removal changed its input exposes each initial fact bit. | Does knowing every bit also recover which proof wins? |

## One interface and one law

Take a state S that includes any relevant program, environment and history. Fix the permitted requests A and an observable reply type O with a specified equality. For the deterministic fragment use one function.

```text
step : S × A → O × S
step(s, read q)   = (q(s), s)
step(s, remove x) = (receipt(s, x), remove(s, x))
```

A silent edit returns the same acknowledgement everywhere. A visible refusal, failure or enabled-action list must be represented when the interface exposes it. A world is a possible input to this computation. Pairing reads uses the same input. Sequencing actions threads the successor, without copying an effect to obtain two projections.

Write P(s)(w,a) for the reply to request a after finite prefix w. The empty prefix includes the present. Comparing every such reply also covers deterministic clients that choose the next request from earlier replies, by induction on the common transcript. This assumes identical available requests or an explicit way to observe availability.

**Preserve exactly the distinctions that an allowed continuation can expose.** The relation E(P) is the kernel pair of P, meaning all (s,t) with P(s) = P(t). In sets the transition is a coalgebra for X ↦ (O × X)ᴬ. Taking the image of P gives states with well-defined transitions by prefixing a request. This is the part of category theory doing work here.

The [Lean file](../../proofs/basis/Observation.lean) checks four consequences.

1. `factors` proves E(q) ⊆ E(r) exactly when r factors through the image of q. This includes the empty domain. The reverse construction uses classical choice.
2. `joint` proves E(P of paired replies) = E(P₁) ∩ E(P₂) with a shared transition. The reachable pairs form the image of the pairing. The Cartesian product can contain impossible combinations.
3. `canonical` proves equal profiles give equal replies and equal successor profiles for the same request.
4. `least` proves every key with well-defined replies and key updates determines the profile, by induction on the prefix. The profile is therefore the coarsest sufficient state for this interface. Restrict to reachable states for a fixed initial state. This says nothing about the cheapest representation in bytes or time.

A key for **one answer** need only determine that answer. To **update the key itself** from a request, equality of keys must also imply equality of successor keys. For example, a key that always returns today's truth can answer the read, yet cannot update it under removal when one world has just a and another has a, b and c. Removing a separates them.

## Changes to the proposed primitives

| Earlier candidate | Where it belongs now | What the derivation assumes |
|---|---|---|
| Finite sets, possible states, choice | Build alternatives from traversable data, case analysis, functions and structural recursion. Share a binding for one choice. | Supply a domain or generator. Preserve positions, duplicates and correlations until the observation permits erasing them. |
| Universal equality | Supply equality on visible replies. Derive state equivalence from allowed tests. | Comparing arbitrary functions or unbounded traces need not terminate. No global equivalence oracle. |
| Read, edit, follow | Model each request by a reply and successor. A pure read returns the same state. Derive follow by iterating. | Real actions still require capability and a host. A preview runs on a hypothetical state. |
| Compare, classes, determines | Seek a distinguishing reply, group by indistinguishability, or seek a pair violating kernel inclusion. | Exact finite exploration or proof. On an unfinished search return unknown. |
| Rule, query, find | Iterate positive consequence to closure over a finite ground domain, then filter and project bindings. | Monotone growth on a finite carrier justifies termination. Negation and unbounded recursion need their own conditions. |
| Why, validity, selected proof | Carry the evidence the consumer needs. Project truth, supports or a chosen derivation, and check a certificate against its claim and context. | Evidence erased on the way to a Boolean cannot be reconstructed in general. An ordered choice policy can be part of the program. |
| Refines, plan | Search reachable transitions for a violation, or paths for a goal. | Direction, legality, cost, completeness and authority are extra inputs. Equality alone supplies none of them. |

The [earlier collection design](../../possible-states/design.md), [kernel audit](../../kernel-audit/report.md) and [language prototype](../../observations/language.md) distinguish computation from surface conveniences. I would keep finite tagged data, functions, case analysis and structural recursion for the total fragment. The transition above is an ordinary function over these values. It adds a contract for interaction, zero new evaluator forms. General computation still needs a way to express partiality. A bounded interpreter can expose an unfinished state. No absolute minimum or full abstraction for Lion follows.

For a finite graph, start with pairs separated by an immediate reply. Add a pair when the same request leads to an already separated pair. At most one addition per pair is possible. The complement at closure is equivalence. Parent pointers give a distinguishing interaction. This reuses the same finite closure construction as positive rules. The general mathematical definition never requires materializing every world or every input sequence.

## BASIS.1 results

Before measuring, we forecast 48 states, 1,128 unordered pairs, 4 future truth classes, 5 future polynomial classes, 8 truth classes with receipts, a loss of selection both with and without receipts, impossible joint answers, and zero native, combination or transition disagreements. **All 11 forecasts matched.** The remaining counts are observations.

| Visible result | Read today | Any silent removals | Removals with change receipts |
|---|---:|---:|---:|
| Truth | 2 | 4 | 8 |
| Minimal successful supports | 4 | 4 | 8 |
| Successful monomials | 5 | 5 | 8 |
| Selected positive proof, or absence | 4 | 8 | 12 |
| Monomials and selected proof | 8 | 9 | 12 |

The entries count different behaviours among all 48 starting states. Equal counts need not give the same partition. With silent removals the two individual observations of monomials and selection allow 5 × 8 = 40 combinations if chosen independently. Only **9** occur. Intersecting the two relations retains exactly the realizable pairs. There were 22 pairs with equal future monomials and different future selections. All 22 differed only in rule order. With a fixed order there were zero such pairs.

The [experiment](../../proofs/basis/run.mjs) uses all six rule permutations and eight subsets of three facts. Lion answered each fresh query and validated 30 positive and 18 negative certificates. Only positive trees enter the selection view. The polynomial, minimal supports, removal transitions and change receipts are modeled. The test compares stable partition refinement with every removal mask. Repetition is covered because removing a fact twice leaves it absent and the second receipt is always false. All 15 nonempty views and three modes were checked across all pairs. The immediate comparison uses direct equality in both calculations. The 2 future modes use independent algorithms.

**Limits.** These computations do not model in-place mutation history, nondeterministic scheduling, negative explanations, divergence or every context available to a Lion program. The [proof consumer under assuming](contexts.md) and the [snapshot replay failure](influence.md#a-replay-bug-uncovered-by-the-test) already show why these boundaries matter. This result alone cannot authorize reordering rules in today's Lion.

## Replay and decision

Run `bun .lion/proofs/basis/replay.mjs` from the repository root with Bun 1.4.3 and Lean 4.21.0. The [transcript](../../proofs/basis/transcript.jsonl) binds the [result rows](../../proofs/basis/result.json), plan, core tree, implementation and [Lean output](../../proofs/basis/law.txt). The [Lion proof](../../proofs/basis.lion.json) certifies a separating pair given the measurements. Replay checks the measurements again, tests a broken theorem and rejects a missing observation, a changed winner, a wrong claim and a stale revision.

**Recommendation for the language experiment.** Keep the user-facing conveniences. Implement their common comparisons over explicit observations and test one proposed simplification at a time. A universal store of complete histories can preserve irrelevant distinctions. Keeping only truth loses explanations. Keeping every unordered derivation still loses priority. A consumer-specific quotient gives a precise correctness target, with the cost of stating the interface and proving the reduction safe. Compare against the original evaluator and require zero distinguishing interactions within the declared domain. Preserve a concrete witness on failure. Reopen the design if a promised operation cannot be modeled with the supplied state, replies and authority. No production semantics changed.
