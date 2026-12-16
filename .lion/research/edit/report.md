# What happens when a comparison changes?

**GF.EDIT** · Two of 8 matched operator changes were inside shared rules. Changing both definitions would alter 1320 applications. No historical case demonstrated a single shared policy change. The stronger question of behavior is unresolved by these observations.

## Why check changes?

The [previous implementation](../branch/report.md) reconstructed the package. Its count changed markedly when a named test and branch counted as separate choices. Appending more names might improve convenience yet would give a plain dictionary the same opportunities. [Kim, Sazawal, Notkin and Murphy](https://web.cs.ucla.edu/~miryung/Publications/esecfse05-clonegenealogy.pdf#page=1) tracked duplication over time in two Java projects. Recurring text can evolve separately. [Jackson](https://people.csail.mit.edu/dnj/articles/concept-essay-onward-2015.pdf#page=1) motivates asking what capability a concept supplies in an actual scenario. I used the task of changing one comparison without changing the others. This tests a specific maintenance claim. It cannot measure how much easier a good name is to understand.

A reviewer counted 4,019 available replacements among 6,207 interventions. This was known ahead of the execution check. The new test checks that changing a name alone actually compiles to precisely the one replacement at every such call. The separate history test froze a library before the subsequent revisions. The prediction in Lion was that less than a quarter of changed operators would admit a joint change.

## What changed in history

[History replay](history.mjs) learns 196 definitions from 129 handwritten core modules in b5434f15a781e999210214dddaac96eefa2563dd. Take the 24 subsequent first-parent changes touching packages/core/src through 377bac0c42ec2cbccbf5e6eecebe6adaeceb6390. Check the parent tree at each step and account for unchanged users as well. The library with descriptive names and a dictionary with opaque identifiers of the same length both reconstruct all 334 distinct eligible file contents with 15,127 applications in total. Names correspond bijectively. This controls for choice of labels. It does not compare to a separately optimized compression algorithm.

There were 217 changed paths summed over these revisions, representing 367 present file sides. Among the corresponding 12,748 old and 13,624 new comparison occurrences, 10,905 paired uniquely by file, enclosing named scope and exact operands including intervening whitespace. Of the rest, 769 old and 775 new occurrences were ambiguous even when a candidate matched. The remaining 1,074 old and 1,944 new had no such match.

Eight uniquely paired operators differed. Only two had an entire template span preserved apart from that token. Recompiling with the changed definition reached 51 users in the earlier model and 1,269 in the object store case. Both dictionaries produced exactly those changes. Only one match per group was observed. Requiring identical surrounding statements apart from the operator leaves **zero** cases. These observations cannot decide how often genuine changes of behavior would benefit from the library.

## Local changes and a check of the checker

[The independent expansion test](local.mjs) checks all 6,252 uses in the current 199 modules. Flip strict equality or inequality, or toggle the inclusion of an ordered bound. A single replacement exists for 4,019 of the 6,207 positions. Allowing whitespace differences gives 4,060. Another 192 distinct normalized mode and body combinations would be needed. These are interventions on source. Some may be unreachable in practice.

The structural comparison originally accepted a change from ++x to --x because the TypeScript child traversal omits that operator. It also missed a changed comment and a changed increment under a named condition. The repaired audit checks every intervening substring around all independently verified expansion spans. All seven controls now fail. The whole-package byte comparison already rejected differing outputs. The first property trial also showed that leading trivia inside a macro argument is outside its copied expression. The property now tests that boundary separately and places a comment inside parentheses to check preservation within the copied span.

## Decision and replay

Do not extrapolate the 25.26% site reduction to independent decisions. All observed differences among names here are reproducible by ordinary substitution. The [next study](../dual/report.md) uses the requested answer to derive a policy that must work across different uses. It tests both the observations the policy forces and those it leaves open.

```sh
d=.lion/research/edit
bun "$d/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
```
