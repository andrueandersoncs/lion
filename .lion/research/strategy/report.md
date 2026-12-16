# Conditional plans from the same rules as queries

**GF.STRATEGY** · [Executable compiler](solve.mjs) · [Independent checker](check.mjs) · [Proof](../../proofs/strategy/Strategy.lean) · [Rule semantics](../signed/report.md)

One rule evaluator matches 131072 finite planning cases and all 421 grant inputs. The new mathematical result is an equivalence between guaranteed public interaction trees and positive derivations in the same interpreter that handles signed questions. It includes termination, the least worst-case number of commands and all optimal first moves. This result covers finite fully presented games. A new implementation of unrestricted Lion still needs its own parity and simplicity evidence.

## An example you can execute

You need to return the old value of a private bit. It may be zero or one. A sensor can report the bit without changing it. Its report decides which value you can safely return.

```json
{
  "states": 2,
  "initial": [0, 1],
  "answers": [[0], [1]],
  "commands": [
    [[0, 0, 0], [1, 1, 1]]
  ]
}
```

States, answers and commands are indexed from zero. Answer i is correct in each state listed at position i. An edge lists a private source, public reply and private target. Initial knowledge and answer supports are sorted sets. Commands may offer several outcomes, including repeated replies. A legal return works for every currently possible state. A legal command has at least one outcome from every such state.

The compiler gives the starting knowledge atom 0. Reply zero leads to atom 1 for state zero alone. Reply one leads to atom 2 for state one alone. It writes three clauses in the [same language](../signed/language.mjs).

```json
{"atoms":3,"inputs":[],"rules":[[0,1,2],[1],[2]]}
```

The last two clauses are unconditional. The first needs both to succeed. The decision table lists the compatible states, least worst-case commands left, and all best first choices. A nonnegative choice is a command. Return i is encoded as −1−i. The first row therefore says to read once, and the next two rows say what to return.

```json
[[[0,1],1,[0]],[[0],0,[-1]],[[1],0,[-2]]]
```

If the sensor replies zero in both states, its only rule becomes `[0,0]`. A plan that repeats the read cannot guarantee termination. The entry is now `[[0,1],null,[]]`. A missing transition from one state also defeats a guarantee. Empty knowledge is an invalid planning input. The historical grant adapter reports its separate inconsistent-input response.

## Decision, prior work and proof

[Strong planning under partial observability](https://www.sciencedirect.com/science/article/pii/S0004370206000075) requires success despite nondeterminism. [Chatterjee et al., theorem 3.4](https://lsv.ens-paris-saclay.fr/~doyen/papers/Algorithms_for_Omega-regular_Games_of_Imperfect_Information.pdf#page=7) explain the role of information sets in decisions under imperfect information. Here the public objective is to stop with one answer valid everywhere still possible. We retain a command only if every world can respond. Each distinct public reply creates one successor containing all compatible targets for that reply. This allows future decisions to depend on the report and rules out branching on a hidden fact. [Bryant’s decision diagrams](https://www.cs.tufts.edu/comp/150FP/archive/randall-bryant/bdds.pdf#page=1) could reduce representation cost but cannot decide which observations distinguish worlds.

[Hofmann, Neukirchen and Rueß](https://spinroot.com/spin/symposia/ws16/SPIN_2016_paper_21.pdf#page=1) extract checkable strategies from fixed point iteration. A finite plan admits a simpler local check here. Give an immediate answer cost zero. A command costs one plus the largest successor cost. If any successor has no finite plan, its cost is infinite. The table must give the minimum at each row and list every choice attaining a finite minimum. It includes reachable successors of all enabled commands, even suboptimal ones. The checker derives those successors directly from the raw game and validates every row. It imports no search procedure. A rank decrease proves progress, and the local minimum rules out every cheaper choice. A null row admits no answer and every legal command has a null successor.

[Strategy.lean](../../proofs/strategy/Strategy.lean) imports [Core.lean](../../proofs/unified/Core.lean) and [Signed.lean](../../proofs/signed/Signed.lean). Theorem `derivable` equates layer d+1 with a public tree taking at most d commands and meeting the goal in every compatible world under the original guarantee semantics. A terminal answer is available at layer one. A command requires every reply group at the previous layer. Conversely their solutions assemble into a single continuation keyed by reply. A consistent local rank table gives exact thresholds by induction. Theorems `optimal`, `impossible` and `ties` give the observations above, and `checks` proves that first-discovery ranks meet the same local law.

The proof assumes nonempty information sets, an exhaustive finite list of atoms and legal decisions, exact groups for all possible replies of enabled commands, and decidable atom and reply equality. It establishes tie membership. JS construction, parsing, ordering, serialization, resource limits and variable costs remain separate obligations. All 25 results passed without axioms. An initial mutation changed a conjunction into an equality and broke a proof binder. The auditor rejected that test. The replacement preserves the conjunction but wrongly enables the sensor everywhere. All 20 semantic mutations failed.

## Evidence at matched observations

[Direct enumeration](oracle.mjs) expands public strategy trees, with a separate compatible endpoint per path. It increases the horizon and stops a branch when the same endpoint set repeats. A later successful subtree could replace the earlier one. At the root this would strictly improve the worst-case bound. Each of 65,536 possible binary two-command transition tables was evaluated under each of two contracts. Both states are initially possible.

| Allowed answers | No guarantee | One command | Two commands |
|---|---:|---:|---:|
| Only state zero accepts a return | 57,719 | 4,527 | 3,290 |
| Each state accepts its own return | 50,176 | 15,360 | 0 |

All 131,072 depths and complete sets of first decisions matched, including 1,273 ties. The independent checker accepted all tables and rejected 20 damaged results, including a winning but slower plan and a dropped optimal decision. Eight properties passed 3,000 trials each. The binary test also checks the inventory and a closed formula independently.

[Grant comparison](compare.mjs) checks all 421 starting families against the original Lion, observational and finite programs. It checks the each-world and shared witnesses, hypothetical removal, 1,148 ordered leaves with duplicates and refusals, and possibility and guarantee. There were 210 possible and 20 guaranteed successes. The original policy must revoke the reported source. Permitting another choice adds 30 guarantees. For example, if only A is possible and the report always says B, a free actor can ignore it and revoke A. We retain the original constraint. The [adapter](grant.mjs) supplies the domain predicates and separately preserves ordered occurrences. A reachability proof alone would lose them.

## Cost and limits

Against identical external games, rank tables used 4,297,453 bytes and the signed evidence excluding its compiled basis used 22,116,860 bytes. The input games themselves take 16,647,168 bytes. Both figures exclude the shared external basis, and compilation produced 8,835,470 additional bytes of intermediate rules across the runs. Removing a full trace also removes the ability to inspect its exact intermediate stages. The decision certificate preserves the stipulated depth and choices. Full history inspection would require recomputation or keeping more data.

| Required component | Syntax nodes | Control sites | Bytes |
|---|---:|---:|---:|
| Existing signed evaluator | 1,263 | 47 | 5,911 |
| Game validation and compilation | 785 | 33 | 3,295 |
| Independent checker | 572 | 28 | 2,756 |
| Driver | 86 | 2 | 359 |
| Grant adapter | 510 | 13 | 2,349 |
| Separate enumeration oracle | 859 | 48 | 4,969 |

The [cost driver](cost.mjs) measures the full matrix. A preliminary sample taking every 64th matrix fixed the low six bits of the command table. We replaced it with the full population. On Bun 1.4.3, arm64, median of seven runs after one warmup, all 131,072 searches with certificates took 1,744 ms and independent verification took 615 ms. Direct enumeration of just the initial answers took 117 ms. This timing includes different deliverables and concurrent machine load. Proof code adds 595 lines and 21,711 bytes. Information sets can grow exponentially. Keeping every decision has a cost even if one plan would suffice.

**Decision.** Keep the derivation and independent certificate test. There is no additional fixed-point solver for guaranteed action in the running evaluator. The compiler and checker still have to define grouping, legality, prices and complete alternatives. We have demonstrated smaller decision evidence, with extra code and a slower result in these small cases. The next comparison should cover a real planning family with weighted one-use actions, safety after each step and the existing scale requirements. No change to the production package follows.

## Replay

Run at the repository root with locked dependencies and Lean 4.21.0 on PATH.

```sh
d=.lion/research/strategy
g='{"states":2,"initial":[0,1],"answers":[[0],[1]],"commands":[[[0,0,0],[1,1,1]]]}'
cert=$(bun "$d/run.mjs" "$g")
bun "$d/run.mjs" "$g" "$cert"
bun "$d/verify.mjs"
bun "$d/cost.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
```
