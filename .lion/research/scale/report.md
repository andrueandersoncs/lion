# Scaling ordered edits

Use a decision diagram when the selected edits completely determine the current relations. Keep order in the safety transitions, the tie rule and replay. Retain the ordered evaluator for other cases. The easiest counterexample to an unordered planner is a final state that is safe, while every possible first edit violates a guard.

## What informed the implementation

* [Burch and colleagues](https://www.cs.cmu.edu/~modelcheck/ed-papers/smctsab.pdf) describe sharing equivalent Boolean functions under a fixed order. [Deutch and colleagues](https://openproceedings.org/2014/conf/icdt/DeutchMRT14.pdf) explain the difficulty of enumerating recursive derivations. Lion uses one canonical Boolean condition per tuple. Cyclic rules run to a least fixed point in each stratum. A changed relation invalidates dependent rules. A scheduled rule still joins its full inputs.
* [Wehrle and Helmert](https://ai.dmi.unibas.ch/papers/wehrle-helmert-icaps2012.pdf) examine independence in planning. The implementation merges equivalent histories after checking intermediate states. It preserves all action identities for ties. Repetitions of one polarity share a formula. Opposite edits to the same tuple go to ordered search.
* [Eriksson, Röger and Helmert](https://ai.dmi.unibas.ch/papers/eriksson-et-al-ijcai2018sister.pdf) motivate independently checking exclusion. [Dold and colleagues](https://ai.dmi.unibas.ch/papers/dold-et-al-icaps2025.pdf) separate a cost lower bound from the feasible plan. [Bergman and colleagues](https://johnhooker.tepper.cmu.edu/bdd-bounds4Post.pdf) discuss shortest paths on decision diagrams. Here a forward inductive set covers reachable goals and a reverse set rules out earlier ties. The checker uses a shortest-path lower bound on the forward set. It rebuilds the rule interpretation and never iterates the optimizer's reachability loop. No external solver is required.
* The next literature review should start with the first repeatable failure in the workload log. For excessive width, compare variable-order strategies and decompositions. For excessive checking time, compare evidence sharing with independent replay of each changed row. Retain the ordered oracle, prices, tie order and intermediate conditions in every comparison.

## Scope and limits

The model covers the seven methods named by the owner. Its source corpus consists of the six linked papers, with a short primary excerpt from each stored under sources. Each excerpt has one origin. The claims are method descriptions. The model makes no pooled performance estimate, independent corroboration claim or claim of exhaustive literature coverage. The design choices and their applicability to Lion are our own. No disputes, restatements, quoted numerical claims, alternate readings or secondary attributions are required to combine these excerpts. There are no unreviewed methods in this finite request. The coverage proof checks exact method membership and unique attribution, the integer omission bound and a retraction for every method. Both proofs pass kernel validation. Each retraction exposes the removed method. This establishes accounting only.

The verifier shares the interpreter, relational translation and Boolean primitives with the planner. A separate ordered oracle checks that boundary empirically. Arbitrary variable order, dense joins and proof replay can dominate memory and latency. The diagrams, session state and evidence stay in process. The input program must be trusted. The guarantees apply only to the materialized view and declared actions. See the [workload receipt](../../proofs/scale/README.md) for the checks and limitations.

## Rebuild

From the repository root after a workspace build, run the commands below. The optional explorer opens locally and displays the method mapping, evidence and limits.

```sh
export LION_CLI="bun $PWD/packages/cli/dist/bin.mjs"
skill="$PWD/.agents/skills/lion-research/scripts"
cd .lion/research/scale
node "$skill/replay.mjs"
node "$skill/check-quotes.mjs"
node "$skill/lion.mjs" probes/complete.json --database model.json
node "$skill/build-explorer.mjs" model.json --page page.json
node "$skill/lion.mjs" page-check.json --database model.json
```
