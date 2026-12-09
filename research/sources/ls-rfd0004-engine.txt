# RFD0004 - The engine

- Feature Name: `engine`
- Status: Draft
- Author: Leo Ostera
- Start Date: 2026-11-28
- Updated: 2026-12-03 (the VM's loop again, where no code may be made at run time: RFD0011)

## Summary

Spock has one engine. It compiles a checked model, a `spock_ir::Program` (RFD0001), to
register bytecode over machine words. It then checks the model breadth first on every core,
with one lock-free set of the states seen so far. Later slices lay states out from their
declared types and emit machine code. Nothing is interpreted. The external oracle (RFD0003)
checks its answers against TLC's.

A hand-compiled MCLamportMutex shows the ceiling. It finds TLC's counts in 0.157 s on one
core and 0.030 s on eight. TLC takes 12.9 s and 3.7 s.

## Motivation

Leo set the direction on 2026-11-28: "we want spock to be stupid fast -- like i'm talking
multicore integer-core engine JIT fast". On 2026-11-29 he made it one engine: "we don't
need 3 engines, we should always run compiled".

The prototype interpreted TLA+, and was 1.1 to 2.5 times slower than TLC. Slice 2 compiled
the prototype's TLA+ IR to bytecode over words. On the corpus models TLC checks in 10 s or
less, it ran 106 and matched TLC on 105. One worker, one run each, wall seconds:

| Model | Interpreter | Slice 2 | TLC |
|---|---|---|---|
| MCLamportMutex | 21.8 | 6.2 | 12.9 |
| MCBakery | 15.5 | 4.3 | 8.2 |
| GameOfLife | 15.0 | 9.0 | 9.1 |

The TLA+ front end and the interpreter are now gone (RFD0001). Slice 2's compiler went with
them. The words, the value table, the seen set, the VM and the search stay, and the
compiler from spock_ir targets them.

Two measurements show what words and compiled code reach. Both programs are in
`crates/spock_engine/bench/`, next to their raw data.

- **The seen set alone.** It answers "new or seen?" 7.6 to 7.9 million times a second on
  one core, and 103 million on 12. That is with 20 million distinct 16-byte states, each
  tested five times in random order.
  - Prefetching the next 32 slots raises that to 11.9 and 137 million.
  - With prefetching, 64-byte states still reach 9.3 and 93 million.
- **MCLamportMutex, compiled by hand.** The state is packed into 11 words, and the actions
  are integer code.
  - It finds TLC's counts: 724,274 distinct, 2,729,079 generated, depth 61.
  - Medians of 5 runs, by worker count:

    | Workers | 1 | 2 | 4 | 8 | 12 |
    |---|---|---|---|---|---|
    | Seconds | 0.157 | 0.087 | 0.047 | 0.030 | 0.030 |

  - That is 82x TLC on one core and 126x on 12. TLC's times include about 0.5 s of JVM
    start-up.

So the search is not the bottleneck. Evaluation is, and slice 2 is still 40 times slower
than the hand-compiled code on one core.

Slice 3 compiles spock_ir, with one generic word per field. `bench/run.ts` times the ports
against TLC on the originals, the whole command, as RFD0003's oracle runs TLC. Medians of 3
runs after a warm-up, wall seconds, from `bench/results/2026-11-29-4f88717.json`:

| Model | Distinct, depth | spock, 1 worker | TLC, 1 | spock, 12 | TLC, 12 |
|---|---|---|---|---|---|
| MCLamportMutex | 724,274, 61 | 3.54 | 13.3 | 0.82 | 3.54 |
| MCBakery | 655,200, 1 | 3.11 | 8.36 | 0.52 | 5.40 |
| GameOfLife | 65,536, 1 | 1.98 | 9.19 | 0.52 | 2.44 |
| PaxosCommit | 1,321,761, 28 | 10.3 | 151.8 | 2.18 | 20.8 |

Both give the same answers. Spock is 2.7 to 14.7 times faster than TLC on one worker, but
still 23 times slower than the hand-compiled MCLamportMutex. On 12 workers the times vary
more, some runs taking twice the median. The machine was shared, and each level ends at a
barrier, so a worker that loses its core holds up the rest; that is probably why. Slices 4
and 5 are for the gap on one core.

Slice 4 so far gives map fields with few, finite keys a slot per key (States). The run in
`bench/results/2026-11-29-cf38bef.json` times all ten benchmark models and PaxosCommit, on a
quiet machine, against TLC and against slice 3 (bbd64c0). Spock's times are medians of 3
runs after a warm-up. TLC's are one run each. In wall seconds:

| Model | Distinct, depth | spock, 1 | slice 3, 1 | TLC, 1 | spock, 12 | slice 3, 12 | TLC, 12 |
|---|---|---|---|---|---|---|---|
| MCLamportMutex | 724,274, 61 | 2.38 | 2.91 | 13.5 | 0.41 | 0.50 | 3.61 |
| MCBakery | 655,200, 1 | 2.73 | 2.80 | 8.49 | 0.45 | 0.45 | 5.25 |
| GameOfLife | 65,536, 1 | 1.67 | 1.95 | 9.63 | 0.28 | 0.31 | 2.41 |
| PaxosCommit | 1,321,761, 28 | 9.77 | 9.79 | 152.7 | 1.64 | 1.74 | 18.8 |
| VoteProof | 6,962, 14 | 0.23 | 0.24 | 9.70 | 0.04 | 0.04 | 2.52 |
| MCPaxos | 25, 9 | 0.004 | 0.004 | 0.60 | 0.007 | 0.007 | 0.61 |
| TLCSailfish1 | 109,604, 16 | 13.5 | 13.5 | 37.4 | 1.96 | 1.98 | 6.78 |
| cf1s_folklore | 2,057,174, 25 | 6.43 | 6.32 | 181.2 | 1.08 | 1.06 | 28.7 |
| MultiPaxos_MC_small | 2,062,561, 28 | 18.3 | 18.1 | 96.4 | 2.66 | 2.71 | 15.7 |
| SlushMedium | 9,886,336, 90 | 41.9 | 44.1 | 221.5 | 6.19 | 6.28 | 35.5 |
| MCBoulanger | 7,866,982, 84 | 60.8 | 66.2 | 197.7 | 7.97 | 9.16 | 33.5 |

MultiPaxos_MC_small is checked without its symmetry, by both spock and TLC, so it has
2,062,561 states rather than 343,796. All three give the same answers on every model.

- **Against TLC**, spock is 2.8 to 15.6 times faster on one worker, and 3.5 to 11.6 times on
  12, on the eight models where both check the same things. On VoteProof and cf1s_folklore,
  TLC also checks properties spock reports as unchecked: VoteProof's refinement, and
  cf1s_folklore's two liveness properties. So their times, 42 and 28 times spock's on one
  worker, aren't a comparison. MCPaxos is left out: its 0.6 s in TLC is the JVM starting, and
  TLC also checks its refinement.
- **Against slice 3**, the slots make MCLamportMutex 1.22 times faster, GameOfLife 1.17,
  MCBoulanger 1.09 (1.15 on 12 workers) and SlushMedium 1.05. cf1s_folklore is 2% slower
  on one worker and 3% on 12, and MultiPaxos_MC_small 1% slower on one worker. Their states
  grow, cf1s_folklore's from 8 words to 17 and MultiPaxos_MC_small's from 9 to 13. Bit
  fields are for that.
- **Against the goals.** MCLamportMutex takes 0.41 s on 12 workers. On one core it takes
  2.38 s, 15 times the hand-compiled 0.157 s, where slice 4's target is 5 times. On the
  models with a million states or more, 12 workers are 5.9 to 7.6 times faster than one.
  On the six of the eight that take TLC 10 s or more on one worker, spock with all cores is
  3.5 to 11.4 times faster than TLC with all cores, short of 100 times.
- **TLCSailfish1** is furthest from the goals, at 2.8 times TLC on one worker. Its time
  probably goes to set operations and recursion over values, such as a set of edges
  filtered vertex by vertex, rather than to its state. It is the next to profile.

The runs at 3fe70cb compare four engines on the same eleven models, from the same specs:
spock on machine code (slice 5's first cut), spock on the VM (the same build with
`SPOCK_VM=1`), TLC, and everystate 0.4.1. MultiPaxos_MC_small now runs under its
SYMMETRY in all four, with 343,796 states. spock leaves nothing unchecked on any of the
models, so all four check the same things. Every point gives the same verdict and distinct
states. spock's times are medians of 3 runs after a warm-up, everystate's too, and TLC's
are one run each. They are in `bench/results/2026-11-29-3fe70cb-{jit-vm,tlc,everystate}.json`.
In wall seconds, 1 worker and then 12:

| Model | Distinct | JIT, 1 | VM, 1 | TLC, 1 | everystate, 1 | JIT, 12 | VM, 12 | TLC, 12 | everystate, 12 |
|---|---|---|---|---|---|---|---|---|---|
| MCLamportMutex | 724,274 | 1.86 | 2.41 | 13.1 | 6.81 | 0.30 | 0.38 | 3.52 | 1.24 |
| MCBakery | 655,200 | 1.67 | 2.41 | 8.44 | 5.67 | 0.34 | 0.38 | 5.18 | 2.29 |
| GameOfLife | 65,536 | 0.98 | 1.78 | 9.40 | 9.43 | 0.21 | 0.30 | 2.66 | 8.13 |
| PaxosCommit | 1,321,761 | 6.42 | 8.10 | 156.4 | 34.9 | 1.16 | 1.27 | 22.9 | 6.00 |
| VoteProof | 6,962 | 0.20 | 0.27 | 9.97 | 4.64 | 0.05 | 0.05 | 2.97 | 2.22 |
| MCPaxos | 25 | 0.014 | 0.010 | 0.66 | 0.009 | 0.017 | 0.013 | 0.87 | 0.009 |
| TLCSailfish1 | 109,604 | 4.94 | 7.01 | 39.3 | 30.8 | 1.18 | 1.55 | 7.78 | 5.18 |
| cf1s_folklore | 2,057,174 | 7.34 | 9.49 | 174.3 | 11.2 | 3.08 | 3.12 | 30.9 | 6.52 |
| MultiPaxos_MC_small | 343,796 | 0.94 | 1.41 | 20.5 | 7.97 | 0.18 | 0.23 | 4.56 | 1.70 |
| SlushMedium | 9,886,336 | 25.6 | 41.9 | 254.9 | 101.4 | 4.97 | 6.24 | 45.0 | 18.0 |
| MCBoulanger | 7,866,982 | 26.4 | 43.4 | 210.0 | 190.9 | 4.41 | 7.50 | 34.9 | 29.1 |

Leaving out MCPaxos, whose 25 states leave only the start of each command:

- **Against TLC**, machine code is 5.0 to 49.6 times faster on one worker, with a median of
  9.8, and 6.6 to 64.3 times on 12, with a median of 12.1. VoteProof's ratios are the
  largest, since TLC's time there is mostly fixed costs.
- **Against everystate**, it is 1.5 to 23 times faster on one worker, with a median of 5.8,
  and 2.1 to 48 times on 12, with a median of 5.9. everystate is fastest on MCPaxos, at 9
  ms against 14, the time spock takes to start and make machine code.
  cf1s_folklore is the closest, at 1.5 and 2.1 times. spock's 12 workers are only 2.4
  times faster than its one there. Its two liveness properties are probably checked on
  one core, and that is the next to profile.
- **Against the VM**, machine code is 1.26 to 1.82 times faster on one worker, with a
  median of 1.43, and 1.01 to 1.70 times on 12. It still keeps registers in memory and
  calls helpers for most operations.
- **The machine was shared.** Other sessions put the load at 5 to 30 while TLC and
  everystate ran, and as high as 62 at times. During spock's runs it was 5 to 10,
  including spock's own workers. TLC's one-worker times are 0 to 15% slower than in the
  quieter run at cf38bef, so the ratios lean somewhat in spock's favour. Each run records
  its load. MCBoulanger's VM point on 12 workers is noisy, with runs of 5.8, 7.5 and 11.1 s.
  MCBoulanger's everystate points come from a rebuild of the same source, after the first
  binary was deleted during its 12-worker run, and that point ran twice: the first, a
  median of 44.8 s from a run started at load 58, is kept in the file's `supersededPoints`,
  and the table has the rerun, 29.1 s.
- **Against the goals**, MCLamportMutex takes 1.86 s on one core, 12 times the
  hand-compiled 0.157 s, against a target of 3 times. With all cores, the large models
  are 6.6 to 25 times TLC with all cores, against a target of 100 times.

## Goals

- **Every model compiles.** Nothing falls back to an interpreter. A construct the
  compiler doesn't support yet is an error that names it, at its source location. Where no
  code may be made at run time, in wasm, the VM's loop runs the compiled bytecode in place
  of machine code (RFD0011).
- **RFD0001's meaning, exactly**, including its errors and where they are reported.
- **TLC's answers** on the ports in `specs/`, by RFD0003's parity rule, checked by the
  oracle.
- **Deterministic reports.** A report depends only on the program and on the options that
  change the answer, such as `--max-distinct`. It never depends on the number of workers
  or on scheduling, traces included. The cache (RFD0002) relies on it, and a report that
  changes between runs can't be trusted.
- **Within 3x of hand-compiled code on one core.** On MCLamportMutex's port, that is under
  0.5 s.
- **With all cores, 100x TLC** on the large models, those TLC takes 10 s or more to check.
- **Every core helps.** On models with a million states or more, 12 workers are at least
  6x faster than 1.
- **No external dependencies.**

## Non-goals

- Storing states on disk. A model must fit in memory: at about 80 bytes a state, 48 GB
  holds about 600 million states.
- Symmetry, views, and liveness under fairness, until the slices that add them.

## Guide-level explanation

`spock check X.spock` parses, type-checks and lowers the model to a `Program`, then calls
`spock_engine::check`. The engine goes through five steps:

1. **Constants.** Each constant is compiled and run once, in order, and becomes a word.
2. **Compile.** Each action's step tree becomes code with explicit loops and branches.
   `Yield` hands a state to the search. A function that doesn't recurse is inlined; a
   recursive one is called, with a frame. A predicate on the state, such as an invariant,
   reads the state's fields directly.
3. **Lay out** (slice 4). Each field of the `State` struct gets slots from its type. A map
   whose keys are few and finite gets a slot per key.
4. **Generate** (slice 5). The bytecode becomes machine code, through Cranelift.
5. **Search.** Every worker expands states of the same level, and they all share one seen
   set.

### Example

The lost update's `read` action (RFD0001):

```spock
action read(self, p: Proc) -> State {
    require self.pc[p] == Read;
    Self { ..self, pc: self.pc.update(p, Write), reg: self.reg.update(p, self.x) }
}
```

`next` has `any p: Proc { any { self.read(p), self.write(p) } }`, so `read` runs in a loop
over the two atoms of `Proc`, and compiles to, in effect:

```rust
let pc = cur[PC];                            // a word: a Map<Proc, Pc>
if map_get(pc, p)? == READ {                 // READ is an immediate word
    next[PC] = map_set(pc, p, WRITE);        // interned once for each new map
    next[REG] = map_set(cur[REG], p, cur[X]);
    next[X] = cur[X];                        // the update doesn't name x: copied
    emit(&next);                             // hash, then insert into the seen set
}
```

Slice 4 gives `pc` and `reg` a slot per process, so `map_get` is a load and `map_set` a
store:

```rust
if cur[PC + p] == READ {                     // p's slot, from p's index
    next[PC + p] = WRITE;                    // nothing is interned
    next[REG + p] = cur[X];
    emit(&next);                             // the slots not written are copied
}
```

Packing those slots into bit fields makes them a shift and a mask.
`crates/spock_engine/bench/lamport_native.rs` is a whole spec written that way. It is what
the compiler should produce.

### Diagram

```mermaid
flowchart LR
  IR[spock_ir::Program] --> K[constants, run once]
  K --> C[compile: steps, functions, predicates]
  C --> L[layouts from declared types]
  L --> B[register bytecode]
  B --> VM[VM]
  B --> MC[machine code, by Cranelift]
  VM --> S[parallel search over one seen set]
  MC --> S
  S --> R[Report]
  O[oracle, RFD0003] -. compares with TLC .-> R
```

## Reference-level explanation

### Architecture and boundaries

`spock_engine` depends only on `spock_ir`. Its API:

```rust
pub fn check(program: &spock_ir::Program, options: &Options) -> Report;

pub struct Options { pub workers: usize, pub progress: bool, pub max_distinct: Option<u64> }

pub struct Report {
    pub distinct: u64,
    pub generated: u64,
    pub depth: u32,
    pub elapsed: Duration,
    pub outcome: Outcome,
    /// The model's temporal properties with a liveness part the check didn't get to, since it
    /// stopped before (RFD0006).
    pub unchecked: Vec<String>,
}

pub enum Outcome {
    Ok,
    /// A model's assumption, TLA+'s `ASSUME`, is false: checked before the initial states.
    AssumptionViolated { name: String },
    InvariantViolated { name: String, trace: Vec<State> },
    PropertyViolated { name: String, trace: Vec<State> },
    /// A behavior: `trace`, then as `ending` says (RFD0006).
    TemporalViolated { name: String, trace: Vec<State>, ending: Ending },
    Deadlock { trace: Vec<State> },
    Error { message: String, span: Option<Span>, trace: Vec<State> },
}

/// A state in a trace, and the action that took the step, with its arguments after
/// `self`. An initial state has neither.
pub struct State { pub action: Option<ActionId>, pub args: Vec<Value>, pub fields: Vec<Value> }

/// A value, decoded from words, to be printed with the program's names.
pub enum Value {
    Bool(bool), Int(i64), Atom(TypeId, u32),
    Struct(TypeId, Vec<Value>), Ctor(TypeId, u32, Vec<Value>), Tuple(Vec<Value>),
    Set(Vec<Value>), Seq(Vec<Value>), Map(Vec<(Value, Value)>),
}
```

`Value` mirrors the IR's literals, so the command prints a trace the way the source writes
values. `Outcome::exit_code` gives TLC's exit codes: 0, 10 for a false assumption, 11 for a
deadlock, 12 for an invariant, 13 for a step or temporal property and 150 for an error.
These are the actual outcome's codes: on main the suite commands grade the outcome against
the model's `expect` by default and give these codes with `--ignore-expect`
([RFD0021](RFD0021-unified-suites-and-proof-progress.md)). The command owns printing and
`--json` (RFD0003). A range violation is an invariant
violation named after the field and its type, `State.pc: 0..=2`.

Modules: `word`, `store` and `order` (values); `rt` (operations on them); `types` (range
checks); `properties` (the safety parts of temporal properties); `code` and `compile` (the
bytecode and the compiler); `vm`; `seen`, `search` and `split` (the search, and `init`
split among workers); `layout` (a state's slots); `report`.
Still to come: `native` (slice 5).

### Values are words

A value is a 64-bit word: an 8-bit tag and a 56-bit payload. Types are static, so a word
says how to read it, not its type.

- **Immediate values.** Booleans; integers of magnitude under 2^55; atoms and constructors
  without a payload, by index. Larger integers are stored in the value table, so each
  integer still has one word. Integers are 64-bit, and overflow is an error (RFD0001).
- **Compound values are hash-consed.** Structs and tuples store their fields in order. A
  constructor with a payload stores its index, then its fields. A set stores its elements
  sorted, and a map its `(key, value)` pairs sorted by key. A sequence stores its elements
  in order. Equal values have equal words, so equality is one comparison, and a state's
  hash is the hash of its words.
- **Order.** Values are compared in RFD0001's order, structurally: equal words are equal,
  immediate words compare by payload, and compound values by length, then element by
  element. A word's bits never decide an order, because the table's ids depend on which
  worker interned a value first. This keeps reports independent of scheduling.
- **The value table** is built like the seen set: per-worker arenas and one lock-free
  index. Values live for the whole run.
- **No lazy values.** A domain such as `RangeSet`, `Subsets` or `Maps` is enumerated where
  it is iterated. Membership in one compiles to a test: `x in lo..=hi` is two comparisons,
  and `s in Subsets(t)` is `s <= t`.

### States

The state is a value of the `State` struct, laid out in slots of one word each. Each field
gets its slots from its declared type (`layout`):

- **A slot per key.** A `Map<K, V>` field gets one slot for each value of `K`, in `K`'s
  order, when `K` has at most 64 values and a value's word gives its index: `Bool`, a range,
  an atom type, a variant whose constructors have no payload, or a tuple of these. A key's
  index is its distance from the range's low end, its index among the atoms or
  constructors, or, for a tuple, its components' indexes, the first the most significant. A
  slot holds the map's value at its key, or `ABSENT`, a word no value has, where the map
  lacks the key. So `self.m[k]` is a load, `self.m.contains_key(k)` a test, and
  `Self { ..self, m: self.m.update(k, v) }` a store, without searching the map or interning
  a new one.
- **One slot** for any other field, holding the field's value.

Code that uses such a map whole, such as `self.m.len()`, a comparison or an argument, builds
it from the slots. Only the state's own fields are laid out. A value anywhere else, in a
register or inside another value, is a word as in slice 3. So a map has one word wherever it
flows, whether its type says `Map<Proc, Int>` or `Map<Proc, 0..=N>`, which RFD0001 treats
as the same type.

**A state outside its types.** A field's slots can only hold a map whose keys are values of
the key type. After `self.m.update(k, v)` with `k` outside a range, the state can't be
laid out. It is outside its types (RFD0001), and that ends the check. The code keeps the
field's map whole while it builds the state, and the checks read it whole. RFD0001's order
still holds: the constraints decide whether the state counts, and then its types fail. A
state outside its types is never stored, so each state has exactly one array of slots, and
two states are equal exactly when their slots are.

Range types are checked on every state found, from slice 3 on (RFD0001). From the declared
types the engine plans what to check in each field: only the parts of its value that can
hold a range, at any depth, through named types, which can be recursive. A field whose type
holds no range is never looked at. In a field with a slot per key, only the values are
checked, since the keys are the key type's values. The checks run before the invariants, in
field order, and a violation is reported as an invariant named `State.f: T`. A constant
outside its range type is an error at its declaration, before anything runs.

`Nat` ([RFD0018](RFD0018-natural-numbers.md)) is not a range and plans no state check: a
`Nat` is never negative by construction. The front end puts a checked conversion,
`Builtin::ToNat`, wherever an `Int` becomes a `Nat`; it compiles to `Op1::ToNat`, one shared
runtime check in machine code and in the VM's loop. A negative value stops evaluation with
an error at the expression, which no constraint hides. A `Nat` is an `i64` word like an `Int`,
so a sum above the signed 64-bit maximum is an overflow error, not a bound of the type.

Still to come in slice 4:

- **Bit fields.** `Bool`, ranges, atom types and variants without payloads, packed into
  shared words. A value outside its range makes the state outside its types, as a key
  outside the slots does now. A slot per key makes a state larger: cf1s_folklore's grows
  from 8 words to 17, and hashing and storing it costs more. Packed, it fits in two.
- **Nested maps** with finite keys, such as `Map<Proc, Map<Proc, Int>>`, with a slot per
  pair of keys.
- **Bit sets.** A `Set<T>` of a finite `T` with at most 64 values.
- **Fewer values built.** A map built whole over its key type, `{ p -> e for p: Proc }`,
  written straight into the slots, and a map keyed by tuples indexed from the components,
  without building the tuple.

### Compiling

- **Constants**, in order. Each is compiled as an expression without a state, made machine
  code, and run once. Its value is a word, a literal in the rest of the code.
- **Steps.** `Yield` emits a state and `Stop` returns. `Let` binds and `OneOf` loops. `Any`
  runs each branch in turn, and `If` and `Match` branch. `Bind` compiles the called action
  in place, with its yields continuing into `then`. If `then` only yields what the action
  yielded, the action's yields are the caller's. Otherwise `then` is a subroutine that
  each yield calls with the successor bound. Actions don't recurse (RFD0001, Validation).
- **Functions.** A function that doesn't recurse is inlined, with its arguments in
  registers. A recursive function is a subroutine with a frame for each call. A recursion
  deeper than the engine's limit is an error (RFD0001).
- **Predicates.** Invariants, constraints, step properties and the view are compiled with
  `self`, and `next`, bound to the state's fields. A whole-state value is built only when
  the code uses `self` as a value.
- **Expressions.** Each operation compiles to one instruction on a known kind of value. An
  operation that fails reports the span of its expression.
- **Loops.** What a loop's iterations don't change is worked out less often, and nobody can
  tell. A `let` or a `require` that reads no local of the loop moves in front of it when it
  can't fail; a `require` moves only past statements and a domain that can't fail either, so
  it hides no error. `any b in B, f in F { require f < b; .. }` tests `f < b` once for each
  `b` and `f`, and the rest of the loop never runs for the pairs it rules out. A costly value
  that has to stay, a quantifier, a comprehension, `choose` or a call, is computed once each
  time the loop around it starts and kept until it starts again. Successors keep their
  order, since a `require` outside a loop rules out the iterations it ruled out inside.
- **Constants** in the code, literals included, are each in a register set when a VM is
  made, which no instruction writes.
- **Domains.** `Domain::Type` enumerates the type's values in order, once, when compiling.
  `choose` takes the first element of its domain, in order, for which its body holds.
- **`enabled(a)`** runs `a` and stops at its first yield.
- **Emit sites.** Each place a state is emitted records the action that names the step, and
  where that action's arguments are: a register, or the current or next state. Actions are
  inlined and registers aren't reused, so the arguments are still there at the emit. A step
  is named by the innermost action it reaches through tail calls on `self`, as TLC names a
  step by the innermost disjunct it went through. A call on a state another action made is
  part of that action's step: `let s = self.a(n); s.b()` is named by the action it is in,
  as TLC names `A \cdot B` (decided with the syntax session and by Leo, 2026-11-29; until then, the
  action whose body yielded the state named it).

### Machine code

Cranelift translates the finished bytecode into one function (`vm/native.rs`, slice 5).

- **Starting a run.** A run starts at any entry the search, the checks or the liveness
  check runs, and returns when the run ends, stops or fails.
- **Blocks.** Every instruction a jump can reach starts a block, so nothing dispatches on
  instructions.
- **Returns.** A `Call` or `CallFn` returns through a jump table over the instructions
  after calls, numbered densely. The start of a run goes through the same table.
- **Registers.** They live in the VM's register file, which machine code and the runtime
  share. Keeping a block's registers in machine registers, and writing them back before a
  helper or another block could read them, was tried on 2026-11-30 and was slower: the
  whole model is one function, so Cranelift kept the variables in stack slots of their own
  across the function, and the prologue zeroed them (bakery and boulanger 0.81x). Without
  the zeroing it was 0.92x to 1.03x, so it was dropped. Instead each kind of memory access
  has an alias region of its own, so Cranelift's alias analysis forwards a register stored
  to a load of it after, with no store to the same region between: the registers (64
  regions, by number), the context, the current state, the next state, the loops and their
  epochs, the builders and their words, the whole-field flags, and the store. The current
  state, the context and the store's entries are read-only during a run. An instruction
  that sets a register on a fast path and through a helper joins with the value as a block
  parameter. Apple's cores forward a store to a load well, so it gains 1% to 4%.
- **Calls.** A function's registers, loops and builders are its own. A call saves them
  only when the function is already running, a recursive call, and its return puts them
  back. The VM counts the calls of each function on its frames.
- **What is machine code:**
  - moves, constants, the state's slots, tests and equality
  - the comparisons and sums of small integers
  - starting and stepping through a loop: an `Iter` is a flat `repr(C)` struct, a store
    entry's words or a run of small integers, and a range with an end outside a payload
    is the one start a helper makes
  - building a value: a `Builder` is a `repr(C)` buffer that machine code pushes to while
    it has room, and only growing it or finishing the value calls a helper
  - copying the slots an action leaves as they were into the state it emits
  - a loop's cached values
  - reading, testing and writing the slot of a key in a map field with a slot per key,
    when the key's index follows from its word: a range, an atom or constructor type, or
    `Bool`
  - copying such a field
  - a tuple's fields, a constructor's payload and its `Ctor` word, and the length of a
    set, a sequence or a map, read from the store's chunk tables, which never move
  - membership in a constant set: a bit mask when its elements are atoms or
    constructors of one type, or small integers, within 64 of each other, and otherwise
    a compare with each of up to 8 elements
  - membership in a set of up to 128 elements, four words to a branch, and a lookup or key
    test in a map of up to 32 pairs, by a scan for the word: equal values have equal words
- **The slow paths.** A slot is read in machine code only if the state doesn't hold the
  field whole and the key is one of the field's keys. Otherwise a helper does it, and
  reports a missing key. A larger set or map is searched by a helper too, which compares
  immediates inline.
- **Helpers.** Everything else calls an `extern "C"` helper that does the instruction, with
  the VM's own state and the runtime.
- **Profiles.** With `SPOCK_PERF_MAP=1`, the engine writes where each instruction's machine
  code is to `/tmp/perf-<pid>.map`, the format profilers read for code made at run time, so
  a profile names the bytecode instructions that take the time. Code Cranelift adds
  without a source location (moves, spills, values moved out of their instruction) goes
  with the instruction before it. It writes the code itself
  to `/tmp/perf-<pid>.code`, after its address, so a disassembler can annotate it. macOS's
  `sample` merges the addresses in machine code, and Instruments' Time Profiler
  (`xctrace`) doesn't: each sample's frames have exact addresses.
- **Panics.** A helper that panics returns a code instead of unwinding through machine
  code. The run raises the panic again in Rust, so the search reports it as it reports any
  other.

The first cut was implemented on 2026-11-29. It passed every engine test, and the oracle
sweep gave the VM's answers on every pair. On 2026-11-30, after every engine test and the
oracle's 179 models gave the same answers on both, the VM's loop was removed: machine code
runs everything, constants included. The VM's state (registers, loops, builders, frames)
and its operations stay, as what machine code and the helpers share. On 2026-12-03 the
loop came back on those operations, for wasm, where no code may be made at run time
(RFD0011). Machine code still runs everything wherever it can be made.

### The search

The search goes breadth first, one level at a time:

- **Levels.** Workers claim chunks of the frontier, and expand each state with the
  compiled `next`. A successor that fails a constraint or a step constraint isn't counted
  or explored, but it is checked, as TLC does (RFD0001): its types, the invariants, and the
  step properties of the step into it. Every other successor goes into the shared seen
  set, and a new one has its types and invariants checked. Every step that changes the
  state has the step properties checked, into new, seen or excluded states. A state whose
  `next` yields nothing, before constraints, is a deadlock when the model checks for
  deadlocks.
- **Batches of successors.** A worker looks up a state's successors in the seen set up to
  16 at a time, in the order it found them. A successor's key, under a symmetry its least
  renaming, is worked out when it is found, so its slot starts loading from memory then,
  and the lookup comes after the next ones are found. The table is large and a slot is
  anywhere in it, so a lookup that waits for memory costs more than finding a successor.
  The first successor that stops the search, by its position, still decides what it
  reports. An error finding a successor comes after the ones found before it are looked
  at.
- **Checks of what a step changed.** A state the search explores is within its types and
  holds every invariant and constraint, since one that doesn't is reported or excluded. So
  a successor is checked only where its step changed it. Its types are checked in the
  slots whose words differ from its parent's. An invariant or a constraint runs again only
  if the step changed a field it reads. The compiler notes the fields each predicate of one
  state reads, from the code's loads of fields and of keys; a predicate that uses the state
  as a value, or passes it to a recursive function, reads every field. Step properties and
  step constraints run on every step. Initial states are checked whole. Without a
  symmetry, a successor already in the seen set isn't run through the constraints again:
  it held them, without an error, when it was stored. Under a symmetry the state stored is
  a renaming, which an asymmetric constraint may exclude.
- **Initial states** are found on every worker. Each runs `init` whole, and its split
  points are units, each run by the one worker that claims it from a shared counter. A
  split point is an iteration of an outermost `one_of` of `init` (also in the actions it
  calls), or an emit outside any. Workers reach the same split points in the same order,
  since `init` reads only constants. A loop with a choice inside and fewer than 64
  iterations per worker, counting the loops around it, isn't split; its inner choice is.
- **Growing.** The seen set and the value table double between levels. Within a level, a
  worker that finds either more than half full asks for growth. Every worker parks, and
  the last one grows the tables. The rehash runs on as many threads as there are workers,
  since their cores would wait otherwise: threads claim runs of entries, and put each in
  the new table with a compare-and-swap on its slot.
- **Hashes.** The seen set and the value table hash words as wyhash does: a multiply folds
  two words, and two lanes of four words don't wait for each other.

Reports are deterministic, and in TLC's order:

- **Positions.** Each state found has a position: its parent's place in the frontier and
  its place among the parent's successors. An initial state's position is its unit and its
  place in the unit. The seen set keeps the least position of a state found more than once,
  and each level's new states are sorted by it, so the frontier is in the order one worker
  would find it, whatever the number of workers.
- **Assumptions**, functions of the constants alone (TLA+'s `ASSUME`), are evaluated in
  order before the initial states, as TLC evaluates its assumptions. The first false one
  stops the check, with no states; one whose evaluation fails is an error at its place.
  They come before the checks of the symmetry (RFD0007) and its refusal of liveness, which
  TLC doesn't make.
- **A complete run** reports the distinct states, the depth, and the states generated:
  the initial states plus every successor `next` yielded from a reached state. None of
  these depends on order.
- **A run that meets a problem** cuts the level at the problem's parent: states after it
  aren't expanded, those before it are. It reports the problem with the least position,
  and the counts up to it, as TLC's single worker would. The depth is that of the deepest
  state counted, as TLC's: a new state that breaks an invariant counts; a state the
  constraints exclude, or a step into a state already seen, doesn't.
- **Traces** walk back through each state's parent. Each step names its action: the
  engine runs `next` on the parent again, stops at the successor's place, and reads the
  emit site's action and arguments.

### Temporal properties

The engine checks the safety parts of a temporal property, as TLC checks a `PROPERTY`
(`SpecProcessor.processConfigProps`). It splits the property into parts at `&&`, and at
`all`, whose domains are constants. Then:

- **A part about the first state alone**, with no `always`, `eventually` or `leads_to` and
  no step, is checked on every initial state, after the invariants, as TLC checks its
  implied inits. An initial state the constraints exclude is checked too. A violation is
  `TemporalViolated`, with the initial state as its trace. A refinement's initial states
  (RFD0005) are such a part.
- **`always(p)` of a state formula** is an invariant, and its violation an invariant's.
- **`always(p)` of a step formula** is a step property, checked on every step that changes
  the state: TLA+'s `[][p]_state`.
- **Any other part is liveness**, checked after the search on the graph it found
  (RFD0006). If the search stops first, at a violation, the report lists the property as
  unchecked. `p ==> always(q)` is liveness too, since TLC checks it as a formula of the
  whole behavior, with its liveness checker.

Each part checked becomes a function of the program, `fn(self: State) -> Bool` or
`fn(self: State, next: State) -> Bool`, named after its property, so the compiler and the
search treat it as they treat the model's own predicates. The property's binders become
the function's locals after the states.

### Errors

An error stops the check. The report has the message, the span of the expression that
failed, and the trace to the state being explored. A construct the compiler doesn't
support yet is an error at compile time, with its span.

- **What is built at once is bounded:** 2^24 elements (`MAX_ELEMENTS`). A range of more is
  an error when it is built, and when it is counted, though its bounds say how many it has
  and no set is built for that; a membership test and a loop over it build nothing either,
  and take any range. Every value a check builds is kept until it ends, so a loop that
  counted a range each time round by building it kept 128 MB a turn (the residual of
  P2-AY). What a loop does build, a union with a range say, is still kept: nothing bounds
  the values of one evaluation together. A comprehension over a range, or over several
  binders, is an error if its set or map has more elements (the audit's P2-AY: it looped
  over the range without the range's check, and collected any number). The limit is on the
  set, not on the loops: the builder drops duplicates when it holds 2^25 words and goes on if
  what is left fits, so its memory stays bounded and a filter or a value that leaves fewer
  elements passes. A comprehension over a collection that exists is no bigger than it and is
  never refused, so it can still leave a loop. A union or a concatenation is as big as its
  operands, and isn't checked. `tests/build_limit.rs` checks each on both backends.

### Invariants

- **The same report**, whatever the number of workers. Every engine test runs its model
  with 1 and 4 workers and compares the reports exactly, traces included.
- **One word per value.** Two values are equal exactly when their words are.
- **One array of slots per state.** Two states are equal exactly when their slots are. A
  state outside its types is reported, never stored.
- **Moving code changes no answer.** A statement leaves a loop only if it can't fail, and a
  kept value is kept only while nothing it reads changes. `tests/loops.rs` checks each
  operation that can fail, and values kept across loops of each kind and depth.
- **Every read of the state is noted.** A predicate of one state reads only the fields the
  compiler noted for it, so in a successor that changes none of them it holds as it did in
  the parent. `tests/reads.rs` reads a field in each way the code can.
- **Each state once.** The seen set stores each state once, whole, and compares states
  word for word, so two states are never taken for one.
- **TLC's answers** on every port, by the oracle (RFD0003).

### Compatibility and migration

`spock_engine::check` takes a `spock_ir::Program` in place of the prototype's model, and
`--engine` is gone (RFD0001).

### Security, privacy, and observability

Machine code is mapped by Cranelift's JIT module, and is executable only once it is
finished and no longer writable. With `--progress`, a run prints the
compile time, the layout of each field, and states per second for each level.

### Rollout and validation

1. **Slice 1, done.** The seen set, and the ceilings measured above.
2. **Slice 2, done.** Words and the value table, bytecode with one generic word per
   variable, the VM, and the parallel search, compiled from the prototype's TLA+ IR. Its
   results are under Motivation. Its compiler went with the TLA+ front end (decided by
   Leo, 2026-11-29).
3. **Slice 3, done.** Compile `spock_ir` for safety: `init`, `next`, invariants, step
   properties, constraints, step constraints, range types and deadlock. Spock's values and
   order, errors with spans, traces naming each step's action and arguments, reports in
   TLC's order, and initial states on every core. A model's temporal properties are listed
   as unchecked, and the rest of it is checked. From 2026-11-29 the safety parts of
   temporal properties are checked too (Temporal properties). The engine's tests check
   small `.spock` specs and hand-built programs against brute-force enumerations and
   TLC's answers, with 1 and 4 workers, and mutation checks show they catch the faults
   they are for. The oracle
   compares the engine's answers with TLC's on every pair in `specs/pairs.json` (RFD0003).
4. **Slice 4, in progress.** Layouts from declared types. Done: a slot per key for maps
   with few, finite keys. Next: bit fields, nested maps, bit sets. Target: within 5x of
   hand-compiled code on one core.
5. **Slice 5, in progress.** Machine code, through Cranelift (The backend, Machine code).
   Target: within 3x of hand-compiled code, and 100x TLC with all cores on the large
   models. The VM's loop was removed on 2026-11-30, once machine code gave the same
   answers on every pair, as the oracle checks. It came back on 2026-12-03 for wasm
   (RFD0011).
6. **Symmetry and views** (RFD0007), from 2026-11-29, before slice 5. Liveness under
   fairness, refinement's fairness included, is RFD0006's.

Each slice is measured on the ports of the benchmark models against TLC on the originals,
with 1 and 12 workers, and the raw data is committed. The benchmark models are MCBakery,
MCLamportMutex, MultiPaxos_MC_small, VoteProof, GameOfLife, Paxos/MCPaxos, TLCSailfish1,
cf1s_folklore, SlushMedium, MCBoulanger and, from 2026-11-29, SimplifiedFastPaxos's
FastPaxos: a consensus model of 3,043,684 states that the oracle passes, checked without
symmetry, as its port is.

## Drawbacks

- Interned values aren't freed during a run.
- Cranelift is a large dependency, and its compile time is milliseconds per model, where
  an emitter of our own would take microseconds.
- Keeping TLC's order costs a position for each state, an atomic minimum when a state is
  found twice in a level, and a sort of each level's new states.
- With one engine, nothing in the tree checks the engine's meaning but its tests. The
  oracle compares it with TLC on the ports, and the engine tests pin RFD0001's rules.

## Rationale and alternatives

### One engine (decided by Leo, 2026-11-29)

The prototype kept the interpreter as the oracle and as a fallback. That is a second
implementation of the meaning to keep right, and every construct had to work in both. TLC
is now the oracle, from outside (RFD0003), and the engine runs everything.

### The backend (decided by Leo: Cranelift, 2026-11-29)

| Option | Code | Compile time | Dependencies | Work |
|---|---|---|---|---|
| Own emitter, AArch64 first | as good as we make it | microseconds | none | most |
| Cranelift | good, from a mature optimizer | milliseconds | Cranelift's codegen, frontend, jit, module and native crates, and theirs | least |
| Generate Rust, run rustc | LLVM's, as in the ceiling program | seconds per spec | a Rust toolchain wherever spock runs | little |
| The VM only | a dispatch for every instruction | none | none | none |

Decided by Leo, 2026-11-29: **Cranelift**. It compiles the bytecode to AArch64 and x86-64
machine code at run time, and does the instruction selection, register allocation and
encoding that an emitter of our own would have to. On 2026-11-29 Leo allowed a crate
wherever it makes life easier and isn't core domain: the language's meaning, the engine's
search and the parity rule are; generating machine code isn't. Its milliseconds of
compile time are small next to a check.

This replaces the decision of 2026-11-28, **our own emitter**, AArch64 first. That one
followed from Leo's rule then of no new dependencies, which was the only reason to prefer
it. The VM stayed as the reference for the machine code until the two gave the same
answers, and its loop was removed then (2026-11-30).

### TLC's order (not required, kept for now)

Decided by Leo, 2026-11-29: spock must give results equivalent to TLC's, and it may give
up TLC's order to get there, as long as it is just as correct. RFD0003's parity rule says
what must match. Also decided by Leo, 2026-11-29: spock doesn't need to report problems in
TLC's order, as long as it gives the same results: the verdict, the distinct states, the
depth and the shortest counterexample's length. Another order may replace TLC's if it
keeps those results and stays deterministic (below). Slice 3 keeps TLC's order for now:

- **It is deterministic.** Positions come from the frontier's order and each state's
  successors, not from scheduling, so the report is the same with any number of workers,
  and the cache (RFD0002) keeps the same answer.
- **The engine needs positions anyway.** Traces name each step's action by re-running
  `next` to the successor's place, and the initial states found by several workers are put
  in order by them.
- **It matches more than parity asks.** Spock reports the problem TLC reports, with TLC's
  counts up to it, so the oracle sees the same counterexample.

The alternative, a fixed rule over the whole level (the shortest trace, then the kind of
problem, then the least state), costs finishing the level and re-expanding the levels a
trace crosses, and can report a different problem than TLC from the same level.

### Deterministic reports, not the first problem found

Reporting the first problem a worker finds is cheaper, but which one is first depends on
scheduling. The report would change between runs and with the number of workers, and the
cache (RFD0002) would keep whichever came first. Cutting the level at the problem's parent
costs expanding the frontier states before it, only on failing runs.

### Exact states, not fingerprints (decided by Leo, 2026-11-30)

TLC keeps a 64-bit fingerprint of each state in place of the state. A lookup then compares
8 bytes and never reads a stored state, and the seen set is smaller. But two states
can share a fingerprint, and then the second is taken for the first. It isn't explored,
and neither is anything only it leads to, so a check can miss a bug and its counts are off.
Among n states, the chance that any two share a fingerprint is about n²/2^65:

| States | Chance of a collision |
|---|---|
| 7.9 million (boulanger) | 1 in 600,000 |
| 59 million (elevator's `safety_large`) | 1 in 10,600 |
| 1 billion | 3% |
| 5 billion | 49% |

Decided by Leo, 2026-11-30: no fingerprints, since they affect correctness. The seen set
compares states word for word. The cost is at most the seen set's share of a check, about
a tenth in the profiles, and the memory to keep every state found.

### Other alternatives considered

- **Caching transitions**, as LTSmin's PINS does. It remembers each action's result for
  the fields it reads. That helps when actions read little of the state, and it needs the
  dependency analysis this compiler does anyway. It could come later, on top.

## Prior art

- **SPIN** generates a C verifier for each model, and stores packed state vectors. The
  code specific to the model is what makes it fast.
- **LTSmin** runs a language-independent successor interface (PINS) over multi-core,
  lock-free hash tables. Laarman, van de Pol and Weber, "Boosting multi-core reachability
  performance with shared hash tables" (FMCAD 2010). The seen set follows that design.
- **Murphi** bit-packs states and reduces symmetry.
- **TLC** fingerprints states (`FP64`) and keeps its queues on disk.
- **Hash-consing.** Filliâtre and Conchon, "Type-safe modular hash-consing" (ML Workshop
  2006).
- **Cranelift,** the Bytecode Alliance's code generator for Wasmtime and rustc's
  `cranelift` backend: fast compilation of an SSA IR to AArch64 and x86-64.
- **Copy-and-patch.** Xu and Kjolstad, "Copy-and-patch compilation" (OOPSLA 2021). It
  emits machine code from templates prepared when the compiler is built, without a code
  generator at run time.

## Unresolved questions

### Before acceptance (for Leo)

None. The rule for reporting problems was settled by Leo on 2026-11-29: TLC's order isn't
required, so long as the results are the same (Rationale: TLC's order).

### During implementation

- How deep a recursion may go before it is an error: 100,000 calls (RFD0001).

### Out of scope

- Partial-order reduction, and storing states on disk.

## Future possibilities

The cache (RFD0002) can keep compiled code and layouts between runs, keyed on the IR.
With actions compiled, caching transitions and partial-order reduction become analyses of
the compiled program.
