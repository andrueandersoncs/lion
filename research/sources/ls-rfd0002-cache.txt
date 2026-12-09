# RFD0002 - Never re-run an unchanged check

- Feature Name: `result-and-state-space-cache`
- Status: Draft
- Author: Leo Ostera
- Start Date: 2026-11-26
- Updated: 2026-11-29 (after the pivot: results keyed on the lowered program, in two stages)

## Summary

Spock keys every result by everything it depends on: the spock build, the
model it checked as the front end lowered it (every file the model was lowered
from), and the run parameters that can change the answer. It keeps results,
and later explored state spaces, in a content-addressed cache built from the
mechanisms of `oxc_cache` (from the `oxfmt --cache` work): BLAKE3 digests, a
checksummed and atomically written cache directory, a store bounded by
generations, and the build's binary digest. If nothing the result depends on
changed, spock prints the earlier answer without exploring. In a second stage,
if only the invariants changed, it checks the stored states instead of
exploring again.

Implementation status: stage 1, results, is implemented in `spock_check` and
answers explicit-state checks run by the suite commands of
[RFD0021](RFD0021-unified-suites-and-proof-progress.md), with `--no-cache` and
`--cache-dir`. Stage 2, stored state spaces, `--link` and a `spock cache`
command remain proposals.

## Motivation

Model checking is the slowest step in working with a spec, and most runs
repeat work that has already been done:

- CI checks every model on every commit, even when the commit only touched
  code or docs.
- After editing an invariant, a model checker explores the whole state space
  again, although the states reachable under `init` and `next` are the same.
- Every worktree of a repository checks the same specs from scratch.

TLC's `-recover` resumes a run from a checkpoint, but it doesn't check that
the inputs are the same as before, so it can't be trusted to skip work.

## Goals

- An unchanged check answers instantly, with the same output and exit code.
- A check whose state graph is unchanged (an edit to an invariant, a comment,
  or an unrelated definition) re-checks the stored states without exploring.
- A run stopped at a violation resumes from where it stopped once the
  violation is fixed, if the state graph didn't change.
- The cache never changes an answer.

## Non-goals

- Reusing part of a state graph after `init` or `next` change. That's
  incremental model checking, which is a research problem of its own.
- A shared remote cache. The keys are content addresses, so one can be added
  later without changing them.

## Guide-level explanation

The cache is on by default. `--no-cache` skips it for one run, and
`--cache-dir` (or `SPOCK_CACHE_DIR`) moves it. Its default location is
the user's cache directory (`~/Library/Caches/spock` on macOS,
`$XDG_CACHE_HOME/spock` or `~/.cache/spock` elsewhere), so all worktrees of a
repository share it.

```console
$ spock check specs/paxos_commit.spock      # explores, then saves the result (and, in stage 2, the states)
two_rms: ok, 1,321,761 distinct states, depth 28 (15,242,979 generated in 2.86 s)

$ spock check specs/paxos_commit.spock      # nothing changed
two_rms: ok, 1,321,761 distinct states, depth 28 (15,242,979 generated in 2.86 s)
spock: answered from the cache (checked 2026-11-26T10:31:07Z)

$ $EDITOR specs/paxos_commit.spock          # edit only State::consistent
$ spock check specs/paxos_commit.spock      # stage 2
two_rms: ok, 1,321,761 distinct states, depth 28 (15,242,979 generated in 0.40 s)
spock: re-checked the invariants on 1,321,761 cached states
```

(The times above illustrate the flow. They are not measurements.)

Stdout and the exit code are those of a run without the cache. The one line
about the cache goes to stderr.

`--link PATH` names code the run's result depends on: a file, or a directory
whose files are all linked. Model checking alone doesn't read code, so its
results depend only on the spec. Links are for runs that do read code: a
pipeline that generates the spec's constants from the implementation now, and
trace validation and model-based tests later (RFD0001, future possibilities).
A run with links is answered from the cache only if every linked file is
unchanged.

## Reference-level explanation

### Stages

1. **Results** (first). A run whose key is in the cache prints the stored
   answer. This needs no new engine work and little disk.
2. **State spaces** (later). A run whose state graph is unchanged re-checks
   the stored states. It needs the engine to write and read its states, and
   disk: about as many bytes as the states take in memory.

The policy lives in a crate of its own, `spock_check`: "check a model,
answered from the cache when nothing it depends on changed". `spock check`
calls it, and so does anything else that checks a model. The engine stays a
pure function from a program and options to a report; it doesn't read files
or know about the cache. `spock_cache` keeps the mechanisms, vendored from
oxc_cache.

### What a result depends on

| Input | Decides the result | Decides the state space |
|---|---|---|
| The spock build: the binary's digest (`BuildId`) | yes | yes |
| The lowered program, with spans: every file the model was lowered from, through `use` too | yes | no |
| The state graph: the state type, constants' values, `init`, `next`, constraints, symmetry and view, and the definitions they use, without spans | (covered by the program) | yes |
| Parameters that change the answer: `--max-distinct` | yes | no |
| Workers, output format, cache location | no | no |

The **result key** is `Digest::of` a versioned struct of the build, the
lowered `spock_ir::Program` and the parameters. The program is what the
engine reads, so a key over it covers every file the front end read for this
model, whoever read it, and nothing else: an edit to another model, or to a
comment in a way that moves no span, keeps the key. Spans are in the key
because errors and their locations are part of the answer. A hit still parses
and lowers the spec, which takes milliseconds, and the stored report is
rendered from the current sources, as an uncached report would be.

The **worker count** is left out because the engine's report is the same with
any number of workers, violations included: RFD0004's search cuts a level at
the problem's parent by position, and every engine test asserts that 1 and 4
workers report the same counts, depth, outcome and trace. If the engine ever
gives that up (RFD0004 allows another order than TLC's, as long as it stays
deterministic), the worker count goes into the key.

The **state-space key** (stage 2) covers only what decides which states are
reachable: the digest of the program reachable from `init`, `next`, the
constraints, symmetry and view, with spans left out, and of the constants'
values. An edit that leaves it the same, such as a comment, formatting, an
invariant, or a definition `next` doesn't use, keeps the state space.

`FORMAT` (`v1`) names the on-disk layout, and a different version's directory
is never read. The program's paths are as the run named them, so a run from
the same place in another worktree has the same key, and worktrees share
results.

### What is not cached

- A run that didn't finish: interrupted, or killed.
- A report of the engine failing (`the engine failed: …`), which is a bug, not
  an answer about the model.

Everything else the engine reports is a function of the key: verdicts,
counterexamples, errors in the spec, and runs stopped by `--max-distinct`.
Nothing in spock depends on the time, randomness or the environment. If
something ever does, a run that uses it is uncacheable, and says so on stderr.

### Storage

```text
<cache>/v1/
  builds                 binary digests by path and stat (oxc_cache BuildId)
  store                  reports by result key (oxc_cache Store)
  spaces/<key>.space     explored state spaces, by state-space key (stage 2)
```

- **Results** live in the `Store`, bounded by generations and size: a
  report no check used in the last 4,096 checks that found something new is
  dropped, and past 16 MiB the oldest go first. One check is one generation,
  and a sweep of the paired models is 150, so the bound keeps a few builds'
  sweeps. Reports are small (the 150 models' take 36 KB), and the store is
  read whole on every check, so the size cap matters more than the count. A result is the engine's `Report` (verdict, counts, depth,
  counterexample with each step's action and arguments, unchecked
  properties, and how long the run took), encoded with postcard, and when it
  was checked.
- **State spaces** (stage 2) are one file each. A space file holds a header
  (format, key, the state's fields, status), the states in breadth-first
  order, each state's parent, and two bits per state: *expanded* and *has
  successors*. The payload is checksummed with BLAKE3 and written through a
  temporary file and a rename. `spaces/` keeps the 32 most recently used
  spaces, and a hit touches its file.

### Answering a run

1. Load the spec and the model, as without the cache. A spec that doesn't
   load is reported as before; errors in loading aren't cached.
2. Compute the result key. If the store has it, render the stored report and
   exit with its code (**result hit**).
3. **State-space hit** (stage 2): load the states and check the invariants on
   them, one level at a time. A violation found at level *k* is a shortest
   counterexample: levels before *k* are complete and had none. Then check
   for deadlock: an expanded state with no successors. If the space was
   partial (the earlier run stopped at a violation) and no violation was
   found, resume the search from the states not yet expanded.
4. **Miss:** explore.
5. Save the report, and in stage 2 the state space if it grew.

### Failure semantics

The rules are those of oxc_cache. Anything missing, corrupt, of another
format, or unreadable is a miss. Anything unwritable is skipped. A crash while
writing leaves the previous file, because writes go through a rename. Two runs
writing at once each merge into the store as it is on disk when they save.

### Invariants

- A run answered from the cache prints the same stdout and exits with the
  same code as the same run without the cache, with any number of workers.
  The time it reports (`seconds` in `--json`) is the original run's.
- A cached answer is only used under a key covering the build, the lowered
  program with its spans, and the parameters.
- A stored state space is only used under a key covering the build and the
  semantic digest of the state graph.

### Validation

- The vendored `spock_cache` keeps oxc_cache's property tests (digests,
  corruption, retention, stat races).
- `spock_check`'s tests: a hit's report equals a fresh run's; the key changes
  with a constant, an invariant, `next`, a used file, a span and
  `--max-distinct`, and not with the worker count or another model's edit;
  a report of the engine failing isn't stored.
- End-to-end: each run's stdout and exit code equal a `--no-cache` run's, and
  stderr names the path the cache took (result hit, re-check, or
  exploration). The oracle's `--baseline` sweep, run once with the cache and
  once without, gives the same answers on every paired model.
- Corrupting or truncating any cache file makes the next run explore.

## Drawbacks

- State spaces take disk space: about as many bytes as the states take in
  memory. Retention bounds it, but a user checking a billion-state model needs
  to know where the bytes go (`spock cache` reports it, later).
- The semantic digest is spock's own definition of "the same state graph".
  A bug in it would reuse the wrong states. The result key doesn't depend on
  it, and the tests above compare the reuse path with fresh runs.

## Rationale and alternatives

- **On by default** (decided by Leo, 2026-11-29). A hit can't change an answer, since
  the key covers everything that decides it, so there is nothing to opt into. `oxfmt`
  makes its cache opt-in. Timed runs pass `--no-cache`.
- **Key results on the files a run read** (oxc_cache's `Recorder` and
  `Inputs`, rechecked by `stat`), as this RFD did before the pivot. A hit
  then skips even parsing. But every reader of a file, the front end's `use`
  included, would have to record through the cache, and a hit already costs
  only a parse and a lowering, milliseconds. The lowered program covers the
  same files with no plumbing. A `stat`-checked fast path can come later if
  loading ever shows up in a profile.
- **Hash whole files for the state space too:** simpler, but then a comment
  edit would re-explore, and editing an invariant is exactly the loop people
  run most often.
- **Per-definition incremental exploration:** reuse part of the graph after
  `next` changes. Out of scope (see non-goals).
- **A project-local cache (`.spock/`):** easier to see, but worktrees would
  not share it. `--cache-dir` covers CI caching of a known directory.

## Prior art

- **oxc_cache** (`oxc-project/oxc`, from the `oxfmt --cache` PR and the
  `oxlint --cache` branch that added `Recorder` and `Inputs`): the
  mechanisms spock vendors as `spock_cache`, and its rules: key results by everything
  they depend on, never let the cache change an answer, trust a `stat` only
  outside the racy window.
- **Git's racy index:** the reason a `stat` taken in the same tick as a write
  can't be trusted.
- **Bazel and Turborepo action caches:** content-addressed results keyed by
  every input of an action.
- **TLC's checkpoints (`-recover`):** resuming a search, without checking that
  the inputs are the same.

## Unresolved questions

### Before acceptance

- Is `--link` the right name and grain, or should a `spock.toml` declare each
  model's linked code once? Links matter only once runs read code (trace
  validation, generated constants), so stage 1 has none.

### During implementation

- The space file's encoding: the engine's fixed-size words, which could be
  mapped into memory directly.

### Out of scope

- A remote cache. Garbage collection beyond count and size limits.
