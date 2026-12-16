# What survived the 1,668-entry audit?

**GF.COVER** · The prototype has executable evidence for **96 restricted observations**. Another 13 have a construction on paper. No entry has a proof of its entire historical contract. This is insufficient grounds to replace Lion.

The [matrix](coverage.json) preserves every identity from the [original inventory](../../kernel-audit/rows.json) at `081721ec4`. It uses the same order. Look up the original row at the same index for the claimed recipe, limitations and source details. The comparison executes the built Lion in this checkout, starting at `377bac0c4`. The [historical audit](../../kernel-audit/report.md) documented stale catalog paths and entries. This experiment retains them as historical data and makes no freshness claim for that catalog.

Run the [assessment](coverage.mjs) from the built repository. The second command shows why a name alone is insufficient.

```sh
bun .lion/research/greenfield/coverage.mjs
bun -e 'import m from "./.lion/research/greenfield/coverage.json"; console.log(m.fields, m.rows.filter(r=>r[1]==="max-ms"))'
```

## How to read the matrix

Each row records area, name, source, disposition, evidence, scope and full-contract theorem. Join on all three identity fields. `API spec / max-ms` names both a CLI evaluation deadline and a runtime command deadline. A join on area and name alone loses one. All 1,668 triples are distinct. The rows span 24 overlapping inventories, including examples of operations counted elsewhere. They cannot measure the number of independent rules.

| Disposition | Entries | What it means |
|---|---:|---|
| Primitive | 17 | The named observation uses a direct evaluator operation. For example one equality operation serves several domains. |
| Derived | 87 | Composition implements 74 observations. Another 13 have an untested recipe under `sketches`. |
| Changed | 5 | The experiment chooses a different contract. Each change has a running example. |
| Host | 889 | The obligation concerns a package or typed API, tooling, live identity, protocol, service or external effect. No compatibility credit. |
| Unsupported | 350 | The prototype omits a required service, operation, source language or checker. A future encoding could change this. |
| Unresolved | 320 | Translation, complete behavior, interoperation or the interpretation of the whole family remains open. |

The matrix distinguishes **what supplies the observation** from **how we know**. A tested row has a runnable implementation in a program, the library or an audit expression. A sketch describes an algorithm with restrictions. The 1,559 rows marked `none` have no candidate evidence here. Look up their scope in `gaps`. Group assignments concern the stated obligation, such as the exported JS interface, even where part of the underlying computation is pure. An unmeasured implementation cost remains unmeasured when assigned to the host.

A null theorem slot means no proof of the complete original contract. The [Lean result](../../proofs/finite/Fold.lean) proves a finite policy interpretation against the mathematical model under exact table and total function assumptions. It does not check this interpreter, JavaScript package behavior, record enumeration or the proof kernel. The choice to require an explicit theorem per original contract for a parity claim is conservative. It keeps independently tested fragments usable without turning partial evidence into an adoption decision.

## Scope of the 96 observations

The [source](coverage.mjs) pairs each tested column with its candidate expression and control. The `observations` header records domains, counts and presets. The paired expressions use 2,743 compact JSON bytes across eight batches, with inputs, shared definitions and the host harness excluded. They compare 4,739 returned column values against current Lion. They are extra audit code outside the task sizes in the [counting study](counts.md).

| Inventory | Tested / entries | Limits |
|---|---:|---|
| Library | 53 / 210 | Small integers, ground comparisons, record reads, pure callbacks and finite list processing. Includes one deliberate difference in order. |
| Special forms | 18 / 31 | Pure bindings and conditions, ground tests, explicitly finite quantifiers, one-variable queries, one game rule and one modeled retraction. |
| Grid expressions | 17 / 142 | Substitute seven small integers into the historical expressions. Only plain evaluation. No credit for the 18 grid positions. |
| Examples | 3 / 21 | Compare direct and transitive engineering impact, shipment rollups and detail, and two consensus projections. Excludes full presentation, schema enforcement and liveness. |
| Workloads | 4 / 90 | List reversal, budget and shipment totals, and the result sets for two game formulations. Function results are observed after application. The workload runners and input protocols were not ported. |
| Proof modes | 1 / 11 | A specific finite step and stutter check. Positive results require a reachable-state witness accepted by a separate host checker. No credit for any of the 27 original certificate formats. |

The ten [comparison presets](../../observations/cases.mjs) include two bisimulation inputs. The audit compares all pairs from those groups even though the historical examples index lacks that program. The three other programs supply the observations in the table. The broader [port replay](ports.mjs) checks more variants and distinguishes an unfinished search. The grant probe additionally checks deletion and the effect of permission on 16 two-world inputs, with unchanged supplied inputs.

The five changed contracts illustrate where work moved.

* `quote` passes list data as external input. Literal syntax and name resolution in code have different conventions.
* `rule` places the interpretation of one recursive game in a user program. The experiment below measures its cost.
* `retract` computes a hypothetical grant removal on values. A live transactional deletion would also need authority and a host.
* `refines` checks one finite log and its projections using a separate [certificate checker](certificates.mjs). The original proof format remains unsupported.
* `object/keys` sorts the keys. Of the six insertion orders of three fields, five observations change. All 36 pairs still agree on equality. This restores a consistent observation on these inputs at the cost of ordering information. Preserve order explicitly as a sequence where it matters.

## GF.WIN · A gap that changes the interpretation

A single recursive rule asks whether there is a move to a position that does not win. In the two-cycle a → b → a, exactly two ordinary two-valued fixed points exist. They disagree about a, but each satisfies “a wins or a does not win.” Lion establishes neither arm **nor the disjunction**. All input edges are known.

The 463-byte JSON expression `game` in [coverage.mjs](coverage.mjs) computes the set G(S) of vertices having a successor outside S. G reverses inclusion, so G composed with itself preserves inclusion. Iterating the composition from the empty set can add vertices at most as many times as there are vertices. At stabilization the lower set contains definite wins. Apply G once more for the upper set. Vertices outside it lose and those between the bounds are drawn. This relies on the [chosen interpretation of this game](../../kernel-audit/logic.md). A fold supplies the iteration. It cannot decide which interpretation a language ought to use.

**Predicted and observed** — 512 directed graphs on three named vertices including isolated vertices and self-loops, 1,134 undecided vertex occurrences and zero differences across 4,608 ground questions. For each graph the comparator asks production Lion for the positive, negative and disjunctive results at each vertex. It also checks the candidate partition and enumerates the two-cycle's classical models independently. The two workload entries receive credit only for the indicated result sets on this supplied vertex domain. This leaves open arbitrary recursive negation, invented witnesses and the cost of selecting and checking bounds. The next useful comparison would vary those assumptions before generalizing the game construction.

## Verification and decision boundary

The target was 1,668 distinct identities with no lost entries and no unsupported promotions. The inventory digest agrees with the historical transcript. No missing, additional or duplicate identities were found. All seven controls failed as required. They remove the final row, collapse the two deadlines, substitute a source, promote a certificate on the strength of a neighboring example, attach an unrelated Lean proof, change an interpreter digest or remove the game observation. After any edit, review the changed programs and claims before regenerating with `--write`. Replay compares exact bytes, including the input digests. The checks detect corruption against the registered inputs and assignments. They cannot independently resolve a mistaken human classification or verify an external service.

The name-based alternative loses information even before testing behavior. Keeping the full identity fixes that defect but still allows adjacent proof claims to inherit credit. Requiring scoped evidence rejects both errors while leaving many entries unverified. The resulting counts are lower bounds on demonstrated fragments under these probes. A new full-contract checker, a changed inventory or a counterexample in a tested domain should reopen the affected assignments.
