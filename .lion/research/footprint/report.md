# Which facts do we still need?

**GF.FOOTPRINT** · [Study register and prior art](../parity/prior-art.md#gffootprint) · [Earlier counterexamples](../reopen/report.md) · [Whole comparison](../parity/report.md)

A caller can reuse a result if every possible world agreeing with the retained inputs gives the same result. The result includes whatever the caller can observe. A price, a reason and the database left by a plan can require different inputs even when all three come from one rule.

Two predictions about freshness failed in GF.REOPEN. Merely repeating that test cannot distinguish a missing read from a stale derived model or an invariant that never ran. We chose to intervene independently on these decisions and to ask when a single test for sufficient inputs can replace their separate criteria. The [research choices, hypotheses and outcomes](../../../factory/project.json) give the forecasts under GF.FOOTPRINT. We give highest priority to preserving the complete observation, then to eliminating independent rules and reducing total work. No production file changes.

## One criterion for all observations

For each pair of admissible worlds with **different** results, write down the input coordinates on which they differ. Sufficient inputs must intersect every such set. Otherwise two worlds look identical to the caller but demand different replies. Conversely if two worlds agree on the chosen coordinates, no such pair can include them. This is the same separation problem used by [GF.CONFLICT](../conflict/language.mjs). [The executable derivation](derive.mjs) asks that library for all inclusion-minimal solutions. For a result already in hand, it needs only pairs involving that world. For an arbitrary future call it needs all pairs. Combining two observations requires meeting both conditions.

Can a test suite just change one input at a time? The [Lean proof](../../proofs/footprint/Footprint.lean) gives an exact answer for finite domains with decidable edits. Within each group agreeing on retained inputs, every pair must be connected by legal single-coordinate changes to the remaining inputs. Equality can travel either way along such an edge. If a group splits, the Boolean question of membership in one component passes every local check and distinguishes worlds in that group. On the full product of independent inputs with all changes available, the coordinates whose individual change can affect the result form the least sufficient set.

The [exhaustive comparison](cube.mjs) tries all 255 nonempty subsets of eight triples of bits. Giving each triple one of absent, false or true yields 6,560 nonempty Boolean tables. For each table try all eight sets of retained coordinates. Of 52,480 checks, 1,024 pass the local test while allowing a wrong answer. Of 2,040 combinations of domain and retained set, 268 fail connectivity. In 628 tables multiple minimal sets work. All 256 tables on the full product have a least set. For example, suppose only 001 and 010 are possible and their answers differ. Each of the two changing bits suffices on its own, neither can change alone, and retaining neither is unsafe.

These results confirm the local, least, disconnected, precise and proof forecasts. The [audit](audit.mjs) checks 22 declarations without axioms and rejects 24 typed replacements. The mathematics assumes the observations and domains are given. The implementation first obtains every answer, compares pairs and enumerates minimal sets. No speed advantage follows. A finite table of examples cannot certify unobserved worlds.

## One client, different requirements

An [ordinary Lion program](client.mjs) asks whether a monitored router is armed and has a report. Sensor 20 always reports. Vary the armed flag and reports from 10 and 30, in that order, over all eight worlds. The price to withdraw a report is 2, 3 or 5 respectively for sensors 10, 20 or 30. The plan must clear the alert and preserve monitoring. When armed, it has to withdraw every report. When disarmed, it can stop immediately. All eight proposals verified and replayed in memory with prices 0, 3, 0, 5, 0, 8, 0, 10 in increasing mask order. A separate withdrawal of 10 leaves every query answer unchanged, but invalidates the old proof in worlds 3 and 7. A new proof there can cite 20.

For each of 56 ordered changes between distinct worlds, tell the caller which inputs stayed fixed and allow arbitrary values for the rest. The second column gives the inputs sufficient for every call. The next two columns count changes that guarantee reuse using a fixed set or the alternatives for the current world. The last column counts equal results at the two specific endpoints. The implementation independently groups admissible alternatives to check every guarantee and its minimality.

| Result | Required across worlds | Fixed | Current world | Equal endpoints |
|---|---|---:|---:|---:|
| Query | armed | 24 | 24 | 24 |
| Proof or explanation, each | armed, 10 | 8 | 16 | 16 |
| Query assuming 20 withdrawn | armed, 10, 30 | 0 | 18 | 26 |
| Price or ordered actions, each | armed, 10, 30 | 0 | 12 | 12 |
| Replayed database queries | armed, 10, 30 | 0 | 12 | 12 |
| Proposal accepted | none | 56 | 56 | 56 |

The combined forecast held. The answer needs fewer inputs than the answer with its evidence. Even the 12 guarantees for price and the 12 for replay have **zero** changes in common. When disarmed, the price stays zero but replay retains the reports. When armed, replay clears all reports but each one costs money. The replay view compares the alert, clearance, monitoring, arming and reports. Exact proposal digests and session revisions are outside that view. The verification row concerns only proposals made by this client.

## Where Lion loses a read

Run this expression in a fresh session of revision `377bac0c42ec2cbccbf5e6eecebe6adaeceb6390`. It asks for at least one issued proof that still validates the grant.

```json
["begin",
  ["relation","grant",["id"]],
  ["relation","issued",["cert"]],
  ["fact",["grant",1]],
  ["define","old",["proof/prove",["grant",1]]],
  ["fact",["issued","old"]],
  ["invariant",["and",["issued","?p"],["proof/valid?","?p",["quote",["grant",1]]]],{"assert":"some"}],
  ["retract",["grant",1]],
  {"present":["query",["grant",1]],"live":["proof/valid?","old",["quote",["grant",1]]],
   "bound":["query",["exists",["?p"],["and",["issued","?p"],["proof/valid?","?p",["quote",["grant",1]]]]]]}]
```

The withdrawal succeeds. Both queries are empty and the saved proof is invalid. The [companion examples](../reopen/dependencies.mjs) show a previously successful ground lookup still returning an answer and a free lookup retaining a derived row. An explicit grant atom alone leaves three of four ground cases stale.

The [interventions](reuse.mjs) vary retention of directed goals and the general model independently of forcing invariant checks. In a separate experiment, omit just `proof/valid?` from [the declaration that certain functions read only arguments](../../../packages/core/src/modules/index.ts#L112). The existing [test for opaque operations](../../../packages/core/src/logic/strata.ts#L101) matters to both [maintenance](../../../packages/core/src/logic/maintain.ts#L359) and [invariant skipping](../../../packages/core/src/logic/database.ts#L2525). Omitting a different operation, `proof/prove`, leaves the original failures.

Entries count agreements out of eight on withdrawal, invariant rejections and agreement after restoration. The last column gives the least accepted public step budget for a separate scan following an unrelated edit.

| Change | Ground | Rows | Reject | Restored ground | Restored rows | Steps |
|---|---:|---:|---:|---:|---:|---:|
| Original | 2 | 5 | 5 | 8 | 8 | 2 |
| Forget directed goals | 8 | 5 | 5 | 5 | 8 | 2 |
| Discard model | 8 | 8 | 5 | 8 | 8 | 3 |
| Force invariant checks | 2 | 5 | 8 | 8 | 8 | 2 |
| Forget goals and force checks | 8 | 5 | 8 | 5 | 8 | 2 |
| Discard model and force checks | 8 | 8 | 8 | 8 | 8 | 3 |
| Change registration | 8 | 8 | 8 | 8 | 8 | 2 |
| Also discard model for opaque rules | 8 | 8 | 8 | 8 | 8 | 3 |

Forgetting just the directed goals can lose an answer after restoration. The intervening scan while the grant was missing triggers the loss in the controlled history. Discarding the model also drops pending changes. At a budget of two the separate scan can now fail with `ResourceLimitError`, even where an unrestricted run has the same reported work. The six forecasts on goals, rows, rechecking, global invalidation, separate causes and registration, and the selective intervention forecast all held.

The registration change passes type checking, the original 1,144 tests in 170 files, and the built-package comparison to fresh answers. [The receipt](../../proofs/footprint/suite.json) pins the 413 input files, single changed path and test inventory. These checks show that classifying one operation differently suffices for the observed cases. They give no general soundness theorem for hidden reads. Preserving every original outcome and satisfying the freshness check disagree on these inputs. Keep both observations visible.

## Cost and decision

| Implementation | AST nodes | Control and comparison sites | Bytes |
|---|---:|---:|---:|
| Reference | 580,803 | 29,310 | 4,691,475 |
| Discard model and force checks | 580,593 | 29,299 | 4,690,406 |
| Change registration | 580,824 | 29,311 | 4,691,567 |
| Also discard for opaque rules | 580,866 | 29,313 | 4,691,774 |

The last two negative forecasts held. The isolated registration change alters observable behavior and misses the provisional quarter reduction. Its extra comparison also calls `filter`, outside the site count. The table derivation separately costs 284 nodes, 20 sites and 1,462 bytes, or 1,212 nodes, 57 sites and 5,720 bytes with its libraries. The four client, intervention, exhaustion and suite files add 5,577 nodes, 171 sites and 30,718 bytes. Lean adds 342 lines and 12,526 bytes. With all three inputs present the query costs 52 JSON nodes and 317 compact bytes, the explained call 66 and 407, the combined program 235 and 1,507, and the replay observation another 32 and 208. These figures exclude generated answers.

Retain the separation theorem and the failing histories. Prefer the single registration change as a diagnostic control because it preserves the unrelated budget here. Give no compatibility or simplification credit for the repair. The next question is whether the operations themselves can supply a sufficient account of their reads to all consumers without a second catalog of declarations. Require adversarial higher-order and changing-world cases before trusting such a rule.

## Replay

Use the locked checkout, Bun 1.4.3, Node 26.7.0 and Lean 4.21.0. The suite command rebuilds and tests the isolated package. The ordinary verifier validates its saved receipt against the current inputs and reruns the interventions, client, finite comparison, proofs and mutations.

```sh
d=.lion/research/footprint
bun "$d/client.mjs" --programs
bun "$d/cube.mjs"
bun "$d/reuse.mjs"
bun "$d/suite.mjs" > /tmp/lion-footprint-suite.json
cmp /tmp/lion-footprint-suite.json .lion/proofs/footprint/suite.json
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
bun "$d/verify.mjs"
bun .lion/research/parity/verify.mjs
```
