---
name: spock
description: Write, check, prove and debug `.spock` specs with spock, a modern, statically typed, natively compiled model checking and proof language, and check a system's runs against its spec. Use when designing, reviewing or debugging a concurrent, distributed or stateful algorithm or protocol; when a task mentions spock, TLA+, TLC, PlusCal, TLAPS, model checking, proofs, invariants, deadlocks, liveness or fairness; or when code should be checked against a spec.
---

# spock 🖖

spock is a modern, statically typed, natively compiled model checking and proof language.
A spec says what state a system has and which steps it may take. `spock check` tries every
behavior of a model of the spec, and reports the shortest one that breaks an invariant or a
property. `spock prove` proves invariants by induction across unbounded types and constants.
`spock` (or `spock test`) runs a directory of models in parallel against each model's
`expect` (including bug models and unbounded proofs). `spock trace` checks a log of a real
run against the spec and its invariants. A separate parity oracle compares actual answers
with TLC on the translated corpus; historical runs do not validate a newer build by themselves.

## Install

```console
$ cargo install --locked spock-cli
```

That command installs the published release. The main-only sections and `Nat` example
below need a CLI built from the matching checkout; do not mix them with a 0.13.0 binary.

Or from npm / Bun (prebuilt binaries for macOS, Linux and Windows): `bun add -D spock-cli`
and then `bun run spock`.

The command is `spock`. Bare `spock` runs `spock test` recursively under `./spec`.
On main, `spock check`, `spock prove` and `spock test` share recursive file/directory
selection, exact `--model`, substring `--filter`, one total `--workers` budget and grading
against `expect`. Full output includes expected failing traces; `--quiet` prints dots/E,
then unexpected details and a summary. Check/prove `--json` emits actual reports as JSON
lines with `expected`, `expectation_matched` and `passed`; test keeps its version-1 aggregate.
Use `--ignore-expect` for raw actual-outcome exits in debugging and oracle comparisons.
Unknown, unchecked, empty proof scope and errors do not pass expectation grading.
Proof progress reports phases, elapsed time and real obligation counts on stderr, never
states explored; quiet/JSON suppress it. An induction CTI may be unreachable, not a bug.
These suite changes, `Nat`, `exists` and rooted imports are not in published 0.13.0.
`spock skill` prints this file. `spock check --help`, `spock prove --help`,
`spock test --help`, `spock trace --help`, `spock generate --help` and `spock fmt --help`
list every option. [Moving from 0.13.0 to main](../../docs/migration.md) explains the syntax,
import and exit-code migration.

## Work in this order

1. **Write the state and the steps.** The state is a struct. Each step is an action that
   returns the next state.
2. **Say what must hold.** An invariant is a function from a state to `Bool`. Add a temporal
   property only for "eventually", with the fairness it needs.
3. **Check a small model:** two or three processes, and the smallest constants that can show
   a problem. Small models find most bugs, in a fraction of a second.
4. **Read the behavior.** A violation prints the shortest behavior that reaches it. Decide
   whether the design or the spec is wrong, fix it, and check again.
5. **Make sure the check can fail.** Break the design on purpose, for example by removing a
   `require`, and see spock report it. An invariant that can't fail checks nothing.
6. **Grow the model** while checks stay fast. Add `symmetry` for interchangeable processes.
7. **Check the code.** Log the real system's steps and run `spock trace` on the log, or check
   them in a Rust test with the `spock_trace` crate.

## An example

Workers take jobs from a pool and finish them. Save this as `jobs.spock`:

```rust
// Workers take jobs from a pool and finish them.

type Worker;

const JOBS: Nat;
type Job = 0..JOBS;

type Status = | Idle | Busy(Job)

struct State {
    todo: Set<Job>,
    status: Map<Worker, Status>,
    done: Set<Job>,
}

impl State {
    action init() -> State {
        State {
            todo: 0..JOBS,
            status: { w -> Idle for w: Worker },
            done: {},
        }
    }

    action take(self, w: Worker) -> State {
        require self.status[w] == Idle;
        let j = one_of(self.todo);
        Self { ..self, todo: self.todo - {j}, status: self.status.update(w, Busy(j)) }
    }

    action finish(self, w: Worker) -> State {
        require let Busy(j) = self.status[w];
        Self { ..self, status: self.status.update(w, Idle), done: self.done | {j} }
    }

    action next(self) -> State {
        any w: Worker { self.take(w), self.finish(w) }
    }

    // Every job is to do, being done, or done.
    fn no_job_lost(self) -> Bool {
        all j: Job {
            j in self.todo || j in self.done || exists w: Worker { self.status[w] == Busy(j) }
        }
    }

    // Jobs done stay done.
    fn done_stays_done(self, next: State) -> Bool {
        self.done <= next.done
    }

    fn all_done() -> Temporal {
        eventually(|s: State| s.done.len() == JOBS)
    }
}

model three_workers {
    type Worker = {w1, w2, w3};
    const JOBS = 4;
    init = State::init;
    next = State::next;
    invariants = [State::no_job_lost];
    step_properties = [State::done_stays_done];
    symmetry = [Worker];
    deadlock = false;
}

model finishes {
    type Worker = {w1, w2};
    const JOBS = 3;
    init = State::init;
    next = State::next;
    properties = [State::all_done];
    fairness = [weakly_fair(|s: State| s.next())];
    deadlock = false;
}
```

These transcripts use `--ignore-expect` to show raw engine answers and exit codes.
Normal suite commands grade `expect` while retaining the same actual counterexamples.

```console
$ spock check jobs.spock --model three_workers --ignore-expect
three_workers: ok, 80 distinct states, depth 9 (321 generated in 0.04 s) 🖖
$ spock check jobs.spock --model finishes --ignore-expect
finishes: ok, 44 distinct states, depth 7 (97 generated in 0.06 s) 🖖
```

Without `require self.status[w] == Idle;`, a busy worker can take a second job and drop the
first. With that line removed, in `jobs_bug.spock`:

```console
$ spock check jobs_bug.spock --model three_workers --ignore-expect
error: invariant State::no_job_lost is violated
  --> jobs_bug.spock:40:8
   |
40 |     fn no_job_lost(self) -> Bool {
   |        ^^^^^^^^^^^
a shortest behavior to a state that violates it, 3 states:
  1  State::init
       todo = {0, 1, 2, 3}
       status = {w1 -> Idle, w2 -> Idle, w3 -> Idle}
       done = {}
  2  State::take(w1)
       todo = {1, 2, 3}
       status[w1] = Busy(0)
  3  State::take(w1)
       todo = {2, 3}
       status[w1] = Busy(1)
three_workers: 6 distinct states, depth 3 (14 generated in 0.03 s)
🖖 "Once you have eliminated the impossible, whatever remains, however improbable, must be the truth." — Spock
```

Each state is under the action and the arguments of the step that reached it. The first
state is printed whole. Each later one shows only what its step changed.

Without its `fairness`, `finishes` fails: nothing forces a step, so a behavior may stop at
the start and stay there forever. That is what "then stutters forever" means:

```console
$ spock check jobs_unfair.spock --model finishes --ignore-expect
error: temporal property State::all_done is violated
  --> jobs_unfair.spock:73:19
   |
73 |     properties = [State::all_done];
   |                   ^^^^^^^^^^^^^^^
a behavior that violates it, 1 state, then stutters forever:
  1  State::init
       todo = {0, 1, 2}
       status = {w1 -> Idle, w2 -> Idle}
       done = {}
finishes: 44 distinct states, depth 7 (97 generated in 0.02 s)
🖖 "The needs of the many outweigh the needs of the few." — Spock
```

## The language

### Declarations

- `type Worker;` is a set of atoms, which each model lists: `type Worker = {w1, w2};`.
  Atoms only compare for equality. Use `Map<Worker, V>` (or `Map<0..N, V>`) for per-entity
  or per-shard state rather than duplicating fields like `w1_state`, `w2_state`.
- `type Status = | Idle | Busy(Job) | Wait { since: Int }` is an enum/variant with optional
  positional or named payloads (matchable with `match` and `require let`). A constructor is
  written bare (`Idle`) when its name is unique in the file or the type expected where it
  stands says which, as in `self.status[w] == Idle`, and as `Status::Idle` otherwise.
- `struct State { .. }` is a struct. A model's state type is the struct its `init` returns.
- `const N: Int;` is given by each model. `const LAST: Int = N - 1;` is derived, and may
  call functions.
- `type Job = 0..N;` is a range, 0 to N - 1, and `0..=N` includes N.
- `use lib/other { type T = T; const N = N; }` uses `lib/other.spock` under one fixed
  source root, not relative to each importer. Its names take the last segment's prefix,
  as in `other::State`, or an alias: `use lib/other as o { .. }`. The default root is the
  containing `spec` directory, otherwise the entry's directory; `--root DIR` overrides it.
  Slash-separated identifiers have an implicit `.spock` suffix; absolute paths, `..`,
  escaping symlinks and import cycles are rejected. Shared dependencies are allowed.

Every declaration writes its type: struct fields, constants, and the parameters and result
of every function and action. A `let` takes the type of its value. An empty `{}`, `[]` or
`None` needs a place that gives its type, such as a field, a parameter, a result or the
other branch of an `if`.

### Types

| Type | Values |
|---|---|
| `Bool` | `true`, `false` |
| `Int` | 64-bit integers; overflow is an error in `spock check` (`spock prove` and `--symbolic` use unbounded integers, RFD0009) |
| `Nat` | 0, 1, 2, …; unbounded in SMT, checked i64 representation on CPU; never negative |
| `lo..hi`, `lo..=hi` | integers in a range, with constant bounds |
| `u8`…`u64`, `i8`…`i64` | nominal fixed-width integers: `255u8`, `-128i8`, `18446744073709551615u64` |
| `Set<T>`, `Map<K, V>`, `Seq<T>` | finite sets, maps and sequences; sequences index from 0 |
| `(A, B)`, `Option<T>` | tuples, and `None` or `Some(x)` |

`Nat` includes zero. `+`, `*`, `/` and `%` of two naturals return `Nat`; subtraction
and negation return `Int`. An `Int` crossing into `Nat` is checked (also `.to_nat()`):
negative values are errors, never clamped or wrapped. `len()` stays `Int`. Enumerate a
finite range or set rather than all of `Nat`; packed GPU lowering explicitly declines it.

A state's field whose type has a range in it is checked on every state reached, as TLC
checks `TypeOK`. A state where `x: 0..=2` holds 3 violates the invariant `State.x: 0..=2`.

For wrapping rather than checked addition, write `n.wrapping_add(1u8)` on a `u8`;
`n.saturating_add(1u8)` clamps at 255. Cast explicitly with `.to_u8()` or `.to_int()`.
Fixed-width operations, bitwise operators and shifts preserve their type; enumerate
an explicit set, not the full type. The CPU VM and machine-code paths are supported;
SMT and packed GPU lowering are not. JSON uses `{"type":"u8","value":"255"}` rather
than a number. Try `spock test specs/packet_sequence.spock`.

### Functions and actions

Functions and actions usually go in `impl State { .. }`, which names them `State::name`.
A method's first parameter is `self`.

```rust
fn sum(s: Seq<Int>) -> Int {                // pure, and may be recursive
    if s.len() == 0 { 0 } else { s.head() + sum(s.tail()) }
}

action init() -> State { .. }               // no `self`: the initial states

action receive(self, p: Proc) -> State {
    require self.pc[p] == Wait;             // a guard: no step where it is false
    require let Some(m) = self.inbox[p];    // a guard that a pattern matches
    let v = one_of(self.values);            // a branch for each element
    let s = self.deliver(p, m);             // a branch for each step of `deliver`
    Self { ..s, inbox: s.inbox.update(p, None), got: s.got | {v} }
}
```

- An action's body is statements and then a step. A step is a state, such as
  `Self { ..self, x: 1 }` or `State { .. }`, or a call of an action, or `any`, `if` or
  `match` around more steps.
- `Self { ..self, x: 1, m: self.m.update(k, v) }` is `self` with `x` and `m` replaced.
  Everything it doesn't name stays the same, so there is no `UNCHANGED`. `..base` comes
  first, `Self` is the type of the `impl`, and `Self { ..self, x }` is short for `x: x`.
- `m.update(k, v)` adds `k` to the map `m` or replaces its value, and `s.update(i, v)`
  replaces the element at index `i` of the sequence `s`, which must have one. A part of a
  part is an update in an update: `self.n.update(k, N { ..self.n[k], f: 2 })`.
- `any { self.a(), self.b() }` takes either step, `any p: Proc { self.a(p) }` takes a
  step for each process, and `any p: Proc { self.a(p), self.b(p) }` takes either for each
  process, all from the same state. The successors are all of theirs. `any` only chooses
  steps: for "there is", a `Bool`, write `exists p: Proc { .. }`.
- A step is named by the innermost action it reaches through calls on `self` in tail
  position. Reports and traces use that name.
- A `fn` can't call an action, except inside `enabled(..)` and `steps_to(..)`, and actions
  can't be recursive. `one_of`, `require` and `any` around steps appear only in actions.

### Expressions

| spock | Meaning |
|---|---|
| `a && b`, `a \|\| b`, `!a`, `a ==> b` | logic |
| `a == b`, `a != b`, `<`, `<=`, `+`, `-`, `*`, `/`, `%` | comparison and arithmetic |
| `x in s`, `s \| t`, `s & t`, `s - t`, `s <= t` | membership, union, intersection, difference, subset |
| `{a, b}`, `{}`, `0..N`, `1..=N`, `{ f(x) for x in s if p(x) }` | sets |
| `{ k -> v for k in s }`, `{ (a, b) -> 0 for a: A, b: B }`, `m[k]`, `m.keys()` | maps |
| `[a, b]`, `s ++ t`, `s.push(x)`, `s[i]`, `s.head()`, `s.tail()` | sequences |
| `s.len()`, `s.subsets()`, `maps(s, t)` | size, all subsets, all maps from `s` to `t` |
| `s.min()`, `s.max()` | the least and the greatest of a set of integers |
| `all x in s { p }`, `exists x: T { p }` | for all, there exists |
| `choose x in s { p }` | the least `x` with `p` |
| `if c { a } else { b }`, `match e { P => a, .. }` | conditionals; `match` must cover every value |
| `S { ..e, f: 1 }`, `m.update(k, v)`, `m.remove(k)`, `t.0` | update, tuple field |
| `enabled(self.a(x))` | `a(x)` can take a step |

- A binder is `x in s` or `x: T`, or a tuple of names: `{ v for (b, v) in votes }`.
- In a `match` arm, braces after `=>` start a block, so put a set or a map value in
  parentheses: `None => ({})`.
- A struct literal as the subject of an `if` or a `match` needs parentheses.

### Properties

```rust
fn safe(self) -> Bool { .. }                      // an invariant
fn grows(self, next: State) -> Bool { .. }        // a step property, of every step
fn progress() -> Temporal {                       // a temporal property
    all p: Proc {
        leads_to(|s: State| s.pc[p] == Wait, |s: State| s.pc[p] == Critical)
    }
}
```

Temporal formulas are built with `always(..)`, `eventually(..)`, `leads_to(a, b)`, `!`, `&&`,
`||` and `==>`, over closures of a state, `|s: State| ..`. A closure of a step,
`|s: State, next: State| ..`, needs `always` or `eventually` around it.

For questions about alternative futures, a branching-time property is checked at **every
initial state** on the complete graph. `possibly(P)` means some path reaches `P`;
`inevitably(P)` means every progressing path does. `always(possibly(P))` means recovery
remains possible at every reachable state, not that every run recovers. `possibly_next(P)`
requires one step that actually changes the state. `within(2) { inevitably(P) }` allows at
most two state changes, not two seconds or two checks. A deadlock outside `P` fails even
with a large bound. Try `spock test specs/recovery_choices.spock`. For the supported
fragment and restrictions see RFD0012. These operators are available starting in v0.13.0.

To check a history, write `always(State::shipped ==> once(State::signed))`. The sign-off
must have happened on the very path that shipped the item. `since(P, Q)` starts at Q;
`previously(P)` is initially false and counts even a stutter, while `prev_distinct(P)`
reads the preceding different state run. See `specs/shipping_history.spock`.

For a finite random choice, write `random x in SET { STATE_EXPR }` in a direct arm of
`next`. A scheduler picks an arm of `any`; it does not pick the outcome of a draw.
Ask `almost_surely(eventually(State::delivered))` about every scheduler, or
`positively_all` / `positively_exists` about a positive chance. No weights or sampling:
`spock test specs/retrying_delivery.spock` contrasts retry, parking, and permanent loss.

## Models

A model picks the values to check with and what must hold. A file may have several.

| Setting | Means |
|---|---|
| `..fixed;` | first in a model: inherit `fixed`'s types, constants and settings, overriding any redeclared |
| `type Worker = {w1, w2};` | the atoms of `type Worker;` |
| `const JOBS = 3;` | the value of a `const` declared without one |
| `init = State::init;`, `next = State::next;` | the initial states, and the steps |
| `invariants = [State::safe];` | functions of a state that must hold in every state reached |
| `step_properties = [State::grows];` | functions of a step that must hold of every step |
| `properties = [State::all_done];` | temporal properties |
| `fairness = [weakly_fair(\|s: State\| s.next())];` | which actions must eventually take a step |
| `assumptions = [enough_jobs];` | `fn() -> Bool` of the constants, checked first |
| `constraints = [State::bounded];` | states outside one are checked, but not explored |
| `step_constraints = [State::fair_step];` | a step outside one is checked, but the state it reaches isn't explored |
| `symmetry = [Worker];` | states that differ by renaming workers count as one |
| `deadlock = false;` | a state with no step isn't a violation; it is by default |
| `terminal = State::is_done;` | valid terminal states (`fn(self) -> Bool`) when `deadlock` is true |
| `hidden = [State::lose];` | steps that a system's traces don't log |
| `expect = invariant(State::safe);` | what `spock test` expects (`ok` by default) |
| `spec = main;`, `refines = [other::main via State::as_other];` | see Refinement, below |

- **Model inheritance.** Start a bug or variant model from a base model with `..fixed;`
  first: `model bug { ..fixed; const CHECK = false; expect = invariant(State::safe); }`.
  It keeps everything `fixed` set and replaces only what it names.
- **Fairness.** `weakly_fair(a)` is TLA+'s `WF`: an action that stays enabled eventually
  takes a step. `strongly_fair(a)` is `SF`: an action enabled again and again eventually
  takes one. For each process, write
  `fairness = [all p: Proc { weakly_fair(|s: State| s.step(p)) }];`.
- **Deadlock and terminal states.** Deadlock is checked by default: a reachable state with
  no step is a violation. Set `terminal = State::is_done;` when valid terminal states may
  stop (without writing a manual `action done` stutter) while unexpected deadlocks must
  still fail, or `deadlock = false;` when any state may stop.
- **Constraints** bound a model whose state grows forever, such as a counter or a queue.
- **Refinement.** `spec main { init = ..; next = ..; fairness = [..]; }` names a behavior, and
  a model may say `spec = main;` in place of `init`, `next` and `fairness`.
  `refines = [other::main via State::as_other];` checks that this spec implements `other`'s
  `main`, through a function from this state to the other's.

- **Inductive invariants and unbounded proof models.** Set `inductive = [State::inv1, ..];`
  when an inductive invariant is stronger than `invariants`. Models checked by `spock prove`
  or `spock check --symbolic` may leave abstract types (`type RM;`) and constants
  (`const N: Int;`) unbound to prove safety for all sizes. `spock` / `spock test`
  automatically dispatches models with unbound types or constants to `spock prove` (matching
  `expect`, and requiring `deadlock = false;` and no unchecked liveness properties to pass
  `expect = ok`), so finite checks and unbounded proofs can live side by side in one `.spock`
  file and both run in CI. On unbounded sets and maps in `spock prove`, `len() == 0`,
  `len() <= 1`, `len() == 1`, and `len() >= 2` are supported directly; for larger
  cardinalities, write `all`/`exists` quantifiers.

## Formatting

`spock fmt` uses four spaces, a 100-column target and LF endings. It preserves comments,
literal spellings, parentheses and item order, except for checked canonicalization of
redundant bound choices (`any p: P { any { a(p), b(p) } }` to flat arms when scope/comments
permit). It does not migrate Boolean `any` to `exists`, sort imports or require models to
type-check. Invalid syntax in a selected file prevents
batch writes. Write mode refuses changed read-only files and file symlinks; check mode
can inspect them. Each replacement is atomic, but the batch is not a transaction. These
commands are available on main, not in the published 0.13.0 release.

## Running checks

| Command | Does |
|---|---|
| `spock` | defaults to `spock test` recursively under `./spec` |
| `spock check` | recursively checks every model under `./spec`; `--model NAME` selects matching names across files |
| `spock check [PATHS...]` | checks every selected model in files/directories against `expect`, including multi-model files |
| `spock check FILE --model NAME` | checks one model of several |
| `spock check FILE --gpu` | GPU-accelerated exact-state check (Apple Silicon Metal / Linux CUDA; automatic CPU fallback) |
| `spock check FILE --symbolic --depth N` | bounded symbolic model checking via SMT up to N steps |
| `spock prove [PATHS...] [--model NAME]` | proves the selected models' applicable obligations (in-process EPR + Z3/cvc5), then grades their expectations |
| `spock test [PATHS...]` | runs every model in files/dirs in parallel against its `expect`; defaults to `./spec` |
| `spock trace FILE TRACE` | checks a run log (file or `-` for stdin) against a model |
| `spock types FILE [--model NAME]` | writes TypeScript declarations for that model's JSON trace events to stdout |
| `spock fmt [PATHS...]` | formats files/directories recursively; defaults to `./spec`, including helper libraries |
| `spock fmt --check [PATHS...]` | does not write; exits 1 if any selected source needs formatting |
| `spock fmt -` | formats stdin to stdout, without loading imports or checking models |
| `spock generate FILE --model NAME --json` | lists model-derived action/guard/write opportunities without searching |
| `spock generate FILE --model NAME --search --json` | searches within its state budget; unreached/unsupported work remains visible |
| `--filter SUBSTR` | check/prove/test: select models whose `FILE MODEL` contains SUBSTR |
| `--workers N` | one total suite search/solver budget; default `$SPOCK_WORKERS`, otherwise available cores |
| `--root DIR` | fixed module root for check/prove/test/trace/types/generate; without suite paths, also selects DIR |
| `--quiet` | check/prove/test: dots/E, unexpected details and summary; grading is unchanged |
| `--ignore-expect` | check/prove/test: use raw actual-outcome exits instead of expectation grading |
| `--max-distinct N` | stops with an error after N distinct states |
| `--json` | check/prove: actual-report JSONL plus assessment metadata; test: one version-1 aggregate; trace/generate emit their own document formats; types writes TypeScript |
| `--no-cache` | checks again, even when the cache has the answer |

| Default interface | Exit policy on main |
|---|---|
| `check` / `prove` | 0: all expectations match completely; 1: unexpected semantic answer; 15: unknown/incomplete scope; 150: source/checker/infrastructure error |
| `test` | 0: all cases match; 1: a case fails (including case errors); 150: selection/discovery/infrastructure failure |
| `fmt --check` | 0: already formatted; 1: differs; 150: selection/syntax/I/O failure |
| Invalid command line | 2 |

For raw check/prove exits, pass `--ignore-expect`: 0/actual success, 10/false assumptions,
11/deadlock (check), 12/invariant or inductive obligation, 13/property, 15/unknown and
150/error. A raw success exit alone is not a complete proof when scope is unchecked.
`trace` retains 0/match, 12/invariant, 13/step property, 14/divergence, 16/matched but failed
coverage gates, and 150/error. It never grades the model's `expect`.

- `spock check --gpu` JIT-compiles bit-packed exact-state kernels to Apple Silicon Metal
  (macOS) or zero-SDK NVIDIA CUDA/PTX (Linux) with zero lossy fingerprints, replaying
  violations on CPU for shortest traces and falling back to CPU when a model is ineligible.
- A check of the same model with the same options by the same build answers from the cache,
  and says so on stderr. Use `--no-cache` when timing.
- `--json` prints `version`, `spec`, `model`, `outcome`, `distinct`, `generated`, `depth`,
  `seconds`, `unchecked` and `trace`, plus CLI `expected`, `expectation_matched` and
  `passed`. Suite success may include an expected counterexample; inspect `outcome`, not
  just the process exit. `outcome.kind` is `ok`, `assumption`, `invariant`,
  `step_property`, `property`, `deadlock` or `error`. A violation has a `name`, and an error
  has a `message` and a `location`. `trace` is a list of `{ action, args, state }`.
- In JSON, a struct is an object, a set, a sequence or a tuple is an array, a map is an
  array of `[key, value]` pairs, an atom or a constructor without fields is its name, and a
  constructor with fields is `{ "Name": fields }`, as in `{ "Busy": 0 }`.

## Check a run of the system

Log each step of a real run as a line of JSON: the action, its arguments after `self`, and
what the code can see of the state after the step. The first line is the initial state. A
line may leave out any field, and the spec fills it in with every value it allows:

```json
{"state":{"todo":[0,1,2],"done":[]}}
{"action":"take","args":["w1"],"state":{"todo":[1,2]}}
{"action":"take","args":["w1"],"state":{"todo":[2]}}
```

```console
$ spock trace jobs.spock run.jsonl --model finishes
error: no behavior of finishes matches line 3 of run.jsonl
 --> run.jsonl:3:1
  |
3 | {"action":"take","args":["w1"],"state":{"todo":[2]}}
  | ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
the spec takes State::take here only as State::take(w2)
a behavior that matches lines 1 to 2, 2 states:
  1  State::init  // line 1
       todo = {0, 1, 2}
       status = {w1 -> Idle, w2 -> Idle}
       done = {}
  2  State::take(w1)  // line 2
       todo = {1, 2}
       status[w1] = Busy(0)
finishes: a behavior matches 2 of 3 states of run.jsonl (at most 1 candidate state, 10 generated in 0.02 s)
🖖 "Speculation is unnecessary when the facts contradict the model." — Spock
```

The worker `w1` took a second job while it was busy, which the spec doesn't allow. `spock
trace` also checks the model's range types, `invariants` and `step_properties` on every
initial, hidden and logged state or step along the trace (exiting 12 or 13 on a violation).

To catch misspelled actions and wrong argument tuples in TypeScript, generate the types
with `spock types jobs.spock --model finishes > jobs-trace.ts`. Use `satisfies InitEvent`
for the first line and `satisfies StepEvent` for later lines, importing the types from
that file. This checks the shape of an observation, not whether the step is possible;
still pass the recorded lines to `spock trace`.

- A line without an action is any step, or none. Leave a field out to say it wasn't
  observed; `null` is `None` in an `Option` (and an unknown positional argument in `args`),
  and both `null` for a non-`Option` field and `{}` for a non-empty struct are errors. A
  line may give one key of a map as a path: `{"status[w1]": "Idle"}`.
- Steps the system can't log, such as a lost message, go in the model's `hidden`. Any
  number of them may come between two lines.
- Log a step while the code still holds what makes it atomic, such as its lock. Otherwise
  another step can come between the change and its line.
- A behavior that `spock check` prints is a trace too. Pass `-` as the trace path
  (`spock trace jobs.spock - --model finishes --json`) to read a trace from stdin.
- Enforce trace coverage with `--require-all-actions`, `--require-actions a,b`,
  `--require-all-fields` (expanding nested struct fields as `p.a`, `p.b`),
  `--require-fields f,g`, and `--max-stutters N` (exit 16 on a coverage failure; `--json`
  always includes `"coverage"`).
- On a failed `spock prove`, spock automatically triages CTI pre-states up to
  `--triage-depth N` (default 6; 0 disables) to tell you whether a pre-state is reachable
  (with a concrete witness) or not found within N steps. The latter leaves reachability
  beyond the bound unresolved; it does not prove the CTI unreachable.

In a Rust test, with `spock_trace = "0.13"` and `serde_json = "1"`:

```rust
use serde_json::json;

let trace = spock_trace::Trace::new();
trace.init(json!({ "todo": [0, 1, 2], "done": [] }));
// Where the code takes a step, while it holds the lock:
trace.step("take", "w1", json!({ "todo": [1, 2] }));
// At the end of the test:
spock_trace::check("jobs.spock", Some("finishes"), &trace).unwrap();
```

`check` fails with what `spock trace` prints. `args` is one value, a list, or `()`.
`Trace::to_file(path)` and `Trace::for_test(name)` (with `SPOCK_TRACE_DIR`) also write
`.jsonl` files for `spock trace`. To capture traces directly from `tracing` events or `log`
records in `cargo test` without changing production code, enable `features = ["tracing"]`
(`spock_trace::tracing::{Layer, capture}`) or `features = ["log"]`
(`spock_trace::log::{Logger, capture}`). To record outside tests without spock's compiler
and engine, depend on `spock_trace` with `default-features = false`.

## Mistakes to avoid

- **A state space that never ends.** A field of type `Int` or `Nat` that only grows makes the check
  run until memory runs out. Give the field a range, add a constraint, or pass
  `--max-distinct`.
- **Forgetting `terminal = State::is_done;` or `deadlock = false;`** for a system that is
  meant to stop. Use `terminal` when only valid final states may stop (and unexpected
  deadlocks should still fail), or `deadlock = false;` when any state may stop.
- **"eventually" without fairness.** Without fairness, a behavior may stop taking steps at
  any point, so an `eventually` that doesn't hold at the start fails there.
- **Symmetry with temporal properties.** spock refuses to check liveness under symmetry.
  Put temporal properties in a model without `symmetry`.
- **`choose` over a symmetric type.** It answers the least atom, which a renaming changes, so
  the check may miss states, as in TLC.
- **Untyped empty values.** `{}`, `[]` and `None` need a place that gives their type. Write
  `let e: Set<Int> = {};`, or put them in a field, a parameter or a result.
- **Braces around one value make a set.** `|s: State| { s.x > 0 }` is a set of one `Bool`.
  Write `|s: State| s.x > 0`, and group with parentheses. In a `match` arm, braces start a
  block, so a set there is `({ .. })`.
- **Sequences index from 0,** and there is no sequence comprehension. Subset is `<=`.
- **Atoms belong to models.** A spec can't name a model's atoms, such as `w1`, but a model's
  `const` can. `min` and `max` take only integers.
- **`_` is a value only in traces,** where it means unknown.
- **Views.** `view = ..` isn't supported by the engine yet.

## Coming from TLA+

| TLA+ | spock |
|---|---|
| `VARIABLES x, pc` | `struct State { x: Int, pc: Map<Proc, Pc> }` |
| `CONSTANT Proc`, and `Proc <- {a, b}` in the `.cfg` | `type Proc;`, and `type Proc = {a, b};` in a model |
| `Init`, `Next` | `action init() -> State`, `action next(self) -> State` |
| `\E p \in Proc : A(p)` when `A` is an action | `any p: Proc { self.a(p) }` |
| `\E p \in Proc : P(p)` when `P` is a predicate | `exists p: Proc { self.p(p) }` |
| `\A p \in Proc : pc[p] = "done"` | `all p: Proc { self.pc[p] == Done }` |
| an enabling condition | `require cond;` |
| `x' = x + 1 /\ pc' = [pc EXCEPT ![p] = "done"] /\ UNCHANGED y` | `Self { ..self, x: self.x + 1, pc: self.pc.update(p, Done) }` |
| `[x \in S \|-> e]`, `DOMAIN f`, `[S -> T]` | `{ x -> e for x in S }`, `f.keys()`, `maps(S, T)` |
| `SUBSET S`, `Cardinality(S)`, `CHOOSE x \in S : P` | `S.subsets()`, `S.len()`, `choose x in S { P }` |
| `<<a, b>>`, `Append(s, x)`, `s \o t`, `Head(s)`, `Tail(s)` | `[a, b]`, `s.push(x)`, `s ++ t`, `s.head()`, `s.tail()` |
| `[]P`, `<>P`, `P ~> Q`, `[][A]_vars` | `always(..)`, `eventually(..)`, `leads_to(..)`, a step property |
| `WF_vars(Next)`, `SF_vars(A)` | `weakly_fair(State::next)`, `strongly_fair(State::a)` |
| `ASSUME`, `INVARIANT`, `PROPERTY`, `CONSTRAINT`, `SYMMETRY` | `assumptions`, `invariants`, `properties`, `constraints`, `symmetry` in a model |
| `INSTANCE M WITH N <- N` | `use m { const N = N; }` |
| `TypeOK` | the declared types, with ranges |

## More

- [The specs](https://github.com/leostera/spock/tree/main/specs) has 125 specs ported from
  the TLA+ examples, among them Paxos, two-phase commit and the bakery algorithm. Read one
  close to your problem before you write a new one.
- [The language](https://github.com/leostera/spock/blob/main/docs/rfds/RFD0001-spock-language.md)
  has the grammar and every rule.
- [Trace validation](https://github.com/leostera/spock/blob/main/docs/rfds/RFD0008-trace-validation.md)
  says how `spock trace` matches a run.
- [The browser playground](https://spock.leostera.dev/try) runs spock locally in
  WebAssembly for quick spec experiments and sharing links.
