# When can the surrounding world be left implicit?

**GF.ARGS** · [Compiler](language.mjs) · [Scope and selection proofs](../../proofs/arguments/Arguments.lean) · [Counterexamples](check.mjs) · [Independent census](census.mjs) · [Comparison](../parity/report.md)

A unique input rule removes 2986 arguments and removes 2114 syntax nodes across the implementation. It leaves the meaning of every public command unchanged in the fixed package context. It also creates a new concern for the author. Introducing a local parameter can change which world a call reads.

## Question and prediction

Eliminating every one of 1,949 TypeScript loops would fall short of 7,328 control and relation sites. An alternative is to derive information that travels through many layers, including in code without loops. [Lewis et al.](https://launchbury.blog/wp-content/uploads/2019/01/implicit-paramters.pdf#page=1) allow local rebinding of implicit parameters. [Schrijvers et al.](https://homepages.inf.ed.ac.uk/wadler/papers/cochis/cochis.pdf#page=1) examine the stability and coherence of implicit resolution. Neither establishes that an available parameter supplies the world a programmer intended. Our roles use the literal text of an explicit annotation. They require neither type search nor dynamic scoping.

The registered forecast was that even free derivation of every direct parameter transfer would fall short of one quarter once arguments were charged. At least 1,000 transfers should be recoverable, total nodes should fall, the complete package should agree, and selecting a unique input should still admit counterexamples to necessity. All five predictions held. The quarter is the same provisional screen as before. The denominator now includes all ordinary argument positions on both sides.

## What the author writes

For a direct call to a fixed local function, a full argument list always wins. If shortened, omit every position whose annotation names the role of exactly one accessible enclosing parameter. A missing or ambiguous role requires an explicit expression in its position. Keep the order of those expressions. Repeated roles can use the same parameter. Check the shortened arity before inserting references. Calls through imports, methods, overloads, defaults, rest parameters or spread stay in the host language. TypeScript remains responsible for checking the expanded program.

```ts
function pair(world: World, key: Key) { return [world, key] }
function read(current: World) { return pair(7) }
function historical(current: World, old: World) { return pair(old, 7) }
```

The first use expands to `pair(current, 7)`. In the second use, `pair(7)` would have no unique world. Selecting the only parameter is a convention. In a program with current value 5 and stored value 9, a call with the automatic choice returns 5, an explicit historical read returns 9, and a nested parameter shadowing the first one returns 9. Exchanging the only available role from World to View also exchanges which position remains explicit with no arity change. Raw textual roles can coincide for unrelated types. Inserting a parameter can alter resolution or cause a rejection.

The Lean file proves 14 results without axioms. It covers full overrides, width, successful reconstruction, preservation under injective renaming of binding identities and substitution in nested calls. It assumes the lexical environment and ordered candidate lists. The TypeScript resolver and arbitrary source edits lie outside the proof. Sixteen changed statements or definitions fail. The executable controls include seven refused applications. Four properties passed 3,000 trials each, covering bindings, argument order, lexical conflicts and the interpretation of specification forms.

## Cost and bound

The census counts positions in 25,334 TypeScript calls and 1,678 constructors over 199 handwritten modules. There are 43,322 positions, including 13,422 straight references to enclosing parameters. The 52 specifications add 10,324 ordinary operands. Special form grammar and theorem charges are separate. Adding the existing 29,310 controls and comparisons gives 82,956. A quarter needs 20,739 positions. Even deriving 13,422 at zero cost saves at most 16.18%. Allowing 129 wrappers and 20 spreads and dropping all spec arguments yields at most 18.68%. Neither bound applies to eliminating calls or changing algorithms.

Of 6,284 eligible full calls, 3,431 offer at least one inference. In 1,335 the actual expression disagrees with at least one selection. Three more would change formatting. The 2,093 remaining calls in 141 modules lose 2,986 arguments. Of these calls, 628 become empty. The compiler adds 57 controls and comparisons and 73 arguments. Its 872 nodes and 4,522 bytes are included below.

| Measure | Baseline | Shortened with compiler | Including one-time migration |
|---|---:|---:|---:|
| Controls, comparisons and ordinary operands | 82,956 | 80,100 | 80,182 |
| Syntax nodes | 580,803 | 578,689 | 579,424 |
| Bytes | 4,691,475 | 4,673,566 | 4,676,763 |
| Control sites | 16,011 | 16,059 | 16,085 |

Charging one choice of implicit mode per shortened call raises the second column of results from 80,100 to 82,193. Lean adds 299 lines and 10,555 bytes of proof. Runtime code, libraries, host operations, public syntax, evidence formats and execution strategies stay the same. The standalone source generator takes only the reduced source and shared inputs. All 497 source inputs, 469 files after building the package and 57 published files agree. The six example workloads agree. This establishes full package preservation in the [specified context](../parity/report.md#what-the-package-proof-means). It supplies no corresponding reduction in independent semantic rules.

Reject this convention as a general simplification. A transfer of context can affect which facts a proof uses, so keep the choice visible when distinct worlds could be intended. Investigate the larger question of what answers, evidence and reactions to edits can follow from one interpretation of a rule. Count the remaining policies and require consequences to change together on a semantic intervention.

## Replay

Use Bun with the locked dependencies and Lean 4.21.0 on PATH. The destination must be fresh. The emitted compiler can be run again without the original package source.

```sh
d=.lion/research/arguments
bun "$d/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
dest="$(mktemp -d)/args"
bun "$d/system.mjs" emit "$dest"
bun run --cwd "$dest/source" ./generate.mjs "$dest/again"
diff -qr --exclude dist "$dest/again/packages/core" "$dest/restored/packages/core"
bun "$dest/restored/eval.mjs" '["number/add",2,3]'
```
