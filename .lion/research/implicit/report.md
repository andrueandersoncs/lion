# When the next reply can be inferred

**GF.IMPLICIT.** All 469 package files match the reference under the pinned compiler. The fixed rule in [language.mjs](language.mjs) omits 3,178 of 3,905 explicit choices of which reply to use. The author still chooses every group and its order. A name change can silently change an effect. The strongest count of independent control choices therefore remains unresolved.

## Definition and example

For an ordered list of at least two computations, select the first reply satisfying the question, or the last reply if none does. Use each result once. Failure, divergence or a skipped call has the same consequence as at that position in the corresponding original expression. The three explicit forms ask for the first falsy ($all), truthy ($any) or non-nullish ($present) value. Write $q for an inherited choice. These expressions are source notation, to be elaborated before evaluation.

```ts
$q(take(0), take(1), take(2))
```

With replies null, 0 and 7, this expression consumes two and returns 0. Using $all consumes one and returns null. Using $any consumes all three and returns 7. Recording the calls distinguishes all three even when a client ignores their values.

[Modular implicits](https://arxiv.org/abs/1512.01895) supplies the example of elaboration from evidence. [On the Naturalness of Software](https://cs.uwaterloo.ca/~m2nagapp/courses/CS846/1171/papers/hindle_icse12.pdf#page=1) motivates testing how far conventions transfer. The rule was fixed before scoring on both sets. No classifier was fitted. Knowledge of earlier results means neither source is an unseen project.

The compiler erases all policy names before making proposals. It uses operator precedence for unparenthesized mixing, the sign and subject of comparisons, recognizable predicate calls and the consumer of the answer. For example two equalities on the same subject suggest alternatives. The compiler generally requests a first falsy reply inside a test and a first present reply for a payload. A miss stays explicit at the point of use. [The controls](controls.mjs) show why this is only a convention. Replace a call to isValid with a call to valid, both returning true. For the implicit pair of this call and fail(), the first spelling calls fail and the second skips it. The notation burdens maintainers with checking inferred effects after changes.

## What the measurements support

| Authored cost | Reference | With inference |
|---|---:|---:|
| Code and specification inputs | 255 | 257 |
| Syntax nodes | 580,803 | 580,093 |
| Bytes | 4,691,475 | 4,705,915 |
| Physical lines | 168,282 | 168,555 |
| Raw cognitive score | 20,156 | 15,233 |
| Each short-circuit link charged, then each override and policy definition | 16,011 | 11,811 |
| Existing homogeneous chains charged once, then each override and definition | 14,919 | 11,811 |
| Each group charged once on both sides, including implicit uses | 14,919 | 14,989 |

[The census](inventory.mjs) includes all 172 handwritten core modules, 27 authored extractor modules, 52 specifications and four other data files. The core rule succeeds on 2,584 of 3,232 groups. In the extractor it succeeds on 594 of 673. The [score](score.mjs) charges both compiler files with 67 control sites and three policy definitions in addition to the 727 overrides. The migration is included in the compiler. The comparison harness is separate. Each of the 727 single omissions changes the emitted code. The effect on a particular returned value could still be invisible.

The forecast of falling short of a quarter under the first count failed. The savings are 26.23% there and 20.83% under the second count. In the last count the cost rises by 70. The cognitive score treats a short circuit as a control site and an application as a call. It misses the effort to recover the implicit policy. The underlying public language, runtime, proof obligations and user programs are unchanged, including libraries, solver costs and external operations.

[Inference.lean](../../proofs/implicit/Inference.lean) proves exact recovery of nested questions and handler and continuation preservation for any predictor on erased syntax and position. For the fixed tree, omitting a wrong proposal's correction violates exact reconstruction. To require an override for a semantic property even when all other sites are allowed to change, every assignment with that default must violate the property. Two wrong policies can cancel when observing one Boolean and still change a returned object and trace. Twelve axiom-free results and eleven rejected mutations exercise these distinctions. The proof costs 301 lines and 11,449 bytes. It assumes pure classification. The parser is checked by round trips, tests and the separate [actual package theorem](../parity/report.md#what-the-package-proof-means).

## Reproduce

Use the [pinned environment](../parity/report.md#evidence-and-replay) at the repository root.

```sh
d=.lion/research/implicit
scratch=$(mktemp -d)
bun "$d/system.mjs" emit "$scratch/lion"
bun run --cwd "$scratch/lion/source" ./generate.mjs "$scratch/second"
diff -qr --exclude dist "$scratch/second/packages/core" "$scratch/lion/restored/packages/core"
bun "$scratch/lion/restored/eval.mjs" '["number/add",2,3]'
bun "$d/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
```

The export migrates the pinned checkout once. [The generator](generate.mjs) uses only the exported input and TypeScript. The independent comparison checks all 497 inputs, including 413 core files. A clean build checks the full package and all 57 published files. The six examples agree across 14 presets and 24 native reports. Six properties run at 3,000 trials each. A reflected lambda exposes 338 characters of source through object/call-method on the pinned Bun host, so the public artifact check matters even without a custom callback.
