# Bounded discovery and scoped admission

Use the `admission` module to search for a coordinate restriction, check that it
preserves every feasible answer, and solve with the retained labels. It connects
a ranked candidate driver to an independent finite checker and binary
composition solver. It is a
portable library surface available without the `ergodis-plan/native` feature.
The native daemon does not expose this discovery API through its socket
protocol. The browser's portable campaign and reduction-language exports use
the bounded checking/solving workflow, but do not expose this entire library
discovery interface. See [browser control](browser-control.md).

The supported theorem family is small: a selected coordinate of every
local label in every feasible composition must equal a selected binary value.
`discover_coordinate_reduction` searches that bounded parameter grammar with
`evolve_ranked_streaming`, retains refutations, and returns the best independently
admitted restriction. This is one finite generation, not open-ended autonomy.

## Authority boundary

1. Construct `CompositionProblem` from the complete canonical `CostTable`, all
   outer blocks, and the exact target. No training labels enter the checker.
2. Supply a `ReductionCandidate` with distinct theorem and parameter origin
   records. Origins are declared ancestry, not attestations or proof authority.
3. `check_reduction` recomputes every tuple by direct GF(2) arithmetic. A rejected
   candidate returns a feasible tuple and the block it wrongly excludes. An
   admitted candidate receives an opaque `Admission` bound to the whole problem
   and candidate, including costs, parameters and origins.
4. `solve_reduction` prepares the retained local cost table, then invokes the
   existing composition kernel. It checks the admission binding before use.
   `solve_reduction_parallel` uses the same boundary with the existing parallel
   backend when the `parallel` feature is enabled.
5. The serialized `AdmissionReceipt` is evidence, not an authority token.
   `replay_admission` reruns the finite checker and compares the complete receipt;
   there is no `Deserialize` implementation for `Admission`.

The proof is finite and target-specific: it preserves all feasible tuples, so
it preserves the optimum and valid witnesses for this exact input. It says
nothing about another target, cost table, outer presentation, parameter, field,
or unexamined domain. An empty feasible domain may admit a restriction vacuously;
that does not make it reusable on a nonempty problem.

## Run mode and coverage

`SearchMode::ProofGenerating` requires an admission. An unvalidated heuristic
run returns `Coverage::RestrictedOnly`, even if it produces no answer. Such a
miss is not an exclusion of the original domain, and a restricted optimum need
not be the original optimum.

A heuristic run may also use a checked admission, in which case the complete
finite-domain guarantee is recorded independently of its mode. An evolved or
imported candidate can be admitted, and human origin alone grants nothing.
Changing a run mode does not upgrade an earlier restricted run: each consumption
requires the appropriate token and binding.

## Bounds and identities

This pilot supports only GF(2), 1–8 outer blocks, at most 64 canonical local
labels, at most 64 cells per local label/target, and at most 65,536 complete
tuples. Larger or invalid problems are rejected before checker allocation.
Caller budgets bound complete tuple checks and conservative cell operations.
The discovery budget covers all trials, not a fresh budget per candidate.
No partial check can produce admission. Fixed input/ancestry caps bound the
remaining metadata and allocation work; cell budgets are not wall-time limits.

SHA-256 identities distinguish canonical problem data, parameters and origin.
The checker identity includes this module's source bytes and a checker-family
version. This conservatively invalidates receipts after source changes; it is
not a hash of the compiler, whole dependency graph, or runtime host. Cross-build
receipt restore always rechecks rather than trusting an old status. Callers
must bound serialized input bytes before decoding any untrusted JSON.

Compilation/validation are cold. The core composition implementation, hot
records and solve loops are unchanged. No speedup is promised: complete finite
validation can cost more than the solver work it removes. Measure setup plus
solve/replay and the reuse horizon before treating the restriction as useful.

## Validation and next scope

`tests/admission_pipeline.rs` covers real solver consumption, receipt/parameter/
problem drift, counterexamples, independent brute-force cost checks, witnesses,
mode/coverage separation, budgets and sequential/parallel parity. The browser adapter under `wasm/` also exposes the bounded
`reduction_language::execute_json` workflow as `executeReductionJson`. Its schema,
reference semantics and conformance limits are documented in `language-semantics.md`.
This exposes one check-and-solve family, not the full discovery or replay API.

The finite checker here validates only this reduction family. Other families
require their own evidence and validators.
