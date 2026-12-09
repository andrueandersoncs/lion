# RFD0009 - Contracts, symbolic checking, and automatic proofs

- Feature Name: `contracts_and_proofs`
- Status: Draft
- Author: Leo Ostera
- Start Date: 2026-12-02

## Summary

Extend spock along two connected steps beyond finite explicit-state checking, without
building a proof assistant:

1. **Refinement conditions on types and contracts on functions:** `where` predicates on
   types and struct fields, plus `requires` and `ensures` on pure functions. The existing
   explicit-state engine checks them on every reachable state and call, catching mistakes
   at the place they happen.
2. **Automatic SMT-backed verification (`spock check --symbolic` and `spock prove`):**
   translate `spock_ir` to typed SMT-LIB2 and check it with Z3 (or cvc5).
   - `spock check --symbolic --depth k` checks bounded runs over huge or unbounded data
     (Apalache's niche).
   - `spock prove` proves inductive invariants, function contracts, and safety refinement
     for **every size** — arbitrary unbound atom types and open integer constants (TLAPS's
     common case) — with zero proof scripts. When an obligation fails, spock prints a
     concrete two-state counterexample to induction (CTI) in spock syntax.
3. **Lean 4 export (`spock export --lean`):** anything that needs a hand-written proof
   (strong mathematical induction, cardinality/pigeonhole arguments, complex liveness) is
   exported as a Lean 4 file rather than rebuilding a tactic language inside spock.

Implementation status: step 2 is implemented: `spock prove`, `spock check --symbolic`,
abstract types and constants in proof models, `inductive = [..]`, CTIs, vacuity checks and
CTI triage. Steps 1 and 3 remain proposals: there is no `where`, `requires`, `ensures`,
contract outcome or `spock export --lean`, and the sections below that describe them are
not a description of the checker. Suite selection, `expect` grading, exit codes and proof
progress follow [RFD0021](RFD0021-unified-suites-and-proof-progress.md), and `Nat` follows
[RFD0018](RFD0018-natural-numbers.md); both are on main and unreleased.

## Motivation

Finite explicit-state checking finds most protocol bugs in milliseconds, and spock checks
millions of states in seconds. Three gaps remain compared with the full TLA+ ecosystem:

1. **Wrong helpers and bad data hide until an invariant happens to notice.** A helper that
   computes a wrong quorum or looks up a missing key often silently checks a slightly
   different protocol. Today only integer ranges (`0..=N`) are checked on types; richer
   type conditions and function contracts have no syntax or runtime check.
2. **Bugs that only appear past the model's bounds.** A quorum formula `(n + 1) / 2` passes
   every odd-sized model (`N = 3`, `N = 5`) and breaks at `N = 4`. A race may need 3
   clients when the model checked 2, or an unbounded ballot/epoch counter. Checking a
   finite instance cannot prove safety for all `N`.
3. **TLA+'s answer is split across three incompatible tools.** In TLA+, users check finite
   models in TLC, bolt Snowcat `@type:` annotations on to check symbolically in Apalache,
   and then write hundreds of lines of manual hierarchical proofs in TLAPS — much of which
   only compensates for TLA+ being untyped.

Spock already has a static type system. When we encoded three real TLAPS proofs from
`tlaplus/Examples` directly as typed SMT-LIB2 and ran Z3 5.4.1 on an Apple M4 Pro:

| Protocol (unbounded) | Manual TLAPS proof | Z3 5.4.1 (no proof script) |
|---|---|---|
| `TwoPhase` (any `RM`) | 154 lines (`TwoPhase_proof.tla`) | **17.0 ms** (all 3 VCs `unsat`) |
| `SimpleAllocator` (any `Clients`, `Res`) | 122 lines, 5 levels | **10.1 ms** (`unsat`) |
| `EWD840` (any `N >= 1`) | 78 lines safety | **265.3 ms** (all 3 VCs `unsat`) |

In all three cases, spock's types eliminate `THEOREM TypeCorrect`, action splitting
eliminates the manual `<2>1..k` case split, and typed arrays eliminate untyped set-theory
rewrites. The user writes only the inductive invariant.

## Goals

- **Ladder, not a wall:** checking small models stays instant; contracts are opt-in;
  `spock prove` asks only for invariants and contracts, never proof scripts.
- **No false claims:** if the solver returns `unknown` or times out, report `unknown` and
  name the cause plainly. Never silently drop an obligation.
- **Actionable failures:** every failed proof obligation decodes the solver's model back
  into spock syntax (pre-state, action with arguments, post-state, and the failing
  conjunct), fast enough for both humans and coding agents to iterate in a sub-second loop.
- **One source of truth:** `spock_smt` reads the same `spock_ir::Program` as
  `spock_engine`. Bounded symbolic checking is cross-checked against all 179 models in
  `specs/pairs.json`.
- **Zero overhead when unused:** specs without `where` or `requires`/`ensures` compile to
  identical machine code in `spock_engine`.
- **Pure-Rust build:** talk to `z3` (or `cvc5`) over SMT-LIB2 stdin/stdout so
  `cargo install spock-cli` stays fast and needs no C++ toolchain.

## Non-goals

- **No proof language or tactic engine inside spock.** Hand-written proofs belong in Lean 4
  via `spock export --lean`.
- **No dependent type theory or trusted proof kernel in spock.**
- **No unbounded liveness proofs in the first slices.** Ranking functions for `eventually`
  and `leads_to` come after safety, contracts, and refinement proofs work reliably.
- **No mandatory solver trigger annotations** (`#[trigger]`) for ordinary specs.

## Guide-level explanation

### 1. Type refinements and function contracts

Attach a predicate to a type or field with `where`, and preconditions/postconditions to
pure functions with `requires` and `ensures`:

```rust
const N: Int;

type Node = 0..N;
type NonEmpty = Set<Node> where self.len() > 0;

fn quorum_size(n: Int) -> Int
    requires n >= 1
    ensures result * 2 > n
{
    n / 2 + 1
}

struct State {
    balance: Int where balance >= 0,
    ...
}
```

Note the distinction between `require` and `requires`:

- `require cond;` inside an `action` is a **step guard**. When it is false, that step is
  simply not enabled.
- `requires cond` on a `fn` is a **contract**. Calling the function with arguments where
  `cond` is false is a **bug** — `spock check` stops with a violation (actual exit 12)
  showing the trace, call, and arguments, and `spock prove` proves it never happens for
  any reachable state.

During `spock check`, type `where` predicates run alongside range checks on every constant,
initial state, and successor state, and `requires`/`ensures` run at function entry and
exit. No solver is needed for this step.

### 2. Proving safety for every size (`spock prove`)

In `specs/two_phase.spock`, a finite model binds `type RM = {r1, r2, r3};`. To prove
`State::consistent` for **any** number of resource managers, leave `type RM;` unbound and
supply an inductive invariant (a single function, or a list of conjunct functions):

```rust
model all_rms {
    init = State::init;
    next = State::next;
    invariants = [State::consistent];
    inductive = [
        State::inv_decision_mutex,
        State::inv_tm_msgs,
        State::inv_prepared_sent,
        State::inv_committed_all_prepared,
        State::inv_aborted_reason,
    ];
}
```

Running `spock prove two_phase.spock --model all_rms`:

```text
all_rms: proved, 38 obligations in 0.04 s (z3)
  init => inductive (5/5)
  inductive /\ next => inductive' (32/32 across 7 actions)
  inductive => invariants (1/1)
```

If an inductive invariant is too weak, say `State::inv_aborted_reason` is missing, spock
reports the exact action and conjunct that failed with a concrete two-state counterexample
to induction (CTI):

```text
error: State::rm_choose_to_abort(r0) does not preserve State::inv_decision_mutex
counterexample to induction (pre-state satisfies inductive, may be unreachable):
  pre   rm_state = {r0 -> Working, r1 -> Committed}
        tm_state = Done { committed: true }
        tm_prepared = {r0, r1}
        msgs = {Commit}
  step  State::rm_choose_to_abort(r0)
  post  rm_state = {r0 -> Aborted, r1 -> Committed}
        ...
all_rms: failed, 1 of 33 obligations failed in 0.03 s (z3)
```

A human or coding agent reads that CTI, sees why the pre-state is impossible (`Commit` is
in `msgs` while `r0` is still `Working` without having sent `Prepared`), adds the missing
conjunct to `inductive`, and reruns `spock prove`.

If a spec also defines a small finite model (e.g. `three_rms`), `spock check` kills bad
candidate invariants in milliseconds with a reachable counterexample before `spock prove`
ever asks the solver.

### 3. Bounded symbolic checking (`spock check --symbolic`)

For specs with huge or unbounded data (e.g., unbounded integers, large sets, or open
constants) where explicit-state search explodes:

```text
$ spock check quorum.spock --model any_n --symbolic --depth 10
```

spock unrolls `Init(s0) /\ Next(s0, s1) /\ ... /\ Next(s_{k-1}, s_k)` in Z3 and checks
every invariant, contract, and step property up to depth `k`, printing a concrete shortest
counterexample trace if any violation exists within `k` steps.

### 4. Exporting hard proofs to Lean 4 (`spock export --lean`)

When an obligation needs strong mathematical induction (such as Paxos's `SafeAtMonotone`
over ballot numbers) or cardinality reasoning that Z3 reports as `unknown`:

```text
$ spock export voting.spock --model all_acceptors --lean > Voting.lean
```

This writes a self-contained Lean 4 file with the spec's types, `init`, `next`,
`assumptions`, `inductive`, and `theorem` stubs (`sorry`) for the remaining proof
obligations.

## Reference-level explanation

### Language and IR changes (coordinated with front-end session)

Identifier compatibility across all 125 existing `specs/*.spock`: `where`, `requires`, and
`ensures` have zero hits (`requires` and `ensures` are also contextual between `-> Ret` and
`{`); `result` appears as a field in `specs/binary_search.spock` so it stays a scoped
local inside `ensures` rather than a keyword; `inductive` appears as a model name in
`specs/consensus.spock` so it stays a model setting name rather than a keyword.

1. **Type refinements (`where`):**
   - Mirroring `Type::Range`, add `Type::Refined { base: Ty, check: FnId }` (where `check`
     is `fn(self: base) -> Bool`) to `spock_ir::Type`. This unifies `type Pos = Int where
     self > 0;`, `Map<K, Pos>`, `Option<Pos>`, `Seq<Pos>`, and field-level `balance: Int
     where balance >= 0` into one mechanism, unwrapping to `base` for operators just like
     `Type::Range` unwraps to `Int`. Cross-field struct refinements (`struct Range { lo:
     Int, hi: Int } where self.lo <= self.hi`) can attach `Option<FnId>` on
     `TypeDefKind::Struct`.
   - Checked in `spock_engine::types::TypeChecks` right after range checks, on constants,
     initial states, and changed fields of successor states.
   - In `spock_smt`, conjoined into the type-validity predicate `TypeOK_T(x)`.
2. **Function contracts (`requires`, `ensures`):**
   - Lowered in `spock_types` to `requires: Vec<Expr>`, `ensures: Vec<Expr>`, and
     `ensures_result: Option<LocalId>` (binding `result: Ret` in `Function.locals`) on
     `spock_ir::Function`, keeping `Program::validate` exact.
   - Checked in `spock_engine`: compiled as checks at function entry and exit; a failure
     returns `Outcome::ContractViolated` (exit 12) naming the function, clause span, and
     argument/return values (`expect = contract[(fn)];` in a model's `expect`, graded by the
     suite commands of RFD0021).
   - In `spock_smt`: for every function `f(x)` with contracts, emit a contract obligation
     `assumptions /\ TypeOK(x) /\ requires(x) => ensures(x, body(x))`, and at every call
     site emit `call_guard => requires(arg)`.
3. **Unbounded models and `inductive`:**
   - Today `spock_types` requires every `type T;` and `const C: Ty;` to be bound in a
     `model`. For proof/symbolic models, allow leaving `type T;` or `const C: Ty;` unbound
     (represented in `spock_ir` as `TypeDefKind::Abstract` and `Const::Abstract(Ty)`).
   - `spock_engine` (explicit-state checker) refuses abstract types/constants with a sharp
     two-way error: `"bind const N = ..; for spock check, or run spock prove / spock check
     --symbolic"`.
   - Add `#[serde(default, skip_serializing_if = "Vec::is_empty")] pub inductive: Vec<FnId>`
     to `spock_ir::Model` (each `fn(self: State) -> Bool`). When empty, `spock prove`
     treats `model.invariants` as the inductive invariant directly.

### The SMT crate (`crates/spock_smt`)

New workspace crate owned by the engine session. Links `spock_ir` (no C++ FFI); talks to an
external SMT-LIB2 solver (`z3 -in`, or `cvc5 --lang smt2 --incremental`) over pipes.

#### Type encoding

| spock type | SMT-LIB2 sort | Side condition (`TypeOK`) |
|---|---|---|
| `Bool` | `Bool` | `true` |
| `Int` | `Int` | `true` |
| `Nat` (RFD0018) | `Int` | `(<= 0 x)`, no upper bound |
| `lo..=hi` | `Int` | `(and (<= lo x) (<= x hi))` |
| `type T;` (unbound) | `(declare-sort T 0)` | `true` (nonempty by SMT-LIB) |
| `type T = {a, b};` | `(declare-datatypes ((T 0)) (((a) (b))))` | `true` |
| Variants / structs | `(declare-datatypes ...)` | recursive `TypeOK` on fields |
| `Set<T>` | `(Array T Bool)` | `(forall ((x T)) (=> (select s x) (TypeOK_T x)))` |
| `Map<K, V>` (total) | `(Array K V)` | `forall k: TypeOK_K(k) => TypeOK_V(m[k])` |
| `Map<K, V>` (partial) | `(Array K (Option V))` | domain membership + `TypeOK_V` |
| `Seq<T>` | `(Seq T)` (or `(len: Int, data: Array Int T)`) | `0 <= i < len => TypeOK_T(data[i])` |
| `T where P` | same as `T` | `(and (TypeOK_T x) (P x))` |

Detecting total maps statically (initialized via `{ k -> v for k: K }`, updated only with
`.update(k, v)`, never `.remove(k)`) lets `rm_state: Map<RM, RMState>` encode directly as
`(Array RM RMState)` with zero `Option` wrapping — the exact encoding that gave 17 ms on
`TwoPhase` and 265 ms on `EWD840`.

#### Action encoding and VC splitting

Each `Action` in `spock_ir` compiles by symbolic execution into a list of **branch
transitions**, one per leaf of `any { a, b }` (matching `spock_engine`'s step-naming sites):

- `let x = e;` -> `let`-binding / fresh SSA constant
- `require c;` -> path condition conjunct
- `let x = one_of(D);` / `any x in D { ... }` -> fresh Skolem constant `x` + `x in D`
- `Self { ..self, f: v }` -> post-state field equalities
- `m.update(k, v)` -> `(store m k v)`

For `spock prove`, the obligations are:

1. **Assumptions satisfiable (sanity check, optional `--check-vacuity`):**
   `assumptions` is `sat` (catches contradictory axioms that would make everything vacuously
   true!).
2. **Initiation:** for each branch `I` of `init` and each conjunct `C` of `TypeOK /\ Ind`
   (and `initial` parts of `properties` / `refines`):
   `assumptions /\ I(s) => C(s)`.
3. **Consecution:** for each branch `A` of `next` and each conjunct `C` of `TypeOK /\ Ind`:
   `assumptions /\ TypeOK(s) /\ Ind(s) /\ A(s, s') => C(s')`.
   (Because `A(s, s')` is an existential over action parameters, skolemizing them at the
   top level keeps all parameters quantifier-free.)
4. **Safety & Refinement:**
   - For each `Inv` in `invariants` (and `always(state)` in `properties`/`refines`):
     `assumptions /\ TypeOK(s) /\ Ind(s) => Inv(s)`.
   - For each `P` in `step_properties` (and `always(step)` in `properties`/`refines`) and
     each branch `A` of `next`:
     `assumptions /\ TypeOK(s) /\ Ind(s) /\ A(s, s') /\ (s != s') => P(s, s')`.
5. **Function contracts:**
   - For each `fn f(x)` with `ensures`:
     `assumptions /\ TypeOK(x) /\ requires(x) => ensures(x, body(x))`.
   - For each call `f(e)` reachable under `Init`, `Next`, or `Ind`:
     `assumptions /\ context => requires(e)`.

Each obligation is an independent small SMT query, executed in parallel via `rayon` with a
per-VC timeout (default 10 s, configurable via `--timeout`).

#### Decoding counterexamples

When a VC returns `sat`, `spock_smt` runs `(get-model)` (using `(set-option :model.compact true)`
and evaluating the concrete expressions for pre-state fields, action arguments, and
post-state fields):

- Uninterpreted sort elements (`RM!val!0`, `RM!val!1`) render cleanly as `r0`, `r1` (using
  the sort name's lowercase prefix).
- Sets and maps evaluate over the finite universe of elements appearing in the solver
  model, rendering as ordinary spock `{...}` and `{k -> v}` literals.
- The decoded `State` values reuse `spock_report` so CTIs print in the exact same style as
  `spock check` counterexamples.

#### Integer semantics (`Int`)

Following TLA+ (where TLC uses 32-bit integers while TLAPS and Apalache reason over
mathematical integers), `spock prove` and `spock check --symbolic` interpret `Int` in states,
actions, and predicates as unbounded mathematical integers (SMT-LIB2 `Int`). Unbounded
counters, watermarks, and logical clocks (`clock' = clock + 1`) therefore do not fail
induction with spurious `i64::MAX` overflow counterexamples, while explicit-state
`spock check` still enforces 64-bit signed overflow per RFD0001. Concrete `const`
definitions still check 64-bit overflow, and division/remainder by zero remain
well-definedness checks everywhere. `Nat` is likewise unbounded here, with a nonnegative type
predicate; each `Int`-to-`Nat` conversion is a `negative Nat` well-definedness obligation,
not a hypothesis added to `next` ([RFD0018](RFD0018-natural-numbers.md)).

#### Decidability and `unknown` diagnostics

Following Ivy [S4, S5], `spock_smt` checks whether each VC lies in the decidable
stratified / EPR fragment (no quantifier alternation cycles across uninterpreted sorts, no
nonlinear integer arithmetic, no `.len()` on unbounded sets, no recursive functions).

- When a VC returns `unknown` or hits `--timeout`, spock reports `unknown` (never `proved`
  and never `failed`) along with the specific construct(s) that left the decidable fragment
  (e.g. `Set::len on unbounded Set<Node>`, `nonlinear multiplication`, `recursive fn foo`)
  and suggests bounding the domain, adding an assumption, or exporting to Lean 4.

#### Exit codes for `spock prove`

On main, [RFD0021](RFD0021-unified-suites-and-proof-progress.md) supersedes the default
CLI policy with shared expectation-graded suites: 0/matched, 1/unexpected semantic answer,
15/incomplete and 150/error. Multiple models/files use one worker budget. Full output
shows live, model-scoped phases and actual obligation counts on stderr; quiet and JSON
suppress progress. A CTI is not a reachable bug without independent reachability evidence.

The table below is the actual-outcome interface, retained by `--ignore-expect` for debuggers
and oracles; it is not permission to call unknown/unchecked or empty proof scope complete.

| Code | Meaning |
|---|---|
| 0 | All obligations proved (`unsat`) |
| 10 | Model assumptions are false or contradictory (vacuous proof) |
| 12 | An invariant, inductive step, or contract failed (`sat` with concrete CTI) |
| 13 | A step property or refinement safety obligation failed (`sat` with concrete CTI) |
| 15 | One or more obligations returned `unknown` or timed out (none failed) |
| 150 | Error (spec error, solver missing, unsupported construct) |

### Ownership

- **Front-end session:** syntax, parser, type-checker, and lowering for `where`,
  `requires`/`ensures`, `inductive = [...]`, abstract `type`/`const` in proof models,
  `spock_report` formatting, and CLI subcommands (`spock prove`, `--symbolic`,
  `spock export --lean`).
- **Engine session:** `spock_engine` dynamic checks for `where` and `requires`/`ensures`,
  `crates/spock_smt` (SMT-LIB2 translator, parallel solver driver, CTI decoder, bounded
  symbolic checker), Lean 4 emitter, and corpus validation against `tlaplus/Examples`.
- **`spock_ir` contract:** announced and agreed before each slice.

### Testing and validation

1. **Dynamic contracts (Slice 1):**
   - Unit tests in `spock_engine` (1 & 4 workers) for `where` on types/fields/collections
     and `requires`/`ensures` on helpers, recursive calls, and actions.
   - Verify 0% performance regression on `bench/` for specs without contracts, and 179/179
     oracle parity unchanged.
2. **Bounded symbolic checking (Slice 2 — built-in 179-model oracle):**
   - Run `spock check --symbolic` against all 179 models in `specs/pairs.json`:
     - Every safety violation with shortest counterexample depth `d` must be `unsat` at
       `d - 1` and `sat` at `d`, and the decoded counterexample trace must pass
       `spock trace` (reproducing the exact invariant/property violation!).
     - Every passing model checked up to its diameter must be `unsat`.
   - That cross-checks `spock_smt`'s entire translator against `spock_engine` and TLC!
3. **Unbounded proofs (Slice 3 — TLAPS corpus validation):**
   - Port the inductive invariants from `tlaplus/Examples`'s TLAPS proofs into existing
     `specs/*.spock` models and verify `spock prove` discharges them for arbitrary sizes:
     - `TCommit` (`TCommit_proof.tla`)
     - `TwoPhase` (`TwoPhase_proof.tla`)
     - `SimpleAllocator` (`SimpleAllocator_proof.tla`)
     - `EWD840` (`EWD840_proof.tla`, safety + refinement of `SyncTerminationDetection`)
     - `KeyValueStore` (`KeyValueStore_proof.tla`)
     - `DiningPhilosophers`, `ReadersWriters`, `Peterson`, `LamportMutex`
   - **Mutation test on every proof:** drop each conjunct of `inductive` or introduce a
     protocol bug, and verify `spock prove` catches it with a concrete CTI that passes
     syntax/type checks.
   - **Vacuity check:** verify `assumptions` is satisfiable on every proved model.
4. **Lean 4 export (Slice 4):**
   - Export `TwoPhase`, `EWD840`, and `Voting` (Paxos) to Lean 4 and verify the generated
     files type-check cleanly with `lean`.

### Rollout

1. **Slice 1 (Step 2 — Dynamic refinements & contracts):**
   `where` on types/fields and `requires`/`ensures` on functions, checked dynamically by
   `spock_engine`. Zero external solver dependency.
2. **Slice 2 (SMT core + Bounded symbolic checking):**
   `crates/spock_smt` with Z3 SMT-LIB2 backend; `spock check --symbolic --depth k`
   validated against all 179 models in `specs/`; fixed-model `spock prove`.
3. **Slice 3 (Unbounded proofs — TLAPS territory):**
   Abstract `type`/`const` models, `inductive = [...]`, parallel `(action, conjunct)` VCs,
   decoded CTIs, vacuity checking, and refinement proofs. Validated against the TLAPS
   corpus above.
4. **Slice 4 (Lean 4 export):**
   `spock export --lean` for theorems beyond automatic SMT (Paxos `SafeAtMonotone`,
   cardinality/pigeonhole lemmas, liveness).
5. **Slice 5 (Future):**
   Automated inductive invariant inference (IC3PO / Endive / agent CTI loop) and ranking
   functions for unbounded liveness proofs.

## Drawbacks

- **External solver dependency for `prove` and `--symbolic`.** Users need `z3` (or `cvc5`)
  installed on `PATH`. Ordinary `spock check`, `spock test`, and `spock trace` of concrete
  models remain self-contained with zero external dependencies; a suite command that routes
  an eligible abstract model to proof may need the solver too.
- **SMT unpredictability outside EPR.** Unbounded cardinality (`.len()`), nonlinear
  arithmetic, and quantifier cycles can yield `unknown` or slow down. Clear diagnostics and
  per-VC splitting/timeouts mitigate this, but cannot eliminate undecidability.
- **Two evaluation engines to keep in sync.** Every new `spock_ir` expression or operator
  must be lowered to both `spock_engine` and `spock_smt`. The 179-model symbolic oracle
  prevents drift.

## Rationale and alternatives

- **Link `z3` via C++ FFI (`z3` crate) vs SMT-LIB2 child process:**
  Linking Z3 adds a multi-minute C++ build and breaks simple `cargo install spock-cli`.
  SMT-LIB2 over pipes is pure Rust, works identically with both `z3` and `cvc5`, makes
  every query inspectable (`--dump-smt` for debugging), and adds <5 ms per process (even
  less with a small worker pool of persistent `z3 -in` processes using `push`/`pop`).
- **Build a hierarchical proof language like TLAPS (rejected):**
  Rebuilds a proof assistant poorly. Automatic SMT handles the 80% case (and 100% of
  boilerplate); Lean 4 with Mathlib is vastly better for the hard 20%.
- **Check contracts only statically, not dynamically (rejected):**
  Checking `where` and `requires`/`ensures` dynamically in `spock_engine` gives immediate
  value with zero solver setup and catches bugs on finite models in milliseconds.
- **Require `inductive` to be a single monolithic function (rejected):**
  Allowing `inductive = [c1, c2, ...]` (and also splitting top-level `&&` inside a single
  function) lets spock prove conjuncts in parallel and report *which* conjunct broke.

## Unresolved questions

### Before acceptance (for Leo and the front-end session)

1. **Binder syntax for `where`:**
   - (a) `self` inside type refinements (`type Pos = Int where self > 0;`) and the field
     name on struct fields (`balance: Int where balance >= 0`);
   - (b) closure syntax everywhere (`type Pos = Int where |x| x > 0;`).
   Recommendation: (a), matching `self` in `impl` methods and keeping field constraints
   concise.
2. **Contract violation outcome in `spock check`:**
   - (a) report as `Outcome::InvariantViolated` (exit 12), naming the function and
     `requires`/`ensures`;
   - (b) add a dedicated `Outcome::ContractViolated` (still exit 12) so reports can print
     the call's arguments alongside the state trace.
   Recommendation: (b) — knowing *which arguments* violated `requires` is half the debug.
3. **`inductive` placement:**
   - (a) a model setting `inductive = [State::inv1, State::inv2];` alongside `invariants`;
   - (b) an annotation on invariant functions themselves.
   Recommendation: (a) — the same spec can have different models with different inductive
   invariants, and `..base` model inheritance works automatically.
4. **Pre-flight finite check before `spock prove`:**
   Should `spock prove` on a concrete model run `spock_engine` first to reject non-invariants
   fast, or go straight to SMT unless `--preflight` is passed? Recommendation: on concrete
   models, go straight to SMT (each VC is milliseconds and `spock check` is already one
   command away), and document the `spock check` -> `spock prove` workflow in `SKILL.md`.

### Out of scope

- Unbounded liveness proofs (ranking functions / `NaturalsInduction`).
- Automatic inductive-invariant synthesis (deferred to Slice 5, after CTIs are solid).

## References

- Research note and empirical Z3 benchmarks: `ai-research/personal/spock/proofs-and-contracts/`.
- TLAPS: Cousineau et al., *TLA+ Proofs*, FM 2012; proofs in `tlaplus/Examples`.
- Apalache: Konnov et al., *TLA+ Model Checking Made Symbolic*, OOPSLA 2019;
  Konnov, Kuppe, Merz, *Specification and Verification with the TLA+ Trifecta*,
  arXiv:2211.07216.
- Ivy: Padon et al., *Ivy: Safety Verification by Interactive Generalization*, PLDI 2016;
  McMillan & Padon, *Ivy: A Multi-modal Verification Tool for Distributed Algorithms*,
  CAV 2020.
- Verus: Lattuada et al., *Verus: Verifying Rust Programs using Linear Ghost Types*,
  OOPSLA 2023.
- IronFleet: Hawblitzel et al., *IronFleet: Proving Practical Distributed Systems Correct*,
  SOSP 2015.
- IC3PO & Endive: Goel & Sakallah, FMCAD 2021; Schultz, Dardik, Tripakis, FMCAD 2022.
