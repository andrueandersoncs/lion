# What does Lion inherit from prior work?

**The state-count result is standard machine minimization.** The result about which rows matter for a positive answer under deletions also has an exact precedent in database causality. The [Lean proofs](../../proofs/influence/Influence.lean) verify a specialization. They give no evidence of historical priority.

This review was done **after** the experiments. The original [composition study](report.md) cited three mathematical sources. The four follow-ups lacked direct literature citations. In particular, Lion already recorded Deutch and colleagues as `provenance` in the [project database](../../../factory/project.json). The compiler study should have compared against their construction.

[Interactive comparison](explorer.html) · [Sources, passages and locations](notes/13-literature.json) · [Connections to project findings](steps/14-basis.json)

## Where the mathematics comes from

| Earlier result | What follows for Lion |
|---|---|
| [Jacobs, Proposition 2.3.5](https://www.cs.ru.nl/B.Jacobs/CLG/JacobsCoalgebraIntro.pdf#page=32) and [Rutten, §§5 and 8](https://ir.cwi.nl/pub/4802/4802D.pdf) | A deterministic state denotes a function from finite input words to observations. Quotienting by equal behaviour gives well-defined transitions. |
| [Bonchi et al., Definition 2.1 and §5](https://www.cs.mcgill.ca/~prakash/Pubs/BrzMin.pdf#page=9) | This is a Moore machine with edits as letters and an arbitrary fixed output. Equal future profiles are indistinguishable states. Distinct profiles give the minimum reachable state count. |
| [Järvinen, §3](https://cyber.bibl.u-szeged.hu/index.php/actcybern/article/download/3555/3539#page=4) | A congruence for union on a finite powerset gives a greatest member of each class and a closure operator. Complementing sets gives the least member and interior operator used here. |
| [Willard, §1](https://www.math.uwaterloo.ca/~rdwillar/documents/Publications/essential.pdf#page=2) | An essential variable can change an output with the others held fixed. Lion applies this test on a restricted Boolean cube, with an arbitrary output type. |
| [Nash, Segoufin and Vianu, §2](https://lsv.ens-paris-saclay.fr/Publis/PAPERS/PDF/NSV-tods10.pdf#page=6) | If equality of one view forces equality of a query, the view determines the query. Use profiles as the two functions in this criterion. The existence of a function on the image does not supply a cheap or Lion-expressible rewriting. |
| [Quass et al., §1 and Theorem 3.1](https://courses.cs.duke.edu/cps296.1/spring02/papers/QGMW-PDIS1996.pdf) | Permitted updates already guide what auxiliary data a view needs. Their minimality criterion for tree-structured joins restricts ways to shrink auxiliary views. It differs from counting all distinguishable machine states. |

### A shorter derivation of the mixed-edit formula

In [MOVE](influence.md), X records departures from defaults. For insert-only facts a departure is an absence. Every coordinate can be reset. The subset R can also be set. Every edit word acts as

$$
T(X)=(X\cap M)\cup A,\qquad A\subseteq R.
$$

The last write to each coordinate determines M and A. Conversely every such pair is executable under independent, silent edits. Starting with every departure present, a reset reaches any X. This supplies reachability for the Moore-machine argument even when some edits are one-way.

Write X ∼ Y when every edit word gives the same result on both. If X ∼ Y, then X ∩ M ∼ Y ∩ M for every mask M, by prefixing that reset to every future word. Thus equivalence respects intersection. Each finite class contains its intersection K(X). This is the order dual of the closure construction above.

For i in X, we can omit i from K(X) exactly when X ∼ X ∖ {i}. If the two worlds are equivalent, their least member lies inside X ∖ {i}. Conversely, when i is absent from K(X), intersect X ∼ K(X) with X ∖ {i} to obtain X ∖ {i} ∼ K(X).

The only edits that can distinguish this pair preserve i and leave it unwritten. Their outputs before observation are V and V ∖ {i} for V contained in X ∪ R. Conversely any such V containing i is realized with M = V and A = V ∖ X. For observer P in departure coordinates we get

$$
K(X)=X\cap\{i\mid\exists V\subseteq X\cup R,\ P(V)\ne P(V\setminus\{i\})\}.
$$

So the formula combines a known quotient construction, the last-write rule and essential variables. **Priority for this exact formulation is unestablished.** The argument needs the allowed masks and all subsets to be valid. A deletion receipt or a constraint that prevents a required reset can defeat it.

## Which rows explain an answer?

For a true monotone Boolean query with editable facts W, keep all background facts fixed. [Meliou et al., Definition 2.1 and its Why-No dual](https://www.vldb.org/pvldb/vol4/p34-meliou.pdf#page=3) call i an actual cause if removing some other facts makes i decisive. The correspondence with [KEEP](witnesses.md) is exact. For a witness V use the contingency Γ = W ∖ V. Conversely take V = W ∖ Γ. Monotonicity orients the change from true to false. For a false monotone query under additions, the dual statement uses a fixed universe of candidate missing rows.

[Salimi and Bertossi, §4, Proposition 1(b)](https://cdn.aaai.org/ocs/12915/12915-57721-1-PB.pdf#page=3) give a second characterization for a true Boolean Datalog query. A cause occurs in at least one inclusion-minimal abductive diagnosis. In our setting take the union of all minimal true supports. It need not equal the facts cited by the selected proof.

Consider the [three-fact example](influence.md#from-positive-rules-to-a-test-before-enumeration) with a and b present and c absent. The first rule uses a and b. The second uses a alone. The third uses b and c.

| Question | Which inputs matter here? |
|---|---|
| Which present facts occur in a minimal true support? | Only a. |
| Which facts does the chosen proof cite? | Both a and b. |
| What if c can also be added? | Adding c and removing a exposes b even to the truth observer. |

The [always-false example](influence.md#start-with-an-impossible-question) separates these questions further. With the final premise permanently empty, no truth-changing intervention exists. Its failed prefix can still distinguish every input under additions. Calling those inputs causes of the truth value would be wrong.

## What to compare the evaluator against

| Prior baseline | Consequence for the experiments |
|---|---|
| [Green, Karvounarakis and Tannen, §§2–4, 6](https://www.cs.ucdavis.edu/~green/papers/pods07.pdf) | Boolean membership and multiplicity have different addition laws. In [INPUT](inputs.md) the extra question is where Lion merges bindings before projecting them. A plain bag interpretation would count both identical branches even with a shared witness. |
| [Deutch et al., Algorithm 2](https://openproceedings.org/2014/conf/icdt/DeutchMRT14.pdf) and [Bryant, §§2–4](https://people.eecs.berkeley.edu/~russell/classes/cs289/f04/readings/Bryant%3A1986.pdf) | Datalog provenance circuits and ordered decision diagrams are established tools. The 48-input study checks how the existing techniques handle Lion’s rule selection and edit policies. It gives no general size guarantee. |
| [Cheney, Ahmed and Acar, Proposition 3.3](https://arxiv.org/pdf/0708.2173#page=14) | Even constancy is undecidable for arbitrary Boolean queries in their nested relational calculus. This cautions against dropping the finite input bound. It proves no undecidability result for Lion. |
| [Bourgaux et al., Propositions 8 and 10](https://proceedings.kr.org/2022/10/kr2022-0010-bourgaux-et-al.pdf#page=6) and [Zhao, Subotić and Scholz, §3.3](https://psubotic.github.io/papers/toplas20.pdf#page=16) | Aggregating minimum-depth derivations, reconstructing a minimum-height witness and reproducing a particular engine's choice are different specifications. |
| [Lee, Ludäscher and Glavic, PUG, p. 17](https://www.cs.uic.edu/~bglavic/dbgroup/assets/pdfpubls/LL18.pdf#page=17) | A graph can record bindings and failed goals for failed derivations. Lion shows successful prefixes up to a stopping point. Vary a later failing goal while leaving that prefix unchanged to tell these observations apart. |
| [Hanneke and Kontorovich, Definitions 7–8](https://proceedings.mlr.press/v132/hanneke21a/hanneke21a.pdf) | Stable sample compression has the same removal test on reconstructed output. The analogy suggests a condition. It does not prove that Lion’s explanations are stable or give a learning bound for Lion. |

**A baseline already fails.** In [the paired programs](../../proofs/influence/programs.mjs), supply a, b and c. Count a given as height zero. The rule q ← a,c gives a height-one proof. The program called `separate` selects q ← h,h with height two. Adding the impossible edge h ← q,empty in `joined` changes the recursive component and selects q ← a,c. Global minimum height cannot describe Lion’s selection. The [replay](replay.mjs) checks the two native trees against that alternative.

## What changes for proof identity

[Pitts and Shinwell, condition (5) and Theorem 10](https://www.cl.cam.ac.uk/~amp12/papers/genun/genun-popl.pdf) show why observations of fresh names must be specified together with allocation state. Their result concerns FreshML. In Lion the [replay failure](influence.md#a-replay-bug-uncovered-by-the-test) changes when an unrelated allocation moves a pair of names across a decimal boundary. Changing the history and consistently renaming within a fixed history are separate tests. A theorem for one does not establish the other.

[Turi and Plotkin, Corollary 7.5](https://homepages.inf.ed.ac.uk/gdp/publications/Math_Op_Sem.pdf) explain a route from compatible syntax and behaviour to a congruence under specific assumptions. We still lack this construction for Lion. [CONTEXT](contexts.md) covers a Boolean fragment and already exhibits a proof consumer outside it.

For the next experiment I will record the closest published result, its assumptions, the prediction it makes on the chosen fixture and a case that could falsify its application to Lion before running the comparison. For example, the minimum-height baseline predicts a direct proof whenever one is available. The paired programs above already rule that out as a model of selection.

The next comparison should report three verdicts for each example.

1. **Logical validity.** Does the supplied derivation follow from the facts and rules? [Tantow et al., §§3.2–5](https://drops.dagstuhl.de/storage/00lipics/lipics-vol352-itp2025/LIPIcs.ITP.2025.36/LIPIcs.ITP.2025.36.pdf#page=6) check positive Datalog evidence independently. A model omitting a ground goal can witness non-entailment in this fragment. It does not certify the details of a failed search.
2. **Selection.** Is this the reason the declared selection policy chose? Include an equally valid alternative from a different rule. It should separate this question from validity.
3. **Presentation.** If two trees differ only in branch order, do they represent the same evidence under an explicitly specified relation? Also compare their literal `why` values. A client can read the order even if a verifier ignores it.

[Lette and Farzan, §2.3](https://www.cs.toronto.edu/~azadeh/resources/papers/cav23.pdf#page=6) give a precise candidate relation using adjacent exchanges of independent steps. Suppose a can exchange with b and b with c, but a must precede c. From abc the reachable orders are abc, bac and acb. Sorting everything would also identify cba. This is an abstract control. Independence of particular Lion branches remains to be justified.

[Van Glabbeek and Hughes, Theorem 1](https://cgi.cse.unsw.edu.au/~rvg/pub/kernel.pdf#page=7) establish both directions between a proof representation and permitted commutations for their fragment of linear logic. Use the same standard for a candidate Lion equality. Every permitted swap must preserve it, and every identified pair must be connected by permitted swaps. Their theorem cannot certify Datalog proofs. No proof format, verifier or compatibility policy has changed.

## Scope and verification

This is a targeted retrospective search of automata, order theory, view maintenance, causality, provenance, compression, name binding and proof identity. It prioritizes the closest matching assumptions, results and counterexamples. It is neither an exhaustive priority search nor independent replication. The [source records](notes/13-literature.json) keep exact titles, links, locators and short extracts. The [application records](steps/14-basis.json) separately state our interpretation. The first three references were in the [original source set](notes/02-evidence.json).

Run `bun .lion/research/behaviour/replay.mjs` from the repository root. It checks the paper inventory, quote text against saved excerpts, the link for each paper, the two proof heights and a missing-locator control. It rebuilds the [explorer](explorer.html). These checks cannot establish the correctness of a reading or detect a missing paper. Each literature topic has one recorded source in this model. The [main report](report.md#evidence-and-replay) records the limits and open obligations.
