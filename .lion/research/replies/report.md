# What must be checked about a public action?

**GF.REPLIES** · A plan and its cost can be checked from the same rules used to find the plan. Omitting a required reply from those rules can fool both operations. Independent reconstruction catches a unilateral omission, including one that leaves the entire public price certificate unchanged.

[Program](language.mjs) · [Faults](adversary.mjs) · [Measured bundles](bundles.mjs) · [Combined theorem](../../proofs/replies/Keys.lean)

## An example a price cannot check

Start at 0 with one action. The three possible transitions are (0,7,1), (0,4,1) and another (0,7,1). At state 1 either answer works. There are two possible replies in order 7,4 and four cheapest public programs. The two uses of the same destination may answer independently. A correct program that chooses answer zero after 7 and one after 4 has three executions with answers 0,1,0.

Now omit the second reply from the compiled rule. Every state, price and first choice stays the same. There are only two programs now. One submitted tree omits the branch for 4. Its executions on the original game end in answer zero, a missing continuation and answer zero. Both search and verification pass this broken plan if they share the altered rule. A second translation of the original transitions rejects the disagreement. Repeating the identical fault in the second translation defeats this control.

## Decision

A change to the representation of editable worlds might reduce evidence bytes. It leaves this uncertainty about checking a plan intact. After [one step sufficed to compute and check signed rules](../balance/report.md), the public action still had three different implementations. Try a single interpretation of actions, then add an independent construction of the entire ordered rule table. Keep the independent proposal oracle for evaluation. Preserve malformed data, authority, hidden choices, command costs and allowed ties.

[Mebsout and Tinelli, pp. 3–4](https://homepage.cs.uiowa.edu/~tinelli/papers/MebTin-FMCAD-16.pdf#page=4) compare independently translated systems. [Krijnen and colleagues, §2.4](https://research-portal.uu.nl/ws/files/121604772/Krijnen2022_Chapter_TranslationCertificationForSma.pdf#page=7) treat a translation relation and its semantic consequences as separate obligations. [Mugdan and colleagues, theorem 1](https://ai.dmi.unibas.ch/papers/mugdan-et-al-icaps2023.pdf#page=2) bound classical planning costs by excluding cheaper plans. The public game uses worst-case depth and must handle every possible response. [Hofmann and colleagues, §3](https://spinroot.com/spin/symposia/ws16/SPIN_2016_paper_21.pdf#page=8) distinguish the choices a strategy may fix from the opponent's choices it must preserve.

[The forecasts](../parity/prior-art.md#gfreplies) require exact recovery on the game fragment, a failure for general signed rules, preserved public results and detection of the isolated fault, with a smaller implementation for each option. Only the size forecast with independent agreement failed.

## The executable rule

For each nonempty set of possible states, allow an immediate answer if it works throughout the set. Allow a command only if it has a transition in every possible state. List the distinct observed replies in order of first live occurrence and take all their destinations with each reply. Each reply is one required premise. Both executable variants keep the original input and recover all reachable alternatives afresh when checking a claim. They retain repeated transitions when computing traces.

Each move now has one interpretation for obtaining the best price, enumerating programs and testing a proposed program. To test a tree, read its move from the choices that fit the remaining deadline. Match children in the exact order of the replies. Test each with one less command available. The shorter branch can spend time its sibling needs. Checking one tree never needs to enumerate the rest. Getting one by index and evaluating a trial with missing branches remain separate operations.

Let n be the number of reachable questions, B = n+1. A program of minimum depth d has a positive price P = d+1. Its raw denial is B²−P. A loss has prices [B,0]. Reconstruct these two values from the offered depth for every question. Apply the signed step once to the entire proposal. Compare the supplied game, all ordered states, each price and every tied first choice with the regenerated fields. No price search runs in the checker. The reconstruction does fail on general signed rules. A single premise denying its own conclusion needs [2,3] and reconstructing a loss would give [2,0].

## What is proved

* [Groups](../../proofs/replies/Groups.lean) derives command legality, first observed order, uniqueness and complete successor membership from a finite ordered relation. It constructs a game with the premises of the earlier program theorem. Supply a complete state enumeration in canonical order.
* [Recover](../../proofs/replies/Recover.lean) proves that for positive premises and cuts d through n, P ≤ d exactly when R ≥ B²−d. This determines the raw denial R for winners. The loss result supplies zero. Rebuilding from true prices passes the checker. Passing at in-range claimed prices implies those prices agree pointwise with the computed minimum depths.
* [Proposal](../../proofs/replies/Proposal.lean) checks an individual tree exactly when it belongs to the generated family. With certified prices and distinct reply groups, this is equivalent to being a cheapest public plan.
* [Keys](../../proofs/replies/Keys.lean) connects recovery and proposal checking under finite naming. Arbitrary lists representing beliefs are not a finite type even over two states. The dictionary needs to recover only actual successors of represented beliefs. A complete list of keys and legal decisions for the resulting game is required. The theorem proves the combined check accepts exactly correct depths and a cheapest program. It does not certify the JavaScript construction of the key list, the decoder or the serialized row comparison.

Together there are 49 axiom-free results and 37 rejected type-preserving substitutions. The dictionary is a condition of the proof. Agreement between translations is a check against unilateral faults, with the original input and its validation still trusted.

## Measured consequences

| Scope | Nodes | Control and comparison sites | Bytes |
|---|---:|---:|---:|
| Original routines | 3,227 | 194 | 14,849 |
| Previous one-step implementation | 3,517 | 226 | 15,830 |
| Single interpretation | 2,997 | 174 | 13,041 |
| Independent reconstruction | 3,266 | 185 | 14,179 |
| Both packaged together | 3,274 | 185 | 14,217 |

The sole interpretation saves 230 nodes and 20 sites with a shared failure mode. Charging independent construction leaves 39 extra nodes and nine fewer sites. Both include the standalone [signed application](signed.mjs), finite rule computation, game and input validation, indexed family and trace code. The comparison preserves the earlier finite observation contract. The old internal signed trace is not a compatible interchangeable encoding. The complete Lion package is outside the measured scope. The second interpretation scans the current state list for each new destination and repeats selection for each reply. This has a different runtime cost from using a single map.

Both [measured programs](compare.mjs) matched 131,072 games, 292,420 rows, 23,177 winning instances, 25,386 ordered cheapest plans and 70,240 trace occurrences. Both rejected an altered root price in every game. The 2^256 family still takes nine memo entries and all four sampled indices agree. Both delayed choices remain. The signed application retained the 15,360 edit results and the 409,765-byte example at twelve inputs. The attacks include 15 malformed proposals, 13 bad certificates and two stale cases. In another attack, omitting a losing reply caused a false win.

These are two genuine deletions within the finite model. Cost verification reduces to one signed update. Program verification reduces to membership in the same choices that generate the family. Comparing the costs alone loses evidence about the meaning of an action. Keep the independent check as a comparison and the counterexamples as tests. The next decisive experiment must apply a proposed elimination to real Lion callers with the same public cost and authority boundaries.

## Replay

From the root with the pinned dependencies and Lean 4.21.0 available

```sh
bun .lion/research/replies/adversary.mjs
bun .lion/research/replies/bundles.mjs
LION_RUNS=3000 bun x vitest run --config .lion/research/replies/vitest.config.mjs
bun .lion/research/replies/verify.mjs
```
