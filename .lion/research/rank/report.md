# Can one proof justify an answer and tell us how to act?

**GF.RANK** · One rule gives both answers and all best plans in a finite game. The mathematical definition is shared. On the matched tasks its implementation grew by 410 syntax nodes and 58 control and comparison sites. Full language preservation and a substantial reduction remain open.

[Try the parcel](exhibit.html) · [Producer](rank.mjs) · [Independent checker](check.mjs) · [Joint theorem](../../proofs/rank/Common.lean) · [Comparison](prices.mjs)

## What the programmer supplies

A parcel must go east or west. The sender does not know which. A reader may reveal the route, always give the same reply or have no outcome in one state. Releasing the parcel also needs either permit and no hold. A permit can be changed. The hidden route cannot.

* With an informative reader, permit A and a clear hold, the evidence says to read, then return the matching answer. The two leaves justify the two replies. The program takes one command.
* With no permit the two smallest changes are to add A or to add B. The same edit must work in every possible state.
* A silent reader leaves a single unresolved choice of route. Its proof would require itself, so this task is impossible. With a missing outcome it is also impossible. A rule making the hold depend on its own denial instead leaves the hold undecided.
* Offer evidence that claims to know the route without a read. Checking the table against the supplied rules rejects it. Inspecting a table that agrees with a different reader does not establish a claim here.

The [example](parcel.mjs) uses one rule table for the action and the ordinary premises. For this example the effect of a permit is known in advance. Choose a public action whose possible replies are correctly grouped. Each group gives one premise. Supply an empty body for a permitted immediate answer. The user still supplies the commands, observation policy, permission to change inputs, effects, prices and the goal. Acceptance authorizes no external change.

## Decision and prior work

The priority is to remove independent explanations of truth, failure and action. The [previous study](../nesting/report.md) bounded savings in the spelling of decisions. A round trip on syntax cannot decide how to read a loop. A finite proof tree cannot refute a claim supported only by itself without another rule. Local equality admits a false unknown for exactly that loop. These alternatives give three different answers to the same input. A single test can discriminate between them.

[Galanaki, Rondogiannis and Wadge, pp. 6–7 and theorem 2](https://drops.dagstuhl.de/storage/16dagstuhl-seminar-proceedings/dsp-vol08271/DagSemProc.08271.5/DagSemProc.08271.5.pdf) interpret choosing a clause and answering challenges to its premises as a game. Negative premises swap the sides. [Bogaerts and colleagues, definitions 6–7](https://proceedings.kr.org/2026/19/) distinguish kinds of infinite branches. That distinction matters even with one atom. [Tantow and colleagues, §§2–3](https://drops.dagstuhl.de/storage/00lipics/lipics-vol352-itp2025/LIPIcs.ITP.2025.36/LIPIcs.ITP.2025.36.pdf#page=6) verify positive proof trees. The issue here is how to check both negative and optimal answers. [Jurdziński, corollaries 7–8](https://www.dcs.warwick.ac.uk/~mju/Papers/Jur00-STACS.pdf) motivates testing local progress and minimality separately. [Hofmann and colleagues, §§3.1–3.2](https://spinroot.com/spin/symposia/ws16/SPIN_2016_paper_21.pdf#page=8) preserve the opponent's choices when checking a strategy. [Herzig and colleagues, pp. 1–2](https://cdn.aaai.org/AAAI/2000/AAAI00-118.pdf) motivate conditioning on knowledge. [De Alfaro and Roy, p. 667](https://luca.dealfaro.com/papers/10/3valued_iac.pdf) address the uncertainty of an abstraction. Losing because an observation is unavailable and uncertainty from mixed recursion are distinct here.

[The recorded forecasts](../parity/prior-art.md#gfrank) require the finite comparisons, rejection of spurious local equality, existence and agreement of the costs, and a smaller matched implementation. Eleven predictions held, including the restriction against claiming full parity. The size prediction failed.

## The construction

Use a list of atoms. At each atom supply a list of alternative clauses, each a list of signed premises. An index i refers to a positive premise and −1−i to its denial. Positions distinguish repeated occurrences. With n atoms let T = n+1 denote a cost beyond every finite positive result. Start both costs at zero. Read a signed premise from the appropriate column P or N. In each synchronous round compute

    P(a) = min(T, 1 + min over clauses of max cost of a premise)
    N(a) = max over clauses of min cost of an opposite premise

Empty maxima give 0. Empty minima give T. Consequently an empty clause supplies positive cost 1. An atom without clauses has denial cost 0. The costs only increase, so at most 2n(n+1) changing rounds are possible. At stability a positive cost below T establishes truth, a denial below T establishes falsity and two T values give unknown. Read every tight positive alternative or one blocker per refuted clause in [the observation code](observe.mjs). These choices retain occurrence positions. They do not enumerate every possible proof of an arbitrary signed conclusion.

The local checker enforces the two equalities. For each nonzero N it additionally requires a supporting clause. Every opposite premise there must cost at least N. A tie with another denial needs a strictly earlier height. The producer uses the time the denial last changed. Other orders can suffice. A self-supporting atom `[[[0]]]` admits both [2,0] and [2,2] by equality. No height is earlier than itself. The second pair is rejected. The negative loop `[[[-1]]]` genuinely has [2,2].

At cut d, the atoms with N greater than d are exactly the positive closure available when a negative premise may be assumed for an atom outside P at that cut. Advancing one positive layer gives the next cut. At n this agrees with the earlier [signed evaluation](../signed/report.md). For the positive game, an answer has cost 1 and a command costs one plus the worst continuation. A cheapest tree can afford a nonminimal continuation on a shorter branch. Use the remaining common deadline at all children. Choosing only locally shortest continuations loses a promised tree.

[Local](../../proofs/rank/Local.lean) gives comparison and cost uniqueness. [Produce](../../proofs/rank/Produce.lean) gives construction and stabilization. [Check](../../proofs/rank/Check.lean) proves the Boolean checker equivalent to the logical requirements. [Bridge](../../proofs/rank/Bridge.lean) and [Connect](../../proofs/rank/Connect.lean) relate the cuts to signed evaluation and the compiled game. [Common](../../proofs/rank/Common.lean) combines these into a concrete checked algorithm and proves membership in its output list equivalent to being a cheapest program. The game requires a complete finite presentation, inhabited public possibilities and groups corresponding to distinguishable replies. The cost is worst-case command depth. The membership theorem does not prove ordering, serialization or the honesty of the supplied presentation. The Lean results apply after decoding.

The executable comparison first recomputed a tree of previous rounds. Moving the two reads under another function still recomputed the tree, as confirmed by inspecting Lean compiler output. Both slow attempts were stopped. Explicitly storing both numbers before constructing a lookup function removed that repeated work. The finiteAt theorem proves all three fields agree at every round. This sharing affects only the Lean comparison.

## Evidence and cost

| Check | Observed |
|---|---|
| Two atoms with all subsets of facts and single-premise signed rules | 1,024 programs, 3,072 cuts, 1,312 true, 208 false and 528 undecided atom results |
| Local tables | 262,144 assignments, 1,319 satisfying equality, 295 spurious, 1,024 distinct correct assignments, 720 with alternative supporting orders |
| Independent implementations | All 1,024 producer results and all 789,504 checker decisions agree, including 3,072 extra multi-premise checks. 2,474 accepted with heights |
| Comparison with native Lion on raw queries | 6,144 observations agree |
| Common toggle edits | 15,360 comparisons, 512 ties, 9,392 impossible including 3,872 possible for each world separately |
| Public games and independent history expansion | 131,072 games, 23,177 wins and 25,386 trees. 2,113 tied families. First actions alone hide branches in 888 families |
| Proof audit | 84 axiom-free results, 101 rejected type-preserving changes |
| Standalone demonstration | 72 combinations compared with the imported program |

[The measurement](prices.mjs) assembles and executes both compared implementations. Keep the same game input checks, independent validation of game certificates and trees, ordered indexed plans, verdicts, minimum toggle sets and replay. Omit unmatched explanation selection on both sides. The old solver's trace and the new table are different evidence formats. Comparing results does not imply that exchanging evidence formats is compatible.

| Scope | Prior nodes / sites / bytes | New nodes / sites / bytes |
|---|---:|---:|
| Matched applications | 3,227 / 194 / 14,849 | 3,637 / 252 / 16,337 |
| Clause computation and verification only | 781 / 37 / 3,385 | 799 / 65 / 3,212 |
| Original applications before trimming | 3,447 / 211 / 16,150 | — |

The shared game and tree checks alone cost 1,159 nodes and 96 sites. The new clause representation, solver and checker add 693 nodes and 57 sites. The separate observation helper and direct enumeration demonstration cost another 498 and 221 nodes outside the matched measurement. The mathematical development adds six files. No reduction in the cost of the production language is claimed.

For a family of 2^256 trees both indexed implementations need nine memo entries. Four requested indices agreed. Internal evidence fell from 1,741 bytes to 82, in addition to the same 320-byte game certificate. For twelve independently editable inputs it grew from 72,151 to 487,590 bytes. Representing each possible world separately displaced the earlier parallel representation. The bitmask examples have small bounded inputs. They do not establish scalable editing or general authority checking.

## Consequence and replay

A common mathematical object answers the question and supplies a program. The extra test to rule out circular support is itself a new rule. Separate this cost from that of the world representation and the caller's choice of what to ask. Test whether solving and validation can share the very same local rule before extending its use.

From the repository root with the pinned dependencies and Lean 4.21.0 available run

```sh
bun .lion/research/rank/parcel.mjs clear clear 1
bun .lion/research/rank/parcel.mjs clear clear 1 tamper
bun .lion/research/rank/observe.mjs '[[[0]]]'
bun .lion/research/rank/exhibit.mjs
LION_RUNS=3000 bun x vitest run --config .lion/research/rank/vitest.config.mjs
bun .lion/research/rank/verify.mjs
```

The browser page embeds the same code. The finite comparisons are independent of the full package reconstruction. No production source is changed.
