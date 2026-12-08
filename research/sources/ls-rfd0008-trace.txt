# RFD0008 - Trace validation

- Feature Name: `trace_validation`
- Status: Draft
- Author: Leo Ostera
- Start Date: 2026-11-30
- Updated: 2026-12-02 (invariants, step properties and safety properties checked on traces)

## Summary

`spock trace counter.spock run.jsonl` checks a run of a real system against the spec it
implements. A trace is the run's log, one line per step. Each line says what the system
saw after the step, and may name the spec's action and its arguments. A line may leave any
part of the state out. spock accepts the trace iff some behavior of the model matches every
line. If none does, it names the first line that no behavior explains, shows a behavior that
matches the lines before it, and says why the spec couldn't take that line's step. Steps the
system doesn't log, such as a lost message, are allowed between lines when the model lists
them in `hidden`. The `spock_trace` crate records traces from Rust code and checks them in
`cargo test`.

## Motivation

A spec that model checks says nothing about the code that implements it. The two drift:
the code takes a shortcut the spec doesn't allow, the spec forbids something the code does
safely, or the code's steps are coarser than the spec's. Leo asked for this on 2026-11-30:
"the next big thing for us here would be be able to tie specs to code, basically if we have
a library or something that lets us verify the system traces match up with the spec".

Trace validation is how TLA+ users tie the two today, and it finds real bugs:

- **CCF:** the work on Microsoft's CCF found six serious bugs, several of them through
  trace validation or the alignment it forced, and it now runs in CI [CCF].
- **EWD998:** a 500-line implementation of EWD998 diverged from its spec several times.
  One divergence was a real bug in when the initiator starts a new round [TV, EWD998].
- **What it costs with TLC:**
  - **A trace spec:** a TLA+ module of `IsEvent` predicates, a level counter in a VIEW,
    and a postcondition on the state graph's diameter.
  - **No counterexample:** when a trace is rejected, TLC gives none. Users step through the
    trace spec in the TLA+ debugger to find out why [TV §4.2, app. E; CCF §6.3].
  - **MongoDB's experience:** it abandoned trace checking its server after ten weeks, and
    asked that "trace-checking could be built in where users only need to provide a trace
    and a specification" [XM §6].

spock can build it in. It already names each step of a behavior by its action and
arguments, and runs actions in machine code. So it can match a trace line by line with no
trace spec, and explain a rejection the way it explains a counterexample.

Use cases:

- **A Rust library with a spec:** a lock-free queue, a cache, a Raft implementation. Its
  tests or a deterministic simulation record traces with `spock_trace`, and each test
  checks its trace against the spec.
- **A service in any language:** it logs JSON lines in its integration tests, and CI runs
  `spock trace` on them.
- **spock itself:** the seen set's parallel growth, modeled in spock and checked against
  traces from the engine's tests.

The research behind this RFD, with sources, is in ai-research,
`personal/spock/trace-validation` [R].

## Goals

- **The answer is exact.** A trace is accepted iff some behavior of the model matches it,
  for the trace's partial information.
- **A rejection says which line, and why.** It gives the first line no behavior matches, a
  behavior that matches the lines before it, and for the states the run could have been in
  there: the action isn't enabled, its arguments differ, or its successors differ from the
  line at these paths.
- **Partial traces work:**
  - **Missing information:** a line may leave out any field, map key or sequence position,
    and any argument, and may name no action.
  - **Unlogged steps:** the model may name actions the system doesn't log, and any number
    of their steps may come between two lines.
- **No trace spec.** A system that logs in the spec's terms needs only the spec and the
  trace.
- **Fast enough for CI:**
  - **Target:** a trace that names each line's action and arguments checks at 100,000 lines
    a second on one core. That is a goal, not a measurement.
  - **For comparison,** TLC takes a few minutes for 3,000 etcd trace lines [ETCD].
- **One library call from Rust:** `spock_trace` records a trace and checks it in a test.

## Non-goals

- **Refinement.** spock checks that the trace's behaviors meet the spec's (S ∩ T ≠ ∅), not
  that all of them are the spec's: that would be too strong once missing values are chosen
  freely [TV §4.1].
- **Liveness:** a trace is finite. Safety checks — invariants, step properties, and the safety
  parts of temporal properties — are checked on every state and step a matching behavior can
  reach.
- **Logs written in the system's own terms.** A log of events that don't name the spec's
  actions, such as EWD998's Java log, needs a mapping from lines to steps. That comes later
  (see Future possibilities).
- **Several logs without a common order:** the first slice takes one total order, a test
  driver's or a process's.
- **Generating tests from the spec** (model-based test generation), and monitoring
  production.

## Guide-level explanation

### Catch shape mistakes in TypeScript

Generate declarations from the model the test will run. For the repository's
[warehouse fixture](../../npm/e2e/consumer/specs/warehouse.spock):

```sh
spock types npm/e2e/consumer/specs/warehouse.spock --model warehouse > warehouse-trace.ts
```

```ts
import type { InitEvent, StepEvent } from './warehouse-trace.js';

const opened = { state: { free: 2, held: 0 } } satisfies InitEvent;
const reserved = { action: 'reserve', args: [], state: { held: 1 } } satisfies StepEvent;
```

`State` has every field; an event can report only the fields observed. A named
event takes the action's argument tuple, without `self`. Fixed-width values use
`{type: "u64", value: "18446744073709551615"}`, not a JavaScript number. The
declarations describe nested state objects and maps as arrays of pairs; the reader
also accepts other spellings, such as flattened field paths. `tsc` can catch a
misspelled action but cannot say whether `reserve` was enabled, whether an integer
was in range, or whether a value was rounded before it was recorded. Run `spock
trace` on the observations for the behavioral check.

### Check a counter trace

A spec of a counter that two processes increment, each once:

```rust
type Proc;

struct State {
    x: Int,
    done: Set<Proc>,
}

impl State {
    action init() -> State {
        State { x: 0, done: {} }
    }

    action incr(self, p: Proc) -> State {
        require !(p in self.done);
        Self { ..self, x: self.x + 1, done: self.done | {p} }
    }

    action next(self) -> State {
        any p: Proc { self.incr(p) }
    }
}

model two {
    type Proc = {a, b};
    init = State::init;
    next = State::next;
    deadlock = false;
}
```

The implementation reads the counter and writes it back plus one, which isn't atomic. It
logs each step as a line of the trace with `spock_trace`:

```rust
fn incr(&self, p: &str, trace: &spock_trace::Trace) {
    let v = self.x.load(SeqCst);
    self.x.store(v + 1, SeqCst);
    trace.step("incr", [p], json!({ "x": v + 1 }));
}
```

A run where both processes read before either writes logs:

```json
{"state":{"x":0,"done":[]}}
{"action":"incr","args":["a"],"state":{"x":1}}
{"action":"incr","args":["b"],"state":{"x":1}}
```

The first line is the initial state. A later line names the step's action and arguments,
and what the system saw after it. A field it leaves out, here `done`, can be anything the
spec allows. spock finds no behavior of `two` that matches all three lines, and exits
with 14:

```console
$ spock trace counter.spock run.jsonl
error: no behavior of two matches line 3 of run.jsonl
 --> run.jsonl:3:1
  |
3 | {"action":"incr","args":["b"],"state":{"x":1}}
  | ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
the spec's State::incr(b) gives x = 2, and the line says x = 1
a behavior that matches lines 1 to 2, 2 states:
  1  State::init  // line 1
       x = 0
       done = {}
  2  State::incr(a)  // line 2
       x = 1
       done = {a}
two: a behavior matches 2 of 3 states of run.jsonl (at most 1 candidate state, 4 generated in 0.00 s)
```

With a lock around the read and the write, every run's trace matches:

```console
$ spock trace counter.spock run.jsonl
two: ok, a behavior matches all 3 states of run.jsonl (at most 1 candidate state, 4 generated in 0.00 s)
```

In a Rust test, the same check is one call:

```rust
#[test]
fn increments_follow_the_spec() {
    let trace = spock_trace::Trace::new();
    trace.init(json!({ "x": 0, "done": [] }));
    let counter = Counter::default();
    run_two_processes(&counter, &trace);
    spock_trace::check("specs/counter.spock", Some("two"), &trace).unwrap();
}
```

`check` returns the rejection as an error that prints what `spock trace` prints, both
from `spock_report`, so the test fails with it:

```text
error: no behavior of two matches line 3 of the trace
 --> the trace:3:1
  |
3 | {"action":"incr","args":["b"],"state":{"x":1}}
  | ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
the spec's State::incr(b) gives x = 2, and the line says x = 1
a behavior that matches lines 1 to 2, 2 states:
  1  State::init  // line 1
       x = 0
       done = {}
  2  State::incr(a)  // line 2
       x = 1
       done = {a}
two: a behavior matches 2 of 3 states of the trace (at most 1 candidate state, 4 generated in 0.00 s)
```

### What a line may say

- **What it saw of the state:**
  - **All of a field:** `"x": 1`.
  - **One map key's value:** `"pc[a]": "Done"`. Other keys are unknown, there or not.
  - **One sequence position:** `"log[2]": ...`.
  - **Nothing:** a field it leaves out is unknown.
- **Which action:**
  - **Named:** the line is exactly one step of that action, as spock's traces name steps,
    with arguments as given. An argument of `_` (`null` in JSON) is unknown. In JSON, `null`
    in an `Option` is `None`, as serde writes it, and a bare payload is `Some`.
  - spock names a step by the innermost action it calls on `self` in tail position, as
    `spock check` prints it. A line that names another action, such as `next`, is an error,
    since no step could match it.
  - **No action:** the line is any step of `next`, or a stutter. A stutter fits a step of
    the system that changes nothing the spec models, such as a resend [TV §4.3].

The less a line says, the more behaviors may match it, and the more states spock keeps.
Naming actions and arguments keeps it to about one state a line [TV Fig. 5].

### Steps the system doesn't log

A system may take steps of the spec that it can't or doesn't log. A network loses a
message, or a node deactivates without saying so. The model lists those actions in
`hidden`, and any number of their steps may come between two lines. Checking the model
ignores the setting.

```rust
model traces {
    type Node = {n1, n2, n3};
    init = State::init;
    next = State::next;
    hidden = [State::lose];
}
```

This covers the cases TLA+ trace specs handle by composing actions. CCF composes an `IsFault`
action with every step for lost messages, and EWD998's trace spec hand-makes an action that
deactivates a node as it passes the token [CCF §6.2.1, EWD998]. A system step that fuses two
spec steps, such as CCF's term update piggybacked on AppendEntries, is the logged action with
the other one hidden. A hidden action, too, must name steps of `next`: listing one that
`next` calls only outside tail position is an error.

## Reference-level explanation

### The contract

The front end parses and types a trace against the model, and the engine checks it. The
types are in `spock_ir::trace`, which the front-end session adds, with `Value` moved from
`spock_engine::report` into `spock_ir`:

```rust
/// What a trace saw of a value.
pub enum Seen {
    /// Nothing: any value.
    Unknown,
    /// All of it.
    Is(Value),
    /// A struct's fields (the state's too), or a tuple's components, in order.
    Fields(Vec<Seen>),
    /// Some keys of a map. A key not listed is unknown, there or not.
    Keys(Vec<(Value, Seen)>),
    /// Some positions of a sequence, from 0. A position not listed is unknown, and so is
    /// the length past the largest one listed.
    Items(Vec<(u32, Seen)>),
}

/// One line of a trace: what the system saw after one step of its run.
pub struct Event {
    /// The action the line names, and what it saw of each argument after `self`. None:
    /// any step of `next`, or a stutter.
    pub action: Option<(ActionId, Vec<Seen>)>,
    pub state: Seen,
    /// The line in the trace's file, from 1, for errors.
    pub line: u32,
}

/// A run of the system: the first event is the initial state, each later one a step.
pub struct Trace {
    pub events: Vec<Event>,
}
```

The first event names no action, or the model's `init`. The parser rejects any other.
Sets and maps in a trace come in any order, with duplicates removed, and a map key given
twice is an error. The parser takes JSON lines and spock-syntax lines, and reads back what
`spock check` prints. Its formats and errors belong to the front end.

The model's `hidden` is `Model.hidden: Vec<ActionId>` in `spock_ir`. The engine's entry
point:

```rust
pub fn validate(program: &Program, trace: &Trace, options: &trace::Options) -> trace::Report;

pub struct Options {
    /// Stop with an error once the states the run could be in, at one event, pass this.
    /// One million by default.
    pub max_states: usize,
}
```

### Matching

- **A value matches a `Seen`** as follows:
  - `Unknown` matches any value.
  - `Is(v)` matches a value equal to `v`. Sets and maps are equal by their elements, in any
    order.
  - `Fields(fs)` matches a struct or tuple whose fields match `fs` pointwise.
  - `Keys(ks)` matches a map that has every listed key, with a value that matches.
  - `Items(is)` matches a sequence that has every listed position, with a value that
    matches.
- **A step `s → t` of `next` matches an event `e`** when:
  - **The state:** `t` matches `e.state`.
  - **If `e` names an action `a` with arguments `args`:** the step's action, as spock names
    a step in a trace (the innermost action it reaches through tail calls on `self`), is
    `a`, and its arguments match `args`.
- **A stutter `s → s` matches `e`** when `e` names no action and `s` matches `e.state`.
- **A hidden step** is a step of `next` whose action is in the model's `hidden`.
- **A behavior matches a trace `e0 … en`** when its initial state matches `e0.state`.
  Then, for each later `ei`, the behavior takes any number of hidden steps, then one step,
  or a stutter, that matches `ei`.
- **The trace is accepted** iff some behavior of the model matches it. A behavior may go on
  past the last line.

The model's invariants, constraints, symmetry and view don't apply. A trace's states are
concrete, so a symmetry's renamings would change what they match. A constraint bounds
model checking, not the system. A step to a state outside its types, which the engine can't
hold in a state's slots, is an error at the line where it matches.

### The search

The engine keeps, after each line, the set of states the run could be in. It goes line by
line, breadth first over the product of the model's states and the trace's positions:

1. **The first set** is the initial states that match `e0.state`, deduplicated.
2. **For each later line `ei`:**
   - First the set is closed under hidden steps, deduplicated, giving the states the run
     could be in just before `ei`'s step.
   - From each of those states, the engine runs `next` in machine code. When `ei` names an
     action, a successor whose action differs is skipped before anything is decoded.
   - The successors that match `ei` are kept, deduplicated, and so are the states that
     match as a stutter when `ei` names no action.
3. **An empty set** is a divergence at `ei`. A set past `max_states` is an error at `ei`,
   saying to log more of the state or to name the actions.

Each state kept remembers the state it came from and its step: the line, a hidden action,
or a stutter, with the action's arguments. A behavior is one path back from a state in the
last set. The answer is exact: the sets hold every state a matching behavior can be in at
each line, so an empty one means no behavior matches.

Matching compares machine words, and decodes nothing. Before the search, the engine interns
every value the trace saw in the check's store, where two values are equal exactly when
their words are. A field the line saw whole is then one comparison of its slot, a map field
with a slot per key one comparison a key, and a key of another map one binary search. Only
the report decodes: the behavior, and the misses, which run `next` again on a few states.

A first measurement, on one core with the machine busy (load 12, not a quiet window), is in
`crates/spock_engine/bench/trace-speed-2026-11-30.json`. The model is a store of three
keys, where a step puts one of ten values at a key: 30 successors a state.

| Lines (200,001) | States at once | Successors | Seconds | Lines a second |
|---|---|---|---|---|
| Named, with arguments | 1 | 6.0 million | 0.23 | 858,000 |
| Unnamed | up to 100 | 600 million | 15.2 | 13,100 |

Named lines beat the goal of 100,000 lines a second 8 times. Unnamed lines that don't say
which key changed leave up to 100 states open, as [TV]'s 2PC does, and cost 65 times as
much: the trace's information, not the engine, sets the price.

### The report

```rust
pub struct Report {
    /// Events matched, from the first.
    pub matched: usize,
    /// The most states the run could have been in at one event, hidden steps included.
    pub most: usize,
    /// Successors generated.
    pub generated: u64,
    pub elapsed: Duration,
    pub outcome: Outcome,
}

/// Events are indexes into `trace.events`: `trace.events[at].line` is the file's line.
pub enum Outcome {
    /// A behavior that matches every event, hidden steps included.
    Matches { behavior: Vec<Matched> },
    /// A state a behavior matching up to `at` can reach violates invariant `name`.
    /// `behavior` ends in that state (`event` is `None` for a hidden step before `at`).
    InvariantViolated { name: String, at: usize, behavior: Vec<Matched> },
    /// An initial state or step along a behavior matching up to `at` violates property
    /// `name`. `behavior` ends in that state.
    PropertyViolated { name: String, at: usize, behavior: Vec<Matched> },
    /// No behavior matches the event `at`. `behavior` matches the events before it, and
    /// `misses` says why the step fails from a few of the states the run could be in.
    Diverges { at: usize, behavior: Vec<Matched>, misses: Vec<Miss> },
    /// The check stopped: at the event `at`, if it got to one, after `behavior`.
    Error { message: String, span: Option<Span>, at: Option<usize>, behavior: Vec<Matched> },
}

/// A state of the behavior, after the event `event`, or after a hidden step when it is
/// None. The state's action is None for an initial state and a stutter.
pub struct Matched {
    pub event: Option<usize>,
    pub state: State,
}

pub struct Miss {
    /// A state the run could be in before the event's step: None for the first event.
    pub from: Option<State>,
    pub why: Why,
}

pub enum Why {
    /// The event's action isn't enabled in `from`. For the first event: the model has no
    /// initial state.
    NotEnabled,
    /// It is, with other arguments: the ones the spec could take, a few.
    Arguments(Vec<Vec<Value>>),
    /// No step matches. `step` is the closest, the one with the fewest differences, or the
    /// stutter when it is None, and `differences` are where it differs from the line.
    Differs { step: Option<State>, differences: Vec<Difference> },
}

/// Where a state differs from a line: the path, what the line saw (None when it saw only
/// part of it), and what the spec has (None when the spec's map or sequence lacks it).
pub struct Difference {
    pub path: Vec<Select>,
    pub seen: Option<Value>,
    pub spec: Option<Value>,
}

pub enum Select {
    Field(u32),
    Key(Value),
    Item(u32),
}
```

`State` is the report's: an action, its arguments, and the fields. `spock trace` prints a
divergence as an error at the line, then each miss's reason, then the matched behavior as
`spock check` prints one, with `// line N` or `// hidden` on each state, so it reads back as
a trace. It exits with 0 when a behavior matches, 12 or 13 when one does and an invariant
or a property fails on it, 14 when none does, 16 when it matches but misses a coverage gate,
and 150 on an error. A model's `expect` never grades a trace.
Its `--json` report is RFD0003's "The trace report".

### The library

`spock_trace` records a trace from Rust code and checks it.

```rust
/// A trace being recorded: lines in the order they're added. Cloning it shares it.
pub struct Trace { /* Arc<Mutex<..>> */ }

impl Trace {
    pub fn new() -> Trace;
    /// Records into a file too, a line at a time, for `spock trace`.
    pub fn to_file(path: impl AsRef<Path>) -> io::Result<Trace>;
    /// The initial state, as far as the system sees it.
    pub fn init(&self, state: impl Serialize);
    /// A step of `action`, with its arguments after `self` (a list, one value, or `()`) and
    /// what the system saw after it.
    pub fn step(&self, action: &str, args: impl Serialize, state: impl Serialize);
    /// A step the line doesn't name.
    pub fn saw(&self, state: impl Serialize);
    pub fn lines(&self) -> Vec<String>;
    pub fn text(&self) -> String;
}

/// Checks `trace` against `model` of the spec at `spec`. Behind the `check` feature, on by
/// default, which brings in the front end and the engine.
pub fn check(spec: impl AsRef<Path>, model: Option<&str>, trace: &Trace)
    -> Result<Matched, Rejected>;

pub struct Matched { pub lines: usize, pub most: usize }
/// Prints what `spock trace` prints, with Display and Debug, so `unwrap` fails a test
/// with it.
pub struct Rejected { pub line: Option<u32>, /* the reason */ }
```

- **Format:** lines are JSON in the shape of `spock check --json`'s trace steps. Rust types
  that mirror the spec's serialize to it with serde's defaults, and a map from serde reads
  as a whole map.
- **Order:** the order of the lines is the order of the calls. A concurrent system must
  record a step while it still holds whatever makes the step atomic, such as the lock or
  the critical section. Then no other step can come between the change and its line
  [XM §4.2.1, EWD998].
- **Cost:** recording is a serialization and a push under a lock. A release build can leave
  it out behind a feature.

### Ownership

- **The front end:**
  - the contract types in `spock_ir`, and `Value` and its printer;
  - the parser, `spock_types::trace(&Program, path, text)`;
  - the `spock trace` command and its JSON report;
  - wherever the model names hidden actions.
- **The engine:** `validate`, its search and report, and `spock_trace`.

### Invariants

- **Soundness:** every state a set holds is the end of a behavior of the model that matches
  the lines so far. Each is reached from an initial state by steps of `next` only.
- **Completeness:** every such state is in the set. Nothing is cut, except by `max_states`,
  which is an error and never a rejection.
- **The witness is a real behavior:** following the parents gives states joined by steps of
  `next` or stutters, and each state after a line matches that line.
- **Determinism:** the same trace and model give the same report: the same sets in the
  same order, and the same behavior and misses.
- **An event's values are of their places' types.** The engine reads a word by the type of
  the field or argument it is in, so an event is checked when it is read: a value of
  another kind than its place (a Bool for an integer, an atom the type lacks, a struct with
  a field missing) is refused there, with what was expected. The front end only makes
  values of the types it reads them at, but `Event` is a public type, and `validate` and a
  session take any (the audit's P1-AG: such a value was looked up in the store as an entry
  it wasn't). An integer outside its range is still a state outside its types, the model's
  to refuse. A negative integer at a `Nat` place, in a line, a nested value or an action's
  argument, is refused when it is read, in a trace file and in a session's public events
  alike ([RFD0018](RFD0018-natural-numbers.md)). Behind that, the store panics on a word
  that names no entry, which a check reports, instead of reading the memory its bits name.

### Testing and validation

- **Unit tests** on small specs, each against an answer worked out by hand: the guide's
  counter, a lossy channel with hidden losses, partial maps, sequences and structs, stutters,
  states outside their types, a spec that fails, and `max_states`
  (`crates/spock_engine/tests/trace.rs`).
- **A brute-force oracle:** `lost_update` written again in plain Rust, whose search tries
  every path and shares no code with the engine's sets, deduplication or hidden closure.
  1,000 random traces are random walks seen in part: fields, map keys, arguments and action
  names left out at random, maps in any order, and half of them with one event changed.
  A third hide the reads. The engine's `matched` must be the oracle's, and a behavior it
  returns must be a real one: each state a step or stutter of the Rust model, matching its
  event.
- **Mutation checks** on the matcher and the search, as for the engine's other parts. Of 30
  mutants, the tests catch every one.
- **End to end:** `crates/spock_trace/tests/counter.rs` runs the counter above. The locked
  version is accepted over 20 runs of two threads, and the lost update is rejected at line 3
  with the message above.
- **Against TLC:** EWD998ChanTrace.ndjson is a Java implementation's log that TLC accepts
  against EWD998Chan. Once logs written in the system's own terms are mapped (a later
  slice), spock must give TLC's answer on it and on mutated copies.

### Rollout

1. **Slice 1, built on 2026-11-30:**
   - The contract (0005d09), and `validate` with named and unnamed lines, partial states,
     stutters, hidden actions and misses (41c4f90).
   - The parser (1e41480), the model's `hidden` (ce7eac6), and `spock trace` (11deebe).
   - `spock_trace` with `check` (9b1b3da).
2. **Slice 2:** logs in a system's own terms, mapped to steps by a spock action, checked
   against TLC on EWD998ChanTrace.
3. **Slice 3:** several logs merged in their causal order by vector clocks, and a depth-first
   mode for traces that say little.
4. **Slice 4:** test generation from the spec: behaviors written out to drive an
   implementation, and the actions a set of traces covers.

## Drawbacks

- **Acceptance is only as strong as the trace.** A trace that says little can match a
  behavior the system didn't take, so a wrong run can be accepted [TV §4.5]. The report
  shows how many states the run could have been in, to make that visible.
- **Logging at the right points is the user's work.** If the system logs a step at the
  wrong moment, or in the wrong order across threads, the trace is rejected for a reason in
  the instrumentation, not the code. TV, CCF and MongoDB all report this as the main cost
  [TV §4.3, CCF §6.5, XM §4.2].
- **The front end and the engine both grow,** and there is a new crate to keep.
- **Breadth first can be slow when lines say little:** it keeps every state the run could
  be in, where depth first could find one matching behavior quickly. CCF measured under a
  second against about an hour [CCF §6.4]. That's slice 3.

## Rationale and alternatives

- **A trace spec in spock, as TLA+ writes one (rejected for slice 1).** The user would
  write an action per kind of line, with its constraints, as TLA+'s `IsX` predicates. That
  is general, but it's a second spec to write and debug, and the rejections TLC users
  struggle with come from it. Lines in the spec's own terms need none, and slice 2's
  mapping action covers the general case when it's needed.
- **Compiling each line into a step predicate (rejected).** The front end could turn each
  line into an IR function `fn(self, next) -> Bool` that the engine compiles. It reuses the
  checks, but making machine code takes 0.2 to 1 ms a function. A 100,000-line trace would
  spend 20 to 100 s compiling before it checks anything. Lines as data, matched against
  decoded states, cost nothing up front.
- **Refinement (rejected).** Checking that every behavior the trace allows is the spec's
  needs a refinement mapping for whatever the trace leaves out [PR]. TLA+ users check that
  some behavior matches instead [TV §4.1].
- **Depth first by default (deferred).** It finds one matching behavior faster when lines
  say little, but a rejection must still exhaust everything. Breadth first gives the first
  line no behavior explains directly, and the sets the misses are drawn from. Depth first
  with a seen set of (state, line) is a later mode.
- **ITF as the trace format (deferred).** Apalache's and Quint's JSON format holds whole
  states with tagged values. A system logging partial states and action names fits it
  badly, but it is the right format for writing behaviors out for test generation [ITF].
- **Doing nothing.** Users would write TLC-style trace specs by hand against spock's
  behaviors, with no tool support.

## Prior art

- **TLA+ trace validation with TLC** [TV, CCF, EWD998, ETCD]:
  - A trace spec extends the spec. It reads the log with the Json module, and constrains
    each step with `IsEvent` and the logged values.
  - A VIEW with the level lets a state repeat, and a postcondition on the diameter decides
    acceptance.
  - TLC added action composition, depth-first search and debugger support for it.
  - Lessons spock takes:
    - partial logs with event names and arguments;
    - stuttering for system steps the spec lacks;
    - composed or hidden actions for different grains of atomicity;
    - a single order from a test driver.
- **Pressler's composition of a trace with the spec** [PR]: trace checking as asking
  whether the composed spec contains the trace, with stutters on either side. spock's hidden
  steps are the spec's side, limited to the actions named.
- **MongoDB's eXtreme Modelling** [XM]:
  - Trace checking failed on a large server with a spec too abstract for its code, and
    locking that made consistent logging hard.
  - Test generation succeeded on a 1,000-line function written from its spec.
  - Lessons spock takes: trace modules in unit tests, and build the checking in.
- **PObserve** [P]: runtime monitoring of P specs over service logs, which are parsed into
  events and sequenced by timestamp. It checks monitors, not a spec's behaviors.
- **Porcupine and Knossos** [PC]: linearizability checking of a concurrent history against
  a sequential model. They take histories with overlapping operations, where spock takes
  one order.
- **ITF and itf-rs** [ITF]: a JSON trace format for behaviors, read into Rust types for
  model-based tests.

## Unresolved questions

### Before acceptance (for Leo)

1. **Where hidden actions are declared:** settled, (a), by Leo, 2026-11-30: a model
   setting, `hidden = [State::lose];`. The model documents how the system is instrumented,
   next to the spec, and every run checks the same way. There is no CLI flag.
2. **Invariants on the trace:** settled, (b), 2026-12-02 (after Poneglyph feedback). Every
   state a matching behavior can reach — initial, hidden, or after an event — is checked in
   `spock check`'s order: types first, then `invariants`, then initial parts of `properties`
   on line 1, and `step_properties` (plus safety parts of `properties` and `refines`) on
   every changing step. Violations return `InvariantViolated` (exit 12) or `PropertyViolated`
   (exit 13).
3. **An unnamed line:**
   - (a) any step of `next`, or a stutter;
   - (b) a step only, with a stutter written as such.

   Recommendation (a), as TLA+ allows stuttering anywhere. A resend is then a line with no
   action.

### During implementation

- **Misses shown:** settled at the first 3 states before the event (`MISSES = 3`), with up
  to 8 argument lists (`ARGUMENTS = 8`) and at most 10,000 successors compared
  (`CANDIDATES = 10_000`).
- **Default of `max_states`:** settled at 1,000,000 (holds about 100 MB of states).

### Out of scope

- Online checking while the system runs, and blocking unsafe steps as a monitor would.

## Future possibilities

- **Logs in the system's own terms.** A spock action takes a line of the system's log, a
  value of a type the user declares, and yields the spec steps it stands for. It can call
  the spec's actions, compose them, require what the line says of the state, or stutter.
  The engine checks that each step it yields is a step of `next`. EWD998ChanTrace, checked
  against TLC, is its test.
- **Several logs.** Merge nodes' logs in an order their vector clocks allow, as
  EWD998ChanTrace's `CausalOrder` does, or search over the orders they allow.
- **Depth first,** with a seen set of (state, line), for traces that say little.
- **Coverage:** which actions, and which of their branches, a set of traces exercised, so CI
  can say when the tests stop finding new behavior [EWD998, TODO A].
- **Test generation:** write behaviors out, as ITF or as these lines, for a test harness to
  replay against the implementation [XM §5, ITF].
- **More languages:** a recorder for TypeScript, Go and others writing the same lines.

## References

- [R] ai-research, `personal/spock/trace-validation`: the research note, sources and saved
  copies.
- [TV] H. Cirstea, M. A. Kuppe, B. Loillier, S. Merz. Validating Traces of Distributed
  Programs Against TLA+ Specifications. arXiv:2404.16075, 2024.
- [CCF] H. Howard, M. A. Kuppe, E. Ashton, A. Chamayou, N. Crooks. Smart Casual
  Verification of the Confidential Consortium Framework. NSDI 2025, arXiv:2406.17455.
- [PR] R. Pressler. Verifying Software Traces Against a Formal Specification with TLA+ and
  TLC. 2018. https://pron.github.io/files/Trace.pdf
- [XM] A. J. J. Davis, M. Hirschhorn, J. Schvimer. eXtreme Modelling in Practice. PVLDB
  13(9), 2020, arXiv:2006.00915.
- [EWD998] tlaplus/Examples, `specifications/ewd998/EWD998ChanTrace.{tla,cfg,md,ndjson}`.
- [ETCD] etcd-io/raft, `tla/README.md` and `tla/Traceetcdraft.tla`.
- [ITF] Apalache ADR-015, the Informal Trace Format, and informalsystems/itf-rs.
- [P] The P language, PObserve.
- [PC] anishathalye/porcupine.
