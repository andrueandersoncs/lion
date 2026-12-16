# From a displayed answer to a verified change

**GF.FOCUS** · [Runnable program](selection.json) · [Interpreter](focus.mjs) · [Proof](../../proofs/focus/Focus.lean) · [Complete package](system.mjs)

Ana and Bo each own the same two approved tasks. A person appears once for every ready task. Closing the first task costs 1 and removes one appearance of Ana. Closing both tasks costs 3 and removes both people. Removing just Ana’s two assignments costs 7 and preserves both appearances of Bo. A user must say which outcome they want.

The readiness rule appears once in the [program](selection.json). A client identifies the view `["ready","?task","?person"]`, column 1 and the binding `["task-1","Ana"]`. It supplies permitted changes, prices and a budget. The interpreter asks for the displayed values and the complete bindings, visits hypothetical states with `assuming`, obtains an explanation and a checked proof for each positive binding, constructs four closed goals and calls `plan/make-true`, `plan/verify?` and `plan/replay`. It checks the result on a new database built from the replay. The original remains unchanged. These are separate observations of a fixed, total, finite relation. No user action is approved.

## Why this experiment

[The preceding work](../ports/report.md) identifies what can be shared by callers that see the same result. In [the earlier client](../requests/cases.mjs), explanations referred to a separate fixed grant. A change to the displayed rows could leave that proof untouched. The [actual application](../../../packages/examples/approval-tasks.json) projects a person and separately spells out a ground task for the explanation. This experiment follows the selected binding through the whole application. Deriving an internal order for joins would have left the client obligations open.

[Fehrenbach and Cheney, theorem 11](https://www.pure.ed.ac.uk/ws/files/87172479/paper.pdf#page=7) establish well-typed tracing for normal-form queries. The trace connects an output with its computation. [Buneman, Khanna and Tan, theorems 2.1 and 2.4](https://www.pure.ed.ac.uk/ws/files/11934720/PODS2002.pdf#page=4) show that projection can change the complexity of deletion without side effects. [Freire and colleagues](https://arxiv.org/pdf/1507.00674#page=1) ask how many deletions make a Boolean query false. The live questions here include priced additions, replacements, repeated projected values and conditions on other parts of the result. Present witnesses might not suffice after such changes.

## The single calculation

For every binding that might be present, introduce the ground claim that the view contains that binding. For a requested condition on displayed results, split on each claim. On the yes branch include the binding and on the no branch omit it. At the end project the resulting matches and evaluate the condition. Combine the branches by asking whether the claim holds and the yes branch holds, or the claim fails and the no branch holds. Equal branches need no test.

This is a pullback of the requested condition along the view. It handles one specific binding, absence of the displayed value, multiplicity exactly one, and absence with all other multiplicities preserved. The latter allows the support of another value to change. The rule generates ordinary ground formulas accepted by Lion. In a total model the constant conditions can use one atom with its complement. The compiler does not apply those identities to an undecided atom.

[Lean](../../proofs/focus/Focus.lean) proves expansion on a fixed finite list of distinct candidates, the Boolean combination and constant rules, membership, witness and multiplicity, preservation of other counts and preservation of all cheapest choices under natural prices. Count-dependent conditions are invariant under permutation. Assumptions include complete candidates over all allowed edits and exact truth tests. The audit checks 18 axiom-free results and rejects 18 substitutions. The proof does not establish the semantics of native search, JavaScript or unrestricted Lion.

## Independent outcomes

[Approvals](approval.mjs) covers all 144 combinations of two owners being present or absent per task and three stages per task. [The second problem](held.mjs) was authored independently with different rules. A standby route starts running to Lima when the selected route is withdrawn. The displayed list stays `["Lima","Lima","Rome"]`. A different action can replace the route to Rome. Tracking only today's witnesses would miss these changes.

| Requested state | Two jointly owned tasks | Transit case |
|---|---:|---:|
| Remove one named match | 1 | 1 |
| Keep exactly one occurrence | 1 | 2 |
| Remove every occurrence of the value | 3 | 6 |
| Also preserve other value counts | 7 | 9 |

The inputs use four independent idempotent edits. Each history can be reduced to one with no repeated actions. All 65 such histories per database were checked, including the empty one. The [comparison](compare.mjs) evaluates generated goals against actual displayed observations after all 9,425 histories. It found 4,442 cases where eliminating every current support failed to eliminate the value. In 826 of these the value initially had at least one support. Preserving other counts changed 23 approval optima and the transit optimum.

* All 580 proposals had the independently predicted optimal price. All 580 gave the requested result after replay. The [native client](clients.mjs) also obtained the same prices with a separate formula for each request. All 1,160 checks passed. Changing each price failed in all 580 cases.
* All 99 present ground matches had valid proof evidence and agreeing explanations. For the other 338 candidate checks, absence explanations agreed with the reasons for the failed proofs. The failed proofs are not certificates of absence.
* I first tried to check a plan in a freshly populated copy before testing staleness. The copy already refused it. The [native binding](../../../packages/core/src/modules/planning/native.ts#L26) includes the database identity or commit root. A new local plan at the same price passed. Changing the database then invalidated that plan and the original proof. Changing the goal also failed. Zero budget produced an incomplete search. No permitted actions produced an impossibility result. The full package comparison fixes external inputs, including identity generation. The client digest compares visible results and plan steps, leaving out run-specific digests.

## Costs and limits

The native helper takes the same projected column, tuple inventory and original display. It asks for membership with an existential formula and generates combinations for the exact counts. Its closed goals total 8,878 list and scalar nodes compared with 10,190 in the uniform construction. Both planners visited 1,822 prefixes. The helper itself costs 352 syntax nodes, 18 control and comparison sites and 1,604 bytes. It uses the common discovery and checking harness. It does not have to implement the entire application. A comparison to hand-copied queries would exaggerate the benefit.

| Authored implementation | Syntax nodes | Control and comparison sites | Bytes |
|---|---:|---:|---:|
| Existing core and required tools | 580,803 | 29,310 | 4,691,475 |
| [Earlier complete reconstruction](../seed/report.md) | 559,163 | 24,782 | 4,655,785 |
| Added client including exploration, check and CLI | 1,417 | 78 | 6,782 |
| Combined | 560,580 | 24,860 | 4,662,567 |

The first version cost 1,415 nodes and 6,770 bytes. A [later budget test](../grouping/report.md) found a witnessed but incomplete result. The client used to request replay and get an error. It now returns the provisional proposal without attempting replay. The table includes the repair.

Charging earlier inferred directional selections gives 24,892 sites. The new distribution installs the client alongside the unchanged generated public package. All 469 package files match the fixed-context reference. That proof preserves the old interface. The client is additional code with its own domain. This does not reduce the existing proof, solver or callback obligations. All raw results, including duplicated data in the outputs, and the restrictions on effects remain charged to this approach. Exploring all action orders can be factorial. Expanding a condition over all binding subsets can be exponential. The next design question is whether a user can write a single query that suffices for later observations without enumerating all histories.

## Replay

```sh
d=.lion/research/focus
bun "$d/focus.mjs" "$d/selection.json"
bun "$d/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
dest="$(mktemp -d)"
bun "$d/system.mjs" "$dest"
bun "$dest/restored/focus.mjs" "$dest/restored/selection.json" ./packages/core/dist/index.mjs
```

Use trusted inputs with distinct variables, no special names, ordinary scalar data, a closed database, a total relation, finite independent edits, and a projection retaining multiplicities. The runner evaluates every hypothetical using the same immutable starting program. This experimental command does not validate arbitrary input databases or confer any permissions.
