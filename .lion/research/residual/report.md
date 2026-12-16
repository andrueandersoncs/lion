# Which continuations can a Lion implementation share?

**GF.RESIDUAL** · A fixed public request and reply history determines what may happen next. Factoring a continuation out of two computations requires it to preserve the next request, all available replies and the residual observation after each reply. This criterion extends to failure and interruption. It is stronger than agreement on successful answers.

The staged implementation reduces the implementation from 29,310 to 25,475 authored control and comparison sites. It reconstructs the entire original package, including its observable work charges. Syntax nodes fall by 1.08% while bytes increase by 1.04%. This is an implementation experiment. User programs still have all their original choices and complexity. The result falls short of the provisional whole-language target.

## Choice and prediction

[The previous replacement](../family/report.md) gave the same plan but a different limit error. Computing the old plan as well just for billing duplicates the planner. Generating one traversal from a pair of data grammars could avoid more of the implementation. That technique needs a way to identify branches where an effect, order, or failure changes. Test the extent of exact residual sharing first. Require original effects on the public counterexample. Leave the native caller in place by emitting the same executable at the same logical path. Never run a second algorithm to obtain the price of the first.

The [project record](../parity/prior-art.md#gfresidual) predicts that exact agreement cannot cover 7,328 sites, abstracting inputs could, and charging uses and guarded selections should bring the result below that threshold. It requires the exact build and step thresholds, a control that moves a debit, an independent minimization check and a formal criterion. All nine forecasts agree with the measurements. The quarter criterion was inferred early in the program. It is a screening rule and does not measure how easily people understand the code.

## Semantics

In [the executable model](machine.mjs), a row has a visible label and an ordered vector of targets. Its output is the label together with its arity. The observation begins before the first reply. An invalid reply stutters. A terminal has no legal replies. The label protocol distinguishes every kind of terminal. Two paths that can produce different calls before failing are different.

A read requests the caller's operand at its occurrence. A comparison consumes its inputs after evaluating them in order. A test can keep the last answer or pop it and request another operand. A conditional consumes the answer and selects an arm. Every request has separate exception and suspension continuations. Branch exits identify the selected arm without executing its body. The caller owns the body and its lexical scope. The [stack interpreter](engine.mjs) preserves these requests. It is used for differential checks. Production execution uses the generated code.

For example, negating the answer of a conditional and negating each alternative yield the same reply machine for this model. Reversing the *bindings* of the two alternatives also leaves the abstract machine unchanged but can change the result. The caller's binding vector is therefore part of a complete implementation. The original data stays in place on every staged invocation. We found **zero** classes containing different operator trees in this census. There were 301 classes with multiple text layouts. This distinguishes a possible semantic simplification from one that actually occurred in this checkout.

### Why the equivalence test works

[Kaloper and Rudnicki, propositions 36 and 46](https://mizar.uwb.edu.pl/JFM/pdf/fsm_1.pdf#page=5) provide the finite-machine comparison. [Schmid and colleagues, theorem 4.4](https://drops.dagstuhl.de/storage/00lipics/lipics-vol198-icalp2021/LIPIcs.ICALP.2021.142/LIPIcs.ICALP.2021.142.pdf#page=6) retain actions before failure. [Zhang and colleagues, theorems 3.13 and 3.19](https://arxiv.org/pdf/2411.13220#page=17) connect continuations and guarded control. Their trace observation does not automatically include an effectful host test.

[Residual.lean](../../proofs/residual/Residual.lean) proves the criterion for all finite reply words. Begin with every state in one class. Refine by the visible label, arity and ordered successor classes. Agreement at depth k means agreement on words shorter than k. If refinement stops changing the equivalence relation, no longer word can distinguish any merged pair. A strict refinement increases the number of nonempty classes. In a machine with n states, any distinct behaviors have a distinguishing legal word shorter than n. A stable relation may distinguish too many states. The exact quotient requires both directions. Quotient replay preserves intermediate outputs and legality. Thirty-one results use no axioms and twenty targeted changes fail. The proof assumes a complete finite state inventory, decidable labels and a correct description of every interaction. It does not establish that JavaScript is finite state or that the code extracts its semantics correctly.

[Amadio and colleagues, proposition 18](https://arxiv.org/pdf/1010.1697#page=12) recover total execution cost under precise labels. [KEVM, sections III C and E](https://daejunpark.github.io/papers/kevm.pdf) separates state-dependent operation prices from their execution. Here two programs cost two units when funded. With one unit, one can call the observer before the second debit fails and the other fails before that callback. The first differentiating reply grants the first debit. Matching totals is too weak.

## Independent counts and constraints

The [census](terms.mjs) covers 199 handwritten TypeScript modules. The full baseline retains the 52 specifications, four additional data files, the solver, libraries and extraction tools. It groups homogeneous short-circuit chains. We lower each eligible expression and guarded test separately, obtaining 22,981 roots. The remaining 6,329 sites are carried unchanged. The local observations end at a value, selected arm, failure or interruption. The scope key is a file and the start position of the enclosing binding region. This is a conservative local comparison with text labels. It neither resolves every symbol nor justifies substituting terms across scopes. The package proof below is independent.

| Operand and exit labels | States before | After | Distinct roots | Repeated roots |
|---|---:|---:|---:|---:|
| Local scope and text | 111,748 | 88,089 | 22,768 | 213 |
| Same spelling anywhere | 111,748 | 66,133 | 18,856 | 4,125 |
| Separate position per occurrence | 111,748 | 9,407 | 1,375 | 21,606 |

Each run takes 19 rounds including the last stable one. Independent bottom-up numbering of the acyclic graphs agrees on the equivalence classes and checks every mapped edge. Small cyclic machines are checked separately. The exhaustive test enumerates 17,778 one, two and three state machines with two labels and zero to two successors, including cycles, and compares 158,974 ordered state pairs against all binary words shorter than the number of states. The shortest separating words agree. Negative controls cover changed arity, reversed replies, deleted callbacks, different errors, pending work and moved charges.

### From repeated states to an implementation

The abstract count includes ancestors and descendants of the same expression. Replacing both would spend the same savings twice. [The selector](select.mjs) sorts candidate spans by end and computes the best nonoverlapping selection by choosing between skipping a candidate and taking its savings plus the best compatible prefix. An independent subset property tests the recurrence. With free definitions and compiler this gives an upper bound **for this grammar of disjoint applications**. After charging for definitions a greedy pruning step can miss other profitable combinations. Only the free bound claims optimality.

A staged rule uses one numbered slot per operand occurrence, including repeated reads of the same getter. A definition is shared only within a residual class and with a common expansion. One call and all arguments remain at each use. This preserves the original observation even if a getter mutates or fails. The compiler and independent application audit come from [GF.BRANCH](../branch/report.md). The input here is a different program, chosen by the verified residual comparison and interval selection. [Keep, chapters 3.2–3.4](https://www.cs.tufts.edu/~nr/cs257/archive/dissertation.pdf#page=72) motivates counting the language and generated passes separately. [Rocha and colleagues, figure 10](https://zwang4.github.io/publications/cgo19.pdf#page=10) motivates accounting for selection and argument costs of shared functions.

| Measurement | One call per use | Reoptimize with separate guarded selection |
|---|---:|---:|
| Maximum savings ignoring definitions and compiler | 12,193 | 7,135 |
| Applications | 6,557 | 3,163 |
| Of which guarded | 4,507 | 0 |
| Definition headers | 281 | 217 |
| Distinct behavior classes of installed definitions | 229 | 163 |
| Controls and relations in definitions | 964 | 693 |
| Actual arguments | 18,357 | 12,213 |
| Formal slots | 1,194 | 985 |
| Sites counting calls, definitions, compiler and primitives | 21,360 | 25,475 |
| Sites also charging each guarded choice | 25,867 | 25,475 |
| Sites with another choice at every call instead | 27,917 | 28,638 |
| Sites charging all arguments only to candidate instead | 40,911 | 38,673 |
| Adjusted nodes | 571,606 | 574,530 |
| Authored bytes | 4,754,181 | 4,740,166 |

Use the second column of outcomes for the packaged program because it has the lower cost under the stronger charge. Equal savings for a guard and its inner expression favor the expression. It leaves 21,315 other sites. Add 3,163 applications, 217 headers, 693 controls inside them, 74 compiler sites and 13 primitive cases. Including the one-time selector and measurement modules would give 25,625 sites and 578,058 nodes. Counting every actual operand entirely against the candidate in the sensitivity test also counts operands that the original already contained. These are upper sensitivities. The experiment does not establish that each occurrence is an independent language law. The standalone engine used as an oracle is not required by the staged package.

### What actually ran

[The build](build.mjs) regenerates all 497 source files in a temporary tree and [compares the package](../parity/report.md#what-the-package-proof-means). The complete 469 files and 57 published files agree byte for byte. The same fixed-context substitution theorem therefore applies to arbitrary clients, including divergence and resource-sensitive calls with the same host inputs. A corrupted byte fails. Six example comparisons also agree. A second fresh build reruns the [live public example](public.mjs) directly from its own exported paths. It accepts at 1,346, 814 and 1,053 steps for planning, verification and replay, respectively, and fails immediately below all three. These are the native thresholds. The alternative symbolic algorithm from GF.FAMILY still takes 2,370, 1,326 and 1,565 steps. No saving from the symbolic algorithm is credited to this implementation.

The direct and minimized engines agree with the expression interpreter on all 217 installed definitions over 3,255 inputs and 9,421 injected failures. A separate earlier library tests repeated formal slots and branches over 3,750 inputs and 11,927 injected failures. Injected error identity and value identity are checked. Native operator errors are compared by class. Eleven properties passed. Nine ran 3,000 trials each. One varied grouping ten times and the remaining one performed the exhaustive enumeration. Controls that only redirect an already looping terminal can be vacuous. The proof audit also checks the behavior of arbitrary terminal states.

## Reproduce

Run from the repository root with built packages and Lean 4.21.0 on PATH. The optional emit target must be a new directory.

```sh
d=.lion/research/residual
bun "$d/terms.mjs"
bun "$d/cost.mjs"
bun "$d/build.mjs"
bun "$d/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
bun "$d/build.mjs" emit "$(mktemp -d)/candidate"
```

The shortfall predates compiler costs. To change the conclusion the next grammar must cross boundaries between expressions, data construction and exits or derive behavior from an independent description. The next study should compare which of those options can recover complete ordered behavior, with all exception cases counted.
