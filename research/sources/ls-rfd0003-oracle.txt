# RFD0003 - The oracle

- Feature Name: `spock-oracle`
- Status: Draft
- Author: Leo Ostera
- Start Date: 2026-11-29
- Updated: 2026-11-29

## Summary

Spock's answers must be equivalent to TLC's (RFD0001). The oracle checks that from the
outside: for each spec ported from TLA+, it runs `spock check --json` on the port, and TLC
and everystate, a second TLA+ checker, on the original, and compares their answers by a
parity rule. It links no spock crate, so it tests what users run. This RFD specifies the
parity rule, the JSON report `spock check --json` prints, the pairs file that lists the
ports, and how the oracle runs TLC and everystate.

## Motivation

Leo decided on 2026-11-29 that spock reads no TLA+, and that "conformance should be an
external oracle that runs a Spock command and a TLC command and verifies the outputs". The
earlier conformance runner linked spock's interpreter and compared it with numbers in the
corpus manifests. It went with the interpreter. Its lessons stay:

- The manifests' depths come from multi-worker TLC runs, where the depth is an estimate:
  EWD840's manifest says 10, and one-worker TLC says 9. The oracle runs TLC itself, with one
  worker.
- A run without a bound can take minutes and gigabytes. The ports are small models.
- Generated-state counts aren't comparable. TLC continues an action once for each witness of
  an `\E`, even a guard's: ACP's makeDecision generates its abort state once for each
  participant that voted no. And a run that stops at a problem has generated whatever its
  order of exploration reached.

Leo also decided that the oracle runs
[everystate](https://github.com/mattzcarey/everystate), a TLA+ checker in Rust that gives
TLC's answers, as an external binary (`--everystate` or on `PATH`). One-worker TLC can't
check every model: bcast_folklore's run filled the disk, and others take hours. everystate
keeps its states in memory and is faster, so it answers where TLC can't, and its answers
beside TLC's check both.

## Guide-level explanation

```console
$ cargo gc build --release -p spock-cli -p spock_oracle
$ target/release/spock_oracle --examples ~/src/tlaplus/Examples
PASS specs/die_hard.spock die_hard: the same problem, after 7 states
       spock:      invariant State::not_solved violated, after 7 states, 14 distinct, 73 generated, depth 7
       TLC:        invariant NotSolved violated, after 7 states, 14 distinct, 73 generated, depth 7
       everystate: invariant NotSolved violated, after 7 states, 14 distinct, 73 generated, depth 7
...
PASS specs/ewd840.spock ring_of_3: the same distinct states and depth
       spock:      no error, 302 distinct, 1817 generated, depth 9
       TLC:        no error, 302 distinct, 2001 generated, depth 9
       everystate: no error, 302 distinct, 2001 generated, depth 9
...
PASS specs/bcast_folklore.spock four: the same distinct states and depth; held to everystate's answer, as TLC gave none
       spock:      no error, 501552 distinct, 9718336 generated, depth 9
       TLC:        not run: the pair runs no TLC, which takes too long on it
       everystate: no error, 501552 distinct, 9718336 generated, depth 9
...
176 pairs: 176 pass, 0 partial, 0 fail, 0 skipped; 1 held to everystate, as TLC gave no answer; everystate disagrees with TLC on 0
```

- `--pairs` names the pairs file, `specs/pairs.json` by default.
- `--spock` names the spock binary, `target/release/spock` by default.
- `--tlc` names `tla2tools.jar`, by default `~/.cache/spock/tlc-deps/tools/tla2tools.jar`:
  the rolling build that tlaplus/Examples' CI downloads, where `bench/` finds it too, so the
  oracle and the benchmarks compare spock with one TLC.
- `--java` names the JVM, by default `$JAVA_HOME/bin/java`, else Homebrew's OpenJDK, else
  `java`.
- `--class-path` adds where TLC finds modules it doesn't ship. Without it, the oracle uses
  what tlaplus/Examples' CI does: the community modules' jar,
  `~/.cache/spock/tlc-deps/community/modules.jar`, with the Java overrides that
  YoYoAllGraphs needs, and tlapm's library, `~/.cache/spock/tlc-deps/tlapm/library`, with
  `TLAPS`, which EWD840, Peterson and Paxos use. It says how to fetch whichever is missing.
- `--everystate` names everystate's binary, `everystate` on `PATH` by default.
  `--no-everystate` runs TLC alone.
- `--filter TEXT` checks the pairs whose paths, or spec and model, contain `TEXT`:
  `--filter "acp_sb.spock ac5"`.
- `--tlc-only` prints TLC's answers, filling the cache, and checks nothing.
- `--baseline SPOCK` checks spock against another build of spock instead of TLC, on each
  pair's model once: the same outcome and unchecked properties, the same distinct states and
  depth, and a counterexample as long. Counts at a violation are compared too, since a
  report doesn't depend on the number of workers (RFD0004); generated states aren't, since
  they count work, not an answer. A model that differs says how: "distinct states, 14
  against 20". It runs no TLC and needs no Examples checkout, so a change to the front end
  or the engine can show in a few minutes that it changes no answer, against main's build,
  before it merges.

The oracle exits with 1 if a pair fails.

### Adding a port

1. Write the port in `specs/`, with one model for each TLC config it covers.
2. Add an entry to `specs/pairs.json`:

   ```json
   { "spock": "specs/ewd840.spock", "model": "ring_of_3",
     "tla": "specifications/ewd840/EWD840.tla", "cfg": "specifications/ewd840/EWD840.cfg",
     "unported": ["TDSpec"] }
   ```

   `tla` and `cfg` are relative to the Examples checkout. `unported` names the config's
   properties the port doesn't check, such as refinements spock can't express yet.
   `"symmetry": false` says the port leaves out the config's `SYMMETRY`. TLC then runs on
   a copy of the config without it, so both check the whole state graph, and the report
   says `without SYMMETRY`. No pair needs it since the engine checks symmetry (RFD0007):
   a port says the config's `SYMMETRY` as `symmetry = [..]`.
   `"action_composition": true` turns on TLC's experimental `\cdot`, as Examples' CI does
   for the models whose manifest lists the feature. `"tlc": false` says one-worker TLC
   takes too long or too much disk on the model: the oracle runs everystate alone on it,
   and holds spock to everystate's answer.

   A config may document models it doesn't check: MCReplicatedLog.cfg lists, in comments,
   specs whose fairness is too weak for Convergence, and ACP_NB_TLC.cfg properties that
   are wrong, "to check that TLC does its job". `"specification": "InsufficientlyFairSpecA"`
   checks that spec instead of the config's, and `"properties": ["AllCommit"]` those
   properties instead of the config's; the checkers run on a copy of the config that says
   so. They are how the oracle shows that spock finds the violations TLC finds, temporal
   ones above all, which the corpus's own configs rarely have.
3. Run the oracle with `--filter` on it.

## Reference-level explanation

### The parity rule

An answer is a kind (no error, a false assumption, an invariant, a step property, a
temporal property, a deadlock, or an error), with the distinct and generated states, the
depth, and the counterexample's length when there is one. Spock's answer is equivalent to
TLC's when:

- **Both explore everything:** the same distinct states and the same depth.
- **Both stop at a safety problem** (an invariant, a step property or a deadlock): the
  counterexamples have the same length. The problems may differ: when several problems
  are equally shallow, which one a checker reports depends on its order (RFD0004).
- **Both find a temporal property violated.** The lassos aren't compared, since neither
  checker promises a shortest one.
- **Both find an assumption false**, before any state. Which one isn't compared: TLC names
  an assumption by its place in the module, and spock by its function.

Generated states are never compared, and nor are the counts of a run that stops early:
both depend on the order of exploration. The oracle skips a pair, without failing it, when
neither TLC nor everystate gives an answer, when the reference finds a temporal or
step-property violation that may be of an `unported` property while spock finds none, or
when the reference finds a temporal property violated and spock's report lists properties
it didn't check. A violation may be of an `unported` property when the checker names it by
that property, or by no property: TLC names a part of a formula by its place, and
everystate by the definition the property expands to, such as `Mapping!Spec` for
`Refinement == Mapping!Spec`. A pass where spock didn't check some of the config's
properties, because the engine doesn't check them yet or the port leaves them out, is a
partial pass (`PART`), which names them. A spock error, or no report, fails the pair.

The reference is TLC's answer. Where TLC gives none, because it failed or the pair says
`"tlc": false`, spock is held to everystate's, and the verdict says so: "held to
everystate's answer, as TLC gave none". Where both answer, everystate is held to TLC's by
the same rule. A disagreement gets its own line, "everystate disagrees with TLC: ...", and
a count in the tally, but fails no pair: it's a question about one of the two checkers, not
about spock.

### The report

On main, `spock check --json` prints one actual report per selected case as JSON lines,
including multi-model files and directories. The CLI adds `expected`,
`expectation_matched` and `passed`; default exits grade expectations by RFD0021, so an
expected violation can exit 0 without changing `outcome`. A raw-outcome consumer must use
`--ignore-expect` for 0/actual success, 10/false assumption, 11/deadlock, 12/invariant,
13/property and 150/error. `spock_oracle` selects that flag when supported and preserves
older baselines' raw interface. It compares actual reports, not regression grades.
The following is the underlying version-1 engine payload; CLI assessment fields are
additive. `spock test --json` is a separate version-1 aggregate contract.

```json
{
  "version": 1,
  "spec": "specs/lost_update.spock",
  "model": "two_procs",
  "outcome": { "kind": "invariant", "name": "State::no_lost_update" },
  "distinct": 12,
  "generated": 13,
  "depth": 5,
  "seconds": 0.04,
  "unchecked": [],
  "trace": [
    { "action": null, "args": [], "state": { "x": 0, "pc": [["a", "Read"], ["b", "Read"]], "reg": [["a", 0], ["b", 0]] } },
    { "action": "State::read", "args": ["a"], "state": { "x": 0, "pc": [["a", "Write"], ["b", "Read"]], "reg": [["a", 0], ["b", 0]] } }
  ]
}
```

- `outcome.kind` is `ok`, `assumption`, `invariant`, `step_property`, `property` (temporal),
  `deadlock` or `error`. A violation has a `name`: the function's, such as
  `State::no_lost_update`. An error has a `message` and a `location`, `{ "file", "line",
  "column" }` or `null`.
- A false assumption stops the check before the initial states, with no states and no trace.
- A spec that doesn't parse or type-check still gets a report: an `error` with no states.
- `unchecked` names the model's properties the engine didn't check all of. The outcome is
  about the rest of the model.
- `unchecked` is empty unless the check stopped before liveness: at a violation, a deadlock,
  an error or `--max-distinct` (RFD0006).
- `back_to`, for a temporal property's violation, is the index in `trace` of the state the
  last state steps back to forever: the last index when the behavior ends stuttering. A
  violation by an initial state has none, and the key is left out.
- `back_step` is that step's `action` and `args`, as a trace entry has them, when the
  behavior loops back to an earlier state. It is left out when the behavior ends stuttering
  or has no `back_to`.
- `trace` is the counterexample, a shortest one for a safety problem, from an initial state.
  Each entry has the state, its fields in declared order, the action that reached it
  (`null` for an initial state or when the engine doesn't say), and the action's arguments
  after `self`. The action is the innermost one the step reaches through tail calls on
  `self`, as TLC names a step by the innermost disjunct it went through, so a composition,
  `let s = self.a(n); s.b()`, is named by the action it is in (RFD0004; Leo's decision,
  2026-11-29).
- Values follow serde's conventions for the Rust types they would be: a `Bool` or an `Int` is
  a JSON boolean or number, a struct an object of its fields, a tuple, sequence or set an
  array (a set's in spock's value order), a map an array of `[key, value]` pairs, an atom its
  name, and a constructor its name without fields, `{ "Name": { fields } }` with named fields,
  `{ "Name": value }` with one positional field (`{ "Some": 3 }`), and `{ "Name": [values] }`
  with more.
- `version` changes when a field changes meaning; new fields don't change it.

`spock check` may answer from its cache (RFD0002): a check of the same program, with the
same options, by the same build prints the report it printed then, with its exit code, and
says on stderr when it was checked. The report is the same, so the oracle reads it as any
other, and a `--baseline` run against an unchanged build takes seconds.

### The trace report

`spock trace --json` prints the report of checking a trace of a system's run against a
model (RFD0008), as one object in the same way. It exits 0 when a behavior of the model
matches the trace, 12 when an invariant is violated, 13 when a step property is violated,
14 when no behavior matches, and 150 for an error in the spec or the trace, or while
checking it. The oracle doesn't read it; it is for CI and tools.

```json
{
  "version": 1,
  "spec": "counter.spock",
  "model": "two",
  "trace": "run.jsonl",
  "outcome": {
    "kind": "diverges",
    "line": 3,
    "misses": [
      {
        "from": {
          "action": "State::incr", "args": ["a"], "state": { "x": 1, "done": ["a"] }
        },
        "why": {
          "kind": "differs",
          "step": {
            "action": "State::incr", "args": ["b"], "state": { "x": 2, "done": ["a", "b"] }
          },
          "differences": [{ "path": "x", "seen": 1, "spec": 2 }]
        }
      }
    ]
  },
  "states": 3,
  "matched": 2,
  "most": 1,
  "generated": 4,
  "seconds": 0.004,
  "behavior": [
    { "line": 1, "action": null, "args": [], "state": { "x": 0, "done": [] } },
    { "line": 2, "action": "State::incr", "args": ["a"], "state": { "x": 1, "done": ["a"] }}
  ]
}
```

- `outcome.kind` is `matches`, `invariant`, `step_property`, `diverges` or `error`.
  - `invariant` and `step_property` give the violated `name` and the `line` of the trace at
    or before which it failed; `behavior` ends in the violating state.
  - `diverges` gives the `line` of the trace's first state that no behavior explains, and
    `misses`: why its step fails from a few of the states the run could be in before it.
  - `error` has a `message`, a `location` as `spock check`'s, in the spec or the trace, and
    the `line` of the trace the check had got to, or `null`.
- A miss's `from` is that state, as a step of `trace` in `spock check`'s report, or `null`
  at the first line. Its `why` is one of these:
  - `{ "kind": "not_enabled" }`: the line's action isn't enabled there, or, at the first
    line, the model has no initial state.
  - `{ "kind": "arguments", "arguments": [[..], ..] }`: the action is enabled only with
    other arguments, a few of them.
  - `{ "kind": "differs", "step", "differences" }`: no step the line allows matches it.
    `step` is the closest, the one with the fewest differences, or `null` for the stutter.
    Each difference has a `path` as a trace writes one, `pc[a]`, what the line saw there
    (`seen`, `null` when it saw only parts) and what the spec has (`spec`, `null` when its
    map or sequence has nothing there).
- `states` counts the trace's states, and `matched` those a behavior matches, from the
  first. `most` is the most states the run could have been in at one of them, hidden steps
  included: how much the trace left open.
- `behavior` matches the trace, or its first `matched` states. Each entry is a step as in
  `spock check`'s `trace`, after the `line` of the trace it matches, `null` after a hidden
  step.
- Values are as in `spock check`'s report, and `version` changes as its does.

### Running TLC

The oracle runs `java -XX:+UseParallelGC -cp <jar and class path> tlc2.TLC -workers 1
-lncheck final -cleanup -noGenerateSpecTE -metadir <scratch> -config <cfg> <tla>` in a
scratch directory. With one worker, TLC's depth is exact and its counterexamples are
shortest. `-noGenerateSpecTE` keeps TLC from writing trace specs into the Examples checkout.
It reads TLC's answer from its output: the final state counts, the depth, its `Error:`
lines, and the `State N:` lines of the trace.

What TLC prints is cached in `target/spock-oracle/tlc.json`, and the oracle reads TLC's
answer from it each time, so reading TLC's output better needs no new run. The key is a
digest of the spec and config paths, the contents of every `.tla` and `.cfg` file in the
spec's directory, whether the config's symmetry is dropped and action composition is on,
the spec and properties a pair checks instead of the config's, and the jar's and class
path's sizes and times. A run without a verdict (TLC didn't run, or didn't finish) isn't
cached. `--no-cache` ignores the cache.

### Running everystate

The oracle runs `everystate -json -workers 1 -config <cfg> <tla>` in a scratch directory,
with `-cdot` for action composition, on the config TLC checks, or the same edited copy.
everystate gives the same answer with any number of workers; one keeps its run comparable
with TLC's. It prints one JSON object, whose `status` gives the kind: `ok`; `invariant` and
`invariant-init` an invariant; `action-property` a step property; `liveness`, and
`implied-init` for a property false of an initial state, a temporal property; `deadlock`;
`assumption`; `incomplete` no answer; and anything else an error. Its `trace` gives the
counterexample's length.

What everystate prints is cached in `target/spock-oracle/everystate.json`, keyed as TLC's
is, with the binary's size and time for the jar's.

everystate is invoked as an external program, as TLC is; spock links none of it.

### Ownership

The front end owns the oracle, the ports in `specs/` and the report's schema. The engine
owns what the report says: its `spock_engine::Report`.

## Drawbacks

- **Ports by hand.** The oracle compares only what someone ported. A port can be wrong in a
  way that agrees with TLC by accident; the counts make that unlikely for any model with
  more than a few states.
- **TLC is slow.** One worker makes large models slow to check. The cache answers each
  model once, ports stay small, and everystate answers the models TLC can't.
- **Temporal violations are compared only by kind.**

## Rationale and alternatives

- **Compare with the corpus manifests' numbers.** They need no TLC run, but their depths are
  multi-worker estimates and many models have no counts.
- **Link spock and compare in-process.** Faster, but it tests a library, not the command
  users run, and it ties the oracle to spock's internals.
- **Translate TLA+ to spock automatically.** That was `spock import`, which went with TLA+
  support. Hand ports are spock as people write it.
- **Vendoring everystate.** `crates/everystate` was vendored briefly and removed by Leo's
  decision (2026-12-01) so the workspace stays small and `Cargo.lock` stays clean.
- **everystate alone.** It's faster, but TLC is what TLA+ users trust, and the parity rule
  is with TLC.

## Prior art

- **TLC's own test suite** compares TLC with expected outputs of the same specs.
- **Differential testing** of compilers (Csmith) and SMT solvers: two implementations, one
  input, compared outputs. The oracle is the same idea across two languages, with a port as
  the translation.

## Unresolved questions

### Before acceptance

- Whether temporal violations should compare more than their kind, such as which property.

### During implementation

- Bounds for TLC runs (time, states), once ports get large.
- Running pairs in parallel.

### Out of scope

- Comparing traces state by state: the two checkers' values differ in form.
