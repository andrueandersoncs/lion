# Independent verification and its trust boundary

`ergodis-verify` contains bounded checkers independent of the solver. Its
`binary_composition` module checks one bounded necessary-coordinate restriction
for a complete GF(2) composition problem. Core `admission` adapts native data to
that verifier and binds the checked result to a candidate's declared provenance.
The verifier itself has no search mode, campaign, origin policy, filesystem,
transport, plugin loader or solver dependency.

This is an implemented dependency boundary with executable checkers. It is not
a machine-checked end-to-end soundness proof of the Rust checking executable.
Acceptance has the family-specific meaning below. For the
separate authenticated min-plus tree checker, see
[summary transitions](summary-transitions.md). The Datalog derivation and
ranked certificates, their three identities and the verification records their
checkers issue are described in
[Datalog certificates and verification records](datalog-certificates.md).
Shared terms are defined in [the glossary](glossary.md).

## Checker coverage

This matrix covers the public families exported by `ergodis-verify`, plus the
scheduling, subset and composition witness checkers used by these dense
formats. It does not assign verification authority to every solver output. Each source
link names the checking entry point, rather than a producer or decoder.

All rows trust the implementation of their parsing/admission, input binding,
canonicalization and arithmetic, the dependencies, compiler and runtime, and
the caller's faithful encoding of its domain problem. Browser use also trusts
the WebAssembly engine and browser host. The last column identifies additional
family obligations within that common boundary.

| Family and checking entry | Mathematical claim on acceptance | Binding to the expected input | Refusal or non-acceptance | Family trust obligations |
| --- | --- | --- | --- | --- |
| [GF(2) coordinate restriction: `verify`, `replay`](../crates/verify/src/binary_composition.rs) | Every feasible tuple in the admitted Cartesian domain obeys the coordinate restriction on every block. | Caller supplies a validated `Problem` and restriction; replay requires exact equality with the freshly checked record. | `Refuted` carries a violating feasible tuple; invalid parameters, domain limits, budget and record mismatch are errors. | Binary array interpretation and exhaustive finite enumeration; no optimum is checked. |
| [Composition graph: `verify`, `replace_input`](../crates/verify/src/composition_graph.rs) | Claimed values equal the least solution of the supplied product equations over the admitted weight type. | Inputs and rules come from the caller; replacements check sequence and expected old value against held state. There is no external source identity check. | Shape, budget, allocation, stale state, sequence overflow or claim mismatch returns an error; failed replacements preserve state. | Weight operations/laws and the lowering from domain semantics to those equations. |
| [Support: `check`](../crates/verify/src/support.rs) | Values absorb every fact and product and have well-founded support, establishing the least solution of the supplied equations. | Caller supplies inputs, products, values, ranks and witnesses directly; no source digest or source re-admission. | Coverage, endpoint, fact, product or unsupported-coordinate rejection. | Weight operations/laws and correctness of the caller's grounding and wire decoding. |
| [Grounded rules: `verify`, `verify_support`](../crates/verify/src/grounded.rs) | Least solution over the declared Boolean or bounded min-plus carrier, by replay or support checking, with declared symmetry invariance. | Re-grounds the supplied `Program`; checks carrier-specific schema, source identity and scalar count. | Schema, binding, grounding, invariance, support or replay errors; an inadequate round claim can refuse. | Shared contract grounding, carrier arithmetic and interpretation of the source program. |
| [Datalog derivation: `check`](../crates/verify/src/derivation.rs) | Least model of the supplied positive Boolean program: trace support and closure under every rule. | Re-admits caller-supplied wire or prepared source; checks schema, source identity and fact count. | A refused source admission keeps its structured reason; bad binding, premises, ranks, unification, heads, coverage, duplicates or incomplete closure rejects. | Shared source admission and relation stores; trace and closure implementations. |
| [Datalog ranked: `check`, `check_runs`, `check_round_blocks`](../crates/verify/src/ranked.rs) | Same least-model claim, using lower-rank support search and a closure pass; compact encodings retain that claim. | Re-admits wire or prepared source and checks its identity and encoding-specific schema/structure. `_admitted` entries use the caller's admitted object and issue no record. | A refused source admission keeps its structured reason; unsupported rows, incomplete closure, binding or encoding errors reject; compact row/rank storage limits can refuse. | Shared admission, stores and support helpers; ranked support search and closure. |
| [Detached weighted rules: `verify`](../crates/verify/src/weighted.rs) | Every claimed weighted row has finite source-rooted support, and every source fact and final rule match is covered at no greater claimed cost. | Decodes canonical source and result bytes; recomputes both identities and compares the supplied envelope. | Contract/binding, structural rows, unsupported rows, missing or more expensive heads, overflow or checker budget errors. | Shared weighted admission, typed cost expressions and support/closure arithmetic. |
| [Finite lowering: `verify`, `verify_obstruction`](../crates/verify/src/finite_lowering.rs) | Exhaustive square `G(F(x,e)) = H(G(x),e)` on the supplied finite model; separately, an obstruction checks two equal summaries that diverge after one event. | Validated `Model` is supplied by the caller; certificate/obstruction schema and model identity must agree. | `Error::Mismatch` carries a checked counterexample refuting the supplied candidate square; model, binding, candidate-shape and obstruction errors are separate refusals. | Completeness and domain meaning of the caller's finite transition tables. |
| [Min-plus tree: `verify_snapshot`, `TransitionVerifier`](../crates/verify/src/min_plus_transition.rs) | Snapshot root matches composed leaf summaries; deltas authenticate a transition from the held root and sequence. | Snapshot artifact identity describes the fixed format and tree shape, not a domain source. `verify_delta_for_leaf` additionally compares caller-admitted replacement costs; plain `verify_delta` does not. | Wire/shape, padding, allocation, artifact, path, root, sequence or replacement mismatch errors; failed deltas do not advance state. | Hash authentication and min-plus composition; caller checks initial leaf meaning and admits domain events. |
| [Scheduling root: `verify_certificate`](../src/scheduler_bound.rs) | Supplied original assignment is feasible and its size equals the integer floor of the recomputed exact dual bound, proving the maximum selected-demand count. | Caller supplies original capacities/options, multipliers and assignment; checker takes no envelope digest or claimed certification flag. | Malformed source, price/range/width, invalid assignment, capacity or nonclosing bound errors. | Resource-choice model, exact dual arithmetic and correspondence to the original scheduling request. |
| [Scheduling partition: `verify_partition`](../src/scheduler_partition.rs) | Feasible assignment plus exhaustive include/exclude coverage and closing integer leaf bounds proves the maximum selected-demand count. | Caller supplies admitted original `PartitionSource`; proof fingerprint must match it. | Source/assignment, tree/coverage, leaf or workspace/depth limit errors. An exhausted producer has no complete certificate. | Source admission, branch reconstruction and exact bound arithmetic. |
| [Subset count: `BoundedSubsetSumPlan::verify_certificate`](../src/bounded_subset_sum.rs) | Count agrees with re-evaluation; a positive count has a valid original-index witness, and a zero count has a zero mask. | Caller constructs the plan from expected original weights and target; checker compares certificate target and mask shape. | Existing plan/solve refusals, including work or count overflow, and invalid certificate errors. | Count checking reuses `solve_into`; this is re-evaluation with the counting implementation, not an independent counting algorithm. |
| [Subset positive feasibility: `SubsetSumFeasibilityPlan::verify_witness`](../src/subset_sum_feasibility.rs) | Selected original weights sum to the plan's target. | Caller constructs the plan from expected original weights and target; checker validates mask width and unused bits. | Invalid mask or sum rejects. A negative feasibility payload has no standalone UNSAT proof. | Original item positions and exact sum arithmetic; no count or negative answer is established. |
| [Dense composition witness: `replay_bytes`](../src/composition_dense.rs) | Each selected label belongs to its applicable original inner table; its summed cost and finite-field target reconstruction match the feasible result. Compiled-label cardinality is checked by re-evaluation; no independent optimality or transition-work claim. | Requires the independently retained exact JSON document and its domain-separated source identity. | Bad framing, source, geometry, label or cost refuses; negative results have no standalone witness and are explicitly refused by this positive checker. | Shared finite-field matrix arithmetic and minimum-cost table admission; producer negatives require additional checking. |

A checker rejection does not generally refute the mathematical claim. It may
mean malformed evidence, a different source, unsupported scope or insufficient
resources. Only a designated checked counterexample has refutation meaning.
A producer's refusal is neither infeasibility nor optimality evidence. A
transport receipt can successfully carry a refusal without changing that fact.

## Binding, records and trusted execution

An independently expected source must come from the consumer's request or
retained original input. Comparing two digests both supplied by a producer
does not establish that this is the requested problem. The consumer must also
bind the mathematical request: for example, subset counting and feasibility
are different queries. Source-based entries re-admit the supplied source;
entries taking equations or an admitted object rely on the caller to supply
the expected object. Their acceptance does not validate an external domain
encoder.

The [dense envelope](dense-certificate-envelope.md#inspection-and-verification)
only transports claims. Its source comparison is optional, its registered
payload parser checks structure, and successful conversion reports authority
`none`. Supplying original source bytes to a structural decoder does not turn
that decoder into a mathematical checker. A consumer must invoke the matching
family checker after decoding, with the independently expected source and
query. In particular, a scheduling flag, a subset zero mask or a producer's
source hash cannot substitute for that check.

Records are family-specific. The [Datalog `replay_derivation`, `replay_ranked`,
`replay_ranked_runs` and `replay_round_blocks` entries](
../crates/verify/src/datalog_record.rs) recheck the certificate and compare
fresh evidence with stored fields. Serialized records remain editable data;
opaque in-process results are minted by successful checking. The checker and
contract [`implementation_identity` digests](../crates/verify/src/lib.rs) identify
their respective source packages. They do not identify a compiler, dependency
graph or executable build, and neither is executable attestation. The
restriction record and admission bridge are described below; do not assume
other families issue the same kind of record or capability.

The trusted execution boundary includes the Rust/JSON/binary parsers,
admission and canonicalization code, source-identity construction and digest
implementations, family checker arithmetic and logic, dependencies, compiler,
runtime, and any browser/JavaScript host that passes inputs and presents
results. Tests, Python differential checks and dependency separation exercise
this boundary; they do not remove it. An abstract proof of a calculus or of
WebAssembly language semantics does not establish that this Rust executable,
its domain encoding or the browser integration implements that proof.

The following guarantees are not provided by this interface:

- A machine-checked end-to-end theorem for the Rust parser, admission,
  checker executable and external domain encoder.
- Executable/build attestation or proof that a stored receipt was produced
  by an actual run.
- Mathematical authority from dense decoding, an unchecked digest, a
  certification flag or a serialized record alone.
- General optimality or infeasibility certificates for arbitrary solver
  outputs, or standalone UNSAT evidence for negative subset feasibility.
- Domain-event correctness from min-plus tree authentication alone, or a
  general rule composing arbitrary resumed proof chunks into one theorem.
- A wall-time or total process-memory guarantee from a checker's work or
  codec limits, or correctness inherited merely by running in WebAssembly.

## Finite GF(2) restriction claim

Given canonical local labels `L`, blocks `B_i` and target `T`, let

```text
F = { (l_1, ..., l_b) in L^b : sum_i B_i l_i = T over GF(2) }
K = { l in L : l[coordinate] = value }
```

A `VerifiedRestriction` establishes the fixed claim `F ⊆ K^b` for the particular
problem and coordinate/value. It does not certify an arbitrary solver answer's
optimality, implement a general quotient, or authorize the same restriction on a
different problem. A refutation gives canonical label indices for a feasible
tuple outside `K^b`, and identifies a rejected block.

Feasibility, optimality, infeasibility, restriction preservation and quotient
preservation require different certificate contracts. This module implements
only the stated finite restriction family; other checker families have the
distinct contracts in the matrix above. In particular a feasible witness is
not an optimality certificate, and an absent heuristic answer is not an
infeasibility proof.

## Inputs and bounded work

`ProblemSpec` contains primitive row-major binary arrays, fixed-width dimensions,
labels with costs, blocks and target. `Problem::new` independently checks shapes,
binary values and domain limits, then sorts labels lexicographically and combines
duplicates at their minimum cost. `Problem` has private state: no deserialization
or public field mutation bypasses its constructor. `Problem::from_json` rejects
inputs over one MiB before JSON decoding; callers using their own decoders remain
responsible for bounding input bytes before allocating an untrusted specification.

Dimensions are positive and at most 64; labels and target have at most 64 cells.
There are 1–64 raw labels and 1–8 blocks. Blocks can have at most 4,096 cells each.
The canonical Cartesian domain has at most 65,536 assignments. Costs bind problem
identity, but checking the restriction does not optimize them or replace solver
cost-range preflight. These limits bound verification resources, not the size of
all problems Ergodis can solve.

`VerificationBudget` bounds assignments and conservative cell work. Required cell
work is

```text
blocks * labels * cells * (inner_rows + 2)
+ assignments * cells * (blocks + 2) + cells
```

The checker rejects insufficient budget before its arithmetic work. It recomputes
block/label contributions with direct XOR/AND arithmetic, then checks every tuple
in the admitted Cartesian domain. Budget exhaustion means no completed
verification; it is not a counterexample. The bound is not an instruction or
wall-time guarantee. Extraction does not make this exhaustive check succinct.

## Records, capabilities and replay

`VerificationRecord` is untrusted serialized evidence containing its schema/rule
version, exact problem, coordinate restriction, checker implementation identity
and scoped counts. `VerifiedRestriction` is an opaque result minted by `verify`
or successful `replay`; it cannot be deserialized or constructed from a record.
Unknown versions, forged counts, wrong scope and unknown checker identity cannot
be replayed into a capability. Invalid input, a refutation, an insufficient
budget and a mismatched record are different outcomes.

The core adapter retains `AdmissionReceipt` as its existing wire format. It adds
candidate identity, including independent theorem and parameter origins, around
the mathematical verification. `Admission` retains the opaque verifier result;
solver admission checks both its mathematical scope and the core receipt's
problem/candidate bindings. A plan role, declared origin, package signature or
user note cannot create either capability.

The new leaf record is a scoped mathematical result. Host-level verification
history may reference it together with build/environment data, observed times
and user annotations. Those outer records belong to orchestration/repository,
not this checker or the solver hot loop.

## Version and compatibility boundary

Mathematical rule version and checker implementation identity are separate. The
implementation digest hashes every source module of the verifier package under
its versioned domain separator, and a completeness test fails when a module of
the package is missing from the hashed list. It identifies source, including
validation/canonicalization, not the full compiler, dependency graph,
executable or build environment. A host can record those additional identities
separately.

A verification record carries two identities. `checker` is the verifier
package's; `contract` is `ergodis-contract`'s, computed the same way over that
package's own sources under its own domain separator. The formats and the
admission a verdict rests on are therefore still covered, and a reader of two
records can tell a change to the producer-facing contract from a change to the
checkers. Every later consumer of "which checker accepted this" carries the
pair.

Problem and candidate identity encodings remain unchanged by extraction. Checker
identity deliberately changes: previous core-generated receipts cannot pass
exact replay under this implementation. Retain them for historical display;
perform a fresh check to obtain current evidence. Do not rewrite the old receipt
or silently present re-verification as exact historical replay. A campaign replay
that compares old receipts byte-for-byte can also fail after this transition;
reconstruction under a changed checker needs an explicit migration/fork or a
supported old implementation. No legacy-verifier dispatch is implemented here.

## Crates and validation

The root workspace includes `ergodis`, `ergodis-contract`, `ergodis-verify`,
`ergodis-rules`, `ergodis-rules-module`, `ergodis-datalog-module`,
`ergodis-modules`, `ergodis-runtime`, `ergodis-session` and
`ergodis-repository-native`. These are default members, so ordinary workspace
validation exercises them. The browser package remains
excluded from this workspace and retains its own release profile. The contract
package's dependencies are serde/serde_json, SHA-256 and error support, and it
depends on no other package here. The verifier adds only the contract package
to that same set; neither imports native matrix/optimizer implementations.

The committed `scripts/check-verifier-dependencies.py` gate checks Cargo
metadata for the approved direct dependencies of both packages, for the
verifier's workspace closure being itself and the contract, and for the absence
of solver/host packages in their normal/build dependency closure.

The verifier can compile for wasm32 without the solver. The existing browser
adapter still exposes its documented composition/reduction functions; this crate
does not add a JavaScript certificate API. Core proof-generating and heuristic
runs retain their existing behavior through the admission bridge.

Correctness checks combine standalone verifier tests, opaque-token compile-fail
tests, independently frozen identities, core-adapter comparisons, independent
Python semantics and native/browser regressions. These tests are not a formal
proof of the checker, its input validation or its canonicalization. Sharing a primitive implementation
with a producer is not by itself independent verification.
