# Which answers can a program save?

**GF.CELL** · One local binding gives all 590 trees but changes the proof of a question. A private result cell also handles arbitrary data in the model. The three translations add ordinary work. Keep the direct conditional for Lion.

## Why reopen the previous lower bound?

[GF.TERM](../term/report.md) ruled out 90 behaviors with a grammar that offered no way to use a reply twice. Lion already supplies lexical bindings. Testing one such binding can identify exactly which assumption made the previous result possible. The competing path is to derive database views together with their updates. [Loncaric, Ernst and Torlak, figure 1](https://homes.cs.washington.edu/~mernst/pubs/generalized-synthesis-icse2018.pdf#page=2) distinguish query synthesis from maintaining the added state. That path requires a representation law for each persistent update. Here a private cell lasts for a single decision. It needs no new database policy.

[Bergstra, Ponse and Staudt, equation 50](https://arxiv.org/pdf/1010.3674#page=31) give the relevant expansion under memorizing evaluation. [Moggi’s rules for let](https://www.cs.cmu.edu/afs/cs/user/crary/www/819-f09/Moggi91.pdf#page=13) require a value condition to justify substitution. Evaluate the condition once and keep its reply, even if the program intentionally asks the same question again later. [Pitts and Stark, pp. 34–36](https://www.cst.cam.ac.uk/~amp12/papers/operfl/operfl.pdf#page=34) show why it matters what a function can observe about local storage. Try to recover the introduced location through a program generated at runtime. These are checks of selected passages.

## The three programs

[The implementation](language.mjs) builds the following expressions. Here p ⇒ q skips q when p is false. Negation of p abbreviates p ⇒ false, and conjunction of p and q abbreviates the negation of p ⇒ (q ⇒ false).

1. Save the Boolean result of the test as b. Take the conjunction of b ⇒ yes and (b ⇒ false) ⇒ no. Looking up the local variable again is safe if its value remains unchanged.
2. For other result types, initialize a local cell. A write evaluates the selected branch, stores the result and then returns false. Evaluate (test ⇒ write(yes)) ⇒ write(no) and read the cell. Only one write executes for a Boolean test.
3. Move the test and both branch expressions into separate zero-argument closures created outside the cell’s scope. Pass them into the procedure and call them only on demand. The extra procedure calls can consume visible work.

[Cell.lean](../../proofs/cell/Cell.lean) proves equality of finite trees of public requests with arbitrary Boolean replies, successful returns, failure and blockage. It proves the Boolean rule and a result rule conditional on the guard and both branches having the same public behavior for every initial cell value. The lifted model satisfies the latter condition by construction. A separate countermodel reads the private value instead of the intended outer value. In a pure two-sort language with no operation converting a Boolean into a choice of payload, an induction proves that the output payload is independent of the Boolean. This lower bound permits lexical bindings. It excludes conversions, higher-order selection and storage. [The audit](audit.mjs) verifies 18 axiom-free results twice and rejects 20 mutations. The proof adds 298 lines and 10,156 bytes.

## How much the programs cost

[The comparison](check.mjs) uses the same 590 trees and both kinds of result. For each possible two-bit sequence, run once without failure and once with failure at each possible position, including the final payload request where present. Compare each translation with the original in public Lion. There were 21,240 Boolean comparisons and 18,880 payload comparisons. All agreed. Among the 7,080 Boolean and 9,440 payload reference runs, 4,368 and 6,728 respectively reached the intended failure. All 90 previously excluded trees were tested. One request named x can return true and a second x can return false. Keeping the previous x globally changes the two-request answer to true.

| Source over 590 trees | JSON scalar occurrences | Conditional or implication occurrences | Compact JSON bytes |
|---|---:|---:|---:|
| Direct Boolean | 10,166 | 1,596 | 76,869 |
| Saved Boolean | 27,722 | 9,576 | 254,025 |
| Inline Boolean cell | 30,914 | 3,192 | 258,813 |
| Suspended Boolean cell | 45,278 | 3,192 | 412,029 |
| Direct payload | 12,352 | 1,596 | 96,543 |
| Inline payload cell | 33,100 | 3,192 | 278,487 |
| Suspended payload cell | 47,464 | 3,192 | 431,703 |

The count includes each literal and name, including the callbacks. It is a program comparison. The generator, measurement code and proofs are additional work. No reduction in the whole implementation is credited.

## Where the concrete language separates them

[Public programs](scope.mjs) construct the spelling of an outer variable inside Lion. The original reads 8, returns an escaping closure that can see the outer variable and updates it to 9. The inlined cell reads null and leaves the outer variable at 8. Suspending the expressions outside the new scope repairs these observations. Writing false to the dynamically named saved Boolean in a chosen branch can cause the expansion to evaluate a failing alternative as well. A write that leaves the binding true gives the expected control.

For both Boolean inputs, when the selected branch calls the identity function, the first successful step limits are 1, 2, 2 and 4 in table order. The test checks every smaller nonnegative limit and the reported failing step. This distinction survives the scope repair.

The decisive case applies a lambda with a Boolean conditional to r(?x) with one fact r(1). All four existential queries give one answer. The direct proof succeeds trivially. The saved Boolean returns an implication as its evidence. Both cells fail to prove the existential. With an empty relation all four queries return no answers. In [ordinary implication](../../../packages/core/src/evaluation/special-forms/logic.ts#L1128) only literal false skips the conclusion. A goal object triggers the first write, then the structured implication triggers the second. [The conditional](../../../packages/core/src/evaluation/special-forms/cond.ts#L58) instead asks the question. The proof over Boolean replies never assumed these cases were equal.

All twelve forecasts matched. The new resource does remove the earlier restriction in its model. It neither shortens these programs nor preserves the evidence contract. Test future reductions by deriving more than one observation from a single definition and counting the full implementation, including any necessary treatment of open expressions.

## Replay

Use the [pinned toolchain](../parity/report.md#evidence-and-replay) at the repository root.

```sh
d=.lion/research/cell
bun "$d/check.mjs"
bun "$d/scope.mjs"
bun "$d/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
```
