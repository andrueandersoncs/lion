# What can an edit reveal?

**An answer, a proof of success and an explanation of failure can need different information from the same rules. The allowed edits determine how much.** A program that always returns false provides the sharpest example. It needs no state for the answer. It can need every input bit to keep explaining that answer.

[Try all three edit policies](explorer.html) · [Lean development](../../proofs/influence/Influence.lean) · [Replay bug](../../proofs/influence/example.json) · [Previous removal theorem](witnesses.md)

The [retrospective comparison](prior-art.md) identifies which parts are established. The state-count theorem is an instance of [Moore-machine minimization](https://www.cs.mcgill.ca/~prakash/Pubs/BrzMin.pdf#page=9). [Quass et al.](https://courses.cs.duke.edu/cps296.1/spring02/papers/QGMW-PDIS1996.pdf) already use restrictions on updates to reduce auxiliary data under a different minimality criterion. The Lean development verifies a finite model. It does not establish priority.

## Start with an impossible question

Take the following rule, six independent optional facts for the same person, and an empty relation that nobody can edit.

```json
["rule", ["q","?x"],
  ["p0","?x"], ["p1","?x"], ["p2","?x"],
  ["p3","?x"], ["p4","?x"], ["p5","?x"], ["empty","?x"]]
```

Ask `["why",["q","u"]]`. Lion reports the successful prefix and the first missing premise. Consider two initial databases that both lack p0, but only one contains p1. Both explanations stop immediately. If callers can add p0, the next explanation reveals whether p1 was there.

* Under removals, the length of the successful prefix determines all later explanations. The first missing premise stays missing. Deleting an earlier premise shortens the prefix at that position. There are seven lengths, 0 through 6, and their current explanations already differ.
* Under additions, take any two distinct states. Pick a position where they differ and supply all earlier premises in both. Only one explanation stops at that position. Every pair can be distinguished. The same argument works if removal is also available.

With six inputs and no possible success the explanation had seven classes under removal and 64 under addition. For a chain of length n in this order the counts are n + 1 and 2ⁿ. The latter is a lower bound of n bits for any exact representation of future explanations, even with arbitrary encodings. This argument uses the order actually displayed. Changing that observer changes the problem.

The first compiler sweep started with all derived tuples reachable in a maximal database. That inventory excludes this question entirely. I added explicit ground questions and tested the chain at lengths 1 through 6. [All 126 states](../../proofs/influence/never.jsonl) agreed on the cited inputs and all 18 policy comparisons agreed with independent refinement. There were zero successful applications across the six programs. A design based solely on successful derivations would erase the entire distinction.

## What is the smallest state?

Fix a finite universe of named facts. Each can be added, removed or changed in either direction. Edits are total and independent. Adding an existing fact and removing an absent one are allowed. Edits return no information. Fixed facts, declarations and rules belong to a deterministic total observer O. Every subset of the editable facts is a possible world. A **profile** is the function from a finite edit sequence, including the empty one, to the observed result after that sequence. Two worlds are equivalent when their profiles agree.

Write a set bit for a **departure from the default**. For an add-only fact the default is present, so the bit records its absence. For every other fact the default is absent. Write X for the resulting set of departures, R for the facts writable in both directions and P for the observer O after decoding. Let

$$
D_P(U)=\{i\mid \exists V\subseteq U,\ P(V)\ne P(V\setminus\{i\})\}.
$$

This is the [essential-variable test](https://www.math.uwaterloo.ca/~rdwillar/documents/Publications/essential.pdf#page=2) restricted to subsets of U. The [order argument](prior-art.md#a-shorter-derivation-of-the-mixed-edit-formula) connects it to the least member of each class. The answer to `KEEP.next` is

$$
\boxed{K_P(X)=X\cap D_P(X\cup R).}
$$

Two worlds are equivalent **if and only if their K sets are equal**. K is itself an equivalent state and is included in every equivalent set of departures. This is minimal by inclusion in these coordinates. It makes no claim about the shortest binary encoding. For example, with add-only x and y, the states {x} and {y} both keep x ∨ y true forever. No raw subset common to both does so. The empty set of departures represents {x,y}.

Here is why the formula works.

1. In the new coordinates every bit can be reset. Only bits in R can also be set. Every edit sequence has the same effect on all starting worlds as first retaining a mask M and then setting a subset A of R. Look at the last write to each bit. Every such pair of masks can also be executed.
2. Apply the [removal theorem](../../proofs/witnesses/Retraction.lean) to the richer question that returns the whole function A ↦ P(X ∪ A). This changes the problem to ordinary removal. Two worlds agree on this question after every removal exactly when all mixed edit sequences give equal results.
3. A bit that matters in this richer question starts in X. Any distinguishing test lives inside X ∪ R and cannot set the bit back on both sides. Conversely, for a witness V inside X ∪ R and a bit i in X, retain V ∩ X and add V ∖ X. The same addition after dropping i realizes the other half of the witness. This proves the formula.

For two observers P and Q under the same policy, **P's profile determines Q's exactly when K_Q(X) ⊆ K_P(X) at every X**. Thus a symbolic test can search for a single bit in the difference. With unrestricted overwrites, D is computed on the whole universe and K just retains the globally influential bits that are present. With restricted edits a global list can be too large.

### Composition

The edit words form a monoid under concatenation. Worlds carry its right action. So do profiles, by shifting the argument to start with the chosen edit word. The map from a world to its profile respects this action. Its image is a quotient in the category of sets with this action. Concretely, K represents the quotient and the transition on a representative k is to perform the edit and reduce again. This is well defined because identical profiles have identical continuations. A determination between two profiles therefore gives a unique action-preserving map between their images. The formula above decides when that map exists. This is a statement about composing edits. Substitution in arbitrary Lion programs remains open.

There is also a lower bound for implementations with hidden state. Suppose a deterministic machine starts from any encoding of the initial facts, updates its memory on each edit, and reads the correct observation from memory after every finite history. If two histories reach the same memory, every continuation must produce the same observations. Their K sets must therefore coincide. Conversely, starting at K and reducing again after each edit always produces exactly the K of the fully updated database. Reading the observer on that representative gives the correct answer by the empty continuation.

Together these give a minimum **number of reachable memory states**, regardless of encoding. Every reachable implementation memory maps to one K set. The map is onto, respects updates and is forced by the input histories. The [Lean proofs of execution and necessity](../../proofs/influence/Influence.lean#L206) check both directions. This says nothing about the cost of finding K. It assumes the machine receives only its initial state and subsequent edits, with no other source of information.

The order-theoretic view from `KEEP.least` survives too. The removal operation on the enriched observer is monotone, idempotent and below the identity. Hence inclusion of its fixed points has K as right adjoint in the order of departures. The raw presence order can give the wrong answer.

[Lean](../../proofs/influence/Influence.lean) checks the coordinate change, normal form, reduction, formula, exactness, leastness, unrestricted writes and determination. The action and order interpretations above unpack these results and the earlier adjunction. Separately, I compared the formula to repeated splitting of classes by actual single edits in raw coordinates. The rule agreed with independent search on 193536 pairs of states. That covers all 256 Boolean functions on three facts and 27 direction policies. The [saved counterexamples](../../proofs/influence/mixed.jsonl) include exposing a deletion receipt. Even a constant question then distinguishes whether a deleted row existed. Guarded edits, constrained worlds and action results need a different argument.

## From positive rules to a test before enumeration

[Deutch et al., Algorithm 2](https://openproceedings.org/2014/conf/icdt/DeutchMRT14.pdf) construct provenance circuits during Datalog evaluation. [Bryant](https://people.eecs.berkeley.edu/~russell/classes/cs289/f04/readings/Bryant%3A1986.pdf) establishes the ordered decision diagram techniques and their sensitivity to variable order. The test here adds Lion’s choice among successful applications and compares future information across policies. [Bourgaux et al., Proposition 10](https://proceedings.kr.org/2022/10/kr2022-0010-bourgaux-et-al.pdf#page=6) give a different semantics based on hereditary minimum depth. The [paired example](prior-art.md#what-to-compare-the-evaluator-against) distinguishes them.

Consider this priority order.

```json
["rule",["q","?x"],["a","?x"],["b","?x"]]
["rule",["q","?x"],["a","?x"]]
["rule",["q","?x"],["b","?x"],["c","?x"]]
```

Truth is a ∨ (b ∧ c). All three inputs matter somewhere both for truth and for the selected proof. Start once with just a and once with a and b. Deletions alone can never expose b in the answer because c is absent. The two proofs already differ. If c can also be added, remove a and add c. The answers now distinguish that pair. The comparison over *all* eight starting states gives the following counts.

| Allowed edits | Answer profiles | Selected proof profiles | Does the first determine the second? |
|---|---:|---:|---|
| Remove any fact | 4 | 5 | No |
| Add any fact | 4 | 6 | No |
| Remove any fact and also add c | 6 | 6 | Yes |
| Add or remove any fact | 8 | 8 | Yes |

A selected proof here includes the exact successful tree and one common null for failure. Equal counts alone would generally be insufficient. The [compiler](../../proofs/influence/engine.mjs) checks inclusion of required bits for every possible input, and the separate oracle compares the partitions themselves.

1. Supply the rules **and the possible input facts**, including their values. Materialize one maximal instance with Lion's existing positive matcher. Capture rule templates, ordered ground applications and recursive components. The possible facts are essential. A text-only analysis cannot infer the allowed rows or edits.
2. Use Lion's ordered Boolean decision diagrams to compute truth by rounds in each component. Record when each application first wins, respecting priority within a round. Follow only the winning applications reachable from the question. The template retains repeated premises and their order.
3. For each fact i compare setting it to 1 and to 0 while holding the others equal. For multiple output bits, take the disjunction of the differences. This gives a condition Δᵢ on the other inputs. Traverse its diagram, allowing either branch at a variable precisely when that edit is possible from the starting value. Keep i when it differs from its default and some reachable setting makes Δᵢ true.
4. Compare the resulting conditions for the two observers. A satisfiable difference means some answer profile loses evidence. Compile the result before opening the native comparison sessions.

The comparison gave the right answer in all 470 cases. Across 14 programs, 94 reachable derived questions and five policies per question, 71 cases lost evidence. Policies include a repeating remove/add/both assignment and a policy making just the last bit writable both ways. Some policies coincide on small inputs. [Native checks](../../proofs/influence/compile.jsonl) covered 832 databases, 135 ground applications, 9,120 question evaluations and 4,538 positive certificates. Of 30,775 checks of an old positive tree in a one-bit neighbour, 1,372 rejected it while the claim remained true. All outcomes matched the compiler.

Even a rule that can never fire can affect this result. In the [paired programs](../../proofs/influence/programs.mjs), adding `h ← q, empty` puts h and q in the same recursive component. The set of successful ground applications stays fixed. Now `q ← a,c` can win before `q ← h,h`. The q proof no longer depends on b. This prevents indiscriminate elimination of dead rules when exact evidence is observable.

### Size and limits

With 48 inputs the answer used 32 and the proof used either 32 or 48. There were 16 independent paths with a link, a badge and a gate on each. Giving the badge rule priority makes all badge inputs relevant to the selected proof. A plain link wins otherwise. The [larger test](../../proofs/influence/scale.mjs) compared symbolic functions and all retained bits under four policies against separately derived formulas using the same diagram implementation. It sampled 42 native assignments per priority out of 281,474,976,710,656 possibilities. Shared diagram bugs could escape that test.

| Reachable nonterminal nodes | Truth | Positive proof |
|---|---:|---:|
| 16 paths, grouped inputs, badge first | 32 | 846 |
| 16 paths, grouped inputs, link first | 32 | 302 |
| 8 paths, grouped inputs, badge first | 16 | 230 |
| 8 paths, grouped by column instead | 510 | 2,772 |

These are sizes of reachable results. The experiment did not measure total temporary allocation or wall time. The [planner](../../../packages/core/src/modules/planning/families.ts) bounds node IDs and work. Grounding and diagrams can grow exponentially. No conclusion follows if a budget runs out. The compiler covers plain positive rules over the tested scalar fragment, separate source and derived relations, and a fixed finite input universe. It excludes computed predicates, constraints, new values and dynamic rule changes. The prefix analysis also excludes repeated unbound positions in a missing literal.

## Can the cited facts replace the whole explanation?

Compare the stability test in [Hanneke and Kontorovich, Definition 8](https://proceedings.mlr.press/v132/hanneke21a/hanneke21a.pdf) and the failed derivations in [Lee, Ludäscher and Glavic](https://www.cs.uic.edu/~bglavic/dbgroup/assets/pdfpubls/LL18.pdf#page=17). These are useful comparisons for the condition on explanations. The property still needs to be checked for Lion.

Let C(t) collect the optional givens cited anywhere in tree t, including the successful steps of failed branches. The following hypotheses suffice in ordinary **presence** coordinates.

* **Soundness** means C(O(W)) ⊆ W.
* **Stability** means that for every intermediate world C(O(W)) ⊆ V ⊆ W, we have O(V) = O(W).

Then running the fixed observer on its own citations reconstructs the tree. Equality of citation sets is equivalent to equality of trees. Moreover, deleting i changes the tree exactly when the tree cites i. If i is uncited, stability applies. If it is cited, the same tree after deletion would contradict soundness. Thus D for removals is the union of the citation sets across subworlds. For mixed edits, first obtain the raw Δᵢ by checking if the tree with i present cites i. Then close over reachable settings of the other inputs as before. Do not apply soundness to sets of absences.

These are [conditional theorems](../../proofs/influence/Influence.lean). The [prefix experiment](../../proofs/influence/prefix.mjs) followed failed calls as well as winning applications. It predicted the cited givens in all 9,120 native cases, including 4,582 failures. Then I evaluated each question again in the database containing only the citations and fixed facts.

**Four of 9120 explanations changed.** Four of 75,223 intermediate-world comparisons failed, as did four of 94 current partitions and ten of 376 future partitions. The differences involved branch order. Running the same checks with one compiled program per input family and real fact additions and removals reduced every error count to zero. This supports stability in that limited sweep. It does not prove stability for positive Lion.

Negation gives a separate limit even in one session. First try `q ← seed, not blocked`, then `q ← seed`. Adding blocked forces the second rule. Both trees cite just seed among the givens. The [recorded trees](../../proofs/influence/leaves.jsonl) differ in the rule and negative premise. A representation based only on cited present facts loses that distinction.

### A replay bug uncovered by the test

The same snapshot gave two orders and a previous proof failed. Run `bun .lion/proofs/influence/order.mjs` from the repository root. The [target](../../proofs/influence/example.json) contains two edges with anonymous columns (A,Z) and (Z,A). Both routes lack permission. Only the number of anonymous positions compiled in an unrelated session changes.

| Earlier positions | Names in the target | Failed routes | Original a,b proof accepted |
|---:|---|---|---|
| 7 | _8, _9 | a,b | Yes |
| 8 | _9, _10 | b,a | No |
| 9 | _10, _11 | a,b | Yes |
| 98 | _99, _100 | b,a | No |

The [compiler](../../../packages/core/src/logic/compile.ts#L212) allocates names from a [module counter](../../../packages/core/src/logic/compile.ts#L1366). The [binding key](../../../packages/core/src/logic/terms.ts#L882) sorts names as text, so _10 precedes _9. The [failure builder](../../../packages/core/src/logic/explain.ts#L283) sorts stopped rows by that key. The [live verifier](../../../packages/core/src/logic/proof.ts#L620) regenerates the proof and compares the evidence. Across 28 isolated runs the predicted ordering was exact. Reversing fact insertion order had no effect. Explicitly named columns produced one order. Every freshly issued proof passed. This is a rejection of earlier evidence, with no observed change to the truth of the claim.

A [disposable intervention](../../proofs/influence/local.mjs) gave anonymous columns stable positions in the planned body for this sort only. It gave one order across histories. The local order accepted one previous proof and rejected the other. The first unmodified copy unexpectedly had zero reconstruction errors in the large sweep. Its symbolic builder and evaluator loaded separate counters, which changed the history. I registered a [paired control](../../proofs/influence/shared.json) and ran both variants with one shared module each. With the same code for both steps the four differences returned and the local order removed all four. The other three disagreement counts fell from 4, 4 and 10 to zero as well.

An observer of the exact explanation in a fresh session is therefore **not a function of the public snapshot alone** at this revision. That invalidates an assumption of the theorem for this use. It leaves the mathematical statement intact. No correction was installed in the evaluator.

## What to unify, and what to leave open

For `OBS.1` I give exact observable behaviour priority over representation size. The evidence supports **one operation for reducing a state relative to a question and its permitted edits**. Different observers give different reductions. Given a total observer, a separate primitive for “things that might matter later” is unnecessary in this model. A language still has to specify what an explanation reveals and what a change is permitted to do. The experiments do not settle those design choices for all of Lion.

| Choice for this investigation | Comparison and cost | Check and stopping evidence |
|---|---|---|
| Represent future information by departures from defaults | A removal-only representation misses insertions. A global list keeps irrelevant facts. The oriented order requires decoding. | Check the inverse change of coordinates, least member, transitions and equivalence. All 6,912 finite trials agreed. Exclude edits with receipts. |
| Compile conditions from a maximal positive instance and explicitly supplied questions | A table of worlds gives a simple oracle but needs 2ⁿ entries. Rules alone omit the domain. Successful instances alone omit failed attempts. | Use enumeration on the small domains, separate formulas at 48 inputs and impossible questions as a coverage test. Avoid scaling claims beyond the measured sizes. |
| Treat citations as a candidate representation only | Keeping full trees exposes changes of order. Storing givens alone is sufficient under two precise assumptions. | Require zero reconstruction errors. The fresh-session test fails. Retain the full native trees for comparison and the negative control. |
| Test local ordering only in copies | Keeping current behaviour permits cross-session differences. Stable ordering makes regeneration predictable in this test but can invalidate old proofs. Accepting arbitrary branch permutations risks accepting changed steps. | Preserve both historical orders and test omissions, duplicates and altered dependencies before proposing compatibility semantics. No public contract changed. |

**Prior-art correction to MOVE.next.** [Independent Datalog checking](https://drops.dagstuhl.de/storage/00lipics/lipics-vol352-itp2025/LIPIcs.ITP.2025.36/LIPIcs.ITP.2025.36.pdf#page=6) and [trace equivalence](https://www.cs.toronto.edu/~azadeh/resources/papers/cav23.pdf#page=6) suggest separate tests for logical validity, selection and presentation. Include a valid proof from another rule and a permutation that reverses dependent branches. See the [revised comparison](prior-art.md#what-changes-for-proof-identity). The initial proposal follows for reference.

**Next experiment, MOVE.next.** Hold rule identity, successful premise order and multiplicity fixed. Compare exact evidence, a stable presentation order, and equality up to permutations of *independent failed alternatives only*. Test whether both historical proofs can be checked while still rejecting a missing branch, a duplicated one, a different binding or a reordered successful derivation. Include the dead recursive edge and negative rule. If any invalid proof becomes accepted, that equality is too coarse. If two orders verify but Lion code can distinguish their `why` values, proof checking and explanation display need separately specified observations. This is an open experiment, without approval to change the format.

## Evidence and reproduction

The [project database](../../../factory/project.json) connects `MOVE.result`, `MOVE.mixed`, `MOVE.action`, `MOVE.order` and `MOVE.next` to `OBS.1`, `KEEP.next`, `KEEP.least`, `TRACE.result`, `TRACE.limit`, `FOLD.reuse`, `MATH.result` and `NEED.edits`. Earlier findings are retained. The study changes no production package or published interface.

The protocols are [mixed edits](../../proofs/influence/mixed.json), [compilation](../../proofs/influence/compile.json), [scale](../../proofs/influence/scale.json), [citations](../../proofs/influence/leaves.json), [order](../../proofs/influence/order.json), [local sort](../../proofs/influence/local.json), [shared control](../../proofs/influence/shared.json) and [impossible questions](../../proofs/influence/never.json). Each states its expected outcomes. Of 86 metric predictions, 81 matched. The four nonzero discrepancies for citations were forecast as zero. The first copied control was expected to reproduce a failure and did not. These are dependent measurements, not 86 independent replications.

From the repository root with the locked Bun dependencies, built workspace and Lean 4.21.0 available, run

```sh
bun .lion/proofs/influence/replay.mjs
bun .lion/research/behaviour/replay.mjs
```

The first [replay](../../proofs/influence/replay.mjs) checks the core tree at revision `081721ec48e9253b2f1f0053904eb6c1df39e9e1`, the [manifest](../../proofs/influence/transcript.jsonl), all eight executions, 18 Lean declarations, four rejected mathematical mutations and the project records. The [Lion certificate](../../proofs/influence.lion.json) checks the recorded conjunction and rejects a wrong claim, omission, substitution and stale revision. The certificate alone cannot establish whether the measurements are correct. The second command rebuilds the [interactive view](explorer.html) from recorded observations. The eight experiments have one local origin. The measurements were traced through Lion to the saved observations. The model reported no stale dependencies, missing predictions, conflicting measurements or unresolved sources for this run. The [research model](report.md) still has one open obligation about arbitrary program contexts. Full language equivalence, performance on arbitrary programs and historical compatibility beyond these two orders remain unverified.
