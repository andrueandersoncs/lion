# When can Lion forget a distinction?

**[A common basis for Lion](unified.md)** brings questions, evidence, choices and changes together. The [composition study](composition.md) and [Lean proofs](../../proofs/unified/Core.lean) explain what justifies each step in a program. The [final correction](unified.md#correction-and-stopping-point) records a failed prediction about agreement and success.

The [next design experiment](greenfield.md) asks how many independent language rules this foundation can eliminate. Find `GREENFIELD.1` with `bun run knowledge`.

[What counts as an answer?](answers.md) explains why observational equivalence follows as a special case for exact answers.

[When may Lion choose one answer?](selection.md) derives the difference between a shared choice and independent witnesses. [Try the three plans](selection.html).

[What does a goal determine about a change?](choice.md) shows when the answers that must change determine a least solution and why equally informative descriptions can disagree on what to preserve.

[What is the difference between learning a fact and making it true?](learning.md) derives conditional plans from questions about later states. The rule for translating answers follows when the step is a read.

[When can failed branches change order?](branches.md) tests shared dependencies and cycles. The graph preserves two summaries. Rebuilding the exact explanation also requires the order of the alternatives.

[Choosing the next research question](agenda.md) compares five candidates, explains the missed execution models and reports the two observations that distinguish three policies for proof order.

[Foundation and revised primitives](foundation.md) combines the theories, tests all six orders of three rules and gives a pair of programs with the same present proof but different future proofs.

**Experiment H has a mathematical foundation in coalgebra. My earlier use of “composition” was too broad.** I had used bisimulation and [Lion’s existing example](../../../packages/examples/bisimulation-cofix.json) without stating the categorical argument or separating it from a theorem about program contexts. This note supplies the argument and records what is still open. It makes no language or authorization change.

**[What comes from prior work?](prior-art.md)** The minimum-state argument specializes [Moore-machine minimization](https://www.cs.mcgill.ca/~prakash/Pubs/BrzMin.pdf#page=9). On true monotone Boolean queries under removals, the retained facts are exactly [actual causes](https://www.vldb.org/pvldb/vol4/p34-meliou.pdf#page=3). This comparison was made after the experiments. It also records which distinctions are specific to Lion and how to test them. No novelty claim follows from a successful proof.

[Follow-up on substitution](contexts.md) gives a machine-checked theorem for a Boolean fragment and a counterexample involving verification under `assuming`. The scope statements below describe the earlier experiment.

[Follow-up on matches and bindings](inputs.md) proves when success alone is enough and tests when moving a variable changes the number of answers.

[Follow-up on proof and retraction](witnesses.md) gives a smallest state for each question under removals and tests when a result determines an explanation.

[Follow-up on additions and removals](influence.md) extends the theorem to a minimum number of memory states, even for a machine that tracks history. A question that always fails on six optional facts requires seven states for explaining failure under removals and 64 under additions. The new bounded obligation passed its Lion certificate check. The [replay counterexample](../../proofs/influence/order.jsonl) shows that the public snapshot alone cannot determine the exact proof today. All five missed predictions, including the control that used separate compiler instances, are recorded in the follow-up.

## Start with a question

Let $S$ be the possible states. A question $f:S\to Y$ is answerable from a summary $q:S\twoheadrightarrow Q$ precisely when

$$
q(s)=q(t)\quad\Longrightarrow\quad f(s)=f(t).
$$

**Why?** If $f=\bar f\circ q$, the implication is immediate. Conversely, define $\bar f(u)=f(s)$ using any state with $q(s)=u$. The implication makes this independent of the representative. Surjectivity gives existence and uniqueness on all of $Q$. We can always restrict $Q$ to values actually reached.

This is a universal property of a quotient in **Set**. The pairs identified by $q$ form its kernel pair. The quotient forgets exactly those distinctions. If $g$ consumes $f$'s result, $g\circ f$ also factors through $q$. This is the precise sense in which a safe step can be followed by another computation using only its output. A consumer that can also read a database needs a separate argument.

This connects earlier results in the [project record](../../../factory/project.json). A selected reason can be enough to explain one answer while being insufficient to choose a repair (`OBS.repair`). If two questions share possible states $U$, their joint answers form $\{(f(s),g(s)):s\in U\}$. Taking the product of their separate answer sets permits different states as witnesses and can invent combinations (`NEED.joint`). A Boolean result can preserve truth and still discard the order of proof premises (`FOLD.reuse`). The choice of what to observe remains a design decision.

## Include future questions

Assume a fixed request set $A$, view set $O$ and reply set $R$. Each request $a$ has a deterministic reply $r_a(s)$ and a next state $d_a(s)$ for every state. A refusal in the workflow is an observable reply that leaves the state unchanged. The state must contain everything relevant to subsequent results.

An object of the category we need is a machine

$$
c:S\longrightarrow F(S),\qquad F(X)=O\times(R\times X)^A.
$$

An arrow $h$ between machines satisfies $c'\circ h=F(h)\circ c$. Here $F(h)$ keeps views and replies and applies $h$ to each next state. Identity maps obey the equation. For two such maps, $c''\circ k\circ h=F(k)\circ F(h)\circ c=F(k\circ h)\circ c$. **This composition is sound.** Both maps have to respect the same interface.

A proposed summary $q$ can itself be such an arrow exactly when states it merges have

- the same view now,
- the same reply to every request, and
- the same next summary after each request.

Apply the earlier factorization argument to $F(q)\circ c$. It gives a unique machine $\bar c$ on $Q$ with $\bar c\circ q=F(q)\circ c$. The identity summary always passes. Passing by itself says nothing about how much information can be discarded. See [Rutten, Propositions 5.7–5.8](https://ir.cwi.nl/pub/4802/4802D.pdf).

**How much can we discard?** Write $B=O\times R^A$. Since $F(X)\cong B\times X^A$, the final coalgebra is $B^{A^*}$, a table indexed by every finite request sequence, including the empty one. Its unique behaviour map is

$$
\beta(s)(w)=\big(o(d_w(s)),\ a\mapsto r_a(d_w(s))\big).
$$

The empty sequence fixes the current entry. The entry for $aw$ is the entry for $w$ at $d_a(s)$. Induction fixes every entry, proving uniqueness. A difference in the reply column for $a$ after $w$ requires trying $wa$ to observe it. See [Jacobs, Proposition 2.3.5](https://www.cs.ru.nl/B.Jacobs/CLG/JacobsCoalgebraIntro.pdf#page=32).

Equality of these tables is a bisimulation by the empty sequence and prefix equations. Conversely a bisimulation preserves every entry by induction on sequence length. Therefore the image of $\beta$ gives the coarsest safe summary, unique up to renaming. The argument permits infinitely many states. The terminating search and counts below use finite tables.

## What H actually combined

| Operation | What follows |
| --- | --- |
| Pair observations of the same states, with identical requests, transitions and replies | Equality of paired behaviours is the intersection of their two equivalences, pointwise at each word. Only pairs arising from a common state are reachable. |
| Split the requests into two nonempty sets $L$ and $R'$, then enable both on shared state | Separate tests cover $L^*\cup (R')^*$. The combined interface permits every word of $(L\cup R')^*$, including mixed words. The paired summary must pass the local rule again. |
| Put an expression inside a larger program | The machine argument applies only if that context respects the proposed equivalence. This is a distinct proof obligation. |

In the [simulated approval workflow](../../proofs/actions/authority.mjs), the first interface offers `idle` and `search`. The second can verify, approve, replay, reject or hand off. From the starting phase neither interface alone distinguishes the worker from the authority. Together they can run `search → verify → approve`. The worker receives `refused` and the authority receives `ok`. **The local rule already fails at search** because the next states are distinguishable by the second interface. The roles and handoff are experimental conditions.

Why does refinement recover the exact answer here? Equivalence for all words implies equivalence for each restricted alphabet, so the initial intersection contains the full equivalence. Each round separates states with different replies or different successor classes. It cannot separate fully equivalent states. At stability it is a bisimulation, hence contained in the full equivalence. Both inclusions give equality. An arbitrary starting partition can already have separated equivalent states, which splitting alone cannot undo.

## What the implementation showed

The local check and full search agreed on all 654 ways to split the requests. In 72 cases separate checks missed a difference.

| [Registered quantity](notes/test.json) | Expected | [Measured](sources/test.txt) |
| --- | ---: | ---: |
| Nonempty unordered bipartitions over the six interfaces | 654 | 654 |
| Unstable paired summaries | 72 | 72 |
| Disagreements with full search | 0 | 0 |
| Differences from the full partition after refinement | 0 | 0 |

These targets reuse H's findings. The new test was whether a one-step law identifies the same failures **split by split**. Of the failures, 24 involved permissions and 48 involved handoff. The other four interfaces had none. The [local check](factor.mjs) tested one representative against every member of a class and checked its witnesses by [breadth-first search](../../proofs/actions/compare.mjs). The algorithms share input tables. They cannot detect a missing real-world input or a common error in the model. No performance claim follows. An earlier H prediction of nontransitivity in the project fixtures remains false. It concerned a different comparison that skipped refusals.

## Where the language argument stops

In [this executable Lion example](probes/substitution.json), compare records with identical fields inserted in opposite order.

| Observation | First record | Second record |
| --- | --- | --- |
| Value | `{"a":1,"b":2}` | `{"b":2,"a":1}` |
| `=` against the first record | `true` | `true` |
| `object/keys` | `["a","b"]` | `["b","a"]` |

So `object/keys` cannot factor through the quotient induced by `=` on these records. Comparing identical insertion orders removes the difference. This refutes substitution by record equality in that context. It leaves the intended semantics of key order undecided.

For programs, select the admitted contexts and observations explicitly. If contextual equivalence means indistinguishability under every such test, and contexts are closed under plugging, it is a congruence immediately. Any test $D$ distinguishing $C[p]$ from $C[q]$ would give a test $D[C[-]]$ distinguishing $p$ from $q$.

**The hard direction is showing that a smaller, computable model implies that contextual equivalence.** For each constructor $C$ we need $p\sim q\Rightarrow C[p]\sim C[q]$ at the right types and environments. Together with preservation of observable outcomes, this yields sound substitution by induction over contexts. The converse, that every model distinction has a distinguishing program context, is the other half of full abstraction. H establishes neither direction for all Lion.

One route is to show that the algebra for building terms and the coalgebra for behaviour obey a suitable distributive law. [Turi and Plotkin, Corollary 7.5](https://homepages.inf.ed.ac.uk/gdp/publications/Math_Op_Sem.pdf) give a result under hypotheses on that compatibility and the behaviour functor. We have no such construction for Lion. In particular quotation can expose syntax, `assuming` can change the database, and `why` can expose evidence. Errors, divergence and incomplete results need explicit observations before applying a deterministic total model.

**Research priority, inferred from OBS.1.** Start with a declared fragment and try to break substitution under one constructor at a time. Compare the same expressions under ordinary evaluation and a changed database, then test explanation and proof consumers. Require a concrete distinguishing context for each rejection, a proof for each universal assertion and an explicit unknown outside the fragment. Exhausting a finite suite measures coverage only. A full interpreter state trivially retains distinctions but gives little reuse. Quotienting by today's answers loses distinctions already demonstrated above. Testing a smaller summary against contexts addresses the gap that an incremental maintenance benchmark would leave open. This is a proposal, with `FUTURE.next` still recorded separately.

## Evidence and replay

Run `bun .lion/research/behaviour/replay.mjs` at the repository root with the workspace dependencies installed. The replay rechecks H, regenerates the facts from [its proof](../../proofs/actions.lion.json), verifies the measured rows, rebuilds the research database and checks the [explorer](explorer.html). To inspect every split run `bun .lion/research/behaviour/factor.mjs`.

The [Lion checks](checks.json) validated nonvacuous certificates for agreement on the reported rows and the simulated counterexample. Removing a required row broke coverage. Checking the counterexample certificate against the wrong claim failed. The proofs are relative to their supplied facts. The general derivations above are written arguments. The context obligation stays open.

Each mathematical citation supports one distinct claim. The measured rows have a single experimental origin. The original ten excerpts and the 19 added in the [retrospective review](prior-art.md) matched the saved text. Each of the 22 literature topics has one source in this model. The remaining seven measurements come from one local run. The excerpts are short passages, so the source links and locations matter for interpretation. No disputed, restated, ambiguous, misquoted, unread, secondhand or unaccounted claims surfaced in this collection. The failed assumption is that independent action checks always suffice. No leads were set aside. The sources are the linked works and the local experiments, with no independent replication of Lion's transition tables.
