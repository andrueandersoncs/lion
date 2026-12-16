# Does rejecting the opposite condition identify the right one?

**GF.RIVAL** · The [first test](../forced/report.md) left 1,077 positions unmeasured and gave every one free credit. Completing those tests and trying one more kind of alternative leaves **at most 2,031** of 5,752 positions recoverable under the local rules. That falls short by 801 even before adding the solver, contracts or corrections. This is a limit on a method of reconstructing the current implementation. A new specification or a change of representation can alter what is forced.

## A real comparison

In [the ordering function](../../../packages/core/src/logic/terms.ts#L913), the guard is `value === null`. Its logical reverse fails three checks of the left operand of `instanceof`. Testing `!(value)` instead passes. The [executable comparison](live.mjs) checks the original and both alternatives inside a copy of the enclosing declaration and in the module. The accepted alternative changes how Lion orders zero and the empty string. It changes valid callers, including the default sort.

| Lion expression | Original | Alternative |
|---|---|---|
| `["value/compare", 0, true]` | 1 | −1 |
| `["value/compare", 0, -1]` | 1 | −1 |
| `["array/sort", ["quote", [0, -1]]]` | [−1, 0] | [0, −1] |
| `["value/compare", 1, true]` | 1 | 1 |
| `["value/compare", null, true]` | −1 | −1 |

A distinguishing input is an extra obligation. [Jha and colleagues, section 4.3](https://www.microsoft.com/en-us/research/wp-content/uploads/2016/12/icse10_synthesis.pdf#page=5) use an oracle to resolve disagreement between remaining candidates. [Petrovic and colleagues, sections 3.2.1 and 3.2.2](https://homes.cs.washington.edu/~rjust/publ/practical_mutation_testing_tse_2021.pdf#page=5) distinguish compiler rejections from edits with equivalent behavior. [If-T, Basic Narrowing](https://users.cs.utah.edu/~blg/publications/apples-to-apples/gg-pj-2025.pdf#page=11) separates several kinds of narrowing. I used the indexed passage on positive and negative tests. The source location was unavailable for a direct open. The local measurements rely on TypeScript itself.

## The same positions under three methods

The first study had tied agenda labels. This follow-up compares three methods on one set of inputs. Checking the missing files alone could distinguish the incomplete measurement from both extensions. Testing new alternatives too distinguishes all three.

| Method | No qualifying check | Accepted alternative | Maximum free removal |
|---|---:|---:|---:|
| Original incomplete alignment | 1,077 | 2,331 | 3,421 |
| All files with the earlier alternatives | 0 | 2,936 | 2,816 |
| Same files with truth and falsity alternatives | 0 | 3,721 | 2,031 |

1. [Restore origins](align.mjs) by marking authored positions before the four binding expansions. Require each origin exactly once in order. Remove the marks and check the complete expanded source and position map. Of 432 additional runtime positions, 170 admit an alternative and 262 reject it. The other 4,675 remain pinned. The ordered original diagnostic table and first comparison must match the first study.
2. [Recheck extraction](tools.mjs) using the metrics project's 228 original roots. The 24 retained handwritten modules expand to identical source, including eight modules importing replaced bootstrap files. A second check with the retained roots and the replacement declarations yields the same diagnostics. Both accept 435 changed declarations and reject 210. All 645 originals pass. This checks local types against two sets of declarations. The executable boot was checked separately in GF.SEED.
3. [Change the shape of the test](expand.mjs) only after a failed reversal, at a direct strict comparison with null or undefined on its right. Keep the original operand and both branches. Of 785 such positions, 385 admit the ordinary truth test only, 392 admit its negation only and eight admit both. Each position can eliminate at most one opportunity. All 785 admit an alternative. The 3,140 cloned checks required 60 additional checks in the actual enclosing files. A failure of the original can never count against the candidate.

The forecast of remaining room after alignment failed. The 2,816 positions fall 16 short of the conservative 2,832 requirement but exceed the 2,800 figure without the directional surcharge. The second result is below both. At the conservative count, even free removal of 2,031 sites leaves 22,783 of the original 29,310. This estimate holds every other site fixed and assumes exact recovery through disclosure of coordinate values and these local checks. It does not bound a different design, a more informative acceptance predicate, or actual implementation cost. No position is claimed as an achieved removal.

## The monotonicity claim

[The proof](../../proofs/rival/Rival.lean) fixes the accepted original. Enlarging the set of admissible programs can only remove sufficient disclosures. A strict increase in the minimum cost requires that every previously cheapest disclosure fail. A single new alternative can force at most one additional position. The check covers 19 axiom-free results and rejects 14 altered definitions at the same signatures. A syntactic alternative may obstruct reconstruction without changing an observation on any tested input.

[The finite comparison](law.mjs) checks all 2,187 nested pairs of sets of three-bit assignments containing 000 and all eight disclosure masks for each pair. Of these pairs, 1,678 lost a previously sufficient disclosure and 1,417 required strictly more positions. In 115 the minimum increased without any newly mandatory single position. In 237 a new mandatory position appeared while the minimum stayed fixed. The exhaustive result concerns the finite model. It does not certify the TypeScript checker.

The next design must address a larger class of choices together. Retain the counterexamples as controls for any future proof of guard or ordering equivalence. A method that simply accepts fewer source programs needs to explain the new evidence, who supplies it and how much it costs.

## Replay

Use the root and toolchain in the [package proof](../parity/report.md). The combined replay also reruns GF.FORCED, using the same diagnostic table for both studies.

```sh
bun .lion/research/rival/verify.mjs
LION_RUNS=3000 bun x vitest run --config .lion/research/rival/vitest.config.mjs
```
