# The ergodis shape classifier

This checklist helps assess whether a bounded subset-sum or weighted scheduling
instance has structure that the corresponding Ergodis kernel can exploit. It
records predictions fixed before the negative-control benchmarks were run.

The checklist predicts performance, not API acceptance or correctness. It is
not a classifier for every Ergodis solver: a supported instance can perform
poorly, and a favorable prediction does not guarantee a speedup. Consult the
specific API for accepted inputs and resource bounds.

Abbreviations used below. CP-SAT is the constraint-programming Boolean
satisfiability solver of Google OR-Tools. LP is linear programming. DP is
dynamic programming. RSS is resident set size.

## 1. Favorable structure

An instance is *ergodis-shaped* when all of C1 through C3 hold and at least two
of C4 through C6 hold.

- **C1 Finite discrete domain.** Every decision variable ranges over a finite
  set of labels, and the objective and constraints are exact integer or
  finite-field quantities. No continuous variable appears, and no rounding or
  tolerance is part of the answer.
- **C2 Compact sufficient state.** There is a state summary of a partial
  assignment, of size bounded independently of the number of remaining
  decisions, such that two partial assignments with the same summary are
  interchangeable for every completion. Typical summaries are a residual
  capacity vector, a syndrome, a linear span, an orbit representative, or a
  multiset of loads.
- **C3 Decomposable minimum-sum or feasibility objective.** The objective is a
  sum, maximum, or Boolean combination over blocks that composes with the state
  summary of C2, so that an exact dynamic program or frontier search over the
  summaries is correct.
- **C4 Repeated interface.** The instance repeats a small interface through
  many blocks, levels, or demands, so that a large raw model collapses to a
  small number of distinct types. Test: the number of distinct
  (option-load, cost) records is small relative to the number of decisions.
- **C5 Linear conservation law, group symmetry, or finite-field labels.**
  Constraints are linear over the integers or a finite field, or a group acts
  on the instance so that a quotient of the search is exact, or labels carry
  finite-field arithmetic that the compiler can exploit.
- **C6 Reconstructible coefficient blocks.** The witness is rebuildable from
  compiled per-block tables, so the answer can be streamed instead of
  materialized.

## 2. Limits and poor-fit workloads

The following conditions weaken the case for these compiled representations.
Some require a different model; others can make an accepted model expensive.

- **N1 Arbitrary side constraints.** Constraints that do not compose with the
  state summary of C2 — pairwise incompatibilities, calendars, precedence with
  arbitrary lags — cannot be omitted from an exact model. The chosen kernel
  must represent them explicitly.
- **N2 Strong LP relaxations and continuous variables.** When the natural
  relaxation is tight or near-tight, branch and bound prunes with a bound the
  exact frontier search currently has no analogue of.
- **N3 State that scales with numeric magnitude rather than structure.**
  A dense exact-count subset-sum plan uses a width based on the normalized
  arithmetic range, so its storage can grow with coefficient magnitude. The
  caller supplies a width budget, and item, transition, reachability and
  addressable-storage limits also apply. This dependence identifies a resource
  tradeoff; it does not by itself predict a timing loss. One bounded
  meet-in-the-middle counting candidate refused all eight sixty-item ladder
  rows at its half-sum entry bound and was reverted. The dense counter
  completed those rows; the evaluated half-list representation needed more
  storage than its budget allowed.
- **N4 Approximate answers are adequate.** Where a heuristic answer is
  acceptable, completing an exact solve may cost more than the task warrants.
- **N5 Quantity outside the finite support-cost model.** Bandwidth,
  subpacketization and timing require an appropriate model; a support-cost
  optimum alone does not answer those questions.

## 3. Mechanical checklist

Apply in order and record the answers. The benchmark classifier predicts a
favorable fit when steps 1 through 3 are all "yes", step 4 is "no" for every
entry, and step 5 counts at least two. This is a workload heuristic, not an
admission test.

1. Are all variables finite and discrete, and is the required answer exact?
   (C1)
2. Write down the intended state summary. Is its size bounded by the instance's
   structural parameters — number of resources, code length, field order — and
   not by the numeric magnitude of the coefficients? (C2, and the contrapositive
   of N3)
3. Does the objective decompose as a sum, maximum, or Boolean combination over
   the blocks the state summary separates? (C3)
4. Is any of N1, N2, N4, N5 present? Specifically: are there constraints the
   state summary cannot absorb; is the LP relaxation of the natural integer
   model tight or near-tight; is an approximate answer acceptable; is the
   requested quantity outside the support-cost model?
5. Count how many of C4, C5, C6 hold.

Step 2 is the load-bearing test and the one most often answered wrongly. A
bounded subset-sum or knapsack instance passes steps 1 and 3 and fails step 2
when the DP width is the normalized arithmetic range of the weights. That
resource dependence alone does not establish which solver is faster.

## 4. Predeclared predictions

The table was fixed before the negative-control tier was run. Every row is run
on both sides with the paired-round protocol documented in `BENCHMARKS.md`. The
control is single-worker CP-SAT from OR-Tools 9.14.

The historical predictions place wins and losses on the same two kernels to
isolate the classifier's decision. These are predeclared expectations, not
current predictions: the generic subset feasibility row predicted to lose
instead won, and the original larger row was refused by its configured budget.

| row | instance | kernel | classifier verdict | deciding tests | control | predicted direction |
| :-- | :------- | :----- | :----------------- | :------------- | :------ | :------------------ |
| L1 | bounded subset-sum feasibility, 60 items, generic weights in 1..32,000, attainable target | bounded subset sum | not yet compiled well | fails step 2 (N3): the state is the arithmetic range, not the structure | CP-SAT, exact-equality integer model | ergodis loses |
| L2 | weighted repair scheduling, 6 resources, 18 demands, 4 options each, independent random loads in 1..9, capacity 40, no grading | weighted repair scheduler | not yet compiled well | fails step 2 (N3) and step 5: the Pareto frontier is the state and grows with the load range | CP-SAT, one-hot options with resource capacities | ergodis loses |
| L3 | bounded subset-sum feasibility, 40 items, weights in 1..200,000 | bounded subset sum | not yet compiled | fails step 2 (N3) one magnitude beyond L1 | CP-SAT, exact-equality integer model | ergodis loses; the declared-bounds refusal is the exact boundary and is reported as such |
| W1 | bounded subset-sum feasibility, 60 items drawn from 6 distinct small weights, attainable target | bounded subset sum | compiles today | steps 1-3 yes; C4 repeated interface and C6 reconstructible witness | CP-SAT, exact-equality integer model | ergodis wins |
| W2 | weighted repair scheduling, 400 demands, 2 resources, every option of common weighted mass 6 under weights (1,2), capacity 120 | weighted repair scheduler | compiles today | steps 1-3 yes; C4 repeated interface and C5 the equal-mass conservation law, which yields a verified positive grading | CP-SAT, one-hot options with resource capacities | ergodis wins |
| W3 | weighted repair scheduling, 4,000 demands over 6 distinct demand types, 2 resources, capacity 150 | weighted repair scheduler | compiles today | steps 1-3 yes; C4 repeated interface and C6 | CP-SAT, one-hot options with resource capacities | ergodis wins |

The historical L3 feasibility prediction placed the row beyond the width
budget used by the original driver. Its refusal was recorded as a loss under
N3; it was a configured boundary, not a timing comparison. The current
feasibility route and exact-count width budget are described below.

Losses predicted here are losses of this software, on these instances, against
this control, on one host. They are not claims about the relative merits of the
underlying algorithms, and no row of this tier is a general solver comparison.

## 5. Prediction scope and later measurements

Version 1 was written and hashed before any measurement of the tier was taken:
SHA-256 `6562fa8f70324802d372953259f4f09241b787b1f41548e943201999baffbfec`,
8,278 bytes, 2026-09-02T15:15:46-07:00.

Before the recorded measurements, the original checklist's scope discussion
was revised without changing any verdict. The instance sizes in section 4
were also recalibrated so that every cell finishes
inside the ten-minute budget and so that the bounded subset-sum kernel's exact
subset counter cannot overflow: item counts, demand counts, and capacities
moved. The kernel, the classifier verdict, the deciding test, the control, and
the predicted direction of all six rows are unchanged from version 1.

The predictions in section 4 are deliberately left as they were written. Later
measurements have changed what they mean and are
recorded in [the benchmarks](../BENCHMARKS.md) rather than edited into the
table:

- The scheduler gained a generic counted-type reduction, written in response to
  the first run of the tier, which raised W3 from 2.35x to 1,648.75x and W2 from
  19.52x to 111.59x without changing any answer. The predicted directions were
  already correct; the margins in the measured table postdate the fix.
- A historical feasibility ladder showed a nearly constant margin through the
  five admitted rows and refusals at the original driver's width budget on
  the three wider rows. It did not measure a crossover beyond that budget.
  Exact counting now admits all eight widths under an explicit larger budget,
  with independently checked counts and witnesses. Those checks are not a
  competitive timing comparison.

Crossover-ladder rows are diagnostics added after the predeclaration and carry
no prediction. They are separate from the six predeclared comparisons.

## 6. Current feasibility and scheduling routes

The original predictions remain historical. The October 12 comparison in
[the benchmarks](../BENCHMARKS.md#exact-subset-sum-and-random-load-scheduling-against-cp-sat-and-z3)
measures different native routes on the same original inputs, against one- and
eight-worker CP-SAT and Z3. The 18-demand scheduling input now uses bounded
search with a checked primal/dual optimality certificate. The 40-item subset
input uses packed-word feasibility rather than exact subset counting; it
returns the same selected-item witness. Both beat the fastest measured
CP-SAT configurations from process start and in the reported internal regions.
The subset case also beats the fastest Z3 arm; Z3 does not prove the scheduling
optimum within five seconds in either measured encoding.

The generated corpus prevents treating those examples as a universal result:
all sixteen subset inputs finish with checked feasible witnesses, while only
seven of thirteen scheduling inputs close the compact dual certificate. The
remaining six match the proved CP-SAT optima but have a one-unit gap in the
native root bound. Two larger-load scheduling cases also take longer than
CP-SAT. These proof and timing losses remain part of the current boundary.

For feasibility, distinguish the cost of counting subsets from the cost of
finding one. Packed bitmaps scale with the signed arithmetic span in words;
sorted half-sum lists scale exponentially with half the item count instead.
Both have explicit storage bounds and can refuse. For resource-choice
scheduling, a large load frontier does not by itself require rejecting the
input: test whether a compact integer dual prunes a bounded search and closes
the optimality certificate. When it does not, a general solver can retain the
advantage. Graded and repeated-type inputs keep their existing fast routes.
