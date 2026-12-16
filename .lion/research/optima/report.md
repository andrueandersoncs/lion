# One price rule for finding a plan and checking its bound

**GF.OPTIMA** · [Full experiment](../parity/report.md) · [New check for shared defects](../supports/report.md)

A person asks for the cheapest change that makes either of two facts true. The two changes cost 1 and 3. A separate function verifies that the result is cheapest. Can both functions be generated from the same rule and still catch a bad rule?

## What disappeared

For a binary decision, the two legal choices are to skip the edit or pay its price and take it. A successful leaf costs zero. An impossible leaf costs infinity. Compare the two complete prices. Retain each branch with that price. Forgetting the retained branches leaves the price of the best choice. [The single declaration](rule.mjs) supplies the leaf prices, which edge pays, the comparison and the order. Four positions in two modules use it. Perturbing any of these four decisions changes both emitted modules. They contain no runtime link to the declaration.

The alternative was to keep calculating the two prices independently. That would retain a useful check on accidental unilateral changes. A shared declaration makes a policy edit propagate consistently but leaves a common fault possible. We also considered replacing the bound with the proposed price. This would establish only a feasible upper bound and lose the independent coverage requirement. We kept the original proof of coverage, traversal order, public budget, revision, ledger and tie checks.

[Lin, theorem 2.4](https://www2.eecs.berkeley.edu/Pubs/TechRpts/1991/Archive/ERL-91-105.pdf#page=56) gives a cheapest path under nonnegative prices. [Algebraic model counting, theorem 4](https://web.cs.ucla.edu/~guyvdb/papers/KimmigJAL16.pdf#page=14) explains why skipped variables can contribute a neutral factor. [Goodman, sections 2.5.1 and 2.5.2](https://aclanthology.org/J99-4004.pdf#page=14) separates derivations from their scores. [Mugdan et al., theorems 1 and 3–6](https://ai.dmi.unibas.ch/papers/mugdan-et-al-icaps2023.pdf#page=4) motivate separating feasibility and a certified lower bound. The outstanding question was whether both projections would preserve every observable winner and detect a shared error in the objective.

## Which implications hold

[Optima.lean](../../proofs/optima/Optima.lean) proves the price projection on finite decision trees with natural prices. For skipped bits the low branch preserves the price. Strict positivity of a skipped bit's price forces that bit low in every cheapest assignment. A free skipped bit permits both answers. The public planner restricts the problem to positive prices with a safe total and at most 256 actions. A lower bound applies to the covered alternatives only. One still needs a feasible proposal and a price-preserving cover. The file makes no assertion about the correctness of TypeScript extraction or JavaScript arithmetic.

Before testing we predicted exact agreement with ordered enumeration, possible loss of a tie at the same price, a shared price error missed by both readers and a cost increase over [GF.WITNESS](../witness/report.md). All thirteen forecasts are in GF.OPTIMA in the project database. Lean checked 16 results without axioms. Eighteen replacements preserved their types and failed the suite.

[Enumeration](diagrams.mjs) covered all 256 Boolean functions on three bits and each of eight price vectors with entries 1 and 2. Both correct projections matched the 16,384 assignment observations over 2,048 problems. All 330 tied problems lost winners when one tie was erased, without a single price change. In 1,247 cases with a relevant skipped bit, making the bit free exposed the difference. Preferring the low branch whenever feasible gave 218 wrong prices with zero disagreements between the two altered readers.

## Public counterexample

[Run the four builds](public.mjs). Use four independent writes with prices 1, 3, 11 and 13. Ask for fact 0 or fact 1. The two surplus writes matter because the outside region of a certificate is also checked.

| Altered objective | Result of making a plan | Verification of cost 3 proposal | First successful step budgets for make, verify, replay |
|---|---|---|---|
| Neither | Write 0 at cost 1 | Refused | 696, 421, 529 |
| Search only | Incorrect optimum | Refused | No issued plan |
| Bound only | Incorrect optimum | Accepted | No issued plan |
| Both | Write 1 at cost 3 | Accepted and replayed | 705, 430, 547 |

The faulty bound evaluates the outside competitor as writes 1 and 3 costing 16. The real minimum there is 1. With all four writes permitted as answers the same faulty preference selects write 3 at 13 and encounters write 2 at 11 in the other region. The remaining coverage check rejects this instance. We tested one below, at and one above each recorded threshold. We also rehashed proposals after replacing the first tied choice with a later one, omitting a tie, hiding an earlier choice, changing a path and changing coverage. The unaltered verifier rejected all five and accepted the control. These changes ran in isolated copies. There is no evidence here that unaltered Lion accepts the faulty cost.

## Implementation and decision

The unaltered reconstruction includes the earlier witness transformations, all 413 inputs, 52 generated targets, 328 compiler proofs and the six examples. The independent package check matched 469 files, including the 57 published entries, under the [same context assumptions](../parity/report.md#what-the-package-proof-means). The comparison against changed bytes failed as required.

| Authored measure | Prior | With declaration | Change |
|---|---:|---:|---:|
| Syntax nodes | 560,497 | 560,697 | +200 |
| Bytes | 4,663,490 | 4,664,778 | +1,288 |
| Control and comparison sites | 24,890 | 24,903 | +13 |

The stricter accounting charges 24,935 sites and 560,799 nodes. One-time migration is another 1,064 nodes, 5,429 bytes and 18 sites. No new user obligation or runtime branch is required. All public forms remain. The result is a local derivation at an increased implementation cost. Require a different justification of the price based directly on the two permitted edits. Retain independent tie and order checks. No production change is warranted.

Run from the repository root with the same built workspace and Lean 4.21.0.

```sh
bun .lion/research/optima/verify.mjs
LION_RUNS=3000 bun x vitest run --config .lion/research/optima/vitest.config.mjs
```
