# One comparison rule across the solver and the proof checker

**GF.SIGNS** · [Prior work and assumptions](../parity/prior-art.md#gfsigns) · [Research register](../../../factory/project.json) · [Whole assessment](../parity/report.md)

If Lion knows which signs the difference between two quantities may have, it can derive how a comparison behaves when denied, reversed, scaled and combined with another comparison. This removes independent choices in seven host files and three Lion specifications. It costs more code to express those choices once and reproduce all ten existing interfaces than to leave the arithmetic alone. A second result matters more for correctness. Two checkers that use the same rule can confirm the same false statement.

## Run the comparison

```sh
bun .lion/research/signs/verify.mjs
LION_RUNS=3000 bun x vitest run --config .lion/research/signs/vitest.config.mjs
dest="$(mktemp -d)/lion"
bun .lion/research/signs/system.mjs "$dest"
bun "$dest/restored/eval.mjs" '["number/greaterThan",1,0]'
bun run packages/cli/src/bin.ts --read-only -e "$(bun .lion/research/signs/native.mjs --split)"
```

The last command returns true for a refutation of a satisfiable problem. The standalone build under `source` has no dependency on the displaced clauses. It compiles into `restored`. The setup and measurements use a reference checkout and shared dependencies. The test keeps production unchanged at `377bac0c42ec2cbccbf5e6eecebe6adaeceb6390`.

## What had to stay independent?

For `a ≥ b` the permitted signs of `a − b` are zero and positive. Denying the proposition leaves only negative. Reversing the arguments changes the sign and preserves zero. These are different operations. With the three signs represented by bits 1, 2, 4, both operations and all six ordinary comparisons follow from membership. The empty set and the full set cover impossibility and absence of a restriction.

The [executable definition](law.mjs) computes the possible signs of independent sums and products using representatives −2 through 2. Independent positive and negative values can cancel, or either may dominate. Unit representatives alone miss 14 of the 128 binary images. This finite set is sufficient for those **local** operations. It cannot preserve correlation. For a shared value `x − x` is always zero. Nor is it a bound for solving a conjunction. For example the smallest positive integral solution of `2x = 3y` has x = 3.

Multipliers must take every allowed value of a normalized premise to a nonnegative value. Negative multiples of equality are safe. Zero times a strict inequality contributes equality. Among 225 weight trials, 17 give a different result when the test ignores zero coefficients in a valid combination containing a zero multiple of a strict line. Other combinations with zero weights are outside this count. Integrality needs a separate premise. From `x > 0` one may obtain `x ≥ 1` for integers, while one half defeats that step over the reals. Type checking, exact coefficients, rounding, proof order, rendering and the choice of a branch all remain obligations. The [compiler](project.mjs) specializes the common rule at 18 uses. An early attempt removed a necessary separator in the authored source even though the expanded output compiled. The source is now parsed as well.

## Why this test and how it could fail

S29.A1 calls for a reason to remove an independent rule. S32 also requires retention of public behavior. Testing zero alone leaves all five proposed explanations possible. A test of ordered plan evidence addresses a different question and [prior examples](../cuts/report.md) already separate a sufficient reason from a chosen proof. The sign, weight and correlation cases distinguish the five arithmetic models. We predicted exact regeneration across at least two host and two specification files, agreement on certificates, and a shared fault affecting three or more files. We expected a net local increase and a combined improvement over the seed package under the ordinary charge. The stricter quarter reduction was predicted to fail. These forecasts and the missed certificate prediction are recorded separately in Lion.

* The [Lean development](../../proofs/signs/Signs.lean) has 35 checked results. All 34 typed substitutions cause proof failures by the end of the checked prefix. The audit does not localize each error to a particular theorem. Two results use no axioms, three use proposition extensionality, ten also use quotient soundness and twenty additionally use classical choice. This does not verify arbitrary TypeScript code generation.
* The [finite oracle](oracle.mjs) checks 152 basic observations and 128 binary images, with 384 single-bit flips of result masks. [Native tests](native.mjs) cover 2,025 weighted trials including 104 invalid weight and relation combinations repeated over nine constant pairs (936 rejected trials) and 588 contradictions, 342 integer cases with 68 failures of divisibility and 8,550 integer points, 12 sort assignments including six mixed cases, 54 public comparisons and five strict intervals.
* [Fault injection](fault.mjs) deliberately retains equality when denying `≥`. The unaudited version changes SMT and two verified specifications. Both arithmetic checkers and `proof/valid?` accept `0 ≥ 0` as a contradiction. The separately written `isFalseConstant soundness` obligation stops compilation.
* With the correct sign rule the original and regenerated packages still accept the split refutation of `x = 0, 2y = 1` with x integer and y real. The high side `x ≥ 1` is impossible. The low side `x ≤ 0` admits `(0, ½)`. Changing just the low child's declaration of y to integer makes the proof pass. [GF.DOMAIN](../domain/report.md) tests exactly which assumptions this tree needs.

## Whole cost

Inputs include the libraries, solver, host, compiler, shared definitions and all generated-code instructions. A site is a control or comparison occurrence under the [accounting procedure](cost.mjs). The stricter column charges every guarded selection and restores the displaced arithmetic decisions. Neither site count measures how many independent concepts a programmer must learn.

| Runnable implementation | Syntax nodes | Sites | Strict sites | Source bytes |
| --- | ---: | ---: | ---: | ---: |
| Reference | 580,803 | 29,310 | 29,310 | 4,691,475 |
| [SEED](../seed/report.md) | 559,163 | 24,782 | 24,814 | 4,655,785 |
| [COMMIT](../commit/report.md) | 572,317 | 24,911 | 25,556 | 4,728,418 |
| Combined before arithmetic | 556,109 | 24,172 | 24,814 | 4,639,871 |
| Combined with sign rule | 557,244 | 24,192 | 24,912 | 4,641,295 |

The combined implementation replaces three handwritten extraction modules with a bootstrap for 148 compiler definitions. It removes 186 question uses and 40 exit uses already counted in the other transformation. Before adding the arithmetic projections it retains 2,977 questions, 1,444 exit uses, 909 open responses and 1,551 guarded selections. The arithmetic projections save 459 nodes, 78 sites and 5,661 bytes in consumers. The compiler adds 1,594 nodes, 51 sites and 7,085 bytes. Counting both sides of each projection, five external names and six relations adds 47 sites. The net price of the sign rule is **1,135 nodes, 20 sites and 1,424 bytes**. The strict charge increases by 98. Prefer the combined version before arithmetic on source size alone. Only the final row has this study's complete package verification.

Separately, migration takes 5,012 nodes, 201 sites and 24,164 bytes. The study's checks take 8,316 nodes, 236 sites and 44,521 bytes. Its property tests take 3,031 nodes, 92 sites and 14,037 bytes. Lean adds 425 lines and 14,481 bytes. The implementation still trusts the pinned Bun, Node, TypeScript and Effect environment. Changing the compiler adds build work. No runtime speedup or reduction of user obligations follows.

The [build](system.mjs) reproduces all 52 targets with 328 checks and three identical compiler stages. All 413 inputs, 469 package files and 57 published files match, as do six example clients and the three observed thresholds 1,346, 814 and 1,053. The package substitution argument includes composition under the pinned host. Exact reproduction retains defects. The [inventory](../seed/coverage.json) accounts for all 1,668 entries, including 40 unresolved general claims. The procedure supplies no independent semantics for the whole public language. The stricter reduction is 15.01% in sites, with 4.06% fewer nodes and 1.07% fewer bytes. Even the provisional quarter screen fails. S32 remains open.
