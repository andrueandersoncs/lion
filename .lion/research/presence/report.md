# A complete Lion with inferred tests

**GF.PRESENCE and GF.PHASE** · The second version restores the whole Lion implementation and removes 1,803 explicit tests. The net saving is 3,528 of 580,803 authored syntax nodes (0.61%) and 233 of 16,011 charged control sites (1.46%). These measurements include the authoring compiler, correction list, file adapter, libraries, solvers, shared extractor and specifications. They fall short of a substantial overall simplification.

## Run the new implementation

Run from the repository root with the [pinned environment](../parity/report.md#evidence-and-replay). The export operation needs the original package for the one-time migration. The next command regenerates the 172 new source modules and copies all other package inputs from that distribution. It requires no code from the original implementation outside the distribution. Node declarations, TypeScript and Effect are linked from the installed dependencies. Regeneration needs a fresh output directory.

```sh
d=.lion/research/presence
scratch=$(mktemp -d)
bun "$d/system.mjs" emit "$scratch/lion"
bun run --cwd "$scratch/lion/source" ./generate.mjs "$scratch/again"
diff -qr --exclude dist "$scratch/again" "$scratch/lion/packages/core"
bun "$scratch/lion/eval.mjs" '["begin",["relation","edge",["x","y"]],["relation","pair",["x","z"]],["rule",["pair","?x","?z"],["edge","?x","?y"],["edge","?y","?z"]],["fact",["edge",0,1]],["query",["pair","?x","?z"]],["define","hypothesis",["assuming",["fact",["edge",1,0]],["query",["pair","?x","?z"]]]],["fact",["edge",1,0]],{"preview":"hypothesis","after":["query",["pair","?x","?z"]],"why":["why",["pair",1,1]]}]'
```

The preview starts with (0,0), the committed answer starts with (1,1), and the explanation for (1,1) cites the two edges in path order. These are the [observable distinctions found in the update study](../delta/report.md#public-order).

## What an author writes

A typed receiver supplies evidence about a possible missing value. Consider a local variable x whose declared type is a number or undefined. The [compiler](compile.mjs) reads an ordinary branch like this one.

```ts
if (x) {
  return undefined;
}
return x + 1;
```

Under the new notation the first arm is an early exit. The default interpretation inserts the test x === undefined. The original number 0 therefore reaches the addition. This source must be elaborated before executing it. Running it as ordinary TypeScript would change its meaning. An explicit comparison remains possible when the default would be wrong.

1. A direct operand of a conditional statement, conditional expression or Boolean chain can request a decision on a value. For a left-hand-side expression, consult its local type. Look for undefined first and then null. When both are possible, the retained comparison or a checked correction must resolve any disagreement.
2. In a conjunction the proposed test requires presence. In a disjunction it tests absence. For a conditional, a textual occurrence of the value in the first continuation suggests presence. Otherwise an early exit or an alternative expression suggests absence. The check uses spelling and can mistake shadowing or a substring for a use. This is a heuristic. Both arms and their order remain explicit.
3. For an operation on a receiver with a possible missing value, default to optional access. A strict access can still be required. Some receivers permit both operations with different effects. Each exception specifies a different insertion, including the empty insertion.
4. Elaboration applies a fixed set of corrections to those proposed choices. Corrections are indexed within a module in source order. An even number denotes a test and an odd number an access in the two-stage system. Editing the source can shift the numbering. This authoring hazard and the extra build dependency matter. The full comparison checks the current program, without offering a guarantee about future edits.

[Local type inference](https://www.cis.upenn.edu/~bcpierce/papers/lti-toplas.pdf#page=1) motivates asking what nearby evidence can reconstruct. [Pattern compilation](https://moscova.inria.fr/~maranget/papers/ml05e-maranget.pdf#page=1) motivates testing a receiver only once and reusing the outcome. [Bidirectional typing](https://www.cst.cam.ac.uk/~nk480/bidir-survey.pdf#page=1) explains why information needed for a later judgment may be available only after an earlier one. These are inspirations for the experiments. None guarantees that Lion's policies can be inferred.

## What is proved

[Guard.lean](../../proofs/presence/Guard.lean) proves that guards on a single observation are interchangeable in every continuation exactly when they agree on every admitted value. A classifier serves a family of tests exactly when two values it merges agree under every such test. Strict undefined, strict null, truthiness and optional access together require four control classes on the full domain. The remaining falsy values, including zero and false, can share a control class. Their original payloads still reach the continuation. Unavailable replies and failures bypass it. The theorem assumes pure classification, including no repeated receiver effect.

For a fixed simultaneous predictor and stable inventory of sites, pointwise corrections recover exactly the intended choices if every wrong proposal is corrected and no choice is made wrong. The set of differing positions is a minimum support under that representation. This result applies separately at each stage. It does not prove the two passes jointly optimal, prove TypeScript's analysis sound or justify erasing arbitrary branches. The [full package substitution proof](../parity/report.md#what-the-package-proof-means) applies separately because the delivered program has identical files. All production algorithms and their limitations survive.

## Why the order matters

The [single pass](migrate.mjs) erases all 586 optional operations and 2,489 direct comparisons. The latter are strict equality or inequality with null or undefined in the eligible position and canonical spacing. The implementation retains 80 other strict comparisons with those two values. It reconstructs 1,803 guards correctly, misses 409, chooses the wrong test 277 times and proposes 155 unwanted tests. It also restores 520 optional operations and proposes 1,029 unwanted ones. Erasing a guard can remove the type refinement that justified a later strict access.

The [revised migration](restore.mjs) puts every incorrectly reconstructed comparison back into the next input. Each retry strictly increases the finite set of retained comparisons. It retains 686 on the first pass. No further restorations are needed on the second pass. Only 136 excess tests need suppressing. The [two-stage compiler](phase.mjs) restores the tests, then recomputes all receiver types. The intermediate tree agrees exactly with the earlier [access experiment](../consumer/report.md#one-compiler-for-the-whole-program). The second pass uses the same 153 access corrections at the same positions. Only the migration reads the earlier program. The compiler reads ordinary source and its corrections. Every single omitted correction changes the output of its stage.

| Whole authored cost | Original | Single pass | Tests first |
|---|---:|---:|---:|
| Explicit corrections | 0 | 1,936 | 289 |
| Syntax nodes | 580,803 | 579,918 | 577,275 |
| Bytes | 4,691,475 | 4,692,002 | 4,677,528 |
| Lines | 168,282 | 168,460 | 168,529 |
| Raw control sites | 16,011 | 15,476 | 15,487 |
| Charged control sites | 16,011 | 17,414 | 15,778 |
| Cognitive score | 20,156 | 20,233 | 20,247 |

[The auditor](cost.mjs) checks all 172 handwritten modules and keeps the complete nonoptional control sequence of each file. It charges one choice per correction, including an empty insertion, and two compiler definitions of optional syntax. A test removed from a guard earns no branch credit. The tests-first compiler has 1,413 nodes and 62 control sites including the [file adapter](generate.mjs). Each score has its own unit. Runtime costs, evidence policies and programs are identical under the fixed host. The two rounds of type checking add build work. No score measures human comprehension.

## Verification

[The clean build](system.mjs) holds 417 source inputs. The three dependencies available during regeneration exclude the original core. It checks all 413 regenerated inputs against a clean archive before linking the build tools. All 469 files in the pinned product match. Separate client processes agree on all 14 presets and 24 complete native reports across the original six comparisons. The shared code for the remaining algorithms has full cost. This claim does not extend to any separate finite prototype.

[The probe](probe.mjs) finds 2,569 strict comparisons and 586 optional tokens and compares all their extracted contexts. It exercises 33 distinct local forms over receiver values, ordered effects, errors and identities. Across 6,648 executions the oracle agrees. All 119 injected changes are detected. These are instrumented local forms. The original full bodies are checked by file equality. The [law checker](law.mjs) verifies the 16 theorem dependencies, rejects nine mutations and repeats the healthy proof.

```sh
bun .lion/research/presence/verify.mjs
LION_RUNS=3000 bun x vitest run --config .lion/research/presence/vitest.config.mjs
```
