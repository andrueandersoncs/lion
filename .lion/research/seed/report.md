# Can one compiler definition build all of Lion?

**GF.SEED** · One definition generates three equal compilers and all 52 targets with 328 proof checks. The new executable boot path replaces three handwritten modules with an interpreter, a smaller set of types and grammar contracts, and a build script. It reproduces the public core package and its existing behavior, including a discrepancy in the order of guard evaluation. The combined implementation has 4,528 fewer control and comparison sites than the original, a reduction of 15.45%. This falls short of the provisional whole-language target.

## Decision

The underlying question is what work a programmer must do twice. [GF.DIRECTION](../direction/report.md) recovered 24 small fragments but the compiler cost more than those fragments. Choose a larger unit. There is already a Lion definition of the compiler. The implementation also maintains a handwritten translator to produce the first usable compiler. Executing the former directly could remove most of the latter. Another candidate was to derive numeric evaluation, ordered joins and symbolic bounds from the sign of a difference. Their apparent correspondence depends on the translation of the logic specifications. A visible difference between one specification and its generated guard made that uncertainty more urgent.

The [research record](../parity/prior-art.md#gfseed) separates assumptions, predicted consequences and tests. The predictions were fewer than 100 primitives, successful boot, identical second and third generations, all 52 targets and all package files, identical work limits, fewer nodes and controls, no overall quarter reduction, discrepancies in truth and traces, a concrete reproduction, correct grouping on all measured cases and fewer than ten divergent merged sites. All thirteen agree with the replay. The guard concern was known from static inspection before prediction. The counts and concrete reproduction were open.

[Tan and colleagues, pp. 40–41](https://cakeml.org/jfp19.pdf#page=40) translate a compiler definition and evaluate its application in the logic. Here the evaluator is ordinary executable code. [Amin and Rompf, §§4.1–4.2](https://namin.seas.harvard.edu/files/collapsing-towers.pdf) use different levels of interpretation for executing and generating programs. Our smaller interpreter executes a fixed compiler definition with explicit host operations. [Wheeler](https://profsandhu.com/cs5323_s17/wheeler-2005.pdf) motivates rooting the first build independently. Reproducing the compiler establishes a different property from proving the correctness of its output. [Ramsey’s abstract](https://www.cs.tufts.edu/~nr/pubs/unparse-abstract.html) motivates checking the parent operator when printing a subexpression. [Slivovsky, theorems 1 and 2](https://pmc.ncbi.nlm.nih.gov/articles/PMC7363226/) gives the two-copy test for functional dependence. One counterexample suffices to refute any claim that the same inputs always yield the same observation. [Felleisen, definition 3.11](https://www.cs.tufts.edu/~nr/cs257/archive/matthias-felleisen/expressive-as-published.pdf#page=16) requires a fixed compositional expansion for macro elimination. No public Lion construct receives elimination credit here.

## What the new implementation executes

The [interpreter](seed.mjs) takes the 148 functions of the [compiler definition](../../../specs/lion-compiler.lion.json) as JSON. It resolves variables against the lexical environment, interprets unbound strings as data, evaluates record fields and binds parameters to arguments in order. A quoted value stays literal. A lambda captures its environment. A block extends it with successive definitions. A conditional visits tests until the first match. Conjunction and disjunction short circuit. Calls in tail position replace the current expression, environment and convention for null. Other calls use host recursion. This is an interpreter for a trusted, closed compiler program. Its number and string operations have the semantics of the compiler host.

[The census](observations.mjs) traverses bodies including record values. It excludes quoted data, clause wrappers, binding names and parameter lists. It finds 54 ordinary operation names and seven language forms including the block binder. Some operation names share an implementation. No minimality claim follows from their occurrence. The [adapter](adapter.mjs) keeps the verification contracts, grammar checks and operator declarations. Three previous modules exported 78 names counting re-exports and types per file. Their replacements expose 26 occurrences plus the new seed declaration. These are internal extraction tools. The experiment does not supply the old development helper API. The ordinary cache omits the new seed from its inputs. Every boot verification here runs uncached.

[Assembly](boot.mjs) omits the 52 generated targets by their paths. This leaves 47 core outputs and five tools to generate. The isolated directory starts with only the new sources, retained data and support files. The [cold build](cold.mjs) rejects an existing target. It runs the interpreter on the compiler itself, then executes the generated compiler twice in succession. Each produces the same compiler and every executable module body. The only installed dependencies offered during this stage are TypeScript and Effect and their dependencies. The resulting local Lion evaluates all declared theorems and the normal extraction checks. Only after all 328 pass does it write the verified files. The independent check compares these files byte for byte with the original, including comments. The complete package checks 413 inputs, 469 built files and 57 published files. It includes the six client comparisons and the native plan construction, verification and replay thresholds of 1,346, 814 and 1,053. [The package proof](../parity/report.md#what-the-package-proof-means) applies at the pinned environment. It gives no new correctness proof for the inherited runtime.

### Findings during construction

The first boot replaced a lookup table with a sequence of conditionals. A two-argument array read must preserve a stored null. An explicit default handles nullish entries. The interpreter must also track when a definition translates a literal null to undefined. The corrected build matched all 52 bodies. Two later controls did not distinguish the implementation. Supplying false instead of null solely to a test for a pure literal still passes that test. Changing the null convention at every exit together regenerated the same compiler on this job. Changing the convention at just one consumer shortened the compiler by 8,551 JavaScript string units. Losing a null at the table test increased it by 2,932. Changing a sibling definition shortened it by 104. The audit checks actual strings, including controls that agree. Retain the per-function convention because it remains visible in individual calls. A neutral change for the compiler job is insufficient evidence for removal.

## Why three identical generations can be wrong

The [independent comparison](guards.mjs) indexes 19 groups of consecutive equal literal results in these 52 specifications. Two become dispatch tables. Both compilers invoke the guard join 673 times. Seventeen invocations merge more than one test. Those contain 43 tests and five runs of adjacent negations that use De Morgan’s law. Every merged condition was located by function and parsed expression in the emitted file. A checked-in generated condition in [the theory kernel](../../../packages/core/src/logic/smt-theory-kernel.ts#L83) and its [specification](../../../specs/smt-theory-kernel.lion.json#L721) differ in grouping. This is the only divergent location in that inventory.

Consider a separate Boolean program.

```json
["cond", [["not", ["or", "a", "b"]], null], [["not", "c"], null], ["else", 1]]
```

With true, false, false the source asks a then c and returns null. Joining the two negated tests should preserve the disjunction as one operand of the conjunction. Stripping both pairs of parentheses prints the equivalent of `!(a || b && c)`. Both compilers now ask only a and return 1. The synthetic runs differ in two of eight Boolean answers and six of 27 numeric answers. Four and nine traces differ respectively. An otherwise identical case with a conjunction agrees in every test.

The abstract comparison makes each primitive question an independent Boolean. Summed across 17 conditions there are 160 assignments. In 14 cases the answer changes. In 16 the trace changes, including two with equal answers. Grouping every operand explicitly restores every measured answer and trace. The assignments need not all be reachable in the surrounding programs. Only harmless synthetic programs were run to demonstrate the concrete semantic difference. The audit does not conclude that a production proof is accepted incorrectly. The compatibility candidate keeps the existing compiler rule. The corrected interpretation is a separate experiment and changes the synthetic observations. No production files changed.

[Seed.lean](../../proofs/seed/Seed.lean) proves the ordered law with arbitrary continuations, world updates, traces, errors and blocked requests. It proves stability after a deterministic fixed point and gives a model where a generator reproduces itself while translating a client incorrectly forever. Correctness from representatives requires a separate factorization argument covering all observations. The proof assumes the operational account of the guards and the given translation relation. It does not verify JavaScript parsing or the compiler implementation itself. [The proof audit](audit.mjs) checks 19 axiom-free results and rejects 19 changed definitions or statements.

## Full cost

| Scope | Syntax nodes | Control and comparison sites | Bytes |
|---|---:|---:|---:|
| Three original bootstrap modules | 20,193 | 1,155 | 106,229 |
| Corresponding modules in GF.DIRECTION | 19,424 | 837 | 107,940 |
| Interpreter, contracts and build script | 3,053 | 79 | 18,659 |
| Original implementation | 580,803 | 29,310 | 4,691,475 |
| Seed alone on original | 563,663 | 28,234 | 4,603,905 |
| Previous combined implementation | 575,534 | 25,540 | 4,745,066 |
| Current combined implementation | 559,163 | 24,782 | 4,655,785 |

[The comparison](system.mjs) removes only the costs charged in the previous combined implementation, including its 186 uses inside the deleted modules. It retains the entire rule library including any dead definitions. Charging all additional directional selections gives 24,814 sites. The formatted source, boot driver, interpreter and adapter are counted. The common build and independent measurement harness are excluded on both sides. The previous one-time migrations remain separate. The cost of writing a second implementation and the opportunity for independent cross-checking both fall. The independent semantic audit addresses only one family of optimizations.

Even eliminating the corresponding three modules for free would save only 4,607 sites including previous savings. Reaching 7,328 would require eliminating more shared decisions across the retained program. The next question is which other complete implementations a common semantic interpreter could replace. A smaller bootstrap changes no solver policy, proof format, runtime observation or rule a user needs to know.

## Reproduction

Use the toolchain and repository revision in the [parity report](../parity/report.md#evidence-and-replay).

```sh
d=.lion/research/seed
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
bun "$d/verify.mjs"
dest="$(mktemp -d)/lion"
bun "$d/system.mjs" "$dest"
```

The ten properties cover the grammar, type contracts, proof data, guards, retained calls, null handling and tail recursion. The last command leaves the authored input under `source` and the complete, verified executable under `restored/packages/core`. In a fresh destination, the standalone build uses the sibling dependencies installed by that command.

```sh
(cd "$dest/source" && bun --no-install generate.mjs "$dest/repeat")
(cd "$dest/repeat" && bun --no-install cold.mjs)
```

## What is covered?

[The matrix](coverage.json) joins all 1,668 earlier entries by area, name and original source. It retains the disposition and evidence level of the earlier finite prototype in separate columns. The new package preserves 615 ordinary core entries, nine callables requiring the original host contract and one explicit refusal. It regenerates the 47 core targets and five extraction targets. Another 951 entries depend on an external client or host. An unchanged client sees the same core, but no historical evidence about other versions of that client is renewed. Forty broad claims have no independent implementation check. [The reconciliation](coverage.mjs) checks the complete package proof record, the set of generated inputs, every row and four deliberately inflated derivation claims.

The repeat build above generated the same 52 targets with the same 328 checks, and the complete core source trees compared equal. Run `bun .lion/research/seed/coverage.mjs` to repeat the full build and check the inventory.
