# Can ordinary evaluation decide a claim about the generated program?

**GF.TRANSFER** · [Overall comparison](../parity/report.md) · [Claim reader](goal.mjs) · [Actual calls](run.mjs) · [Lean proof](../../proofs/transfer/Transfer.lean)

Suppose `stockAvailable(s)` returns the larger of `s` and zero. Is it true that no possible stock level gives exactly seven available items? The [control](controls.mjs) generates the target from this definition and runs both versions. One representative each below, at and above zero suffices for comparing two copies of this function. Those three checks all miss the false assertion. The question itself introduces a constant. Adding seven to the partition forces the test at seven, where the answer is false. A universal statement and the corresponding denial of existence give the same counterexample.

## What was at stake

The [earlier replay](../executed/report.md) reached actual exports for 172 claims. Another 150 expressions yielded something other than a Boolean. Simply testing more fixed inputs could expose errors, with no stopping rule. The [order experiment](../orbits/report.md) gave a stopping rule for comparing functions. It left open the independent question of whether their answers satisfy what the author claimed.

[Kanellakis, Kuper and Revesz](https://www.sciencedirect.com/science/article/pii/S0022000085710513) study finite descriptions of relations over infinite domains, including dense order constraints. The integer gaps here have finite capacities. [Runciman, Naylor and Lindblad](https://doi.org/10.1145/1543134.1411292) enumerate small values by type. The reason for stopping here is invariance on a complete partition of inputs. The registered forecasts required at least five and fewer than 150 whole claims, agreement and truth throughout the admitted class, actual target calls, rejection of missing cases and explicit additional costs.

## Scope and proof

* Split only the outer conjunction. Give each clause its own scope. Keep the explicit domains of universal variables. In a negated existential, extract only positive domain conjuncts naming all the bound variables. Accept the two-element Boolean enumeration in either order. Reject unsupported syntax in any arm, missing or unused variables, type errors and arithmetic. Require a local function call and check its execution.
* Translate the same body against the two sets of typed functions. Collect literals from the whole clause and both sides of all nested calls, including arguments a constant function ignores. A review identified that collecting only after substitution would discard such literals. The mixed Boolean and integer property now checks this case. The argument remains evaluated in the ground call.
* Over total Boolean inputs, read implication as a disjunction with negated premise, and inequality as negated equality. Evaluate the ground question with actual Lion definitions and again with the generated exports bound in their place. Compare both with their respective interpretations on every representative. Preserve the first false input separately from the first disagreement.
* The [ten Lean results](../../proofs/transfer/Transfer.lean) cover simultaneous substitution, order invariance, universal checks and absence of witnesses given valid complete representatives. The [audit](audit.mjs) rejected 17 type-preserving alterations. The readers, identification of domains, enumeration code and the host execution are separate assumptions checked by tests. The live integer domain is the safe integer range excluding negative zero. No conclusion extends to every numeric input, effect, divergence, open predicate or to proof identity and search limits.

## Observed results

| Quantity | Count |
|---|---:|
| Previously non-Boolean expressions considered | 150 |
| Complete claims checked, all true on both sides | 40 |
| Specs and distinct generated exports reached | 22 and 43 |
| Ground clauses, explicit universal clauses and denials of existence | 50, 5 and 36 |
| Representative assignments, largest single clause | 6,355 and 4,683 |
| Actual generated calls | 7,992 |
| Disagreements or false claims | 0 |
| First refusal due to operation, domain or other syntax | 61, 15 and 34 |

An independent reading of the source and count by assigning variables to pinned values and ordered groups within each gap agreed on the 40 claims, 91 clauses and 6,355 cases. The [controls](controls.mjs) refuse nine malformed or out-of-scope checks. Three properties passed at 3,000 trials each. Across the two disjoint groups, 212 of 328 original claims now have an exercised check. The 116 remaining include the 110 refusals here, four invariants and two claims with no observed target call. These figures measure actual checks with two different scopes of evidence. They do not count 212 universal proofs.

The reader and runner add 2,059 syntax nodes, 103 control and comparison sites and 9,466 bytes on top of the order machinery, inventory and existing host. The new Lean file has 160 lines and 6,055 bytes. The control, audit, properties and replay driver are separate verification support. There is no deletion from the whole implementation. The result justifies reuse of one evaluation rule for a class of universal claims. Any replacement for independent verification must still catch errors outside this fragment.

## Reproduce

Use the built, pinned repository at `377bac0c42ec2cbccbf5e6eecebe6adaeceb6390` with Lean 4.21.0.

```sh
d=.lion/research/transfer
bun "$d/controls.mjs"
bun "$d/run.mjs"
LION_RUNS=3000 bun x vitest run --config "$d/vitest.config.mjs"
bun "$d/verify.mjs"
```
