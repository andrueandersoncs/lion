# From a minimum plan to a checked change

We revisited the six approaches in the goal as the implementation encountered three problems. A Factory minimum failed a downstream check. An edge deletion lacked a source implementation. A scalar hole could never introduce a term depending on the input. The scope is this set of approaches. It does not establish a complete literature survey.

## Counterexample-guided synthesis

Retry after concrete rejection with the same original goal. An unknown check terminates without learning. See [Counterexample Guided Inductive Synthesis](https://people.csail.mit.edu/asolar/SynthesisCourse2020/Lecture10.htm).

## Abstraction refinement

Strengthen the final goal with a negated read trace. The checker must be deterministic and observe only final facts. See [Abstraction and Counterexample-Guided Refinement in Model Checking of Hybrid Systems](https://www.cs.cmu.edu/~modelcheck/onr/pubs/abstraction03clarke.pdf).

## Incremental constraint solving

Carry learned exclusions and cache successful inspections by read set. Rebuild the optimizer each round and recompute checks during verification. See [Mining Backbone Literals In Incremental SAT](https://ofers.dds.technion.ac.il/publications/sat15.pdf).

## Program synthesis

Compose priced expressions at typed holes under independent predicates. The integer grammar and Cartesian input domain are finite. See [Syntax-Guided Synthesis](https://sygus-org.github.io/).

## Bidirectional transformations

Compare final observation projection against ordered execution. This checks the authorized projection under one revision. See [Combinators for Bi-Directional Tree Transformations](https://www.cis.upenn.edu/~bcpierce/papers/lenses-full.pdf).

## Proof-producing optimization

Replay the cheaper-family exclusions for each refined minimum. Bounds are relative to the declared edits and costs. See [Pseudo-Boolean Proof Logging for Optimal Classical Planning](https://ai.dmi.unibas.ch/papers/dold-et-al-icaps2025.pdf).

## What changed on the second and third readings

[Program Synthesis using Conflict-Driven Learning](https://www.cs.utexas.edu/~isil/pldi18-neo.pdf) motivated learning the part of an observation that caused failure. The deterministic inspection interface records every Boolean answer used. Under a fixed environment, a second assignment giving exactly these answers takes the same branch. All other final facts may vary. Prefixes must remain eligible because later edits can change the answers.

[Program Analysis for Compiler Validation](https://llvm.org/pubs/2008-11-PASTE-CompilerValidation.html) motivated checking the actual formatted output of every accepted extraction. The compiler, export names, declaration comparison and a second graph algorithm catch different mistakes. None establishes all observable TypeScript behavior. The test suite supplies additional evidence. The SyGuS reading reinforced keeping production choices separate from the independently supplied predicates. Passing a negative control catches constant success but cannot prove that the user's contract expresses every desired behavior.

## Recheck the scope

Run the research skill's replay, quote checks and `probes/realize.json` against `model.json`. The six required approaches come from the request in `steps/05-realize.json`. Each application requires a primary source with a recorded claim. The check proves no gaps, detects ambiguity, proves integer omission sensitivity and retracts each application separately. The six resulting gaps identify exactly the six omitted rows. The proof handles coverage of this scope. The solver tests and independent enumerator address implementation correctness.
