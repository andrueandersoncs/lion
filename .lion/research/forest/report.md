# A public program is a proof of a guaranteed answer

**GF.FOREST** · [The interpreter](language.mjs) · [The proposal check](check.mjs) · [Theorems](../../proofs/forest/Forest.lean) · [Independent enumeration](oracle.mjs)

The same rules give every best plan, including 888 cases with more than one plan from the same first action. Here a plan means a deterministic finite tree of public decisions. Price is the maximum number of commands on any live path. The theorem concerns complete game tables and this observation of a plan. The program family, its grant application, edit selection and checks total 252 control and comparison sites. The earlier first-move system used 185. Neither system replaces all Lion operations.

## Run two examples

From the repository root with locked dependencies and Lean 4.21.0 on PATH, run

```sh
d=.lion/research/forest
bun "$d/run.mjs" "$d/slack.json" 0
bun "$d/run.mjs" "$d/slack.json" 1
bun "$d/run.mjs" "$d/permission.json"
bun "$d/grants.mjs"
bun "$d/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
bun "$d/cost.mjs"
```

[Two ways to finish](slack.json) starts at 0. Command 0 reveals which of two paths was taken. Reply 0 leaves state 1, requiring command 1 to reach an acceptable state. Reply 1 leaves state 2, which already accepts the answer. Command 1 there returns to 2. Both complete plans take at most two commands. At the first reply both must continue. At the second reply one can answer immediately or spend the spare step. Forcing the fastest choice everywhere excludes the second plan. Repeating the step twice gives a correct answer at cost three and fails the optimality check.

[Shared permission](permission.json) starts at 0 or 1. The first change reveals which one through the sensor. Either of the next two changes permits the necessary operation on **both** branches. There are two cheapest repairs, each costing two, followed by a plan taking two commands. Paying for permission at each occurrence overcharges the plan. Buying both permissions without the sensor leaves only report 7. The necessary actions then conflict. With both permissions and the sensor there are four execution paths but still only one policy. [The edit library](changes.mjs) checks every combination that could tie or beat the incumbent. Its price is the sum over the chosen set of public edits. For every cheapest feasible edit set it returns the complete family at that game's least depth. Depth does not break ties between sets. One issued program is shown per set at the requested zero-based index. A check of one program against its projected game does not certify that the original repair search was exhaustive.

## What the programmer supplies

A game gives the state count, a sorted nonempty set of possible initial states, an ordered list of answer supports and an ordered list of commands. Each command lists triples of source, public reply and destination. The list can repeat a triple. Each answer support is a sorted set. The optional repair library takes a list of positive integer costs and guards on each triple. The literal k requires edit k and its negative requires that edit to be absent. Changes are numbered from one. States, commands, replies and answers are numbered from zero. The application chooses which state distinctions are observable. We assume well-formed finite JSON input and enough memory and stack. An empty input to the grant application denotes inconsistent knowledge and cannot justify a plan.

One ordered rule concludes a question from its required subquestions. The question at a public history is the set of states still possible. An answer supported in every state gives a rule with no premises. A command with at least one transition in every state gives one premise for each distinct live reply. That premise contains the union of all destinations for that reply. A missing transition in even one state excludes the command. Keep one slot per distinct reply in order of first occurrence. Programs use `[move, [[reply, child], ...]]`. Command moves are nonnegative and answer i has move −1−i. Only reachable replies occur in a submitted proof. An arbitrary trial can also prescribe what it would do on an impossible reply. Such a trial can be executed and can fail.

* Erase labels and use the [signed rule evaluator](../signed/language.mjs) unchanged. Positive derivation layer d+1 means that some guaranteed answer is possible within d commands. The first such d supplies the optimum. The old rank and first-choice table, and even the signed evaluation evidence, are compared for exact equality.
* Keep labels and a remaining budget d. Emit every eligible rule in order, answers first, commands second. A child has d−1 commands left, even if it could win sooner. Take the ordered Cartesian product of all live child families. Count alternatives by addition and independent slots by multiplication. Store the family once per state set and remaining budget. Decode a requested position by mixed radix with the last child varying fastest.
* Check the rank table against the original command relation and reconstruct the proposed tree separately. Walk hidden transitions in the original order for execution. This is essential for unsuccessful attempts and duplicate replies. A table of guaranteed choices alone cannot expose those paths.

## Why this question came first

The [agenda, assumptions and forecasts](../parity/prior-art.md#gfforest) were recorded in Lion before running the comparison. [Dillig, Dillig and Chaudhuri, theorem 1](https://www.cs.utexas.edu/~isil/CAV14-extended.pdf#page=13) motivate an alternative of recovering missing source guards from safety obligations. Multiple safe predicates can retain different effects. Even a unique recovery would leave the user's question about later choices unresolved. [Ivrii et al., proposition 1](https://www.cs.toronto.edu/~meel/Papers/constraints16.pdf#page=7) motivate seeking two solutions agreeing on all the choices we proposed to keep. The previous first-move result gave a falsifiable place to look.

[Bonet and Geffner, equations 6 and 7](https://bonetblai.github.io/reports/aips00-incomplete.pdf) minimize the worst successor cost after a public observation. [Goodman, §2.5.1](https://aclanthology.org/J99-4004.pdf#page=14) represents alternative derivations and their ordered products. The budget resolves cycles for finite trees. [Grädel, Lücking and Naaf, proposition 6.4 and §6.5](https://lmcs.episciences.org/13205/pdf#page=21) explain why repair support, repeated costs and worst path cost require distinctions. [Fahrenberg and Legay, theorem 4](https://ulifahrenberg.github.io/Research/2022/fahrenberg22-fg.pdf#page=11) project a game with features to a particular configuration. We only specialize on a **known** public edit set. Specializing in advance on the hidden state gives the actor unavailable information.

## Evidence and limits

[Forest.lean](../../proofs/forest/Forest.lean) proves that the projected plans are exactly those realizable within a given finite budget. It uses the [game and signed layer results](../../proofs/strategy/Strategy.lean), requires complete legal rows, decidable equality on beliefs and replies, and distinct grouped labels for each enabled command. Unreachable continuations of the total interaction tree can use a bounded default derived from a live one. Specializing to the computed root rank gives all cheapest projected policies. The proof includes the sum and product laws for ordered occurrences, independent choices at equal beliefs and the lost continuation example. The [audit](audit.mjs) reports 20 results depending on no axioms and rejects 21 separately type-checked replacements. JavaScript memoization, decoding indices, edit search, parsing, work limits and ordered execution are outside those theorems.

| Comparison | Observation |
|---|---|
| 131,072 games | 107,895 losing, 21,064 with one optimum, 2,065 with two, 48 with four. Exactly 25,386 programs, with every position checked against independent history expansion and a separate binary calculation in the properties |
| Distinct first moves | 1,273 games with several optimal first moves and 2,113 with several optimal programs. In 888 games there were more programs than first moves. Some also had more than one first move |
| One continuation per public reply | Two answers at each of two distinct replies into the same state yield four trees. Merge the labels and two remain. Replaying 7,4,7 preserves all three occurrences |
| Nine shared entries at depth eight | Two replies at every level with two final answers give 2^256 trees. The first and last trees pass the independent check. Each has 256 leaves. Large counts and individual outputs still consume resources |
| 421 grant inputs | 210 possible successes, 20 guarantees, 1,148 ordered leaves. All six grant projections agree with today's Lion, the observational design and the finite model. Free choice after a read enables 30 additional cases |

[Grant ownership](grant.mjs) supplies both initial answers and the revoke commands. With no permission and no sensor output the actions for A and B are identical. The old owner and result of removing A still differ. Keep those facts and the explicit prescribed trial to recover the observations that the winning policy family omits. Ownership, the meaning of a reply and the chosen command to attempt cannot be reconstructed from a Boolean verdict.

| Authored JavaScript | Nodes | Control and comparison sites |
|---|---:|---:|
| Signed evaluator, game validation and independent rank checker shared by both | 2,087 | 137 |
| Earlier first-move solver and grant program including shared code | 3,130 | 185 |
| Current rule compilation, counts, indexing and replay | 1,025 | 47 |
| Current individual proposal check | 335 | 27 |
| Edit library | 422 | 27 |
| Current grant program including free selection | 532 | 14 |
| Current total including shared code | 4,401 | 252 |

The [measurement](cost.mjs) excludes the display driver (256 nodes and 11 sites), reference enumeration (916 and 65), tests and proofs from both runtime totals. The two program inputs occupy 101 and 201 bytes. Earlier grant code used 510 nodes and 24 sites. Full source cost rose. With concurrent repository work, one warm-up and the median of five passes over the 131,072 games, first-move search took 1,580 ms, counting took 1,554 ms and counting with every proposal decoded and verified took 1,728 ms. Treat these as a single host observation. There is no speed claim.

All eleven forecasts agree with their checks, including increased code and the limit on parity. The next discriminating question is whether one ordered rule can derive **both** the real Lion search and the independent validation of a possibly interrupted trace. A coverage certificate, the first minimum and every minimum have different observation requirements. Retain those differences when measuring savings.
