# Which assumptions does this proof need?

**GF.DOMAIN** · [Prior work and predictions](../parity/prior-art.md#gfdomain) · [Project register](../../../factory/project.json) · [Comparison](../parity/report.md)

Suppose x must be an integer and y may be real. Ask whether `x = 0` and `2y = 1` can both hold. Lion gives the witness `(0, ½)`. Yet a submitted proof can persuade `proof/valid?` that the same problem has no solution. It splits on `x ≤ 0` or `x ≥ 1`. The high case contradicts `x = 0`. In the low case the proof calls y an integer. This makes `2y = 1` impossible. It establishes a different claim.

The [current split checker](../../../packages/core/src/logic/certificate.ts#L833) checks the two extra constraints exactly, then lets each child interpret its own declarations. A changed declaration in only one branch is enough. [GF.SIGNS](../signs/report.md) preserves this public behavior. The isolated variant here changes it. No production file was edited.

## One question, three uses

Fix a well-formed proof tree P whose nodes are tagged `split` or `linear`, with the tag optional for a linear proof. Let the world I be the set of names guaranteed integral. Ask whether P checks with **the same** I at every node. An invalid derivation can fail for every I. Otherwise let R contain the nonzero names in each split expression and in each combined row where the proof asks to tighten. Form the weighted combination **before** taking names. Each step contributes its surviving names even if no later step refers to it. The rule is

> P checks under I exactly when R is a subset of I.

An empty R is different from failure. For a fixed derivation all arithmetic and matching are independent of the world except these tests. A split requires its own premise and both children. Conjunction unions the requirements and propagates failure.

* **Explain.** R is the unique least sufficient set of integer assumptions. [Independent replay](read.mjs) lists the section of the tree and step responsible for each one.
* **Check.** A reader can recover R using existing validation alone. Try the full inventory. If it succeeds, withdraw each name once, always starting again from the full inventory. The names whose withdrawal changes the answer are exactly R. This costs at most one more check than the number of names.
* **Ask what would change it.** All successful additions must contain the missing set `R ∖ I`. For a successful proof, a withdrawal invalidates it exactly when the withdrawal touches R. Granting an assumption may change the problem. These answers convey no authority to grant it.

Two useful limits follow. First, adding `x+y` and `x−y` eliminates y before tightening. Using every mentioned variable would reject a valid step. Second, suppose there are two alternative proofs from `2x = 1` and `2y = 1`, one tightening each equation. Each single withdrawal from `{x,y}` leaves a proof. Withdrawing both leaves none. A question about **any** proof has two minimal sufficient sets. Treating it like a fixed proof falsely returns the empty set. Keep both alternatives if the user asks which changes affect the answer. A previously selected proof remains observable.

## What was tested and decided

Preserving valid proofs and rejecting changes in the question have priority over saving space. A witness reproduces the defect but cannot distinguish five explanations. Measuring repeated declaration size leaves six. The [eleven examples](cases.mjs) separate all six, including changes needed only for a split, inherited assumptions hidden two levels down, a harmless extra declaration, genuine absence, cancellation and failure. The project register records the expected agreement of two readers, failure under alternative proofs, shorter encoding of repeated declarations, acceptance of solver proofs, rejection of false claims, successful Lean audit, loss of parity and failure of the provisional quarter screen before measurement.

[The variant](repair.mjs) checks local declarations and the authority of the original question in one traversal. Every declared integer is available only if licensed at the root. Only the variables actually used for splitting and tightening require that license. The map at the first split is present whenever recursion occurs because the nonempty split expression needs an integer variable. A nested split keeps the original root map. This implements the prediction about a second check by testing its result against the conjunction of the two original checks on the corpus. It avoids copying the proof in the installed checker. A caller must still bind the root itself to the intended problem. This experiment does not authenticate a caller's root.

| Policy | Observation motivating the choice |
| --- | --- |
| Accept each branch independently | Four false acceptances in 49 checks, including a missing y declaration at the root |
| Require literal equality throughout | Rejects `extra` and `omitted` even though the proof never uses the disputed permission |
| Overwrite all declarations before checking | Admits `weaken` and `malformed` although the local proof fails |
| Intersect with every intervening declaration | Would lose `intermediate` where the root and the step both license y and the middle node does not use y |
| Keep local checks and also require root permission | Changes those four decisions, accepts 41 of 49 and keeps all 33 solver results |

The [comparison](system.mjs) compiles the altered authored program in a temporary directory. It checks all generated targets and confirms that exactly one of 413 core inputs changes. All 52 generated files match, 328 checks pass and three compiler stages agree. The public call is evaluated in source and in the compiled package. The four changed answers disqualify this variant from the package parity result.

| Fixed derivations | Proofs | Inference calls | Assignments tested | Accepted | Single withdrawals that break success |
| --- | ---: | ---: | ---: | ---: | ---: |
| Independent examples | 11 | 32 | 48 | 16 | 20 |
| [Solver output](generated.mjs), 11 splits | 33 | 77 | 88 | 44 | 33 |

All 136 outcomes, required additions and single withdrawals agree. The [structural proof](../../proofs/domain/Domain.lean) covers arbitrary finite derivations in the model, requires a complete inventory and a faithful reader, proves the integrality of a split over a common positive denominator and establishes conditional soundness assuming valid arithmetic implications and contradictory leaves. The [audit](audit.mjs) checks 27 results and rejects 38 typed changes. Three results are axiom free, one uses proposition extensionality, seventeen also use quotient soundness, and six additionally use classical choice. The JavaScript reader uses BigInt intermediates with safe integer inputs, valid sort maps and finite acyclic JSON trees in that syntax. For example, giving the low branch of `extra` the unknown kind `test` makes the independent reader reject it. Production routes a non-split tag to the linear checker and accepts that example. Malformed tags lie outside the agreement claim. The structural proof does not certify the native parser, every arithmetic operation or host execution.

## Costs and remaining question

[Lossless encoding](language.mjs) removes repeated maps equal to the root and records their preorder positions. It preserves absence and disagreement. After charging the positions, the 33 emitted proofs use 16,248 bytes instead of 16,886. A nested valid example falls from 1,592 to 1,396 bytes. A proof without repeats costs five extra bytes. Round trips preserve JSON fields and array order. They need not preserve object insertion order, so this is only a measurement of an alternative encoding. The installed format stays intact.

The full altered implementation takes 557,330 nodes, 24,197 sites, 24,917 with the strict charge, and 4,641,684 bytes. That is 86 nodes, five sites and 389 bytes more than GF.SIGNS. Installing the independent reader would add another 1,202 nodes, 84 sites and 6,076 bytes. The question and encoding module has 567 nodes, 27 sites and 3,274 bytes plus its imports. These are separate research instruments. The migration takes 283 nodes, one site and 2,538 bytes. Checks use 4,744 nodes, 120 sites and 25,846 bytes, properties 3,578 nodes, 77 sites and 16,688 bytes. Lean adds 363 lines and 13,447 bytes. No performance gain follows from the byte count.

This result derives an explanation and changes from ordinary checking **for one derivation**. The next comparison must allow evidence to change while retaining the chosen witness, its order and the price of recovering it. A set of necessary facts alone loses those observations. No result here authorizes changing production.

```sh
bun .lion/research/domain/cases.mjs
bun .lion/research/domain/cohort.mjs
LION_RUNS=3000 bun x vitest run --config .lion/research/domain/vitest.config.mjs
bun .lion/research/domain/verify.mjs
dest="$(mktemp -d)/lion"
bun .lion/research/domain/system.mjs "$dest"
```
