# What types can recover from a question

An absent reply can stop a continuation or cause a different effect. Can the rest of the program tell us which policy the author intended? These experiments distinguish testing an isolated change from actually implementing a whole program without those choices.

## Counterfactual checks

[Occurrence typing](https://www.irif.fr/~gc/papers/occurrencetyping.pdf#page=2) uses a test to refine the types at its subsequent uses. Library learning, as in [babble](https://cseweb.ucsd.edu/~npolikarpova/publications/popl23.pdf#page=1), can give a repeated expression one definition. The latter still leaves each application. The former could allow some of the expression itself to disappear.

[GF.CONSUMER](screen.mjs) tests both the original and a single change using the same [local test](../parity/contract.mjs) as GF.CONTRACT. Conditions are negated as a whole, preserving the order of the operands. Optional calls, indexed accesses and properties lose the optional token. The independently enumerated 7,608 positions agree. Exclude generated modules, tests and implicit tails of chains. Keep the kind, file and position together because statements can start their tests at the same position as a ternary. The initial 15,216 checks ran in cloned declarations. Retesting 122 pairs in the original module recovered every original.

| Change | Accepted | Rejected |
|---|---:|---:|
| Invert statement guard | 2,799 | 2,151 |
| Invert conditional expression | 1,373 | 699 |
| Require property | 31 | 490 |
| Require element | 10 | 27 |
| Require callable | 1 | 27 |
| Total | 4,214 | 3,394 |

Adding the 1,096 locally unique chain policies gives 4,490, above the provisional 4,003 threshold. The forecast that this optimistic count would fall short failed. Multiple tests can draw on the same constraint. A rejected reversal may retain the entire predicate. The screen counts opportunities only. In particular, in temporal.ts one successful optional call before a conjunction can establish the callability needed by the second call. A test of the second operation in isolation depends on the first.

## One compiler for the whole program

[Finding minimum type error sources](https://cs.nyu.edu/~wies/publ/finding_minimum_type_error_sources.pdf#page=1) distinguishes an error location from its source. GF.INFER uses a single erased program to avoid relying on a diagnosis of which isolated change caused an error.

1. [Migration](infer/migrate.mjs) drops every optional operator from the 172 handwritten modules. Calls and subscripts lose both characters. A member keeps the ordinary dot. No grammar holes, per-success markers or original module references enter the compiler.
2. [The compiler](infer/compile.mjs) looks at the erased program with TypeScript 5.9.3. At every property, element and call, ask whether the receiver type explicitly contains null or undefined, including union components. Propagate absence where the answer is yes. This is a proposed default. It cannot reconstruct intent from types alone.
3. List exceptions by module and ordinal in source order. A listed position reverses that default. This choice is sufficient because there are only two alternatives at each access. With the program and inferred defaults fixed, each differing position must be listed, and each agreeing position must be excluded. Changing an ordinal can move an exception after a source edit. That is an extra authoring burden. Duplicate and unknown entries are rejected. A mistaken valid position is detected by comparison against the reference.
4. [The check](infer/verify.mjs) runs compilation in a separate tree before supplying the reference for the package comparison. It tests all 153 single omissions and malformed lists, and changes a receiver from nullable to required. A trial with just TypeScript and Effect changed the AbortSignal checks in evaluation/sandbox.ts and logic/resource.ts. The revised compiler includes the Node types explicitly and rejects that incomplete environment. Other dependency changes still need the full comparison.

All 586 tokens were erased together. The inferred default found 535 of the 586 and proposed 102 incorrect insertions across 48,049 possible positions. There are 51 omissions. The 153 corrections span 32 files. Without them 32 files differ. With them all 413 input files and 469 final files match. This gives the same [contextual guarantee](../parity/report.md#what-the-package-proof-means) under the fixed build and host. It asserts no intrinsic soundness of the type checker or the inherited logic.

| Authored scope | Reference | Inferred | Difference |
|---|---:|---:|---:|
| Control sites including corrections | 16,011 | 15,603 | −408 |
| TS and JSON nodes | 580,803 | 581,096 | +293 |
| Bytes | 4,691,475 | 4,695,578 | +4,103 |

The whole count retains the source specifications and extractor. The new compiler has 25 control sites and 626 syntax nodes. The correction list has 253 nodes. This requires a new use of the TypeScript compiler and a matching type environment during elaboration. The runtime, libraries, solvers, workloads and user programs are unchanged. Crediting every successful default as an eliminated independent rule would overstate the result. There is no evidence of a substantial global reduction here.

## Reproduce

Use the [pinned setup](../parity/report.md#evidence-and-replay) at the repository root. The screen performs over 15,000 type checks, with peak memory in the gigabytes. The local properties exercise erasure, reconstruction, corrections and grouping. The first attempt to load the tests in Vitest imported a Bun-only scanner. The syntax operations now have their own module and the two tests run without a Bun runtime dependency.

```sh
d=.lion/research/consumer
bun "$d/screen.mjs"
bun "$d/infer/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
scratch=$(mktemp -d)
mkdir -p "$scratch/node_modules/@types"
for dep in effect typescript @types/node
do
  ln -s "$PWD/node_modules/$dep" "$scratch/node_modules/$dep"
done
bun "$d/infer/source.mjs" export "$scratch/lion"
bun "$d/infer/source.mjs" check "$scratch/lion"
```

The editable source consists of the erased core tree, compile.mjs and correction.json. To use the compiler alone in Bun, import readTypes and elaborate from that copy of compile.mjs. Pass the absolute erased core directory to readTypes. Pass its result and the parsed correction file to elaborate. It returns the 172 authored modules in a map keyed by relative file name. No build products or reference tree are needed as inputs.
