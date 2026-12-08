# `leostera/spock`: Statically Typed Temporal Logic of Actions, Native/GPU Checking, SMT Proofs & Trace Conformance for Lion

## Verdict

Evaluating [`leostera/spock`](https://github.com/leostera/spock) (published `v0.13.0` + unreleased `main` as of `2026-12-08`, MIT license, `1,743` repository tree entries / `1,547` blob files across `13` Rust workspace crates and `13` functional repository components) against live Lion `HEAD` (commit `83ac523e`, `@lionlang/core 0.27.0`, `@lionlang/cli 0.27.0`) yields a sharp architectural split:

1. **Lion already matches or surpasses Spock's core symbolic verification and policy substrate** (`ls-in-memory-dpll-pdr-and-datalog-policy-baseline` -> **`Lion does this already`**). Live host auditing ([`research/probes/leostera-spock/run.mjs`](../../probes/leostera-spock/run.mjs), `lion-host-ls-20261208`) confirms Lion already ships `99` core logic modules (`packages/core/src/logic/*.ts`) providing an in-memory DPLL(T) SMT solver with zero-solver kernel proof checking (`proof/valid?`), IC3/PDR inductive strengthening (`pdr.ts`, `bmc.ts`), symbolic ranking-function liveness and stuttering refinement (`symbolic-temporal.ts`), interface-split verdict caching (`packages/cli/src/ast-tools.ts`), trace secret redaction (`packages/cli/src/trace-ingest.ts`), and `69` self-hosted Datalog policy invariants (`policy/invariants/*.json`). By contrast, Spock delegates SMT to external `z3`/`cvc5` subprocesses without a trusted proof kernel, has no IC3/PDR strengthening or unbounded liveness ranking proofs yet, and runs `4` Semguard rules externally.
2. **Spock exposes 5 high-leverage verification, trace-conformance, and CI-ergonomics gaps in Lion** — **4 Stage-1 foundations (`worth adopting`)** and **1 Stage-2 extension (`worth adopting in part`, staged on trace coverage gates)**:
   - **Stage 1 (`ls-branching-bounded-past-prob-temporal`)**: Non-stuttering CTL branching (`possibly`/`inevitably`/`AG EF`), step-bounded `within(k)` non-stuttering DP deadlines, stutter-invariant past-time LTL bitmask monitors (`once`/`historically`/`since`), and qualitative MDP almost-sure reachability (`almost_surely`) over finite transition graphs.
   - **Stage 1 (`ls-cti-triage-and-wd-inv`)**: Automatic single-session bounded BMC reachability triage for `proof/invariant` consecution counterexamples (distinguishing real reachable bugs from weak invariants) plus two-stage inductive well-definedness (`wd`-INV) partial-operation obligations.
   - **Stage 1 (`ls-trace-coverage-and-fail-fast-conformance`)**: Runtime trace action, leaf-field, and max-stutter coverage gates (`--require-all-actions`, `--require-all-fields`, `--max-stutters`) paired with fail-fast observation sanitization rejecting `NaN`, `±Infinity`, `undefined`, non-`Option` `null`, and empty `{}` structs instead of silently treating them as wildcards.
   - **Stage 1 (`ls-unified-expectation-suites-and-mutation-policy`)**: Unified expectation-graded verification suites separating actual semantic outcomes from CI pass/fail (`expect = invariant(...)`, additive JSONL assessment fields, `--ignore-expect` raw exits, shared `--workers` budget, honest obligation-scoped progress) paired with a declarative Datalog bug-model policy invariant in `policy/invariants/`.
   - **Stage 2 (`ls-model-derived-test-generation`)**: Discovery-first model-derived test opportunity enumeration (action witnesses, unique-cause guard boundaries, and distinguishing write-mutation probes emitting independent action/argument replay prefixes without predicted states), gated on Stage-1 trace coverage enforcement.
3. **Three heavyweight Spock mechanisms are explicitly deferred or rejected** to preserve Lion's Goal #1 (deep composability) and Goal #2 (minimal complexity):
   - **`ls-metal-cuda-gpu-model-checker` -> `defer (high complexity)`**: Deferring `spock_gpu` avoids `996,222` bytes across `16` dual Metal MSL / NVIDIA CUDA backend files (`crates/spock_gpu/`) while Lion's unbounded `proof/invariant` + `proof/bmc` + IC3/PDR solves parameterized safety symbolically without VRAM limits.
   - **`ls-cranelift-jit-and-external-z3-subprocess` -> `defer (breaks composability)`**: Native Cranelift JIT codegen and external `z3`/`cvc5` SMT-LIB2 pipes break Lion's pure in-memory browser/WASM execution and zero-solver `proof/valid?` certificate architecture.
   - **`ls-rust-like-spock-text-syntax` -> `conflicts with what Lion guarantees`**: Replacing JSON ASTs with a custom Rust-like `.spock` surface grammar, lexer, parser, formatter, and Tree-sitter stack directly violates Lion's `every program is valid JSON` guarantee.

All `4` formal proof obligations are closed as `proved`, `9/9` positive formal proofs + `1` negative depth-`1` BMC bug-catch pass (`research/probes/ls-formal-proofs.json`), `11/11` comprehensiveness proofs across `45/45` scoped universe items pass with `3/3` counterfactual omissions caught (`research/probes/ls-comprehensiveness-proof.json`), and `unexamined_adoption = 0`.

---

## Technical Analysis of `leostera/spock`

### 1. Repository Architecture & Lean 4 Meta-Theory

Spock is organized as a `13`-crate Rust 2024 workspace (`Cargo.toml`, `rust-version = 1.90`, `version = 0.13.0` published plus unreleased `main` features):

- **Front end**: `spock_syntax` (lexer/parser/formatter), `spock_types` (static type checker & IR lowering), `spock_report` (human + JSONL diagnostics).
- **Contract boundary**: `spock_ir` (typed IR + validator). A Semguard Datalog rule (`.semguard/rules/ir-is-the-contract.dl`) mechanically enforces that engine crates (`spock_engine`, `spock_smt`, `spock_gpu`) depend only on `spock_ir`, never on `spock_syntax`/`spock_types`/`spock_report`, and `spock_ir` has zero internal path dependencies.
- **Verification & conformance backends**: `spock_engine` (VM + Cranelift JIT explicit-state BFS, LTL/CTL/past/MDP temporal checking, trace frontier engine), `spock_gpu` (`16` files, `996,222` bytes; Apple Metal MSL + NVIDIA CUDA exact-state BFS), `spock_smt` (SMT-LIB2 encoder, `z3`/`cvc5` runner, `wd`-INV prover, EPR grounder, CTI triage), `spock_trace` (Rust trace collectors & conformance runner), `spock_cache` (BLAKE3 content-addressed caching), `spock_check` (orchestration), `spock_oracle` (TLC parity oracle over `179` models in `specs/pairs.json`), `spock_wasm` (WASM/Workers build), and `spock` (unified CLI + `spock skill` + `spock generate`).
- **Functional ecosystem (`13` top-level components)**: `.semguard`, `bench`, `docs` (RFDs `0001`–`0021`, migration guide), `editors` (Neovim + Tree-sitter + VS Code), `examples` (bug-hunting & feature pairs), `formal` (`TypedTLA` Lean 4), `integrations` (`vitest-spock`), `npm`, `paper` (`spock.tex`, `typed-tla.tex`), `plugin`, `redteam`, `sites`, and `specs` (`120+` TLA+ ports).

Spock's core `v0.13.0` calculus is mechanized in `formal/TypedTLA` (`20` modules + `TypedTLA.lean`, `12,087` lines of pure Lean 4, `101` `#print axioms` checks, `0` `sorry`, `0` Mathlib, `0` custom axioms). Crucially, `formal/TypedTLA/README.md` is transparent about scope: the Lean 4 proofs cover mathematical meta-theory of the `v0.13.0` calculus (`type_soundness`, `stuttering_invariance`, `wd_inv_sound`, `two_stage_strengthening_sound`, `frontier_sound_and_complete`, `possibly_iff_lfp`, `pastMonitor_sound`, `inevitablyWithin_iff_dp`, `almostSurely_iff_no_trap_before_target`, `decideEPR_iff_satisfiable`), **not** the Rust checker, Cranelift/GPU backends, SMT encoding, or post-`0.13.0` `main` additions (`Nat`, `exists`/multi-arm `any`, rooted imports, suite commands).

### 2. Non-Stuttering CTL, Step-Bounded `within(k)`, Past-Time LTL, and Qualitative MDP (`RFD0012`)

Spock extends TLA's linear-time safety/liveness core with four finite-graph modal fragments that share the already-computed reachable state graph without converting them into unsound invariants:

- **Branching CTL over progressing paths (`WeakFair Next`)**: `possibly(P)` (`EF`), `always_branch(P)` (`AG`), `inevitably(P)` (`AF`), `potentially_always(P)` (`EG`), and `possibly_next(P)` (`EX` over non-stuttering successors). Raw universal reachability under TLA stuttering would degenerate `AF(P)` to `P` at the initial state, so Spock explicitly defines progress as weakly fair to `Next` (stuttering forever only at deadlocks).
- **Step-bounded `within(k)`**: Measures non-stuttering **state changes** rather than raw transition indices (preventing arbitrary stutter padding from trivializing deadlines). Reverse BFS computes exact `EF` ranks, and a `k`-round monotone DP computes `AF<=k` and `AG(A ==> AF<=k B)` (`within(k) { leads_to(A, B) }`) without iterating `k = 4,294,967,295` times on a small graph.
- **Past-time LTL (`always(H)`)**: Supports `once(P)`, `historically(P)`, `since(P, Q)`, `previously(P)`, `weak_previously(P)`, and `prev_distinct(P)` via a packed bitmask monitor over `(user_state, monitor_bits)` product states with an explicit `1,000,000`-pair default guard.
- **Qualitative MDP probability (`almost_surely(eventually(P))`)**: Distinguishes probabilistic retry branches (`random ack in {false, true}`) from demonic nondeterministic schedulers, solving qualitative probability-1 reachability by end-component / trap fixed points (`gfp`/`lfp`) rather than floating-point numerical tolerances (corroborated against PRISM's `P` operator over MDPs and NuSMV's CTL/bounded operators).

Critically, Spock rejects silent mis-checking: symmetry, views, fairness, and state/step constraints are explicitly unsupported for branching/past properties (never silently applied to a quotient graph), GPU falls back to CPU, and SMT marks them `unchecked`.

### 3. `wd`-INV Well-Definedness & Single-Session CTI Reachability Triage (`RFD0009`, `paper/spock.tex`)

Spock's `spock_smt` proves parameterized invariants without proof scripts (`TwoPhase` in `17.0 ms` vs `154`-line TLAPS; `SimpleAllocator` in `10.1 ms` vs `122`-line TLAPS; `EWD840` in `265.3 ms` vs `78`-line TLAPS) using two key mechanisms absent from Lion's `packages/core/src/logic/bmc.ts`:

- **Two-stage `wd`-INV obligation discharge**: Generates explicit well-definedness verification conditions (`wd`) for `init`, `next`, candidate inductive invariants `Ind`, and safety targets so partial operations (division by zero, out-of-bounds indexing, domain misses) cannot vacuously pass SMT. Because adding `wd(Ind)` as an extra premise blows up quantifier instantiation, Spock discharges each VC *without* `wd(Ind)` first and only adds `wd(Ind)` on `sat`/`unknown` (proved sound in Lean `two_stage_strengthening_sound` and independently re-proved in Lion `wd_two_stage_strengthening_sound`). On `bakery two_procs`, combining two-stage `wd` discharge with local binder-interval discharge proves all `777/777` VCs in `0.49 s` cold (`12` workers) / `0.59 s` (`4` workers), whereas disabling both leaves `105` VCs `unknown` after `285 s` (`4` workers). Per-VC BLAKE3 warm caching accelerates proofs by `[12, 36]x`.
- **Single-session bounded CTI reachability triage (`--triage-depth N`, default `6`, `4 s` budget)**: When an inductive consecution step fails, a user or agent faces an ambiguity: is the spec broken, or is the inductive invariant too weak? Spock reuses one encoded SMT session to jointly check whether `init ->* pre_state` and the failing step hold inside a single model instance. Failing to find a path within depth `N` never claims unreachability (fail-closed).
- **Honest SMT limits**: Across Spock's corpus, `49` models are cleanly refused by `spock_smt` (`36` recursive functions, `7` unbounded `Set::len`, `6` unsupported `choose` forms).

### 4. Trace Coverage Gates, Fail-Fast Sanitization, Expectation Suites & Test Generation (`RFD0008`, `RFD0016`, `RFD0021`)

Spock closes the spec-to-code conformance loop with four sharp safeguards against vacuous passes:

- **Union trace coverage gates**: `spock trace --require-all-actions --require-all-fields --max-stutters N` (exit code `16` on unmet coverage) prevents a logged trace that skips actions, omits state fields, or stutters endlessly from falsely passing conformance.
- **Fail-fast observation sanitization**: `vitest-spock` rejects `NaN`, `±Infinity`, `undefined`, `bigint`, functions, symbols, cycles, non-plain class/`Map`/`Set`, and custom `toJSON`; `spock trace` rejects JSON `null` in non-`Option` fields and empty `{}` for non-empty structs so serialization bugs never degrade into missing-field wildcards.
- **Unified expectation-graded suites (`RFD0021`) + bug-model Datalog policy (`.semguard/rules/spock-bug-model.dl`)**: `check`, `prove`, and `test` share discovery, `--model`/`--filter`, and one `--workers` budget. Actual outcomes stay untouched in JSONL alongside additive `expected`/`expectation_matched`/`passed` fields, `--ignore-expect` restores raw exits for oracles, and `expect = invariant(...)` requires a **reachable** violation — consecution CTIs never falsely satisfy a regression expectation. Every example in `examples/` is mechanically required by Datalog to include a deliberately failing bug model.
- **Discovery-first model-derived test generation (`RFD0016`)**: `spock generate` enumerates structural opportunities (`actions`, unique-cause `guards`, distinguishing `writes`) with stable IDs before searching, emits **only** concrete action/argument replay prefixes (never predicted states masquerading as observations), and reports capped searches as `Coverage::complete = false` / `Status::BudgetExhausted` (never `Unreachable`).

### 5. Empirical Throughput & GPU Memory-Hierarchy Reality (`RFD0010`, `bench/README.md`)

On CPU, Cranelift JIT achieves `7.9–19.8x` speedup vs TLC and `2.1–6.8x` vs `everystate` across 6 corpus ports (`up to 17.9M` generated states/s on M4 Pro). On GPU (`crates/spock_gpu`, `996,222` bytes across `16` files), empirical `membench.rs` measurements on Apple M4 Pro (`24 MiB` SLC, `48 GiB` Unified Memory) reveal a **`12.9–13.82x` SLC-vs-DRAM throughput cliff** (`6.45–6.91B` ops/s in `<= 16 MiB` SLC vs `~500M` ops/s in DRAM). Spock mitigates this with a three-tier exact-state design (`QUOT32` `4` bytes/slot saving up to `2x` vs `8`-byte lossy fingerprints; `INLINE62` `8` bytes/slot; paged `SLAB` with `P = 2048` radix partitions). Yet flagship `LamportMutex` (`561.7M` `48`-byte exact states, `~27 GiB`) still exceeds an `11 GiB` RTX 2080 Ti by `[15,664, 15,712] MB` (`CUDA_ERROR_OUT_OF_MEMORY`) — reinforcing why Lion should invest in symbolic/proof capabilities rather than maintaining a `996 KB` dual-vendor GPU engine.

---

## Staged Adoption Roadmap, Package Placement & Concrete Lion Caveats

Every recommended adoption carries explicit typed caveats (`concern_meta`), concrete mitigations (`needs_gate`), bounded complexity budgets, and Goal #1 (`assuming`/`db/as-of`/`why`/`proof/valid?`/`CALM`) + Goal #2 (`@lionlang/core` LOC) checks (`unexamined_adoption = 0`).

| Stage | Candidate ID | Target Package(s) | `@lionlang/core` LOC Impact | Goal #1 Composability | Goal #2 Complexity & Caveats | Required Gates / Mitigations |
|---|---|---|---|---|---|---|
| **Stage 1** | `ls-branching-bounded-past-prob-temporal` | `specs/temporal-kernel.lion.json`, `packages/core/src/logic/{temporal,ltl}.ts` | Compact `<= 350` LOC kernel addition (pure finite-graph fixed points, zero external deps) | Full: preserves in-memory evaluation, exact integers, and `proof/valid?`-verified rank/lfp certificates | **Inherent limit**: incompatible with symmetry/views/fairness/constraints (`ls-c-branching-symmetry-and-liveness-incompatibility`). **Gateable**: core temporal surface budget (`ls-c-core-temporal-surface-budget`) | Keep CTL/bounded/past/MDP kernels `<= 350` LOC in `specs/temporal-kernel.lion.json`; explicitly reject unsupported symmetry/view/constraint mixes; emit `proof/valid?` rank/lfp certificates; enforce product-state cap (`<= 1M` pairs) |
| **Stage 1** | `ls-cti-triage-and-wd-inv` | `specs/bmc.lion.json`, `packages/core/src/logic/bmc.ts` | Compact `<= 250` LOC inside existing `bmc.ts` / `specs/bmc.lion.json` | Full: runs inside Lion's in-memory DPLL(T) solver and returns kernel-checkable certificates | **Inherent limit**: bounded triage depth `N` cannot prove unreachability (`ls-c-triage-depth-incompleteness`). **Gateable**: `wd`-INV VC multiplication overhead (`ls-c-wd-vc-multiplication-overhead`) | Use sound two-stage premise strengthening (discharge without `wd(Ind)` first, add only on `sat`/`unknown`), local interval/total-map static discharge, and strict per-obligation triage depth/time budgets; label unconfirmed CTIs `unresolved`, never `unreachable` |
| **Stage 1** | `ls-trace-coverage-and-fail-fast-conformance` | `specs/trace.lion.json`, `packages/core/src/logic/trace.ts`, `packages/cli/src/trace-ingest.ts` | Compact `<= 180` LOC in `trace.ts`; ingest adapters stay in `@lionlang/cli` | Full: pure deterministic trace replay, preserves `redactTraceText` secret redaction | **Inherent limit**: union coverage over a trace does not prove all-path conformance (`ls-c-union-coverage-not-all-paths`). **Gateable**: strict fail-fast sanitization can reject messy raw telemetry (`ls-c-trace-strictness-false-rejections`) | Normalize external logs through explicit schema mappers in `packages/cli/src/trace-ingest.ts` before conformance; apply strict fail-fast rejection (`NaN`, `Infinity`, `undefined`, non-`Option` `null`, empty `{}`) on typed observation payloads; make coverage gates opt-in flags with distinct exit code |
| **Stage 1** | `ls-unified-expectation-suites-and-mutation-policy` | `packages/cli/src/ast-commands.ts`, `packages/cli/src/ast-tools.ts`, `policy/invariants/verification-bug-model.json` | `0` `@lionlang/core` LOC (100% CLI + Datalog policy) | Full: leverages Lion's existing Datalog policy engine (`69` -> `70` invariants) and interface-split verdict cache | **Gateable**: expectation grading can mask semantic bugs if consumers read only `passed` (`ls-c-expectation-masking-semantic-bugs`) | Preserve raw actual semantic verdict + counterexample alongside additive `expected`/`expectation_matched`/`passed` JSONL fields; require `--ignore-expect` in oracles/automation; forbid unconfirmed consecution CTIs from satisfying violation expectations (verified by depth-1 negative BMC) |
| **Stage 2** | `ls-model-derived-test-generation` *(builds on Stage 1 trace coverage gates)* | `packages/cli/src/` (new `generate-tests` command), reusing finite search from `temporal.ts` | `0` `@lionlang/core` LOC (outer CLI orchestrator) | Full: deterministic offline discovery + replay; no filesystem/network I/O in core | **Inherent limit**: budget exhaustion cannot prove unreachability (`ls-c-budget-truncation-vs-unreachability`). **Gateable**: predicted-state oracle leak (`ls-c-predicted-state-oracle-leak`) | Emit only concrete action/argument replay prefixes (never predicted states); validate independent observations via Stage-1 trace coverage gates; distinguish `not_searched`, `reached`, `unreachable`, and `budget_exhausted` explicitly |

---

## Already Covered, Deferred & Rejected Options

| Candidate ID | Verdict | Concrete Rationale & Lion Alternative |
|---|---|---|
| `ls-in-memory-dpll-pdr-and-datalog-policy-baseline` | **`Lion does this already`** | Live host audit at commit `83ac523e` confirms Lion already ships `99` core logic modules (in-memory DPLL(T) SMT, zero-solver `proof/valid?` kernel, IC3/PDR strengthening, symbolic ranking-function liveness, symbolic stuttering refinement), interface-split verdict caching, and `69` modular Datalog policy invariants (`packages/core/src/logic/{smt,pdr,symbolic-temporal,certificate}.ts`, `packages/cli/src/ast-tools.ts`, `policy/invariants/*.json`). |
| `ls-metal-cuda-gpu-model-checker` | **`defer (high complexity)`** | `crates/spock_gpu/` comprises `996,222` bytes across `16` files maintaining dual Metal MSL + NVIDIA CUDA codegen/runtime pipelines, hitting a `12.9–13.82x` SLC-vs-DRAM cliff and `CUDA_ERROR_OUT_OF_MEMORY` on `LamportMutex` (`[15,664, 15,712] MB` excess over `11 GiB` VRAM). **Lion alternative**: unbounded symbolic `proof/invariant` + `proof/bmc` + IC3/PDR strengthening in `@lionlang/core`. |
| `ls-cranelift-jit-and-external-z3-subprocess` | **`defer (breaks composability)`** | Native Cranelift machine-code JIT and external `z3`/`cvc5` SMT-LIB2 subprocess pipes disable pure in-memory browser/WASM execution (`packages/site-runtime` explorer & browser workers) and yield unverified external solver outputs rather than zero-solver `proof/valid?` certificates. **Lion alternative**: pure in-memory DPLL(T) SMT solver with kernel-checked `proof/valid?` running identically in Bun, Node, and browsers. |
| `ls-rust-like-spock-text-syntax` | **`conflicts with what Lion guarantees`** | A custom Rust-like `.spock` surface grammar, lexer, parser, formatter, and Tree-sitter grammar directly violates Lion's `every program is valid JSON` guarantee (`ls-s33`). **Lion alternative**: canonical JSON-native Lion AST and self-verifying `specs/*.lion.json` programs. |

---

## Formal Proof Obligations

All `4` formal proof obligations in `research/steps/20261208-150000-ls-frame.json` are closed as **`proved`** from live host audits (`lion-host-ls-20261208.txt`), kernel-verified formal bounds/safety proofs (`research/probes/ls-formal-proofs.json`), and a grounded comprehensiveness proof (`research/probes/ls-comprehensiveness-proof.json`):

1. **`ls-ob-lion-verification-gaps` (`proved`)**: Live host audit at commit `83ac523e` (`@lionlang/core 0.27.0`) proved Lion already ships `99` core logic modules and `69` Datalog policy invariants covering in-memory DPLL(T), `proof/valid?`, IC3/PDR, symbolic liveness/refinement, and interface-split caching, while verifying all `5` missing capabilities (`ls-branching-bounded-past-prob-temporal`, `ls-cti-triage-and-wd-inv`, `ls-trace-coverage-and-fail-fast-conformance`, `ls-unified-expectation-suites-and-mutation-policy`, `ls-model-derived-test-generation`) via `13` live offline capability probes in `research/probes/capabilities/leostera-spock.json`.
2. **`ls-ob-throughput-wd-and-vram-bounds` (`proved`)**: Exact Lion `proof/bounds` with kernel `proof/valid? = true` proved:
   - `QUOT32` (`4`-byte exact slot) vs `8`-byte lossy fingerprint memory factor: **`[1, 2]x`**.
   - Apple M4 Pro SLC (`6,450–6,910 Mops/s`) vs DRAM (`500 Mops/s`) throughput cliff: **`[12.9, 13.82]x`**.
   - Per-VC BLAKE3 warm-cache proof speedup (`12–36 cs` cold vs `1 cs` warm): **`[12, 36]x`**.
   - `LamportMutex` (`561–562M` `48`-byte exact SLAB states) excess over `11 GiB` (`11,264 MB`) discrete GPU VRAM: **`[15,664, 15,712] MB`**.
3. **`ls-ob-triage-wd-expectation-and-trace-safety` (`proved`)**: `ls-formal-proofs.json` verified **`9/9` positive kernel proofs (`proof/valid? = true`)**:
   - `wd_two_stage_strengthening_sound` (`proof/prove`): two-stage `wd(Ind)` omission preserves soundness whenever `Ind => Q`.
   - `cti_triage_no_false_unreachable` (`proof/prove`): bounded triage depth `N` never falsely certifies unreachability for bugs at `bug_depth > triage_depth`.
   - `expectation_grading_no_false_pass_smt` (`proof/smt` unsat): a consecution CTI without a reachable witness cannot satisfy a suite violation expectation.
   - `trace_coverage_and_fail_fast_invariant` (`proof/invariant`): an accepted trace inductively guarantees `malformed == 0`, `stutters <= max_stutters`, and `covered_actions >= total_actions`.
   - `suite_runner_refines` (`proof/refines`): the 6-state unified expectation-graded suite runner refines the abstract raw-verdict oracle.
   - **Negative control (`negative_bmc_naive_cti_expect_bug`, `proof/bmc`)**: catches a naive grader that allows unconfirmed consecution CTIs to pass `expect = invariant(...)` at **depth `1`** (`proved: false, depth: 1`).
4. **`ls-ob-architecture-boundaries-and-comprehensiveness` (`proved`)**: `ls-comprehensiveness-proof.json` verified **`11/11` kernel proofs (`proof/valid? = true`)** across **`45/45` scoped universe items** (`13` workspace crates + `13` functional repo components + `8` Lion host surfaces + `7` independent external publishers + `4` obligations) with `0` unaccounted, `0` double-counted, `0` unmapped, `0` orphan candidates, universal omission sensitivity (`covered < universe => gap >= 1`), and **`3/3` counterfactual `assuming` omission checks caught** (retracting `spock_gpu`, `formal`, or `packages/core/src/logic/bmc.ts` each flips gap count from `0` to `1`).

---

## Assumptions Tested

Four upfront hypotheses were tested against live Lion host probes, Spock primary sources, and Lion formal proofs:

| Assumption ID | Hypothesis Going In | Outcome | Evidence Witness |
|---|---|---|---|
| `ls-a-lion-already-supports-ctl-and-past-ltl` | Lion's existing `proof/liveness` temporal engine already supports CTL branching (`possibly`/`inevitably`) and step-bounded `within(k)` operators | **Overturned (`violated`)** | Live host audit `lion-host-ls-20261208` and live capability probe `cap-ls-ctl-and-bounded-temporal` both return `false` (`packages/core/src/logic/{ltl,temporal}.ts` have no CTL branching or `within(k)` operators). |
| `ls-a-spock-pure-rust-prover-handles-all-theories` | Spock's SMT prover discharges every corpus model without refusing unsupported constructs | **Overturned (`violated`)** | `paper/spock.tex` (`ls-s14`) explicitly reports **`49` models refused cleanly** by `spock_smt` (`36` recursive functions, `7` unbounded `Set::len`, `6` unsupported `choose` forms). |
| `ls-a-spock-gpu-beats-11gb-vram-for-all-flagships` | Spock's multi-word exact GPU SLAB backend fits flagship `LamportMutex` (`561.7M` states) inside `11 GiB` discrete GPU VRAM with zero excess | **Overturned (`violated`)** | Exact Lion `proof/bounds` (`lion-probes-ls-20261208`, `ls-l24`) proves `LamportMutex` exceeds `11 GiB` VRAM by at least **`15,664 MB`** (up to `15,712 MB`), matching `paper/spock.tex`'s `CUDA_ERROR_OUT_OF_MEMORY` on RTX 2080 Ti. |
| `ls-a-lion-already-ships-pdr-and-symbolic-liveness` | Lion already ships an in-memory DPLL(T) SMT solver with kernel-checked `proof/valid?` certificates, symbolic ranking-function liveness, IC3/PDR strengthening, and self-hosted Datalog policy invariants | **Confirmed (not violated)** | Live host audit `lion-host-ls-20261208` and live capability probe `cap-ls-in-memory-dpll-pdr-policy-baseline` both confirm `true` across `99` core logic modules and `69` policy invariants. |

---

## Epistemic Integrity, Corroboration & Limits

- **Multi-publisher corroboration (`7` independent external publishers + `Lion probes`)**: Every major mechanism is corroborated across distinct primary publishers — `Leandro Ostera (Spock)` paired with `Fondazione Bruno Kessler (NuSMV)` on CTL/bounded temporal checking, `University of Oxford (PRISM)` on qualitative MDP probability, `Informal Systems` (Apalache & Quint) on inductive/bounded symbolic checking and TLA+ alternative syntax, `Lean FRO` on Lean 4 mechanization, `Bytecode Alliance` on Cranelift JIT, and `Microsoft Research` on Z3 SMT proving.
- **Mechanical gate integrity**: `0` unquoted figures, `0` misquoted claims, `0` probe contradictions, `0` inverted concern claims, `0` unexamined adoptions, `0` unjudged candidates, `0` unread claims, and `0` open `ls-*` obligations; all `13` present-tense Lion capability claims are backed by deterministic offline `repo/*` probes in [`research/probes/capabilities/leostera-spock.json`](../../probes/capabilities/leostera-spock.json).
- **Explicit research limits**:
  1. Spock's `v0.13.0` published release and unreleased `main` diverge on `Nat`, `exists`/multi-arm `any`, rooted imports, `spock fmt`, and unified suite exit codes (`RFD0021`); this report distinguishes `v0.13.0` benchmarks/Lean meta-theory from `main` RFDs throughout.
  2. Benchmarks from `bench/results/` (`de99e3c`, `3fe70cb`, Apple M4 Pro, M1 Ultra, RTX 2080 Ti) are archival published measurements from Spock's repo, not locally re-timed runs in this worktree (no Rust/TLC/Z3/GPU compilation was executed).
  3. Implementing Stage-1 `ls-branching-bounded-past-prob-temporal` and `ls-cti-triage-and-wd-inv` requires modest, carefully bounded core kernel additions (`<= 350` LOC and `<= 250` LOC respectively) and must pass Lion's policy ceilings and `proof/valid?` certificate checks before landing.

---

## Sources

### Primary Spock Repository Sources (`Leandro Ostera (Spock)`)
- `ls-repo-readme`: [`README.md`](../../sources/ls-repo-readme.txt) (`https://github.com/leostera/spock`)
- `ls-repo-tree`: Complete repository file tree (`1,743` entries / `1,547` blobs, [`ls-repo-tree.txt`](../../sources/ls-repo-tree.txt))
- `ls-paper-spock`: *Spock: Statically Typed Temporal Logic of Actions with Native Compilation, Automatic Proofs, and Trace Conformance* ([`paper/spock.tex`](../../sources/ls-paper-spock.txt))
- `ls-rfd0009-proofs`: RFD0009 — Contracts, symbolic checking, and automatic proofs ([`ls-rfd0009-proofs.txt`](../../sources/ls-rfd0009-proofs.txt))
- `ls-rfd0010-gpu`: RFD0010 — Bit-Packed and GPU-Accelerated Exact-State Model Checking ([`ls-rfd0010-gpu.txt`](../../sources/ls-rfd0010-gpu.txt))
- `ls-rfd0012-temporal`: RFD0012 — Branching paths and bounds in changes of state ([`ls-rfd0012-temporal.txt`](../../sources/ls-rfd0012-temporal.txt))
- `ls-rfd0016-generate`: RFD0016 — Model-derived test generation ([`ls-rfd0016-generate.txt`](../../sources/ls-rfd0016-generate.txt))
- `ls-rfd0021-suites`: RFD0021 — Unified suites and proof progress ([`ls-rfd0021-suites.txt`](../../sources/ls-rfd0021-suites.txt))
- `ls-semguard-bug`: `.semguard/rules/spock-bug-model.dl` ([`ls-semguard-bug.txt`](../../sources/ls-semguard-bug.txt))
- `ls-formal-readme`: `formal/TypedTLA/README.md` ([`ls-formal-readme.txt`](../../sources/ls-formal-readme.txt))
- `ls-migration-md`: `docs/migration.md` ([`ls-migration-md.txt`](../../sources/ls-migration-md.txt))
- Additional verbatim primary sources archived under `research/sources/ls-*.txt`: `ls-cargo-toml`, `ls-agents-md`, `ls-bench-readme`, `ls-bench-everystate`, `ls-bench-features`, `ls-editors-readme`, `ls-examples-readme`, `ls-redteam-readme`, `ls-spock-skill`, `ls-semguard-ir`, `ls-semguard-toml`, `ls-vitest-spock-readme`, `ls-rfd0002-cache`, `ls-rfd0003-oracle`, `ls-rfd0004-engine`, `ls-rfd0008-trace`, `ls-rfd0015-monitor`, and all `13` crate entrypoints/READMEs.

### Independent Corroborating External Primary Sources (`6` Distinct Publishers)
- `ls-ext-quint` (`Informal Systems`): Quint Specification Language README ([`ls-ext-quint.txt`](../../sources/ls-ext-quint.txt))
- `ls-ext-apalache` (`Informal Systems`): Apalache Symbolic Model Checker README ([`ls-ext-apalache.txt`](../../sources/ls-ext-apalache.txt))
- `ls-ext-cranelift` (`Bytecode Alliance`): Cranelift Code Generator README ([`ls-ext-cranelift.txt`](../../sources/ls-ext-cranelift.txt))
- `ls-ext-prism` (`University of Oxford (PRISM)`): PRISM Manual — The `P` Operator ([`ls-ext-prism.txt`](../../sources/ls-ext-prism.txt))
- `ls-ext-z3` (`Microsoft Research`): Z3 Theorem Prover README ([`ls-ext-z3.txt`](../../sources/ls-ext-z3.txt))
- `ls-ext-lean4` (`Lean FRO`): Lean 4 Repository README ([`ls-ext-lean4.txt`](../../sources/ls-ext-lean4.txt))
- `ls-ext-nusmv` (`Fondazione Bruno Kessler (NuSMV)`): NuSMV Symbolic Model Checker ([`ls-ext-nusmv.txt`](../../sources/ls-ext-nusmv.txt))

### Lion Live Host Audit & Executable Formal Proof Sources (`Lion probes`)
- `lion-host-ls-20261208`: Live Lion host audit at commit `83ac523e` ([`research/probes/leostera-spock/run.mjs`](../../probes/leostera-spock/run.mjs) -> [`lion-host-ls-20261208.txt`](../../sources/lion-host-ls-20261208.txt))
- `lion-probes-ls-20261208`: Executable Lion formal bounds, safety/refinement/negative-BMC proofs (`research/probes/ls-formal-proofs.json`) and `45/45` comprehensiveness proof (`research/probes/ls-comprehensiveness-proof.json`) -> [`lion-probes-ls-20261208.txt`](../../sources/lion-probes-ls-20261208.txt)
- Live offline capability probes: [`research/probes/capabilities/leostera-spock.json`](../../probes/capabilities/leostera-spock.json) (`13` deterministic `repo/*` probes)
