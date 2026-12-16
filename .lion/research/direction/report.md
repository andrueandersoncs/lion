# When can a question bind a name?

**GF.DIRECTION** asks whether a single description of a question can supply its compiler, scope, evaluator and explanation. [The previous implementation](../residual/report.md) exhausted the available savings within its disjoint expression grammar. One law could in principle remove decisions across modules which have no matching code. Three binding forms supply 24 parts of four modules at a cost of 1004 additional syntax nodes. The language preserves the public package. There is no net simplification over the previous version.

## Choice, alternatives and predictions

[Overton, Somogyi and Stuckey](https://mercurylang.org/documentation/papers/ppdp02_mode.pdf) consider when producers can supply the values consumers require. Test this before trying to infer the entire implementation from examples. A successful synthesis run could find a program consistent with the examples without discovering the intended relationship between the operations. [Pombrio, Krishnamurthi and Wand](https://cs.brown.edu/~sk/Publications/Papers/Published/pkw-inf-scope-syn-sugar/paper.pdf) derive lexical scope under rewrite conditions. [Allais and colleagues](https://bentnib.org/binding-universe-journal.pdf) require compatible interpretations of environments and constructors. Both suggest testing private names and nesting separately. The [research basis](../parity/prior-art.md#gfdirection) compares seven sources including alternatives using fixed points, sketches, compiler passes and multiple interpretations.

Before implementation the project records predicted three binding operations, five directions, exact readiness with some probe order differences, scope and explanation discrepancies, a witness for each deletion, at least twelve recovered uses across three modules, identical output and limits, no net saving and failure of the whole quarter test. All twelve predictions match the replay.

## Model and removal tests

A direction reads one known argument and writes a free target. Either argument of equality can supply the other. Membership reads a list and offers each element. A schema can check a supplied value and bind a pattern. Enumeration in the opposite direction requires permission. A question with both arguments known can simply test them. [The interpreter](modes.mjs) implements this law and an ordered version.

[An independent census](oracle.mjs) instruments the original compiler in a private process. It covers 256 names including 31 forms, 210 functions, 14 symbols and an internal name. The overlapping categories include 95 callable names with a symbolic route and 11 expression entries. The three operations are the ordinary nonrelation binding forms identified by those routes. Scope, negation, relation lookup and fallback retain their own semantics.

| Form | Input summaries | Ready | Different direct probe order | Different scheduled order |
|---|---:|---:|---:|---:|
| Equality | 16 | 8 | 10 | 0 |
| Membership | 16 | 6 | 16 | 0 |
| Schema fit | 32 | 14 | 32 | 0 |

These rows include unreachable combinations of known and free flags. [Comparison](compare.mjs) checks each answer and the sequence of probes. The schema permission itself is a Boolean here. The order of callbacks matters even on an immediate refusal. Membership tests the list first. The simple law starts with the target. Each direction has a distinguishing deletion, and reverse membership is refused. [Direction.lean](../../proofs/direction/Direction.lean) gives 26 axiom-free results with 22 rejected mutations. It establishes the characterization for the supplied summaries, separation under the stated realizability conditions, lexical projections and scheduled probes. It assumes correct front-end summaries and leaves the internal schema gate, compiler translation, solver search and proof generation outside the theorem.

[Public cases](cases.mjs) distinguish readiness from outward scope and proof. A list source may occur in lexical scope while it cannot be produced by the membership step. An explanation can list more variables than that step produces. Double negation around membership of 2 and 4 gives one empty binding under query and both values under find. Hiding the requested variable under an explicit existential can make find unsafe. For all five directions, proof search produces an existential example which fails validation against the explicit claim. Ground relation proofs pass. Reversing the equality in the supplying rule also invalidates the corresponding proof. A common truth result does not justify discarding these distinctions.

## Implementation and accounting

[Migration](migrate.mjs) leaves five scheduled fragments, one direction table, five sets, ten role uses and three handler references to [the compiler](lower.mjs). Every change of one head affects all four modules. Reversal changes three. Handler bodies, schema classification, ordered probes, other forms, libraries and the solver remain. The table records how values flow. The schedule still needs a policy. [The build](system.mjs) uses the cost of retaining both.

| Authored scope | Syntax nodes | Control and comparison sites | Bytes |
|---|---:|---:|---:|
| Four modules before | 36,715 | 1,321 | 250,614 |
| Four modules after | 36,614 | 1,311 | 250,003 |
| Previous adapter | 145 | 5 | 914 |
| New adapter and compiler | 1,250 | 80 | 6,425 |
| Previous implementation | 574,530 | 25,475 | 4,740,166 |
| New implementation | 575,534 | 25,540 | 4,745,066 |
| One-time migration separately | 368 | 13 | 3,235 |

Charging every extra projection, direction and emitted branch separately gives 25,572 sites. Parser input represents synthetic member and type positions by identifiers and retains the member comma. The original measurement omitted that comma and failed to parse. Both standalone builds now create the parent of the second temporary destination. The evidence requires equal manifests for both builds. All 497 source files and 469 package files including 57 published files match. This invokes the [package identity proof](../parity/report.md) under identical inputs and host conditions. The six comparisons agree. The three public planning thresholds are 1,346, 814 and 1,053. Runtime code and user choices are unchanged.

## Reproduce and critique

Run from the checkout root with the documented Bun and Lean toolchain.

```sh
LION_RUNS=3000 bun x vitest run --config .lion/research/direction/vitest.config.mjs
bun .lion/research/direction/verify.mjs
bun .lion/research/direction/system.mjs "$(mktemp -d)/candidate"
```

Eight properties passed. A projection count overstates what disappeared. It includes both semantic choices and references to a name. The presence of a common law does not pay for a separate generator at this scale. Keep the full package comparison as a control and move to a question about several entire operations, including their evidence. Preserve the distinction between a witness and an accepted certificate throughout.
