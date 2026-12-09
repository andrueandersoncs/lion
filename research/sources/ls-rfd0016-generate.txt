# RFD0016 - Model-derived test generation

- Feature Name: `test-generation`
- Status: Draft
- Authors: Josh Vera, Leo Ostera
- Start Date: 2026-12-06

## Summary

Reuse Josh Vera's coverage transforms and Spock's existing breadth-first search to
find concrete inputs for implementation tests. Put a discovery-first interface,
`spock generate`, over that machinery: enumerate model-derived opportunities
without searching, then search a selected opportunity or criterion. Keep every
planned opportunity visible when it is unreachable, unsupported, undefined, or
not reached before a budget stops the search. An agent supplies the API mapping,
independent observations, implementation-specific assertions, and controls.

This is an integration proposal, not a claim about the released v0.13.0 binary.
The first library slice exposes action witnesses; the command and guard/write
transforms are subsequent slices. Conditions, value partitions, case-file
management, shrinking, random walks, monitoring, and a new release are outside
this integration's initial scope.

## Motivation

An action witness may execute `promise` without distinguishing `>` from `>=` or
checking that a refused request changes nothing. An input at a guard boundary,
and an input where a plausible wrong write differs, exercise different aspects
of the contract. Neither is a test until real code runs and somebody observes it.

The useful unit for an agent is an opportunity with a source predicate, types,
status, and replay inputs—not generated domain prose or a predicted state
masquerading as an observation. Discovery must not hide goals merely because
search could not reach them.

## Guide-level explanation

The proposed flow is:

```sh
spock generate consensus.spock --model three --json
spock generate consensus.spock --model three --test ID --json
```

The first command lists structural opportunities. The second asks for one
opportunity's replay facts. Full selected-criterion search is explicit with
`--search`; `--criteria actions`, `--criteria guards`, and `--criteria writes`
select supported families, with actions always included. Selection may search
all goals in the requested families; it does not promise a goal-directed solver.

A reached guard opportunity supplies a prefix of action/argument inputs and a
trigger that the model refuses at that witness. An agent maps these to the real
API, configures a fresh implementation from the model's constants, executes the
prefix, and observes replies and state immediately after each operation. The
trigger's refusal must not change any observed field, including unchanged peers.

An allowed trigger is not permission to manufacture observations from the model.
`spock trace` checks actual observations, with its existing supported-fragment
and partial-observation semantics. Exact enabled/refused assertions need a unique
current model state and an exact API mapping; an existential replay witness is
not a universal guarantee for nondeterministic implementations. A trace match
alone does not detect an implementation that incorrectly refuses an enabled
input. The test must check that response when enabledness is exact.

## Reference-level explanation

### Action witnesses

`spock_engine::cover_actions` checks the original model, then replays reachable
frontiers in breadth-first order to retain a shortest concrete witness for each
step action. It shares the existing compiler, state store, VM, trace reconstruction,
and property checks; it is not a second model checker. Ordinary `check` does not
collect coverage and must retain its answers and counters.

A witness includes its initial state for library consumers. Generated replay
inputs exclude Init and never contain predicted state. Under symmetry the
witness retains the actual atoms in a real behavior, rather than canonicalizing
each state independently. State and step constraints filter coverage just as
they filter search. Missing goals after a complete constrained search are
unreachable **within those constraints**, not globally unreachable.

An explicit state-limit stop retains witnesses only from fully expanded levels;
it does not expand the final frontier after the stop. `Coverage::complete` is
false, and a missing goal has `Status::BudgetExhausted`, never `Unreachable`.
`depth` counts input steps searched completely, not wall time. Evaluation errors,
violations, failed assumptions, and unsupported properties do not become partial
successes. The original model-check report remains available alongside coverage.

### Guard and write opportunities

Josh's guard transform adds stuttering probe actions alongside the original
bindings in `next`, with identical argument domains. A unique-cause goal negates
one guard while keeping the others, and requires the original action to be
disabled. Conjunctions are split into separate conditions. If the unique-cause
probe is undefined, a separately identified short-circuit form can ask about the
guards before the failure. Budget exhaustion must not silently change the form.

Write goals distinguish an enabled action's actual write from selected plausible
wrong writes, including boundary changes, opposite extrema, dropped conditions,
retained old values, and initial-value reads. Undefined mutations are not proof
of unreachability. A finite candidate cap must report truncation rather than
silently claiming to enumerate every mutation.

Probe searches clear properties on their private augmented program: a synthetic
stutter must not fail an implementation property. The original model is checked
separately and its result is never replaced by the probe search's result. Do not
claim that synthetic probes are real implementation inputs.

### Inventory and identity

The command's versioned JSON contains source byte ranges and text, model and
source identity, action parameters, constants, observation-field types, supported
criteria, limits, search scope, and typed opportunity statuses. These are facts
from the parsed source and IR. IDs must remain unchanged between discovery,
selection, and capped/full searches of the same snapshot. Reject unknown IDs;
never return an empty passing selection. A content-derived ID may persist across
unrelated edits, but source identity still scopes its meaning and replay inputs.
No cross-revision behavioral-equivalence guarantee follows from an unchanged ID.

Read each source once through the loader's file interface and use those captured
bytes for hashing and snippets. Rereading imports after lowering would associate
an IR from one snapshot with source facts from another. Source capture is local
to the invocation and performs no writes or network requests.

Discovery means `not_searched`, not an unsuccessful search. Searched statuses
distinguish reached, unreachable, unreachable within constraints, budget exhausted,
undefined, failed, and unsupported. Preserve planned opportunities on failure.
Hidden actions and replays requiring hidden inputs are not directly drivable;
retain them explicitly rather than omitting them. Random models are not replayable
by the deterministic trace checker and must be refused, not approximated.

Fixed instructions may explain the testing workflow. Do not invent domain
summaries, bug claims, passing controls, or implementation-specific assertions.
The agent is responsible for these and for its observation adapter.

## Drawbacks and alternatives

- Separate discovery, model checking, and probe searches cost additional time.
  Prefer the simple, auditable implementation first; combine searches only when
  their statuses and fallback semantics stay equivalent.
- Coverage is relative to a finite model, bindings, constraints, criteria, and
  mutation operators. It neither covers every code path nor proves an arbitrary
  implementation correct. A surviving defect is not evidence of correctness.
- Replaying an ordinary invariant counterexample needs less machinery, and
  remains useful for a particular known scenario. It does not enumerate missing
  guard and distinguishing-write opportunities.
- Importing the contributor's entire branch would also import unrelated engine,
  language, storage, and command changes. Instead integrate focused slices with
  source attribution and native/VM regression tests.
- Generating natural-language test descriptions would be convenient, but would
  blur mechanical facts and interpretation. Leave interpretation to the agent.

## Validation and rollout

Before landing engine changes, compare ordinary model-check answers with a
preserved baseline. Test exact witness actions, arguments, final states,
shortest lengths, stutters, constraints, symmetry, failures, and budget stops.
Run native and VM paths, workspace tests, and Clippy in bounded groups. A
prepared command or interrupted batch is not a passing gate.

For the command, test deterministic discovery, identity across all search modes,
source slices including imports, unknown IDs, unsupported criteria/actions,
truncation, failed model checks, and input-only replays. Compare generated
Paxos replay cases and the same implementation mutation fixture against the
pinned contributor version. Compile failures and timeouts are not mutant kills.
No detection improvement or authoring-effort advantage is assumed.

## Prior art and attribution

Josh Vera's [test-generation branch](https://github.com/joshvera/spock/tree/test-generation)
and [RFD0016](https://github.com/joshvera/spock/blob/29aafd168ecec03ec38676c3f18f161478192969/docs/rfds/RFD0016-test-generation.md)
provide the coverage design and implementation foundation. The initial
integration source is commit `29aafd168ecec03ec38676c3f18f161478192969`, including
the action-witness work in `1060a8ae9ab2`. The later
[goal-ID and truncation work](https://github.com/joshvera/spock/pull/35)
informs the interface without implying that the whole branch was imported.
Relevant integration commits include Josh Vera as co-author. The independent
[conformance testbed](https://github.com/joshvera/conformance-testbed)
is the implementation-testing reference, not part of Spock's trusted checker.
