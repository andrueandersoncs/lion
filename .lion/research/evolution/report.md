# How much does one definition save when Lion changes?

**GF.EVOLUTION** · [Complete assessment](../parity/report.md) · [Compiler candidate](../seed/report.md) · [Proof](../../proofs/evolution/Evolution.lean) · [Replay](verify.mjs)

Two runs of the same compiler can agree on the wrong answer. In a temporary copy I changed the rule for division to emit multiplication. The original source theorem about cartons still passed. Both ways of running the compiler agreed. The emitted function returned 48 cartons for 12 cups at four cups per carton. The original independent comparison rejected it.

The [earlier build](../seed/report.md) establishes equality of the complete pinned package. That remains true. It removed a second translation algorithm which also acted as a check on future edits. Giving up that check would weaken the comparison. Keep the independent implementation until there is a replacement with a demonstrated contract for changed inputs. Production stays unchanged.

## What counts as a saving

Prioritize a preserved public contract and a comparable way to detect faulty changes. Count an authored decision once if its consequences follow from a common definition. Measure repeated work separately. In particular, two changed files need not implement the same policy. A useful test asks whether the **same input held fixed** changes its observable result when the definition changes. Charge any additional generator, verifier, client or evidence needed to achieve this. A previous revision's output can serve as a regression test. A reviewer still has to decide what changes should alter that output.

[Parnas, Changeability](https://figforth.org.uk/library/p1053-parnas.pdf#page=3) compares decompositions by changing specific decisions. [Zimmermann et al., sections 2–3](https://www.cs.kent.edu/~jmaletic/cs63902/Papers/Zimmermann04.pdf#page=2) group edited entities into transactions to predict related edits. [Herzig and Zeller](https://www.microsoft.com/en-us/research/wp-content/uploads/2013/01/msr2013-untangling.pdf#page=1) show why separate changes in one commit can distort this inference. [Tristan and Leroy](https://jtristan.github.io/papers/pldi09.pdf#page=1) use a proved validator for the output of a particular optimization. That last result depends on its transformation and semantic relation. It supplies no compiler theorem for Lion.

The recorded alternative was another spelling shared between operations. Either design could regenerate the same code at a single revision. Replaying past changes and corrupting one current decision can distinguish genuine reuse, absence of useful change and loss of an independent check. The ten forecasts were made about this particular comparison. The JavaScript inspection below was added after seeing a single client source difference.

## The history of the three modules

The reference is `377bac0c42ec2cbccbf5e6eecebe6adaeceb6390`. [The ledger](ledger.mjs) follows all 999 first-parent commits against their first parents. [The second implementation](replay.mjs) obtains the compiler history separately with path-filtered raw Git records and compares every old and new object identifier in sequence. Both inventories give the same 25 transitions affecting the five fixed paths from creation at `8133e60c5`, including the initial creation. The five are the Lion compiler specification, the generated compiler and the original barrel, core and statement emitters. Each paired experiment excludes creation itself.

A touch means a changed path at one commit, counted once regardless of size. The denominator uses the 255 currently authored paths. Generated targets do not enter the denominator. An optimistic ceiling grants free removal of all three legacy paths including additions.

| Interval | Commits | Authored touches | Retired paths | Upper bound |
|---|---:|---:|---:|---:|
| Since introduction | 634 | 1,234 | 33 | 2.67% |
| Merge subset | 323 | 704 | 26 | 3.69% |
| Both specification and retired code changed | 15 | 324 | 21 | 6.48% |

The 21 joint touches are 1.70% of the total. Two retired-path touches introduced files. One return to a previous file version elsewhere remains counted. The method found two possible exact-content move endpoints, neither on a retired path. The denominator excludes 134 generated touches. This fixed selection misses old paths and edited renames. It cannot measure time, importance or the number of decisions made. A small touch count can conceal an important guarantee.

### What changed for unchanged clients?

Use the same current interpreter for all revisions, reading the historical compiler JSON as data. Historical TypeScript is never executed. Omit just the first documentation block after the generated-file line in comparing the compiler bodies. Keep the bytes of everything else. For the separate header check, predict what the header would say if all the named source checks passed. This grants zero proof credit to historical checks. A first attempt inserted an explicit undefined for omitted theorem kinds. [The extractor](../../../packages/metrics/src/extract-ts.ts#L346) actually defaults the kind to `prove`. Correcting that in the metadata prediction fixed a mismatch at offset 425 in the current header.

* The fixed interpreter reproduced 16 of the 17 distinct compiler bodies and 24 of 25 snapshots. The first differed at offset 120 after excluding the documentation block. The reference has a line break there. The precise extent of that mismatch remains open. With no theorem metadata, zero complete files agreed. With predicted metadata 24 complete files agreed.
* Each version emitted code for all 51 other current specifications. Of 15 joint transitions, 14 had exact compiler bodies at both ends. One of the 14 changed emitted client text. Commit `5b48f26b5` removed two TypeScript assertions from `specs/dpll-t-kernel.lion.json` output. Bun emitted identical JavaScript. TypeScript with ESNext retained two extra pairs of parentheses around complete return expressions. The follow-up confirmed that substituting a different arithmetic operator changes both projections. No change to a runtime decision has been demonstrated on these clients.
* This is a retrospective test of the current interpreter on historical inputs. The client corpus is fixed to control for changing applications. The result gives no coverage for clients outside the corpus, no full build of earlier versions and no claim about which edits humans could have avoided.

## A distinguishing program

[The runnable control](blind.mjs) checks `cartons(cups) = cups / 4` on 12 and 20. For each version it boots through three generations, checks 12 compiler theorems and the one client theorem on source, emits the client and calls it. The erroneous compiler is a deliberate fault in a temporary copy. Neither the division example nor this change alleges a production division defect.

| Division mapping | Source checks | Two executions agree | Independent emitter accepts | Pinned output accepts | Actual results |
|---|---|---|---|---|---|
| Original | 13 | Yes | Yes | Yes | 3, 5 |
| Multiply | 13 | Yes | No | No | 48, 80 |
| Extra spacing | 13 | Yes | No | No | 3, 5 |

Omitting the comparison or changing the independent reference as well allowed the faulty output. Both exact checks refused the spacing change, even though the observed client results agreed. Preserving exact approvals and testing arithmetic behavior are distinct requirements.

[Lean](../../proofs/evolution/Evolution.lean) proves the condition for retaining independent rejections and the stronger condition for restoring every verdict. A supplementary observation must distinguish any two surviving changes with opposite required verdicts. Every intended success must also survive the shared check. Necessity follows because a predicate of identical observations gives identical results. For sufficiency, accept observations for which some intended success exists. This is an existence proof. Deciding the predicate in general requires more information. [The audit](audit.mjs) verifies 13 axiom-free results and rejects 19 type-preserving substitutions. It does not prove equivalence of the JavaScript executions.

## What should be charged?

Keeping a full additional copy of the old verifier costs 20,193 syntax nodes, 1,155 sites and 106,229 bytes. Adding that cost to the combined GF.SEED source gives 579,356 nodes, 25,937 control and comparison sites and 4,762,014 bytes before integration. Adding the interpreter and boot to the original implementation alone costs 3,053 nodes, 79 sites and 18,659 bytes. These are additive accounting cases, not measured minimal verifier sizes. A verifier could share part of the implementation if it preserves the distinguishing tests. The old and new compiler routes were tested separately on the same jobs.

All ten forecasts held at their recorded scope. A change in emitted text turned out too weak as an indicator of a changed semantic rule. The next comparison should run the **same stated claim against actual emitted code**. Test a defect outside the observed calls too. A semantic check can accept a deliberate spacing update while forfeiting exact formatting validation. Keep those outcomes separate.

## Reproduce

Use the pinned checkout with complete history, the built workspace, Lean 4.21.0 and Bun. The four original properties and the project key check below passed at 3,000 trials each. The first test harness ran a Bun-only projection in the Node test process. The corrected property runs TypeScript there and the Bun replay separately checks both projections.

```sh
d=.lion/research/evolution
bun "$d/replay.mjs"
bun "$d/ledger.mjs"
bun "$d/blind.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
bun "$d/verify.mjs"
```

The larger repository test identified a new failure of the evidence check after the 69-study replay. A paper and the GF.BREADTH claim shared the identifier `parity_breadth`. The earlier guard checked only claim identifiers. It let 3,515 displayed records have 3,514 distinct keys. The paper and its references now use `parity_choi_breadth`. [The new guard](keys.mjs) checks all displayed project kinds and identifiers in the open database. [The property](keys.test.mjs) rejects both orders of a source and a claim with the same key. It accepts a genuinely new identifier. This is a check on the materialized view. An exact duplicate already collapsed by evaluation still needs a source check.
