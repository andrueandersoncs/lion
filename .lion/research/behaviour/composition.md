# How can one program answer another question?

A program may ask for a fact, change a state and choose its next command using the reply. The command can depend on everything the program has learned. It cannot take a hidden fact as an extra argument. This distinction is part of the arrow type in [Core.lean](../../proofs/unified/Core.lean).

## The experiment

There are two initial states, 0 and 1. A second command names a bit. It completes only if the bit matches the **successor** state. Compare three ways a first command can behave.

* **Reveal** reports the starting bit and leaves it in place.
* **Noise** leaves the bit in place but may report either value.
* **Branch** reports the original bit. It can leave that bit, flip it, or enter a third state where both commands are blocked.

| What counts as a solution from both starting states | Reveal | Noise | Branch |
|---|---|---|---|
| A fixed second command must work | No | No | No |
| A command chosen from the visible report must work | Yes | No | No |
| A command chosen using the hidden successor must work | Yes | Yes | No |
| A command chosen from the report can work along some path from each start | Yes | Yes | Yes |

The second row specifies a guarantee for an observer with the stated information. The last row is useful for possibility. The third assumes an extra capability. The first prevents adaptation. Each test alone leaves at least two interpretations tied. Together they identify all four. The [Lion proof](../../proofs/unified.lion.json) derives the distinction. Removing the misleading reports repairs the second row for Noise. Removing the only transition from one start defeats the guarantee even for Reveal.

## Where the category comes from

Fix a world type W, commands c, a public reply type for each command and a relation T(c,w,r,v) giving the possible reports r and successor worlds v. Model a program as a well-founded tree. It either returns a value or issues a command with a continuation for each **public** reply. A continuation may capture its previous inputs. The relation can hide multiple successors under one reply. A command with no outcome is blocked.

1. **Programs form a category.** Objects are types of public values. An arrow A → B assigns each a in A a tree returning B. Identity returns its input. Composition substitutes the next program at each return. Induction proves both unit laws and associativity. This is the Kleisli category of the tree monad.
2. **Questions move backward.** Over A the predicates Q(w,a) form an order by implication. Each program f from A to B acts on predicates over B. For a return, test the answer. For a call, possibility requires some successful continuation. Guarantee requires at least one outcome and success of every continuation. For either interpretation M, Lean proves monotonicity, M(id) = id and M(f then g) = M(f) ∘ M(g). Each is a contravariant functor to ordered predicates.
3. **A question is a type with its acceptance predicate.** In the category of elements, an arrow from (A,P) to (B,Q) is a program f with P implying M(f)(Q). Identity follows from the identity law. To compose, use monotonicity to pass the second implication through the first program, then apply substitution. Lean constructs this category for **any** such action M. For guarantees this states exactly what it means to take a correct answer and deliver a correct answer, possibly in a changed world.

[Blass, p. 1](https://arxiv.org/pdf/math/9309208#page=1) supplies the pure comparison with fixed instances. [Xia et al., Figure 7](https://paulhe.com/assets/itrees.pdf#page=8) compose response trees. Their coinductive semantics also covers silent steps. We use only well-founded trees. [Hancock and Hyvernat, p. 22](https://pierre-hyvernat.apps.math.cnrs.fr/data/Files/apal06.pdf#page=22) let a second command depend on the first response. Here multiple hidden successors can produce a single response. [Jacobs, Definition 5](https://www.cs.ru.nl/~bart/PAPERS/predlift-indcat.pdf#page=15) explains substitution of predicates along Kleisli arrows. [Maillard et al., §3](https://bentnib.org/dijkstra4all.pdf#page=2) distinguish computations from compatible specification maps. [Hirsch, Mikulás and Stokes, equations 2–3](https://arxiv.org/pdf/2009.12081#page=2) explain the lost branch in ordinary relational composition.

## Results and review

All 13 forecasts for UNIFY.C matched. In 16,384 cases the two backward calculations agreed with the recorded leaves. The [enumeration](../../proofs/unified/check.mjs) covers 256 first relations on two starting bits, two reports and two successor bits, 16 tables of enabled second commands and four report-dependent policies. The separate Branch probe uses a third successor. There were 2,902 guarantees, 5,460 cases with both a possible success from each start and a blocked path, and 8,022 missing a successful path from at least one start. These are counts over tables.

An independent count uses k enabled pairs of report and successor for a given policy and second table. The two constant policies together contribute 8, 0, 16, 0, 8 tables for k from 0 to 4. The two bijections together contribute 2, 8, 12, 8, 2. Each table admits (2ᵏ − 1)² first relations for a guarantee and (16 − 2⁽⁴⁻ᵏ⁾)² for possibility at both starts. Summing gives 2,902 and 8,362.

[Replay](../../proofs/unified/replay.mjs) with `bun .lion/proofs/unified/replay.mjs` checks the proofs and [receipt](../../proofs/unified/transcript.jsonl), including rejection of a change dropping availability. The proof uses extensional equality and has no new axioms. The [earlier selection study](selection.md) showed why preservation of separate tests was too weak. In response we required actual identities and substitution for arbitrary trees. This resolves the question of composition but leaves two weaknesses in that procedure.

* A categorical law can hold vacuously for uninteresting predicates. Require a map from earlier independently defined tasks, with both directions proved when an equivalence is claimed. Include an unsound verifier and a blocked branch.
* Two separate recursive definitions of possibility and guarantee can conceal duplicated meaning. Compare them with one semantics of completed and blocked paths. Ask exactly which observations suffice for substitution and where that answer fails.

The next experiment must pass both tests to count as a unified basis. No choice of optimizer, public syntax, operational interpreter or authority has been made.
