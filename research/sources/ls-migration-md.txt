# Moving from 0.13.0 to main

This guide targets **unreleased main**, not the published 0.13.0 binaries or the hosted
playground. Use a CLI built from the same checkout as your specs. No newer release
version is assumed here. To reproduce 0.13.0 examples, use the `v0.13.0` checkout and CLI.

## Check a project, not one model at a time

`spock`, `spock test`, `spock check` and `spock prove` share recursive discovery under
`./spec`, explicit files/directories, exact `--model NAME` and substring `--filter SUBSTR`.
An explicit file may contain several models; all selected models run. Libraries discovered
inside a directory are skipped as cases, but an explicitly selected model-less file is an
error. Missing directories and empty selections are errors, not passing empty suites.

```sh
spock check spec/ --workers 2
spock test spec/ --quiet
spock prove spec/ --model bounded
spock fmt --check spec/
```

`--workers N` is one total search/solver budget across the suite, not N workers per model.
Without it, `SPOCK_WORKERS` supplies the budget, otherwise the available core count does.
An explicit flag wins; an invalid environment value is an error. Quiet changes presentation
only: dots/E, unexpected details, then a summary. Full output includes expected failing
traces. Proof progress goes to stderr with real phases and obligation counts, never invented
state counts; quiet and JSON suppress it.

## Separate regression success from the actual answer

All three suite commands grade each model's `expect`. A model with
`expect = invariant(State::below_two);` passes its regression test when that invariant
really fails. Its actual report still says `invariant` and retains the counterexample.
A suite pass is **not** a claim that every selected model is safe.

| Interface | Exit policy |
| --- | --- |
| Default `check` / `prove` | 0: all expectations match; 1: unexpected semantic answer; 15: incomplete/unknown; 150: source/checker/infrastructure error |
| `test` | Existing aggregate contract: 0: all cases match; 1: a case fails, including case errors; 150: selection/discovery or infrastructure failure |
| `check --ignore-expect` / `prove --ignore-expect` | Actual outcome exits, including 10/assumption, 11/deadlock (check), 12/invariant or proof obligation, 13/property, 15/unknown and 150/error |

Use `--ignore-expect` in scripts that inspect raw verdicts or require the old exit codes:

```sh
spock check spec/main.spock --model bug --ignore-expect --json
```

Check/prove JSON is **JSON lines**, one actual report per selected case, with additive
`expected`, `expectation_matched` and `passed`. Do not parse several lines as one JSON
object. `spock test --json` keeps its version-1 aggregate document. `spock trace` does not
use `expect` to turn a bad observation into a match; its exit policy is unchanged.

Unknown, unchecked requirements, errors and empty proof scope do not pass expectation
grading. An induction counterexample (CTI) is not necessarily reachable. Bounded triage
can exhibit a reachable witness; not finding one within a depth is not an unreachability
proof. Current proof grading recognizes matching initiation failures as reachable violations;
consecution CTIs remain incomplete for an expected violation even if separate triage reaches
the pre-state. The report retains both the failed obligation and the triage evidence. Raw mode preserves actual exits, not a stronger completeness guarantee.

## Use `exists` for Booleans, `any` for steps

Replace Boolean existential `any` with `exists`; `all` and `choose` keep their meanings:

```text
0.13.0: any p: Proc { self.ready[p] }
main:   exists p: Proc { self.ready[p] }
```

Nondeterministic actions still use `any`. Bound alternatives may be flat:

```text
any p: Proc { self.send(p), self.retry(p) }
```

Every arm starts from the same state. A `require` or `let` inside one arm stays in that
arm; do not hoist it to an enclosing block. `spock fmt` can flatten the redundant spelling
`any p: Proc { any { a(p), b(p) } }` when scope and comments permit. It does **not** infer
which old Boolean `any` expressions should become `exists`; migrate those deliberately.

## Use `Nat` for nonnegative values

`Nat` includes zero. Rename an existing user-defined alias called `Nat` before adopting
the new built-in. `Nat + Nat`, multiplication, division and remainder preserve Nat;
subtraction and negation return Int. Crossing from Int into Nat is checked, including
nested supported values and explicit `.to_nat()`: negative values are errors, not clamps
or wrapping conversions. `len()` remains Int.

SMT uses unbounded naturals. CPU checks use the existing signed i64 representation and
report overflow; enumerating all of Nat is unsupported. Use finite ranges or sets for
binders. Packed GPU lowering declines Nat and the CLI reports its CPU fallback. A generated
TypeScript `number` declaration is not a proof of nonnegativity or exact large integers.
See [RFD0018](rfds/RFD0018-natural-numbers.md) for boundary/conversion restrictions.

## Resolve imports from one root

`use lib/counter as counter;` names `lib/counter.spock` under one fixed source root, not
relative to each importing file. The default is the nearest containing directory named
`spec`, otherwise the entry file's directory. `--root DIR` overrides module resolution;
for suite commands without paths it also selects DIR. Module paths are slash-separated
identifiers with an implicit `.spock` suffix, not arbitrary filesystem paths. Absolute
module paths, `..`, escaping links and cycles are refused; shared dependencies are allowed.

A complete project using the new syntax:

```rust
// spec/lib/counter.spock
struct State { count: Nat }
impl State {
    action init() -> State { State { count: 0 } }
    action advance(self) -> State {
        require self.count < 2;
        Self { count: self.count + 1 }
    }
    action next(self) -> State { any { self.advance(), self } }
    fn represented(self) -> Bool { exists n: 0..=2 { n == self.count } }
    fn below_two(self) -> Bool { self.count < 2 }
}
```

```rust
// spec/main.spock
use lib/counter as counter;
model bounded {
    init = counter::State::init;
    next = counter::State::next;
    invariants = [counter::State::represented];
    deadlock = false;
}
model bug {
    ..bounded;
    invariants = [counter::State::below_two];
    expect = invariant(counter::State::below_two);
}
```

From that project's root, the four commands above check both expectations, run the quiet
suite, prove only `bounded`, and check formatting without writing. A formatter check may
exit 1 until you run `spock fmt spec/`; formatting is not a model check.

Library integrations can use `spock_types::Entry` / `load_entry` with an explicit
`SourceRoot` and `Files` reader. Existing published loader signatures remain thin adapters
to the same graph loader. `Files::read` is unchanged; `identity` defaults to lexical identity
for logical in-memory readers. Alias/link-aware readers must override it with resolved
identities and typed `FileIdentityError`s to enforce their root contract. Root inference
uses `SourceRootError`, preserving the underlying I/O cause. See
[RFD0020](rfds/RFD0020-rooted-modules.md) for API and filesystem limitations.

## Keep implementation observations independent

`spock generate FILE --model NAME --json` lists actions, guards and writes without
searching. Add `--search` or select a snapshot-scoped `--test ID` to search within the
budget. Save replay inputs, not predicted states; then observe the real implementation
and pass those observations to `spock trace`. Keep unsupported, truncated and unreached
opportunities visible. A finite replay match does not prove all executions, liveness or
complete capture. See [test generation](rfds/RFD0016-test-generation.md) and
[trace validation](rfds/RFD0008-trace-validation.md).
