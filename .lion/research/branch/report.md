# Sharing a question and the branch it selects

**GF.BRANCH** · On 29310 control and comparison operations the full program removes 7403 after counting every call, definition and compiler. A separate choice per conditional call reduces this saving to 3061.

This program meets the fixed-context preservation test. Its explicit site count falls 25.26%. It remains unclear whether that many independent choices disappeared. A named comparison that also chooses an arm can still communicate two decisions. The whole implementation loses 1.58% of its adjusted syntax nodes and grows 1.13% in bytes.

## Executable contract

A question has unevaluated arguments. A guarded question has two more inputs, the two caller continuations. Evaluate its test in the caller. If it throws or suspends, propagate that result. If it returns, run only the selected arm. A missing negative arm completes normally. Leave both arms in their original lexical scope. In a sequence, continue after normal completion and propagate any other exit unchanged. [Danvy and Filinski](https://www.ccs.neu.edu/home/shivers/cs6983/papers/danvy-filinski-mscs92.pdf#page=1) distinguish work resolved by transformation from residual operations. [Dybvig](https://3e8.org/pub/scheme/doc/Writing%20Macros%20with%20Syntax-case.pdf#page=1) motivates preserving the lexical identity of terms supplied at each use.

For example, the following named operation asks for a tag again only when the first comparison failed. A getter can return a different tag or throw on that second read.

```js
$whenAnySameSame(record.tag, "one", "two") return record;
```

Here the operation has test `$0 === $1 || $0 === $2`. The actual library is generated from [the selected operations](mine.mjs). A suffix distinguishes templates with different argument positions or source layout. These names belong to the implementation language. Public Lion input is unchanged.

[The interpreter and compiler](language.mjs) share one decision grammar with [GF.SHARE](../sharing/report.md). A branch is parsed as a statement. All its operands must remain complete expressions on expansion. An initial parser admitted a bare mixture of nullish and logical operations. The compiler now rejects these cases even where TypeScript parsing succeeds. No nested macro calls inside an argument, new binders, delayed host callbacks or inserted exception handlers are needed in this distribution.

## Results and limits

The upper bound for separate expressions was 7,208 sites. The prior experiment showed a reason to change which operations can be shared. The new grammar joins an if with its condition. A forecast that the quarter threshold would remain out of reach on the explicit count failed.

| Cost item | Count |
|---|---:|
| Baseline including 52 specifications, libraries, solver and extractor | 29,310 |
| Removed occurrences of original controls and comparisons | 14,812 |
| Residual operations including two hidden by repeated argument syntax | 14,498 |
| Applications, of which 4,342 select arms | 6,252 |
| Definition headers | 250 |
| Controls and comparisons inside definitions, including 105 arm selections | 820 |
| Compiler, adapter and direct execution, including the 13 primitive cases | 87 |
| New total | 21,907 |

[Independent accounting](charge.mjs) checks the correspondence of all 5,888 if statements, including 609 transformed guards nested under other conditionals and 210 with explicit alternatives. The check reconstructs every call, declaration and occurrence count without using the miner's reported counts. All 16,487 actual arguments and 937 formal argument slots remain obligations. Many of these operands already existed in the baseline.

The one-time mining program adds 81 more control sites, giving 21,988, six above the largest integer at or below 75% of the baseline. Including unchanged theorem bodies instead gives 24,666 against 32,069. Charging another selection at each guarded call gives 26,249. Doing so for every application gives 28,159. Charging all arguments solely to the candidate gives 39,331. These are separate sensitivities. Names such as `$whenSame` and `$whenDifferent` occur 2,232 times in total. Whether those should each count as an independent comparison and a separate branch matters. The 250 definitions have 170 distinct expression texts after normalizing whitespace. The representation carries formatting overhead because the public artifacts must match exactly.

The alternative's adjusted size is 571,609 nodes against 580,803. Count the parsed body of each template, remove artificial statement wrappers and comma-expression nodes and charge one identifier per named statement. Counting all the parser scaffolding gives 582,241. Authored bytes rise from 4,691,475 to 4,744,683. All runtime code, host operations, solver work, public program sizes and user proof obligations are unchanged. The new compiler needs TypeScript and the pinned host. The proof of branch composition adds 361 lines and 14,372 bytes, in addition to the expression proof.

## Proof and replay

[Branch.lean](../../proofs/branch/Branch.lean) proves equivalence against every state and completion test for possibility and nonvacuous guarantee, including nonlocal exits and composition. It instantiates the expression theorem for actual named guards in the model. Nineteen axiom-free results survive replay and fourteen mutated statements fail. The proof starts from parsed statements with resolved bindings. [Two executable contexts](effects.mjs) cover continuation, break, return, identity, throw, fallthrough and 51 injected failures. The direct template interpreter agrees on 5,500 executions and 16,112 forced failures.

[Whole-package preservation](../parity/report.md#what-the-package-proof-means) follows by comparing all generated files at the fixed host boundary. The compiler uses a separate source distribution and no original module fallback. The 497 original inputs, 469 files in the complete core build and all 57 published files agree. The independent comparison of the six tasks runs on the complete builds. The finite observation vectors have narrower coverage than the full package argument.

```sh
d=.lion/research/branch
scratch=$(mktemp -d)
bun "$d/system.mjs" emit "$scratch/lion"
bun run --cwd "$scratch/lion/source" ./generate.mjs "$scratch/again"
diff -qr --exclude dist "$scratch/again/packages/core" "$scratch/lion/restored/packages/core"
bun "$scratch/lion/restored/eval.mjs" '["begin",["relation","b",["n"]],["fact",["b",7]],["define","w",["proof/prove",["b",7]]],["define","first",["proof/valid?","w"]],["retract",["b",7]],["array/make","first",["proof/valid?","w"]]]'
bun "$d/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
```
