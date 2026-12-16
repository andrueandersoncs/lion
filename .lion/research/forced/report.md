# When does the next step determine its own test?

**GF.FORCED** investigates the largest remaining categories in the working [seed implementation](../seed/report.md). A branch that is safe for one value can skip a required call for another. In the original Lion implementation `array/sort` checks whether its comparator was supplied. The two local replacements below pass the same TypeScript checks. Each changes public behavior.

| Guard at [array.ts line 208](../../../packages/core/src/modules/array.ts#L208) | Descending sort of [1,0] | Ascending sort with a visible callback | Omitted comparator | Zero as comparator |
|---|---|---|---|---|
| `before === undefined` | [1,0] | [0,1], calls (0,1) | [0,1] | LogicError |
| `!(before === undefined)` | [0,1] | [0,1], no call | LogicError | [0,1] |
| `!before` | [1,0] | [0,1], calls (0,1) | [0,1] | [0,1] |

The [live test](live.mjs) runs three private builds on the actual expression. TypeScript 5.9.3 accepts every version in a cloned declaration and in the complete enclosing module. An undeclared identifier fails with code 2304 in both checks. Zero is a malformed comparator. The descending and ascending cases are valid. This establishes a public difference at a retained slot. It does not claim the same for every other accepted change.

## Prior work and choice

The [earlier screen](../consumer/report.md) treated a rejected reversal as an opportunity before accounting for subsequent removals. [Lifty, section 5.1](https://cseweb.ucsd.edu/~dstefan/pubs/polikarpova%3A2020%3Alifty-extended.pdf#page=19) restricts casts to keep repair constraints independent. In Lion, a refinement at one call may justify another. [Guard analysis in Elixir, section 3.2](https://arxiv.org/pdf/2408.14345#page=31) separates success from absence of errors. [Rendel and Ostermann, section 3.1](https://www.informatik.uni-marburg.de/~rendel/unparse/rendel10invertible.pdf#page=3) and [Narcissus, algorithm 1](https://www.cs.purdue.edu/homes/bendy/papers/Narcissus/narcissus.pdf#page=18) derive readers within a specified domain. On untrusted inputs the response outside that domain still needs specification. [Lubin and colleagues, figures 8 and 9](https://jlubin.net/assets/icfp20.pdf#page=17) propagate example constraints between holes. Equal results need not determine an interaction.

The original agenda compared deriving tests across the runtime against deriving validators from evidence producers. The latter must separately account for malformed proofs, child proofs and the authority of the live basis. Estimate the broad bound first. The original outcome labels were different criteria for the investigation. Both questions had a largest group of one. Those labels do not justify a ranking by information gain. The practical reason to choose the guard question was its reach across the whole implementation. The next measurement must compare candidate methods by common observable outcomes. The original agenda and missed forecast remain in the ledger.

## Two different mathematical problems

For a public reply, intersect the permissions of every world that can give that reply. A decision is possible when every reachable reply has some action in its intersection. It is uniquely determined on reachable replies precisely when each such intersection is a singleton. An unobservable reply creates no obligation. This gives a direct interpreter for binary actions, including failure when a hidden conflict prevents a common decision. The constructive proof assumes decidable equality of replies and decidable common permission for one action. The complete classification also needs an enumeration of reachable replies and decidable masks. The finite enumeration supplies these.

A different problem asks which parts of a complete program to specify. Fix the retained text, an original accepted Boolean assignment and the admissible completions. If changing just coordinate i is allowed, every set of fixed coordinates determining the original assignment must include i. For independent permissions those disclosures suffice. Coupled constraints can require more. This statement concerns positions fixed to their original values. Introducing a new constraint that selects many of them at once is a different design with its own cost.

[The executable oracle](oracle.mjs) compares enumeration against intersection on 512 three-world cases. There are 356 impossible, 100 unique and 56 ambiguous. In 60 cases each world has some action but no common policy exists. Counting differences on unreachable replies introduces 28 spurious ties. Of 32,768 sets of four-bit assignments containing the original all-zero vector, 15,871 need more disclosures than the isolated alternative count. All 16 independent products attain that bound. Permit either no changes or exactly two changes. Each single flip fails but any three disclosed bits are needed to rule out all pairs. The largest gap is three.

[Forced.lean](../../proofs/forced/Forced.lean) connects both claims to [the earlier disclosure theorem](../../proofs/parity/Choice.lean). The audit checks 28 axiom-free results and rejects 16 changed definitions with the original signatures. Two preliminary mutations dropped a parameter or invalidated the proof syntax. The corrected controls preserve the signatures and the disjunction structure. The model assumes the chosen relation on programs. It gives no proof that TypeScript captures program behavior.

## What could disappear?

The [scanner](guards.mjs) charges every selector, arm and operand. Only the immediate predicate operation of a statement or conditional expression may disappear, plus an optional receiver, call or element operation. A use of a staged question costs one. Its implementation stays. Parentheses do not change that rule. An embedded conditional keeps its own charge. Short circuits retain their grouping. Compare positions and complete text after restoring the residual templates. This checks arguments in order and rejects repeated or permuted formal slots.

[Replay](diagnostics.mjs) repeats 15,216 local checks plus 244 additional checks in place on the 122 pairs for which the original clone failed. The ordered 7,608 results have the same digest as GF.CONSUMER. A candidate must determine the original spelling among the alternatives passing this local test. The alternatives are the full test and its logical complement, or optional and ordinary access. Retain an explicit choice for every accepted alternative. Local acceptance is a necessary obstruction only under this specific reconstruction rule. It need not imply acceptance by all other project checks. An equivalent variant can still obstruct identical source reconstruction.

| Positions | Candidates | Accepted alternative | Rejected alternative | Unaligned | Maximum free saving |
|---|---:|---:|---:|---:|---:|
| Statement | 4,261 | 2,155 | 1,771 | 335 | 2,106 |
| Conditional expression | 260 | 137 | 90 | 33 | 123 |
| Optional access | 586 | 39 | 483 | 64 | 547 |
| All handwritten runtime | 5,107 | 2,331 | 2,344 | 432 | 2,776 |
| Retained extraction tools | 645 | 0 measured | 0 measured | 645 | 645 |

[The comparison](screen.mjs) grants every uncertain position and rejected alternative a free implementation. The four unaligned files have a second compiler transformation. The result includes no inferred savings in the baseline implementation. With 24,814 charged sites including directional choices, a quarter off 29,310 requires removing 2,832 more. Even a free implementation of all runtime candidates surviving this screen falls short. Including all other tool candidates gives 3,421, contrary to the registered prediction. The allowance for unmeasured positions is decisive. Test those next before deciding whether to implement a joint solver.

## Reproduce

Use the pinned Bun and Lean toolchain as in the [preservation report](../parity/report.md). Run from the repository root.

```sh
bun .lion/research/forced/verify.mjs
LION_RUNS=3000 bun x vitest run --config .lion/research/forced/vitest.config.mjs
```
