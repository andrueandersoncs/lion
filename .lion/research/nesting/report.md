# What can sharing a whole group of requests save?

**GF.NESTING** · Keep the full language and vary only the set of positions allowed to share a definition. If every conditional arm is still charged, even free definitions confined to connected expressions fall short by 237 sites. A word of operations shared across a function has more room. The word by itself leaves the operands and control structure unspecified.

## Decision and expectation

[GF.JUDGMENT](../judgment/report.md) brought local and current checks under one definition but the two generated routes did not pay for the new apparatus. [GF.RESIDUAL](../residual/report.md) compared only disjoint spans. It discarded a chance to use another rule inside a request for an opaque operand. Until the scale of that opportunity is known, a compiler for another pair of operations has lower information value. Inverse execution can find a program producing a given result. The old program already establishes existence. Here we need to know how much shared structure could pay for itself.

The [research basis](../parity/prior-art.md#gfnesting) records the alternatives, assumptions and predictions. [Koes and Goldstein, listing 1](https://www.cs.cmu.edu/~dkoes/research/near_optimal_insn_select.pdf) and [Bowers and colleagues, equation 15](https://arxiv.org/pdf/2211.16605) motivate counting nonoverlapping choices and preserving choices inside arguments. [Engelfriet and Vogler, page 80](https://ris.utwente.nl/ws/files/6562639/Engelfriet85macro.pdf) and [Matsuda, Inaba and Nakano, section 3](https://www.kb.is.s.u-tokyo.ac.jp/old-users/kztk/web/papers/kztk_pepm2012.pdf) distinguish input occurrences from output parameters. [Cao and colleagues, figure 11](https://cseweb.ucsd.edu/~npolikarpova/publications/popl23.pdf) separate use cost from definition cost. [Rocha and colleagues, section IV A](https://zwang4.github.io/publications/cgo19.pdf) include additional costs of calling a shared function.

Start with [the seed alone](../seed/report.md#full-cost), before the earlier expression and direction transformations. The three retired modules stay out of every variant. This leaves 24,623 control and comparison sites in 196 TypeScript modules, 3,532 in 52 specifications and 79 in the bootstrap, or 28,234 in total. An inferred quarter of the original 29,310 requires at most 21,982 sites. This experiment would have to save another 6,252. It compares a projection of the implementation and leaves the package, support code and costs of all user operations unchanged. It supplies no new implementation.

## What the bounds count

[Host](regions.mjs) and [specification](specs.mjs) traversals each preserve the order of distinct syntax occurrences within each group. They independently match the [original control and comparison categories](../match/census.mjs). The specification check includes 488 functions and 42 constants. The 328 proof obligations are unchanged and remain outside this execution count. Comments, arguments, host effects, scheduling and theorem complexity cannot be inferred from a word of operator labels.

Keep every branch statement, loop, exception arm, switch case and each of the 1,072 specification cond choices. The second pass also retains each conditional expression. No specification in this inventory uses an additional if form. Inside each group project only the remaining labels in syntax preorder. Relation names in the two languages stay distinct. The order of this projection is a convention for recording the static program. Execution remains reply dependent.

- An expression includes its directly connected tests. Parentheses preserve connectivity. An opaque call starts separate groups for its operands. In `!(x === f(!(y < z)))`, the two negated comparisons can each form a group. A single replacement of the outer source span precluded the inner replacement.
- A statement can reach through intermediate expressions. A nested statement or function starts its own region. In Lion, split at the entries of a block and at the individual tests and arms of a conditional list.
- A body includes all statements of a function. TypeScript starts a new region at each nested function, with one outer region per module. The specification side uses a function or constant definition including its nested lambdas.

Each nonempty region with n unprotected positions needs at least one literal or application. Savings therefore cannot exceed n − 1 before definitions and implementation costs. The disjoint TypeScript replay recovers 7,135, including 425 in the retired modules. Nesting raises 6,710 to 6,781 for the retained TypeScript. The specifications add 918.

[Selection](select.mjs) also measures a flat dictionary of words of length two through eight. Each occurrence costs one and each installed definition of length k costs k + 1. With m matching starts including overlaps, charge each possible use one plus (k + 1) / m rounded down to thousandths. Any realizable use count u is at most m. At most the full definition is charged, giving a lower bound on cost and an upper bound on savings. The cheapest prefix either ends in a literal or in one of the matching words after the cheapest compatible prefix. To choose a concrete dictionary, delete currently installed definitions that do not repay their cost and repeat. The independent reader checks all positions, matches and charges in the selected solution. The selection can miss an optimum.

| Retained choices | Scope | Groups | Free unrestricted ceiling | Free up to eight | Fractional ceiling | Selected savings |
|---|---|---:|---:|---:|---:|---:|
| Statements and cond | Expression | 11,616 | 7,699 | 7,668 | 6,274.702 | 5,922 |
| Statements and cond | Statement | 10,770 | 8,545 | 8,498 | 6,835.318 | 6,383 |
| Statements and cond | Body | 4,352 | 14,963 | 14,235 | 10,327.448 | 8,671 |
| Also conditional expressions | Expression | 11,103 | 6,015 | 5,986 | 4,797.210 | 4,502 |
| Also conditional expressions | Statement | 10,212 | 6,906 | 6,874 | 5,428.229 | 5,039 |
| Also conditional expressions | Body | 4,189 | 12,929 | 12,343 | 8,921.977 | 7,436 |

One of twelve predictions failed. The fractional expression ceiling under the first charge still leaves room for 22 whole sites beyond the goal. The selection falls short by 330. Under the stronger charge, even an arbitrary free expression rule falls short. For bodies, the stronger selection covers 15,096 occurrences with 5,609 uses, 492 headers and 1,559 operations in definitions. The 7,436 apparent savings leave room for 1,184 additional decisions before missing the threshold. Even one extra choice per use would leave 1,827 savings. The flat word bound does not cover recursive definitions, words with gaps or costs shared across different words.

## Checks and critique

[Lean](../../proofs/nesting/Nesting.lean) proves the regional bound and coarsening law, the fractional inequality for a complete dictionary, and ordered substitution with state, trace, refusal and errors. Clearing a bit before reading it can prevent success. Reading it once and reusing the answer after clearing it misses a refusal. The 21 results require no axioms. [The audit](audit.mjs) rejects 18 changes that preserve types. These proofs assume a correct list of occurrences and supplied argument programs. The independent inventory checks that premise for these files. The proof does not identify an ordered program from its labels.

[Exhaustive enumeration](tiny.mjs) checks all 255 binary words through length seven and 225 pairs of words through length three. None of the 12,772 segmentations has positive net savings. A selector that never installed a rule would have passed that part. The additional test through length ten includes all the original single words. Of 2,047 words and 695,467 segmentations, 474 words admit positive savings and the selector misses the optimum on 114 words. Nine copies of the same symbol can use the triple three times at total cost seven. Selection saves zero there. Every fractional bound agrees with exhaustive pricing. Ten properties ran 3,000 times each.

Retain the body result as a test of scope. The representation still has to supply the structure of the questions, the operands of each relation, and the branches to visit under each reply. Treat a marker for an independent decision as a cost wherever it appears. A smaller serialization cannot by itself answer which decisions disappeared.

## Replay

From the root with the pinned dependencies and Lean 4.21.0 on PATH run

```sh
d=.lion/research/nesting
bun "$d/screen.mjs"
bun "$d/tiny.mjs"
bun "$d/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
```
