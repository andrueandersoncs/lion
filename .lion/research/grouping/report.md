# Can you change the displayed answers without predicting every possible witness?

**GF.GROUPING** · [Interpreter](group.mjs) · [General law](../../proofs/grouping/Grouping.lean) · [Checks](verify.mjs)

Yes, for a request to remove all occurrences of one value while keeping the other values and their counts. Suppose the display is Ana, Bo, Bo. To remove Ana and retain both appearances of Bo, require **at least two appearances of Bo and at most two entries in total**. This already rules out Ana and every new value. No enumeration of possible guests, tickets, or histories is required. A different pair of tickets may support both appearances.

For any finite display, filter out the value to be removed. Require each remaining value to occur at least as often as in that filtered list. Require the new total to be no greater than the length of that list. These conditions characterize exactly the desired result up to permutation. The implementation uses equality for the counts. The lower bounds already exhaust the total, so the two versions coincide.

[Lean](../../proofs/grouping/Grouping.lean) removes one required occurrence at a time. All remaining requirements still hold after the removal. When none remain, the size bound precludes any extra occurrence. The audit checks 20 results without axioms and rejects 17 changed definitions or statements. The proof covers arbitrary finite lists with decidable equality. It also gives a projection theorem, exact counts, the zero case and controls. It does not verify the native implementation of grouping.

## Decision and prior work

The [preceding implementation](../focus/report.md) answered the question by evaluating every possible history before asking the planner. Replacing its formula builder with a [sequential counter, figure 1](https://www.carstensinz.de/papers/CP-2005.pdf#page=2) could help once the inputs were known. An upper bound on possible bindings could help discover inputs. [Kaminski and Schaub, pp. 9 and 23](https://arxiv.org/pdf/2108.04769#page=9) describe possible atoms and how approximations can admit excess candidates. If neither step requires any future inventory we can remove both. This made the test of new values a higher priority.

[Amsterdamer, Deutch and Tannen, section 3.3](https://arxiv.org/pdf/1101.1110#page=7) distinguish a grouped aggregate value from the presence of the group. Lion emits no group for an absent key. Even the total has no row on the empty example. Asking for an explicit row with count zero would reject a correct empty result. The executable tests the absence of any count for that group.

## What the executable does

The client takes the same [input](../focus/selection.json) as before. It introduces two fresh aggregate relations into its own in-memory database, one for the number of matches per projected value and one for the total. The original relation supplies the display, complete bindings, their explanations and live proofs. The grouped relation can also explain its own count. The planner can now ask for removal of one binding, absence of the value, exactly one appearance or removal with preservation of other counts. An explicit request can still retrieve any of the hypothetical displays. The interpreter does not need them to construct a goal.

The retained contract covers ordinary ground scalar values with matching Lion and JavaScript equality, distinct variable names in a named relation, one row per distinct tuple, total queries and endpoints observed by multiplicity. The examples use plain strings. The sorted display itself remains observable. The proof of preservation ignores order. Protecting a relation throughout an edit sequence or requiring the same supporting tickets would be stronger requirements. The four extra declarations and rules are visible to database inspection and appear in the new basis. The old snapshot cannot approve this plan.

## Evidence

[Every example](compare.mjs) was rerun on the [isolated core](system.mjs). All 145 starting databases gave the same initial displays and 580 verified, replayed plans with the independently calculated optimum prices. Changing the price failed 580 times. The harness checked four native goal formulas after each of 9,425 hypothetical histories against actual displays from the original programs. There were 99 positive ground proofs, 482 negative explanations and 190 checks of value counts including missing groups. The control inputs include candidates that cannot occur. A reason for failure does not by itself prove absence.

A [separate guest list](controls.mjs) allows three outcomes. Requiring old counts and absence costs 1 and admits an extra Cy. Checking only the total and absence costs 2 and allows Cy in place of one Bo. Requiring both counts costs 5 and keeps exactly Bo, Bo, with all ticket identities changed. Closing the room costs 7 and produces no total row.

| Measure across 145 databases | Earlier expansion | Grouping |
|---|---:|---:|
| States consulted for candidate discovery, including initial | 9,425 | 0 |
| Closed goal nodes | 10,190 | 4,205 |
| Extra generated declarations and rules in nodes | 0 | 4,930 |
| Planner visits | 1,822 | 1,861 |
| Client source nodes | 1,417 | 924 |
| Client controls and comparisons | 78 | 29 |
| Client source bytes | 6,782 | 4,307 |

Both clients still read the initial display. The earlier discovery totals include that read for each case. Grouping removes the extra 9,280 hypothetical reads. Counting the generated definitions once per database gives 9,135 nodes alongside 8,878 for the earlier direct native helper supplied with a finite inventory. The latter can already use the same grouped rules if provided. There is no claim that the existing language lacks the power to implement this method.

The [combined build](system.mjs) costs 560,087 authored nodes, 24,811 control and comparison sites and 4,660,092 bytes compared with 580,803, 29,310 and 4,691,475 respectively. Charging the earlier directional choices gives 24,843 sites. The 469 generated core files match exactly under the [fixed-context preservation argument](../parity/report.md#what-the-package-proof-means). The new client remains separate. No core solver, checker or public API was eliminated by the grouping construction.

## A change in the meaning of a budget

[The scale control](scale.mjs) asks for the last of twelve independent insertions. It takes two visits to establish optimality. Declaring two more relations or adding ordinary rules leaves this unchanged. Adding the two count rules, even though the goal does not mention them, prevents the current symbolic planner from accepting the program. [The check of every rule](../../../packages/core/src/modules/planning/lineage.ts#L173) and [the fallback](../../../packages/core/src/modules/planning/make-true.ts#L203) account for the switch. At 13 visits the best price is 12. At 78 it is 2. At 79 it is 1 and optimal. The final one-step plan agrees. Moving the target first restores two visits even with the count rules. These are search visits, not elapsed time.

A low budget exposed a second issue. Both experimental clients originally requested replay whenever they had a witness. At budget 3 the approval case in the earlier client and the transit example in the grouped client each have a provisional witness. The package refused to replay either. The [regression](group.test.mjs) now requires returning the incomplete proposal with no replay. Optimal status is checked separately from the evidence check.

Use the counting theorem for this observation. The implementation saves client code and speculative computation. Installing these declarations as a general replacement changes which outcomes can be established at a given budget. Full preservation of the old core by regeneration gives no credit for the behavior of a different program submitted to it.

```sh
d=.lion/research/grouping
bun "$d/group.mjs" .lion/research/focus/selection.json
bun "$d/verify.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
dest="$(mktemp -d)"
bun "$d/system.mjs" "$dest"
bun "$dest/restored/group.mjs" "$dest/restored/selection.json" ./packages/core/dist/index.mjs
```
