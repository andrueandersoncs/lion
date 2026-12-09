# PureLogic (`ghostdogpr/purelogic`): Direct-Style Pure Domain Logic, Transactional Rollback & Capability Safety for Lion

> **Run**: `ghostdogpr-purelogic` (`ai_agents_neurosymbolic / system`) | **Date**: 2026-12-08 | **Lion HEAD**: `f0592de3b` (`@lionlang/core@0.27.0`)
> **Subject**: [`ghostdogpr/purelogic`](https://github.com/ghostdogpr/purelogic) (Direct-style pure domain logic for Scala 3 with `Reader`, `Writer`, `State`, `Abort`, `Rollback`, `EventSourcing`, and experimental capture checking / safe mode)
> **Scope Proof**: `32 / 32` audited universe items (`15` repository module/doc/bench groups + `11` architectural pillars + `6` Lion surfaces), `9 / 9` kernel-verified `proof/prove` theorems (`proof/valid? = true`) in [`research/probes/gp-comprehensiveness-proof.json`](../../probes/gp-comprehensiveness-proof.json)

---

## Verdict

Weighing **9 architectural mechanisms** from `ghostdogpr/purelogic` across **19 primary external sources** from **6 distinct publishers** (`ghostdogpr`, `EPFL / Scala Center`, `arXiv / Boruch-Gruszecki et al.`, `Kyo (getkyo)`, `Typelevel`, `ZIO`), a live Lion host audit (`research/probes/ghostdogpr-purelogic/run.mjs`), **9 deterministic offline live capability probes** (`research/probes/capabilities/ghostdogpr-purelogic.json`), and **11 kernel-checked formal proofs, witnesses, and counterfactuals** (`research/probes/gp-formal-proofs.json`, `7/7` safety/dual-checkpoint SMT/inductive/transitive-Datalog theorems `proof/valid? = true`, `3/3` exact integer `proof/bounds` valid, a `State+StateWriter` silent-omission witness, plus a `proof/bmc` depth-2 counterexample catch):

- **Already in Lion (`1` option — `Lion does this already`)**: Lion already covers PureLogic's isolated `Logic.simulate` / `simulateWith` counterfactuals, capability-scoped execution, one-shot control discipline, and order-independent Datalog protection via `assuming` (`evaluateAssuming`), capability-gated `DatabasePermissions` + `ExecutionMeter` sandboxing, `isCatchable` + `STEERING` control-signal filtering in `packages/core/src/errors/evaluation.ts`, one-shot `func/reset` + `func/shift` (throwing `"A continuation was resumed a second time"`), compiled `Pending` direct fast paths (`DEEPEST = 100`), `refusedSet` (`(scope.made ?? 0) > since`) inside Datalog rule bodies, and `classifyEffectTier` CALM static linting (`8` linear + `8` Markov ops).
- **Recommended Staged Adoptions (`4` gated options — `3` Stage 1 `worth adopting` + `1` Stage 2 `worth adopting in part`, `0` unexamined adoptions, `0` duplicates against existing `work/task` items or prior runs)**:
  1. **Stage 1 — `gp-transactional-recover-and-copy-on-snapshot-writer`** (`worth adopting`): Add opt-in transactional `recover`, `recoverKeepLog`, `recoverSome`, and `recoverSomeKeepLog` combinators with automatic rollback synthesis (statically rejecting any scope containing write-only `StateWriter` — even alongside `State`, closing PureLogic's own `Rollback.scala` silent-omission bug — and ambiguous multi-state/multi-writer scopes), `Effect.onExit`/`isCatchable` rollback safety, `orderedSince()` rule-execution guards on mutable cells, and an $O(1)$ copy-on-snapshot `frozen + pending` writer log.
  2. **Stage 1 — `gp-capability-mediated-event-sourcing-capsule`** (`worth adopting`): Add a capability-mediated `EventSourcing` capsule in a dedicated sibling module (not bloating `842`-LOC `packages/core/src/logic/journal.ts` near the `1000`-line file ceiling) exposing only `StateReader + writeEvent` to business logic while restricting every mutation to pure deterministic `Transition` handlers (statically verified cartesian by Lion's `calm-kernel`), with atomic per-transition rollback, silent `replayEvents`, and coupled `recoverKeepLog` rollback semantics.
  3. **Stage 1 — `gp-static-capability-escape-and-tcb-safe-lint`** (`worth adopting`): Extend Lion's spec-generated Datalog `LINT_RULES` in `specs/analysis-lint.lion.json` (extracted to `packages/core/src/analysis/lint.ts`, currently `12` rules and `0` lexical escape checks) with transitive lexical capability-escape linting for returned closures, lazy iterators, and `delay` thunks (`9` specs currently use `delay`), plus audited `assume-safe` TCB boundary manifests separating pure safe-mode surface (`[66, 95]%`, grounded in PureLogic's audited `34%` LOC TCB) from bounded audited runtime primitives.
  4. **Stage 2 — `gp-rwsa-direct-style-spec-capability-bundles`** (`worth adopting in part`, builds on Stage 1 transactional rollback + static escape lint): Provide direct-style scoped RWSA capability records (`Reader`, `Writer`, `StateReader`, `StateWriter`, `State`, `Abort`) with `focus` / `local` lenses in `@lionlang/agent` / specs (`0` `@lionlang/core` LOC), paired with happy-path **and** failure/rollback-path benchmarks in `@lionlang/metrics` using fair iteration loops (avoiding `RwstBench.scala`'s `List.range` allocation confound).
- **Deferred (`2` options)** and **Rejected (`2` options)**:
  - **Defer (`defer (breaks composability)`)**: `gp-shared-mutable-capabilities-across-concurrent-fibers` — PureLogic's mutable `State`/`Writer` cells are explicitly single-threaded and unsupported by Scala's `-language:experimental.separationChecking`; sharing them across concurrent Lion subagents or multi-shot continuations races and breaks isolation (use `JournaledDatabase.fork()`, `assuming`, and CALM lattice `merge` instead).
  - **Defer (`defer (high complexity)`)**: `gp-full-cfsub-capture-type-inference-in-core` — embedding a polymorphic $\text{CF}_{<:}$ capture-set subtyping and separation-checking type inference engine into `@lionlang/core` duplicates Lion's Datalog AST linter and CALM effect-tier kernel while importing fast-moving compiler complexity (`AGENTS.md` itself warns capture checking syntax and diagnostics shift between Scala releases).
  - **Reject (`conflicts with what Lion guarantees`)**: `gp-unscoped-direct-mutation-in-datalog-rules` violates `results independent of rule order` (confirmed via counterfactual rule mutation violation `= 1`); `gp-non-json-scala-context-function-dsl-in-core` violates `every program is valid JSON`.

---

## Deep Technical Audit of `ghostdogpr/purelogic`

### 1. Complete Repository & LOC-Measured TCB Boundary Audit (`53` Blobs, `9` Core Scala Files, `896` Core LOC)

Inspecting the complete verbatim tree (`research/sources/gp-repo-tree.txt`: `84` tree+blob entries, `53` blob files, `truncated = false`) and all `9` core Scala source files under `core/src/main/scala/purelogic/` exposes a disciplined — yet by LOC larger than file counts suggest — Trusted Computing Base (TCB) split:

| Core File | Archived Primary Source | Safe Mode / TCB | Core Responsibility |
|---|---|---|---|
| `Logic.scala` | `gp-core-logic.txt` | `import language.experimental.safe` | Runners (`run`, `runInfallible`, `runEventSourcing`, `runEventSourcingInfallible`) and isolated `simulate` / `simulateWith` counterfactuals |
| `Reader.scala` | `gp-core-reader.txt` | `import language.experimental.safe` | Read-only scoped environment capability with `local` and `focus` projection |
| `State.scala` | `gp-core-state.txt` | `import language.experimental.safe` | Split `StateReader[+S]` / `StateWriter[-S]` / `State[S]` capabilities with `local` (`try/finally`) and `focus` lenses backed by a scoped `var current` |
| `Rollback.scala` | `gp-core-rollback.txt` | `import language.experimental.safe` | Automatic `NotGiven`-prioritized `Rollback` synthesis (`fromEventSourcing` > `fromWriterAndState`) |
| `EventSourcing.scala` | `gp-core-eventsourcing.txt` | `import language.experimental.safe` | Capability capsule hiding `State` behind `StateReader + writeEvent`, pure `Transition[Ev, S, Err]` (`(State[S], Abort[Err]) ?-> Unit`), atomic `applyTransition` (`try/finally`), silent `replayEvents` |
| `package.scala` | `gp-core-package.txt` | `import language.experimental.safe` | Top-level type aliases (`Logic`, `EventSourcingLogic`) and re-exported combinators |
| `syntax.scala` | `gp-core-syntax.txt` | `import language.experimental.safe` | Extension methods (`.orFail` on `Option`, `Either`, `Try`) |
| `Abort.scala` | `gp-core-abort.txt` | **`@caps.assumeSafe` (TCB)** | Short-circuiting via `scala.util.boundary`/`break`, `attempt` (`NonFatal` guard preserving `boundary.Break`), `recover` / `recoverKeepLog` / `recoverSome` / `recoverSomeKeepLog` |
| `Writer.scala` | `gp-core-writer.txt` | **`@caps.assumeSafe` (TCB)** | Contravariant `Writer[-W]` (`@uncheckedVariance` on `capture`) backed by `Writer.Log[W]` copy-on-snapshot `frozen: Vector[W]` + `pending: ArrayBuffer[W]` |

Across the entire repository (`53` blobs):
- **Core (`9` files, `896` LOC)**: `7` files (`593` LOC, `66` percent of core LOC) compile under Scala 3's experimental `language.experimental.safe` mode, while **`2` audited `@caps.assumeSafe` TCB files** (`Abort.scala` + `Writer.scala` = **`303 / 896` LOC = `34%` by LOC**, vs `2/9` by file count) encapsulate `boundary`/`break`, `NonFatal`, `@uncheckedVariance`, and mutable `ArrayBuffer` writes. Grounding Lion's TCB target in this actual LOC measurement yields a certified `[66, 95]%` pure safe-mode surface envelope (`[5, 34]%` audited TCB share).
- **Tests (`4` files)**: `PureLogicSpec.scala`, `RecoverOutsidePackageSpec.scala` (verifying implicit `Rollback` resolution outside package `purelogic` under `-Werror`), `SafeModeSpec.scala`, and `SafePrograms.scala` (exercising the entire public API under `import language.experimental.safe`).
- **Examples (`4` files)**: `AccountExample.scala`, `BattleSimExample.scala`, `ExpenseReportExample.scala`, `OrderExample.scala`.
- **Docs (`12` markdown files)** and **Benchmarks (`2` files)**: `RwstBench.scala` and `benchmarks/results.json`.

### 2. Four Standout Mechanisms Worth Extracting

1. **Automatic `Rollback` Synthesis (`Rollback.scala`)**:
   - Rather than making callers manually thread snapshot handles, `Abort.recover` asks for a `using Rollback` synthesized automatically via prioritized `given`s (`fromEventSourcing` takes priority over `fromWriterAndState`).
   - `StateInScope[S]` uses a lower-priority `given none(using NotGiven[StateWriter[Nothing]])`: when a function has *only* `StateWriter[S]` (write-only, unreadable), `fromState` fails AND `NotGiven[StateWriter[Nothing]]` fails because `StateWriter` is contravariant — failing compilation with `@implicitNotFound` rather than silently omitting state rollback.
   - When two `State` or two `Writer` capabilities are in scope simultaneously, ambiguity rejects `fromState`/`fromWriter`, preventing partial rollback across ambiguous same-kind capabilities.
2. **$O(1)$ Copy-on-Snapshot `frozen + pending` Writer Log (`Writer.scala`)**:
   - Naive `recover` checkpoints over a mutable `ArrayBuffer` copy $O(N)$ elements per checkpoint, degrading nested `recover` loops to $O(K \cdot N)$.
   - `Writer.Log[W]` stores an immutable persistent `frozen: Vector[W]` shared across snapshots plus a mutable `pending: ArrayBuffer[W]` holding writes since the last snapshot. Calling `snapshot` appends `pending` into `frozen`, clears `pending`, and returns the shared `Vector` handle in $O(|\text{pending}|)$ amortized time; `rollback(to)` resets `frozen = to` and clears `pending` in $O(1)$.
3. **Dual-Checkpoint `recoverSome` & Coupled Event-Sourced `recoverKeepLog` (`Abort.scala`, `Rollback.scala`)**:
   - In `doRecoverSome`, PureLogic takes **two** checkpoints: `restore` before `f`, and `restoreFailed` right after `f` fails before rolling back to evaluate the `PartialFunction` handler (including pattern guards) on the restored state. If the error is **unmatched**, `restoreFailed(false)` restores the post-failure state and log before re-raising `abort.fail(unmatched)` so outer `recoverKeepLog` handlers still observe the failed block's writes.
   - In `Rollback.eventSourced`, when `keepLog = true` (`recoverKeepLog`), the rollback captures `val produced = eventState.get` before calling `restoreInScope(keepLog)` and restores `eventState.set(produced)` afterward (`// The State in scope can be or write through to the EventSourcing's state, so the restore below can change it.`) — keeping event-sourced state **coupled** with kept events even when a focused `State` lens aliases `eventState`.
4. **Capability-Mediated `EventSourcing` Capsule (`EventSourcing.scala`)**:
   - `Logic.runEventSourcing` gives user code `Reader[R]`, `StateReader[S]`, `Abort[Err]`, and `EventSourcing[Ev, S, Err]` — withholding direct `State[S]` and `StateWriter[S]`.
   - Every state change passes through `writeEvent(ev)` -> `applyTransition(ev)` -> `Transition.run(ev): (State[S], Abort[Err]) ?-> Unit` (a pure `?->` function capturing no outer capabilities), wrapped in `try { transition.run(event); completed = true } finally if (!completed) state.set(before)`, so no half-mutated state is observable and no failed event is recorded.
   - `replayEvents` calls `applyTransition` directly without calling `write(event)`, enabling silent rehydration from persisted logs.
   - **Crucial honest limit documented in `docs/capture-checking.md`**: Scala's pure function arrow `?->` only blocks captured capabilities, *not* untracked ambient JVM effects (clocks, RNGs). Lion can **surpass** PureLogic here by checking `Transition` lambdas against `calm-kernel.ts`'s `MARKOV_EFFECT_OPS` (`time/now`, `math/random`, etc.) and `LINEAR_EFFECT_OPS`.

### 3. Primary-Source Failure Modes & Subtle Soundness Gaps Exposed in PureLogic Code

Reading the core Scala implementations line-by-line (rather than relying on README summaries) uncovered **five concrete failure modes** that Lion's adoption design must explicitly harden against:

1. **`Rollback.StateInScope` Dual Silent-Omission Gaps (`purelogic_rollback_from_state_checks_notgiven = false`, `purelogic_rollback_documents_notgiven_ambiguity = true`)**:
   - **Mixed `State[A] + StateWriter[B]` omission**: `Rollback.StateInScope.fromState` is defined as `given fromState[S](using s: State[S]): StateInScope[S] = s` with **no** `NotGiven` check for other `StateWriter` instances; `NotGiven[StateWriter[Nothing]]` appears only on the lower-priority fallback `StateInScopeLowPriority.none`. If a function holds BOTH `State[A]` and a separate write-only `StateWriter[B]`, `fromState` resolves `State[A]` uniquely at high priority without consulting `StateInScopeLowPriority`, compiling `recover` while **silently failing to roll back `StateWriter[B]`**.
   - **Two write-only `StateWriter` `NotGiven` ambiguity omission**: `Rollback.scala` itself notes in `StateInScopeLowPriority`: *"with two capabilities that write a state, the `StateWriter` search is ambiguous and `NotGiven` succeeds"*. When a scope holds two write-only `StateWriter[A]` and `StateWriter[B]` (and no `State`), `fromState` fails, `StateInScopeLowPriority.none` runs, and Scala 3's `NotGiven[StateWriter[Nothing]]` **succeeds** on the ambiguous search, silently supplying a no-op `State[Unit]` rollback!
   - Our formal proofs (`purelogic_state_plus_statewriter_silent_omission_witness = true` for `(0, 1, 1, 0)` and `purelogic_two_statewriters_notgiven_ambiguity_witness = true` for `(0, 0, 2, 0)` in `gp-formal-proofs.json`) certify both exact discrepancies and prove `lionSafeRollbackSynthesizes` rejects whenever `nStateWriterOnly >= 1` regardless of `nState`.
2. **`Abort.doRecover` / `Abort.doRecoverSome` Uncaught-Exception Rollback Asymmetry & Sandbox Steering Boundary (`purelogic_abort_dorecover_has_try_finally = false`, `core_sandbox_steers_resource_limit_error = true`)**:
   - `EventSourcing.applyTransition` (`EventSourcing.scala`) and `State.local` (`State.scala`) both use `try ... finally` to restore state on thrown JVM exceptions as well as `Abort.fail`.
   - By contrast, `Abort.doRecover` and `Abort.doRecoverSome` (`Abort.scala`) call `Abort(f) match { case Right(v) => v; case Left(e) => restore(keepLog); ... }` with **no** `try/finally`: if `f` mutates `State`/`Writer` and throws an uncaught `RuntimeException` (outside `attempt`), `restore` never executes and dirty mutations leak out to enclosing scopes.
   - In Lion, `packages/core/src/evaluation/sandbox.ts` wraps `ResourceLimitError` inside `steers(...)` so `isCatchable` (`packages/core/src/errors/evaluation.ts`) returns `false` for both `WaitingError` and `STEERING` control signals. Therefore Lion's transactional `recover` must pair `Effect.catchIf(..., isCatchable, ...)` (so user handlers never swallow sandbox limits or steering signals) with `Effect.onExit` rollback (so abnormal exits, including `ResourceLimitError`, always restore dirty state cleanly).
3. **`EventSourcing.replayEvents` Non-Atomic Batch Replay (`purelogic_eventsourcing_replay_per_transition_only = true`)**:
   - `EventSourcing.scala` implements `replayEvents` as `events.foreach(applyTransition(_))` and documents: *"If a transition fails, via `[[Abort]]` or by throwing, the replay stops and the state is restored to what it was before that transition."* Only the failing transition rolls back; earlier events in the same replay batch remain applied in `state` unless the caller wraps `replayEvents` in an enclosing `recover`.
4. **`Writer.capture` Forwarding-on-Failure & `State.focus` Unchecked Lenses**:
   - `Writer.capture` (`Writer.scala`) forwards `inner.snapshot` to the outer writer inside `finally writeAll(inner.snapshot)` even when `body` aborts or throws, relying on an enclosing `recover` (not `capture` itself) to discard forwarded writes.
   - `State.focus(getFocus)(setFocus)` (`State.scala`) checks no PutGet/GetPut lens laws and reads `outer.get` twice during `update` (`outer.set(setFocus(outer.get, f(getFocus(outer.get))))`).
5. **Empirical JMH Benchmark Audit: Three Findings in `RwstBench.scala` vs. `benchmarks/results.json`**:
   - **Exact measured ratios vs. rounded prose claims**: `docs/why-purelogic.md` summarizes PureLogic as **"7-40x faster and allocates 10-50x less memory"**. Recomputing every `size = 10000` ratio and SI kB allocation directly from raw `benchmarks/results.json` (`research/sources/gp-bench-results.txt`, recorded verbatim in `research/sources/lion-host-gp-20261208.txt`):

| Library (`RwstBench`, `size = 10000`) | `10k` Allocation (SI kB) | PureLogic Speedup (`10k`) | PureLogic Alloc Ratio (`10k`) |
|---|---:|---:|---:|
| **`purelogic`** | `498` kB | `1x` | `1x` |
| `zpure` | `4,521` kB | `7.08x` (`5.76x` at `1k`) | `9.07x` |
| `turbolift` | `5,731` kB | `8.4x` | `11.5x` |
| `kyo` | `12,080` kB | `19.14x` | `24.25x` |
| `catsRwst` | `23,617` kB | `35.66x` | `47.41x` |
| `catsMtl` | `25,537` kB | `39.31x` | `51.26x` (`55.82x` at `1k`) |

   - Measured throughput speedups span **`5.76x`–`39.31x`** (`ZPure` at `size = 1000` is `5.76x`, below the claimed `7x` floor), and allocation ratios span **`9.07x`–`55.82x`** (`ZPure` at `size = 10000` is `9.07x`, below the claimed `10x` floor), corresponding to kernel-certified SI kB (`B/op / 1000`) allocation savings of **`[4023, 25039]` kB** per `10k`-step run (`4,521 - 498` to `25,537 - 498`).
   - **Zero failure / recovery-path benchmarks (`6` dead `if (false)` branches)**: Every one of the `6` benchmark methods in `RwstBench.scala` contains a dead `if (false)` branch (`purelogic_bench_dead_fail_branches = 6`, `purelogic_bench_abort_path_benchmarks = 0`), never exercising `boundary.break`, `recover`, `Writer.Log.snapshot`, or `recoverSome` double checkpoints.
   - **Cats `List.range` allocation confound (`purelogic_bench_cats_list_range_alloc_sites = 2`)**: While `purelogic` loops via `(0 until n).foreach`, `zpure` uses `ZPure.foreachDiscard(0 until n)`, and `kyo`/`turbolift` use `Loop.repeat(n)`/`!!.repeat(n)`, both `catsRwstProgram` and `catsMtlProgram` in `RwstBench.scala` allocate a boxed `n`-element linked list via `List.range(0, n).traverse_(_ => step)` on every iteration, inflating Cats's measured allocation penalty beyond pure monad-transformer overhead.

---

## Live Lion HEAD Surface Audit (`f0592de3b`, `@lionlang/core@0.27.0`)

Running `node research/probes/ghostdogpr-purelogic/run.mjs --snapshot` (`research/sources/lion-host-gp-20261208.txt`) audited all **`11` workspace packages**, **`29` core special forms**, **`12` spec-generated static lint rules**, **`8` linear + `8` Markov CALM effect ops**, compiled stack depth limit **`DEEPEST = 100`**, **`842`-LOC `journal.ts`**, error/scope guards, and all **`755` `.lion.json` specs**:

| Live Surface Metric | Measured at HEAD | Relevance to PureLogic & Architectural Boundaries |
|---|---:|---|
| Workspace packages / Core special forms | `11` / `29` | Keep `@lionlang/core` minimal; `0` new special forms needed |
| Specs total / using `set!` | `755` / `351` | `351` of `755` specs use scoped local mutation (`set!`) — high leverage for transactional rollback & escape linting |
| Specs using `assuming` | `27` | Counterfactual isolation (`Logic.simulate`) is already native and heavily exercised |
| Specs using `delay` | `9` | Explicit thunk surface requiring transitive lexical capability-escape linting |
| Specs using `func/catch` / `func/raise` | `3` / `2` | `func/catch` uses `isCatchable` + `!STEERING.has(error)` (`core_func_catch_uses_is_catchable = true`), preserving `WaitingError`/steering signals, but performs **no** state or writer rollback |
| `refusedSet` scope-timestamp guard | `(scope.made ?? 0) > since` | `packages/core/src/evaluation/special-forms/set.ts` permits evaluation-local helper `set!` while blocking outer bindings — meaning any mutable Writer/State capability cell must ALSO check `orderedSince()` so it cannot bypass `refusedSet` inside Datalog rules! |
| Specs using `func/reset` / `func/shift` | `1` / `1` | One-shot delimited continuations exist (`resumed a second time` guard), matching non-reentrant direct-style safety |
| Spec-generated `lint.ts` / `func.ts` | `12` rules (`spec_generated = true`) | Both `analysis/lint.ts` (`specs/analysis-lint.lion.json`) and `modules/func.ts` (`specs/mod-func.lion.json`) are spec-extracted; escape rules belong in `specs/analysis-lint.lion.json` (`0` new engines) |
| `packages/core/src/logic/journal.ts` LOC | `842` LOC | Already close to Lion's `1000`-line file ceiling (`DEFAULT_TOOLING_FILE_LINE_CEILING`); EventSourcing capsule must live in a dedicated sibling module (`event-sourcing.ts` or `@lionlang/agent`) |
| CALM `LINEAR_EFFECT_OPS` / `MARKOV_EFFECT_OPS` | `8` / `8` | Already classifies clocks/RNGs (`MARKOV`) and mutations (`LINEAR`), enabling stronger Transition determinism checks than Scala's `?->` |
| Compiled direct-stack limit (`DEEPEST`) | `100` | Explicit trampoline fallback already protects Lion where Scala direct-style risks `StackOverflowError` |

All **`9` deterministic offline live capability probes** in `research/probes/capabilities/ghostdogpr-purelogic.json` evaluate cleanly against HEAD during replay (`live_lion_has`): `1` returns `true` (`cap-gp-scoped-counterfactual-sandbox-baseline`) and `8` return `false`, matching `lion-host-gp-20261208.txt` with `0` contradictions.

---

## Staged Adoption Roadmap, Package Placement, Queue Deduplication & Concrete Lion Caveats

**Queue Deduplication Verification**: Audited all `4` recommended candidates against the live `work/task` queue (which contains consolidation/ceiling splits, ops/merge-queue hygiene, DuoDiscover activation, and alignment/eval regression tasks) and all prior research runs (`separation-logic`, `cirt-refinement-types`, `everystate`, `unified-algebra`, `formal-verification`, `research-lead`, `what-ergodis-is-for-ergodis`, `birep-*`, `agent-trace-memory`, etc.). Zero duplicates exist: none of Lion's open tasks or prior runs build transactional `recover`/`recoverKeepLog`/`recoverSome` + copy-on-snapshot writer logs, capability-mediated `EventSourcing` capsules with coupled rollback, transitive lexical capability-escape Datalog lint rules + `assume-safe` TCB manifests, or direct-style RWSA capability bundles with failure-path recovery benchmarks.

Every adopted candidate carries recorded `typed_caveat` entries (`0` `unexamined_adoption` invariant asserted in `20261208-150000-gp-frame.json`), explicit Goal #1 (composability) and Goal #2 (complexity reduction) checks, and concrete implementation gates:

| Stage & Candidate | Verdict | Target Package Placement | `@lionlang/core` LOC Impact | Goal #1 (Composability) & Goal #2 (Complexity) | Typed Caveats & Mandatory Gates (`needs_gate`) |
|---|---|---|---:|---|---|
| **Stage 1**: `gp-transactional-recover-and-copy-on-snapshot-writer` | `worth adopting` | `specs/mod-func.lion.json` -> `packages/core/src/modules/func.ts` (opt-in stdlib combinators) + `packages/agent/src/` | ~`120`–`180` LOC (0 new special forms) | Composes with `assuming`, `func/catch` (`isCatchable`/`STEERING`), and `ExecutionMeter`; eliminates manual snapshot/restore boilerplate | **Gateable (`opt_in_mode`)**: `gp-c-recover-non-referential-and-nested-checkpoint-cost` — restrict `recover` to opt-in imperative/agent blocks outside Datalog rule bodies (enforcing `orderedSince()` on mutable capability cells so they cannot bypass `refusedSet`), roll back via `Effect.onExit`/`isCatchable` so uncaught catchable failures never leak dirty state, reject any scope containing unreadable `StateWriter` even alongside `State`, and use $O(1)$ copy-on-snapshot `frozen+pending` checkpoints. **Inherent (`always_on`)**: `gp-c-recover-stack-unwinding-not-trampolined` (bounded by Lion's `DEEPEST=100` trampoline). |
| **Stage 1**: `gp-capability-mediated-event-sourcing-capsule` | `worth adopting` | Dedicated sibling module `packages/core/src/logic/event-sourcing.ts` (or `@lionlang/agent/src/event-sourcing.ts`) — NOT inside `842`-LOC `journal.ts` | ~`100`–`160` LOC (or `0` core LOC if in `@lionlang/agent`; reuses `JournalCheckpoint` + `calm-kernel`) | Composes with `JournaledDatabase`, `proof/invariant`, and `recoverKeepLog` coupled rollback; unifies event audit + deterministic state transitions | **Gateable (`opt_in_mode`)**: `gp-c-event-sourcing-transition-determinism-and-schema-evolution` — place capsule in a dedicated sibling module (avoiding bloat in `842`-LOC `journal.ts`) and gate every `Transition` statically with Lion's `calm-kernel` cartesian check (rejecting `MARKOV_EFFECT_OPS` like `time/now` and `math/random` plus `LINEAR_EFFECT_OPS`) alongside versioned event schemas and `proof/invariant` replay checks. **Inherent (`always_on`)**: `gp-c-event-sourcing-replay-cost-without-checkpoints` (mitigable via periodic snapshots). |
| **Stage 1**: `gp-static-capability-escape-and-tcb-safe-lint` | `worth adopting` | `specs/analysis-lint.lion.json` -> `packages/core/src/analysis/lint.ts` + `policy/` TCB manifest check | ~`80`–`120` LOC (Datalog rules in existing `specs/analysis-lint.lion.json`, `0` new engines) | Zero runtime overhead; composes natively with `lion check`, `bun run policy`, and `calm-kernel`; avoids separate typechecker | **Gateable (`opt_in_mode`)**: `gp-c-ast-escape-lint-conservative-false-positives` — author transitive lexical escape rules in `specs/analysis-lint.lion.json` scoped to explicit delimited forms (`func/shift`, `delay` over `set!`/resource handles, pure `Transition` lambdas) with audited waiver annotations and zero runtime overhead. **Inherent (`always_on`)**: `gp-c-ast-lint-weaker-than-higher-order-capture-types` (first-order lexical AST soundness vs. full Coq-proved $\text{CF}_{<:}$). |
| **Stage 2**: `gp-rwsa-direct-style-spec-capability-bundles` | `worth adopting in part` (`builds_on` Stage 1 rollback + static escape lint) | `packages/agent/src/governance.ts` + `packages/metrics/src/benchmarks.ts` | `0` `@lionlang/core` LOC (outer packages only) | Reuses Stage 1 transactional rollback + escape lint; adds `StateReader`/`StateWriter` least-privilege splitting without syntax changes | **Gateable (`opt_in_mode`)**: `gp-c-same-type-capability-disambiguation-overhead` — use keyed capability records and `focus` lenses for multiple capabilities of the same type and benchmark **both** happy and failure/rollback paths in `@lionlang/metrics` with fair iteration loops (avoiding `RwstBench`'s `List.range` allocation confound). **Inherent (`always_on`)**: `gp-c-direct-style-loses-referential-transparency`. |

---

## Already Covered, Deferred & Rejected Options

| Option | Verdict | Reason & Evidence | Lion Built-In Alternative (`alternative_in_lion`) |
|---|---|---|---|
| `gp-scoped-counterfactuals-sandbox-and-effect-lint-baseline` | `Lion does this already` | Live probe `cap-gp-scoped-counterfactual-sandbox-baseline = true`: `evaluateAssuming` (`27` specs), `ExecutionMeter` + `DatabasePermissions`, `isCatchable` + `STEERING`, one-shot `func/shift` (`resumed a second time`), `refusedSet`, `classifyEffectTier` (`8` linear + `8` Markov ops) | Already built in `@lionlang/core` |
| `gp-shared-mutable-capabilities-across-concurrent-fibers` | `defer (breaks composability)` | PureLogic FAQ explicitly states capabilities are *"not designed to be shared across threads"*; `docs/capture-checking.md` confirms `-language:experimental.separationChecking` is unsupported (`disables` race-free concurrent composition, `scope: always_on`) | Use `JournaledDatabase.fork()` copy-on-write branches, isolated `assuming` counterfactuals, and CALM lattice-merged relations (`merge`) for concurrent subagents |
| `gp-full-cfsub-capture-type-inference-in-core` | `defer (high complexity)` | `gp-ext-scala3-cc` confirms capture checking is an experimental type-system research project; `AGENTS.md` notes syntax/diagnostics shift across Scala versions (`duplicates` Lion Datalog AST linting and CALM effect-tier kernel) | Extend Lion's existing Datalog `LINT_RULES` in `specs/analysis-lint.lion.json` with targeted lexical escape and pure-transition rules (`gp-static-capability-escape-and-tcb-safe-lint`) |
| `gp-unscoped-direct-mutation-in-datalog-rules` | `conflicts with what Lion guarantees` | Counterfactual formal probe `proto_injected_rule_mutation_violations = 1` confirms unscoped `set!`/`writer_write` inside Datalog rule bodies violates `results independent of rule order` | Keep `refusedSet` (`orderedSince()`) in `packages/core/src/evaluation/special-forms/set.ts` and `linear_drop_in_rule` in `analysis/lint.ts` so Datalog rules remain purely order-independent |
| `gp-non-json-scala-context-function-dsl-in-core` | `conflicts with what Lion guarantees` | Scala 3 context functions (`?=>`/`?->`) and JVM `boundary`/`break` DSL syntax violate `every program is valid JSON` | Represent scoped capability bundles as plain JSON records and combinator calls inside Lion's existing `29` special forms without adding non-JSON syntax |

---

## Formal Proof Obligations

All **`4` formal proof obligations** (`gp-ob-*`) close mechanically (`open_obligation = 0` for `gp-`), backed by kernel-checked Lion certificates in [`research/probes/gp-formal-proofs.json`](../../probes/gp-formal-proofs.json) (`research/sources/lion-probes-gp-20261208.txt`) and [`research/probes/gp-comprehensiveness-proof.json`](../../probes/gp-comprehensiveness-proof.json):

1. **`gp-ob-repo-completeness-and-jmh-audit` (`proved`)**: Audited all `53` blobs (`9` core Scala files = `896` LOC: `7` safe-mode / `593` LOC + `2` `@caps.assumeSafe` TCB / `303` LOC = `34%` by LOC; `4` tests, `4` examples, `12` docs, `2` benchmark files), cross-checked `benchmarks/results.json` against `docs/why-purelogic.md` (`5.76x`–`39.31x` throughput, `9.07x`–`55.82x` allocation, `6` dead `if (false)` branches, `2` Cats `List.range` allocation confounds, `0` abort-path benchmarks), and exposed `Abort.doRecover` exception asymmetry + `Rollback.scala` `State + StateWriter` omission.
2. **`gp-ob-live-host-surface-audit` (`proved`)**: Audited live Lion HEAD `f0592de3b` (`11` packages, `29` special forms, `755` specs with `351` `set!`, `27` `assuming`, `9` `delay`, `12` spec-generated lint rules, `8` linear + `8` Markov ops, `isCatchable` + `STEERING`, `refusedSet` `(scope.made ?? 0) > since`, `842`-LOC `journal.ts`, `DEEPEST = 100`) and verified all `9` live capability probes.
3. **`gp-ob-formal-bounds-safety-and-bmc` (`proved`)**:
   - **Exact integer `proof/bounds` (`3/3` `proof/valid? = true`)**:
     - Allocation savings per 10k-step RWSA run vs. monadic baselines (certified from raw `benchmarks/results.json` SI kB allocations `B/op / 1000` in `gp-formal-proofs.json`): **`[4023, 25039]` kB**.
     - Copy-on-snapshot `frozen + pending` `Writer.Log` saved element copies across `10`–`20` nested checkpoints on a 1,000-element prefix: **`[9000, 19000]` copies**.
     - Audited pure safe-mode surface percentage (`100 - assume_safe_pct` for audited TCB shares from `5` to `34` percentage points, grounded in PureLogic's actual `303/896 = 34%` LOC TCB): **`[66, 95]%`**.
   - **Non-Tautological Safety, Dual-Checkpoint SMT, Arbitrary-Delta Inductive Invariant & Transitive Datalog Theorems (`7/7` `proof/valid? = true`)**:
     - `rollback_rejects_write_only_state_safety` (`proof/prove`): proves over integer capability multiplicities `nES, nState, nStateWriterOnly, nWriter in [0, 4]` that `lionSafeRollbackSynthesizes` **never** returns `1` when `nStateWriterOnly >= 1` — even when `nState == 1` or `nStateWriterOnly >= 2` (accompanied by both `purelogic_state_plus_statewriter_silent_omission_witness = true` for `(0, 1, 1, 0)` and `purelogic_two_statewriters_notgiven_ambiguity_witness = true` for `(0, 0, 2, 0)`, witnessing that `purelogicRollbackSynthesizes` returns `1` on both while `lionSafeRollbackSynthesizes` returns `0`).
     - `rollback_rejects_ambiguity_safety` (`proof/prove`): proves `lionSafeRollbackSynthesizes` **never** returns `1` when `nES >= 2`, `nState >= 2`, or `nWriter >= 2`.
     - `recover_some_unmatched_preserves_failed_state_smt` (`proof/smt`): models the full 5-step dual-checkpoint transition of `Abort.doRecoverSome` (initial `(s0, l0)` -> failing body deltas `(ds, dl)` -> failed checkpoint `(fail_s, fail_l)` -> pre-guard `restore(keep_log)` -> unmatched `restoreFailed(false)`) and proves UNSAT of any unmatched execution failing to preserve `(s0 + ds, l0 + dl)` across arbitrary integer deltas and both `keep_log in {0, 1}`.
     - `recover_some_matched_guard_state_smt` (`proof/smt`): proves across the same dual-checkpoint model that any matched handler sees rolled-back `s0` under both `keep_log` modes and `l0` (`keep_log = 0`) vs. `l0 + dl` (`keep_log = 1`), yielding `(s0 + hs, l0 + hl)` or `(s0 + hs, l0 + dl + hl)`.
     - `event_sourcing_state_equals_log_invariant` (`proof/invariant`): proves inductively over `6` state variables (`state`, `event_sum`, `saved_state`, `saved_event_sum`, `events_written`, `saved_events_written`) and arbitrary integer event deltas (`s2.state - s1.state == s2.event_sum - s1.event_sum`) across `writeEvent`, `abortedTransition`/`recoverKeepLog`, `checkpoint`, and `recover(keepLog=false)` that `state == event_sum`, `saved_state == saved_event_sum`, `events_written >= saved_events_written >= 0` hold forever.
     - `datalog_escape_clean_safety` (`proof/prove`, with transitive `val_holds` -> `val_reaches_cap` closure) and `datalog_rule_order_clean_safety` (`proof/prove`): prove `0` escaped capabilities and `0` rule-order violations on clean materialized-vector scopes.
   - **Bounded Model Checking & Counterfactual Fault Injection**:
     - `bmc_naive_keep_log_desync_bug` (`proof/bmc`, depth `3`): **catches the naive `recoverKeepLog` state-event desync bug at depth `2`** (`{state: 0, event_sum: 0}` -> `{state: 10, event_sum: 10}` -> `{state: 0, event_sum: 10}` when state rolls back while events are kept), formally justifying PureLogic's coupled `Rollback.eventSourced` semantics.
     - `assuming` counterfactuals catch an injected `lazy_iterator` capturing `writer_log` (`proto_injected_lazy_iterator_escapes = 1`), an injected `delay` thunk transitively holding a closure capturing `state_cell` (`proto_injected_transitive_delay_escapes = 1`), and an injected `set!` inside Datalog rule `r_balance` (`proto_injected_rule_mutation_violations = 1`).
4. **`gp-ob-staged-roadmap-and-guardrails` (`proved`)**: Mechanically confirms `0` `unexamined_adoption` across all `9` weighed candidates and exact verdict derivation for all `9` options.

### Comprehensiveness Proof (`research/probes/gp-comprehensiveness-proof.json`)

Registered in `20261208-150000-gp-frame.json` as `["comprehensiveness_proof", "ghostdogpr-purelogic", 32, 32, "research/probes/gp-comprehensiveness-proof.json"]`: covers `15` repository module/doc/bench groups + `11` architectural pillars + `6` Lion surfaces (`universe_total = 32`, `covered_total = 32`), proves all `9/9` structural coverage, disjointness, mapping, orphan-freedom, zero-gap partition, and omission-sensitivity theorems (`proof/valid? = true`), and confirms via `assuming` retractions that omitting `Rollback.scala` (`injected_mod_omission_caught = 1`) or `pl:capability-mediated-event-sourcing` (`injected_pillar_omission_caught = 1`) is mechanically detected.

---

## Assumptions Tested

| Assumption ID | Hypothesis Tested | Expected | Observed Evidence | Status |
|---|---|---|---|---|
| `gp-a-func-catch-rolls-back-state-and-logs` | Lion's existing `func/catch` already performs transactional rollback of state and writer logs with `recoverKeepLog` and `recoverSome` | `true` | Live host probe & `cap-gp-transactional-recover-writer-log` return `false` (`func/catch` catches `isCatchable` errors but performs no rollback/checkpointing) | **Overturned (`violated`)** |
| `gp-a-purelogic-benchmarks-measure-abort-path` | PureLogic's `RwstBench` JMH suite benchmarks both happy-path execution and `Abort`/`recover` rollback paths | `>= 1` | Live audit of `RwstBench.scala` finds `0` abort-path benchmarks, `6` dead `if (false)` branches, and `2` Cats `List.range` allocation confounds | **Overturned (`violated`)** |
| `gp-a-lion-checks-lexical-capability-escape` | Lion's `analysis/lint.ts` already detects escaped closures and `delay` thunks capturing scoped capabilities plus audited `assume-safe` TCB manifests | `true` | Live audit finds `12` spec-generated lint rules and `0` lexical capability-escape / TCB boundary rules (`cap-gp-static-capability-escape-lint = false`) | **Overturned (`violated`)** |
| `gp-a-six-formal-proofs-verify-with-bmc-catch` | All `7` kernel-checked safety, dual-checkpoint SMT, arbitrary-delta inductive EventSourcing invariant, and transitive Datalog proofs verify (`proof/valid? = true`) while `proof/bmc` catches naive `recoverKeepLog` desync | `7` | `valid_safety_proofs_count = 7`, `purelogic_state_plus_statewriter_silent_omission_witness = true`, `bmc_naive_keep_log_result.depth = 2` | **Confirmed** |
| `gp-a-lion-preserves-rule-order-and-assuming` | Lion already enforces scoped `assuming`, sandboxed `DatabasePermissions`, one-shot `func/shift`, and rule-order mutation protection at HEAD | `true` | `cap-gp-scoped-counterfactual-sandbox-baseline = true` (`evaluateAssuming`, `ExecutionMeter`, `isCatchable` + `STEERING`, `resumed a second time`, `classifyEffectTier`, `refusedSet`) | **Confirmed** |

---

## Epistemic Integrity, Corroboration & Limits

- **Multi-Publisher Corroboration (`6` distinct external publishers + `Lion probes`)**:
  - Transactional state rollback on failure corroborated across **`ghostdogpr`** (`Abort.scala`, `Rollback.scala`, `Writer.scala`) and **`ZIO`** (`ZPure.scala`).
  - Scoped lexical capability-escape prevention corroborated across **`ghostdogpr`** (`docs/capture-checking.md`), **`arXiv / Boruch-Gruszecki et al.`** (`arXiv:2105.11896`, Coq-mechanized $\text{CF}_{<:}$), and **`Kyo (getkyo)`** (scoped resources surviving partial failure).
  - Direct-style scoped RWSA capabilities corroborated across **`ghostdogpr`** (`State.scala`, `docs/why-purelogic.md`) and **`EPFL / Scala Center`** (Scala 3 Context Functions reference), contrasted against **`Typelevel`** (`Cats MTL` monad transformer typeclasses) and **`ZIO`** (`ZPure`).
- **Mechanical Gate Cleanliness**: Every numeric claim in the recorded `gp-sources` and `gp-lion` note files under `research/notes/` appears verbatim in its saved primary source under `research/sources/gp-*.txt` (`0` unquoted, `0` misquoted, `0` unread claims, `0` `inverted_concern_claim`, `0` `probe_contradiction`, `0` `unexamined_adoption`, `0` `open_obligation` for `gp-`).
- **Known Limits of This Study**:
  - JMH throughput/allocation numbers were audited from PureLogic's committed `benchmarks/results.json` rather than re-executed on a local JVM (consistent with Lion's static-only external repository audit rule).
  - Lion's runtime performance delta for opt-in `recover` + `frozen+pending` `Writer.Log` will be measured empirically against V8/Bun when Stage 1 and Stage 2 benchmarks land in `@lionlang/metrics`.

---

## Sources

| Source ID | Publisher | Title / Artifact | Local Primary File |
|---|---|---|---|
| `gp-repo-readme` | `ghostdogpr` | PureLogic README (`ghostdogpr/purelogic`) | `research/sources/gp-repo-readme.txt` |
| `gp-core-abort` | `ghostdogpr` | PureLogic `Abort.scala` (`boundary/break` & `recover`) | `research/sources/gp-core-abort.txt` |
| `gp-core-writer` | `ghostdogpr` | PureLogic `Writer.scala` (`frozen+pending` copy-on-snapshot log) | `research/sources/gp-core-writer.txt` |
| `gp-core-rollback` | `ghostdogpr` | PureLogic `Rollback.scala` (automatic `NotGiven` rollback synthesis) | `research/sources/gp-core-rollback.txt` |
| `gp-core-eventsourcing` | `ghostdogpr` | PureLogic `EventSourcing.scala` (capability-mediated transitions) | `research/sources/gp-core-eventsourcing.txt` |
| `gp-core-state` | `ghostdogpr` | PureLogic `State.scala` (`StateReader`/`StateWriter`/`State` & `focus`) | `research/sources/gp-core-state.txt` |
| `gp-core-logic` | `ghostdogpr` | PureLogic `Logic.scala` (`run`, `runEventSourcing`, `simulate`) | `research/sources/gp-core-logic.txt` |
| `gp-doc-why` | `ghostdogpr` | Why PureLogic? (Direct style vs monads, tradeoffs, benchmarks) | `research/sources/gp-doc-why.txt` |
| `gp-doc-capabilities` | `ghostdogpr` | PureLogic Capabilities Documentation | `research/sources/gp-doc-capabilities.txt` |
| `gp-doc-capture` | `ghostdogpr` | PureLogic Capture Checking, Safe Mode, and Separation Checking | `research/sources/gp-doc-capture.txt` |
| `gp-doc-eventsourcing` | `ghostdogpr` | PureLogic Event Sourcing Guide | `research/sources/gp-doc-eventsourcing.txt` |
| `gp-doc-faq` | `ghostdogpr` | PureLogic FAQ (thread-safety, `boundary/break`, `State` purity) | `research/sources/gp-doc-faq.txt` |
| `gp-agents-md` | `ghostdogpr` | PureLogic `AGENTS.md` (Capture checker instability & design rules) | `research/sources/gp-agents-md.txt` |
| `gp-ext-scala3-ctx` | `EPFL / Scala Center` | Scala 3 Reference: Context Functions | `research/sources/gp-ext-scala3-ctx.txt` |
| `gp-ext-scala3-cc` | `EPFL / Scala Center` | Scala 3 Reference: Experimental Capture Checking | `research/sources/gp-ext-scala3-cc.txt` |
| `gp-ext-arxiv-cc` | `arXiv / Boruch-Gruszecki et al.` | *Tracking Captured Variables in Types* (`arXiv:2105.11896`) | `research/sources/gp-ext-arxiv-cc.txt` |
| `gp-ext-kyo-readme` | `Kyo (getkyo)` | Kyo README (Algebraic effects with modular handlers `A < S`) | `research/sources/gp-ext-kyo-readme.txt` |
| `gp-ext-cats-mtl` | `Typelevel` | Typelevel Cats MTL README (`ReaderWriterStateT` & typeclasses) | `research/sources/gp-ext-cats-mtl.txt` |
| `gp-ext-zpure` | `ZIO` | ZIO Prelude `ZPure.scala` (Pure RWSE computation with state rollback) | `research/sources/gp-ext-zpure.txt` |
| `lion-host-gp-20261208` | `Lion probes` | Live Lion host audit & PureLogic repo/JMH verification (`HEAD f0592de3b`) | `research/sources/lion-host-gp-20261208.txt` |
| `lion-probes-gp-20261208` | `Lion probes` | Kernel-checked formal proofs, bounds, dual-checkpoint SMT, invariant & BMC (`gp-formal-proofs.json`) | `research/sources/lion-probes-gp-20261208.txt` |

Additional verbatim repository source snapshots archived under `research/sources/` for 100% repo completeness: `gp-repo-tree.txt`, `gp-build-sbt.txt`, `gp-core-reader.txt`, `gp-core-package.txt`, `gp-core-syntax.txt`, `gp-bench-rwst.txt`, `gp-bench-results.txt`, `gp-test-recover.txt`, `gp-test-safemode.txt`, `gp-test-safeprograms.txt`, `gp-ex-account.txt`, `gp-ex-battle.txt`, `gp-ex-expense.txt`, `gp-ex-order.txt`.
