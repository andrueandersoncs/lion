# What can a named question replace?

**GF.SHARE** · Explicit sharing removes 3430 of 29310 control and comparison operations. Sharing expressions alone can save at most 7208 when counting each root separately.

The previous [implicit program](../match/report.md) could change the meaning of a comparison when a binding moved. The alternative here names a repeated question explicitly, charges an application each time, and never infers an effect from the surrounding code. The language for the questions has no binding constructs.

## Semantics

[Li and Thompson](https://kar.kent.ac.uk/30770/1/fase.pdf#page=1) identify shared syntax and the substitutions for individual clones. [Flatt](https://www-old.cs.utah.edu/plt/publications/popl16-f.pdf#page=1) motivates checking binding across expansion. [TreeRePair](https://www.sciencedirect.com/science/article/pii/S0306437913000963) motivates counting definitions and applications separately and checking argument counts. Compression without a semantic argument would be insufficient.

A template may use numbered holes, parentheses, negation, comparisons, short-circuit sequences and conditional expressions. [The interpreter](direct.mjs) evaluates each hole at the point where the question requests it. For example, `$0 === $1 || $0 === $2` asks for operand zero again when the first answer is false. The two reads can differ. An exception may prevent a later request. Eager argument passing and memoizing a result both have counterexamples.

The [compiler](language.mjs) specializes each operation to the caller's lexical context. It checks the boundaries of all operands and the expanded expression after parsing. An initial implementation checked a mutable table, then allowed a later definition to introduce a binder. A regression property failed before taking a private snapshot and passes after the change. Another check rejects unparenthesized mixtures of nullish and logical operators even when the TypeScript parser admits them. This check adds four controls to the first measured version. Arbitrary nested applications in operands are outside this authoring grammar.

[Share.lean](../../proofs/sharing/Share.lean) proves on-demand interpretation and expansion agree for operand and relation handlers that can change state, throw or suspend. The theorem for the parsed language allows composition of templates. Seventeen axiom-free results and fifteen rejected changes check the proof. Lexical resolution, TypeScript parsing and the JavaScript call stack are outside the model. [Executable comparisons](replay.mjs) cover 4,026 inputs over 183 templates and 12,286 additional failures injected at reachable reads and operator hooks.

## Selection and its limit

[Mining](mine.mjs) replaces a repeated expression by a name and its distinct operand texts in order of first occurrence. Larger eligible expressions are considered before their children. A surviving pattern must save more sites than its own definition costs. The selection is greedy. It may miss a better set of overlapping patterns. In 167 modules 2,864 calls replace 7,100 controls and relations. Charge 546 inside the templates, 183 headers and 77 for the direct evaluator and compiler. Two optional accesses hidden by reusing argument syntax are charged separately. This leaves 25,880 sites instead of 29,310. Including the one-time search brings this to 25,937. The library has 723 formal parameters and the source supplies 10,300 actual arguments. These arguments include operands already required by the original expressions. Charging all of them as extra decisions would yield 36,903.

Even a perfect search in this grammar would miss a quarter. [Independent enumeration](bound.mjs) finds 17,093 sites within 9,885 maximal expression trees. When each tree needs at least one primitive or application, 7,208 is an upper bound on savings before paying for any library. A quarter requires 7,328. Even granting four hidden optional accesses for free would be insufficient. This bound does not apply across separate trees. Joining conditional statements to their tests raises the theoretical ceiling to 12,267. That result motivates the [next experiment](../branch/report.md).

The program rebuilds all 497 inputs in the wider distribution. The paired build checks the complete package under the [fixed-context argument](../parity/report.md#what-the-package-proof-means). User syntax, runtime execution, solver, evidence and host assumptions remain unchanged. Code and specifications together fall from 580,803 to 574,170 adjusted syntax nodes, with bytes rising from 4,691,475 to 4,728,843. The separate proof adds 348 lines and 13,107 bytes.

```sh
d=.lion/research/sharing
bun "$d/system.mjs"
bun "$d/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
```
