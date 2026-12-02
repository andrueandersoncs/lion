# RFD0002 - An id-native engine core

- Feature Name: `id-native-engine`
- Status: Implemented in part: M1, M2 (in part) and M4. M3 is not built.
- Author: `leostera`
- Start Date: `2026-11-26`
- Updated: `2026-11-30`
- Discussion PR: `TBD`
- Tracking Issue: `TBD`
- Builds on: [RFD0001](RFD0001-search-on-value-ids.md)

## Summary

A step-cache hit now costs integer work only. A state's successors are found on the rows of ids
that RFD0001 introduced, and a `Value` is built only when a unit misses:

1. the top of each action (disjunctions, `\E x \in S`, LET, inlined definitions) runs on ids, with
   `S` taken from ids (`DOMAIN net` from the id of `net`);
2. a unit's bound values come straight from that enumeration, as ids;
3. a successor's fingerprint is computed from the cache entry before its row is built, and a
   successor that is a known state (about 85 %) is counted and dropped there;
4. values are built for a state only when a unit misses, is measured as not paying, or an action
   cannot run on ids.

With several workers, a level of a flat model is expanded on ids, states cross threads as numbers
of values, and the workers themselves decide which candidates are new, in the order of a one-worker
run. Results are identical: distinct, generated, depth, verdicts and traces.

Measured against 0.4.3 (68d7036) on an M1 Max, medians of 5 runs: the five larger actor models
take 1.35 s CPU on one worker instead of 5.27 s (3.9×; RFD0001 alone gives 2.3×), and 0.449 s wall on
8 workers instead of 1.42 s (3.2×; RFD0001 alone 1.9×), with a quarter of the memory on one worker.
The goal was 10×. What it costs: models where the step cache does not pay are up to 4 % slower on one
worker (MCLamportMutex), and with `-workers 8` a model of under about 25,000 states runs no faster than
on one worker, with 4× its CPU and 70 MB more memory. See Results.

The plan had a third step, one id space shared by all threads (M3). It is not built: measured
before starting, it would remove 10–15 % of the 8-worker time, not the 1.3× it was planned for (see
"What parallel levels still cost").

## Motivation

The goal was 10× over 28fd7c5 (0.4.1) on the five larger actor models (6.00 s CPU on one worker,
1.56 s wall on 8), and as close to 100× as the machine allows. RFD0001 reached 2.70 s and 0.757 s.

### Where the time went after RFD0001

OrSet-fixed-f4, one worker (`samply`, 4 kHz; buckets by innermost phase):

| phase | share |
|---|---:|
| hit: template and leaf lookup, row copies (`cached_rows` and what it calls but the two below) | 34.7 % |
| search loop (`Checker::search` itself) | 13.4 % |
| action top on `Value`s: the closures above the units (`\E m \in DOMAIN net`, frames) | 11.7 % |
| hit: changes applied (`Applied` misses: `apply_ops`, interning) | 8.5 % |
| unit misses: evaluation, recording, storing | 7.1 % |
| hit: `locate` | 7.1 % |
| per state: `set_state`, the blank next state | 6.7 % |
| fingerprints (`id_fingerprints`) | 5.0 % |
| per state: `IdStore::state` (values built from ids) | 1.9 % |
| seen set | 1.4 % |

ReadRepair-f6, LostUpdate-f6 and LeaseLock-f5 have the same shape. ReadRepair spent 27 % in
misses: 123,486 of its evaluations were not cacheable.

- 2,983,987 transitions took 0.76–0.84 s: about 280 ns and 2,760 instructions each, at 3.7
  instructions per cycle. The cost is instructions, not memory stalls.
- The step cache hit 99.33 % of 5.09 M lookups. "Changes applied" ran 7.17 M times, 786 k of
  them computed: compulsory misses (a table 8× larger gives the same count).

### How fast this can go: prototypes on OrSet-fixed

Three hand-written explorers of the same model (`OrSet-fixed`, all counts identical to everystate:
f1 129,242 / 576,193 / depth 17; f4 524,832 / 2,983,987 / 20; f6 803,814 / 4,757,977 / 22), on this
machine (M4 Pro), single run each, f4. They were throwaway programs and are not part of the
repository.

| explorer | f4 s | ns per transition |
|---|---:|---:|
| everystate after RFD0001, CPU | 0.84 | 280 |
| **generic id engine**: one id per variable, `net` an interned bag, cache of (group, read ids) → successors as writes, `Applied` and `Located` memos, `DOMAIN net` from the bag's entries, the model's code run only on a miss | 0.25 | 84 |
| flattened rows: `net` as sorted (message, count) pairs in the row, otherwise as above | 0.21 | 70 |
| speed of light: the state packed in 4 words, successors by hand-written code, no cache | 0.124 | 42 |
| speed of light, deterministic parallel BFS, 8 / 12 threads | 0.034 / 0.032 | |

Facts from the prototypes:

- The generic id engine does what everystate's cache does, with the same memos, and was 3.3×
  faster. The difference was what everystate did around a hit: values for the top of the action,
  values for the state, a row per known successor, a separate fingerprint pass.
- Computing the fingerprint from the parent's and the entry's writes, then probing the seen set
  before building the row, is what makes the seen set's misses overlap (92 → 84 ns when the probes
  of one state's successors are issued together).
- The seen set alone takes 20–25 ns per transition (a probe of a 16 MB table). So one thread
  cannot go below about 40 ns per transition; 100× on one thread (6 ns) is out of reach.
- Deterministic parallel BFS gives the sequential parents exactly (verified on f4 and f6); its
  serial part was 14–22 ms.

### What other checkers say

From a survey of LTSmin, ProB, TLC, SPIN, Murphi, DIVINE, Stateright, GPUexplore and the recent Rust
TLA+ checkers [R1]:

- everystate's step cache is LTSmin's `--cache` layer with dynamic read dependencies. LTSmin caches
  the whole group call, with the enumeration and the guards, and its ids are global through one
  concurrent table per value type, so every worker gives a value the same number.
- Compiling the model does not hit the cost that is left: tla-mc, which compiles a TLA+ spec to
  Rust but has no step cache, was 4.2× slower than everystate on these five models (11.9 s against
  2.8 s CPU) [R1].
- Deterministic parallel BFS costs 1.13–1.17× over a non-deterministic one (Blelloch et al.).

## Goals

- Identical results for every model, on any number of workers.
- On the five actor models: one worker at or below 1.2 s CPU, and 8 workers at or below 0.156 s
  wall (10× over 1.56 s).
- No model of BENCHMARK.md or the corpus slower by more than noise (3 %).

## Non-goals

- A symbolic engine. The survey ranks it as the only route past about 40× on these models, for
  passing runs only; a decision diagram of OrSet's states has about 0.5 nodes per state, so it
  would not compress them much.
- Compiling TLA+ to native code, or a JIT (see "Alternatives").
- Partial-order reduction, hash compaction, bitstate: they change the results.
- Making models faster where no unit is cached (MCLamportMutex). They keep today's path.

## Design

### The skeleton (M1)

At compile time each action gets, next to its closure, a *skeleton* when its top can run on ids
(`compile.rs`, `Skel`):

```text
Skel = Or [Skel]
     | Exists { slot, dom: Dom, body: Skel }   -- one bound variable
     | Pre { ops, body: Skel }                 -- a LET or an inlined definition
     | Unit u                                  -- a cached unit
Dom  = Const                                   -- constant-level: evaluated once
     | Domain var                              -- DOMAIN of a function-valued variable
```

The skeleton is built in the same walk that builds the closures, so its units are the same units,
in the same order, with the same bound slots. If any part of the top is something else (a domain
that reads the state another way, several bound variables, CASE or IF above a unit) the action has
no skeleton and runs as before.

Order is preserved: `Or` runs its items in order, `Exists` its domain in the order the set's
elements have (a function's domain is kept sorted, as `DOMAIN f` enumerates it), and a unit's
entry lists successors in recorded order. So successors come out in the same order, and BFS
parents do not change.

### Expanding a state (M1)

`successors_ids` gets the state's row of ids and runs each action's skeleton (`Plans::run_skel`):

- `Exists` takes its domain's ids: `Domain var` from the variable's id (`Table::domain_ids`),
  `Const` once.
- `Unit` looks up the template with the bound ids it was given, then the leaf.
- On a hit, each successor's fingerprint is the parent's sum with the changed terms replaced; the
  seen set is probed; a known state is counted as generated and dropped; a new candidate is kept
  as a *recipe* (below).
- On a miss (or a unit measured as not paying) the state's values are built once, the frame slots
  of the bound variables are set from their ids, the `Pre` ops on the path are run, and the unit's
  closure runs as before, recording and storing.

An action without a skeleton builds the state's values and runs as before. A failed attempt rolls
back what it added, including the dropped-duplicate count, and the tree-walker evaluates the action.

### Cheaper hits (M2, as built)

What a hit costs is what is done around the lookup, so the work moved to the time an entry is stored:

- **Additive words.** A composite value's word is a sum of one term per entry (`entry_term`,
  `elem_term`: one 128-bit multiply each), so the word of a value with a few entries changed is the
  old word with those terms replaced. A stored change (`Put::Delta`) keeps its changes as ids with
  their words (`IdOp`), and, when the changed keys are the ones the entry is located by, the
  constant difference it makes to the word (`key_shift`). The fingerprint of a state is therefore
  not the one 0.4.3 computes; it is still 64 bits, depends on the content only, and nothing outside
  a run sees it.
- **The fingerprint before the row.** On a hit, a successor's fingerprint is the parent's sum with
  the changed terms replaced (`delta_fingerprint`, through a memo of words per (list of changes,
  parent)); its probe of the seen set is prefetched; the successor is kept as a *recipe* (the shared
  slot of its leaf and its index). Only a new state (about 15 %) gets its row built
  (`Plans::build_recipe`). `delta_word` returns no word exactly where applying the change would fail,
  so a recipe always builds; if it did not, the parent is expanded again the old way.
  `EVERYSTATE_VERIFY_DELTAS=1` checks every such fingerprint against the one of the built successor.
- **The table.** Set-associative, 4 ways per 64-byte bucket with the hashes inline; a full bucket
  gives up its oldest leaf (a template is kept: its leaves depend on it). Memos (`Applied`, `Words`,
  `Located`, domains) are direct-mapped arrays of cells, so a hit borrows nothing; the large ones come
  from zeroed memory, so pages no state touches cost nothing. An entry is charged what it holds
  (charging more turned the cache off on EWD840).
- **Bag deltas.** `B (+) C` with `C` any small proper bag (at most 64 copies) is recorded as one
  change per copy, like `B (+) SetToBag({e})`, so the bag is not read whole. ReadRepair's replies
  were all such: 124,261 of its evaluations were not cacheable (the variable read whole was larger
  than a key may be), 2,801 are now, and its one-worker time went from 0.67 s to 0.41 s.

The gate of M2 (one worker at or below 1.2 s) was not met; see Results.

### Parallel levels on ids (M4, as built)

A level of a flat model with the step cache on (`Par::level_ids`) runs in four steps:

1. **Expand.** Workers take chunks of the level. A state arrives as one number per variable (`Dict`,
   below) and is expanded on ids, values built only on a miss. For each successor not in the seen
   set, `Firsts` (a table of the level's new fingerprints with the earliest position each was found
   at) drops most occurrences that are not the first; it is a shortcut only.
2. **Room.** The seen set grows until it has room for every candidate. It is cut in 64 segments by
   the fingerprint's top bits (whatever its size), and the workers move it a segment each (`Grow`).
3. **Claim.** Each worker takes groups of segments and inserts their candidates in level order; the
   first to insert a fingerprint is the sequential search's new state. Each group keeps its
   winners and hands them on once (one shared bitmap and one shared count took longer than the
   inserts: 5.2 ms against 0.4 ms on OrSet-f4's largest level).
4. **Number.** The main thread gives the new states ids in level order and appends parents,
   actions and out-degrees.

States cross threads as numbers of variable values: `Dict` gives a value's encoding a number the
first time a thread sends it (64 sharded maps), and each worker keeps its ids by number and back
(`Nums`), so a known value costs a lookup, not an encoding. Booleans and small integers are their
own numbers. A worker adopts the main thread's verdicts on which units pay (`Plans::adopt`) instead
of measuring them again, and the workers are started when the search starts, so they load the
specification while the first levels run sequentially; a level of 512 states is parallel (was
2048).

### Temporal properties during the search

0.4.3 checks temporal properties during the search: a periodic liveness check before state `sid`
when `sid == live_next`, and safety-shaped properties as each state is expanded (`Onfly`). Both
need the state graph, so `level_ids`, which records none, never runs while they are on
(`Checker::checks_during_search`). `Par::level` merges such a level at its end only, one state at a
time, with the same checks between two states as `Checker::search` makes (`Par::merge_checked`);
without them it merges each finished chunk while the workers run, as RFD0001 describes.

### What parallel levels still cost (measured)

OrSet-f4 at 8 workers: each worker spends 105 ms on 65,600 states, 1,540 ns per state, against
915 ns on one worker. Of the 1.68× (instructions counted with `/usr/bin/time -l`):

- the machine: 8 independent one-worker processes run 1.21× slower each than one alone
  (0.592 s against 0.490 s), from the lower clock with 8 cores busy and the shared caches;
- per worker learning: instructions grow by about 150 M per worker added (5.28 G on one, 5.99 G on
  two, 7.11 G on eight). Each worker misses its own step cache (1,950 stores each against 2,032 in
  all on one worker), computes its own `Applied` and `Located` entries (8 × 40 k and 8 × 45 k
  against 222 k and 194 k), and interns its own values;
- per candidate: about 450–575 ns (the recipe built, numbers, `Firsts`), and duplicates the race
  lets through `Firsts` (1.60 candidates per state at 8 workers on the largest level against 1.33
  at 2).

Timed on OrSet-f4, what a worker computes for the first time (and a shared id space would let it
take from another worker) is about 13.5 ms of `Applied`, 3.9 ms of `Located`, 8.5 ms of words and
5.2 ms of misses, of its 105 ms. Sharing would save part of that, about 9 ms per worker: 10–15 % of
the 8-worker time, not the 1.3× the plan expected. So M3 was not built.

## Results

Apple M1 Max (8 performance + 2 efficiency cores, 64 GB, macOS 26.6), otherwise idle (load average
about 2); whole processes, builds interleaved round by round (`scripts/bench/bench-search.ts`), medians
of 5 runs (3 for the 12 models). Builds, with rustc 1.100.0: 68d7036 (0.4.3, `main`), 5fc002c
(RFD0001, the first commit of this branch) and ef838d1 (RFD0002); 28fd7c5 (0.4.1, the goal's base) on
the five models. Raw runs in `bench/search/rfd2-*.json`; full tables (wall, CPU and peak RSS of every
build) and charts generated from them in `bench/search/rfd2-*.md` and `.svg`. The prototypes and the
profiles above were measured on an M4 Pro; the numbers here are the M1 Max's, so the two do not compare
directly. Every run of a model agreed on its result.

**The five larger actor models.** Ratio = 0.4.3 / RFD0002.

| model | distinct | 1 worker CPU s: 0.4.3 | RFD0001 | RFD0002 | ratio | 8 workers wall s: 0.4.3 | RFD0001 | RFD0002 | ratio | RSS MB 1 worker | RSS MB 8 workers |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| OrSet-fixed-f1 | 129,242 | 0.415 | 0.167 | 0.115 | 3.60x | 0.165 | 0.076 | 0.052 | 3.15x | 82 → 26 | 119 → 134 |
| OrSet-fixed-f4 | 524,832 | 1.76 | 0.625 | 0.422 | 4.17x | 0.483 | 0.233 | 0.140 | 3.45x | 314 → 78 | 314 → 211 |
| ReadRepair-fixed-f6 | 383,579 | 1.50 | 0.743 | 0.359 | 4.17x | 0.351 | 0.197 | 0.114 | 3.09x | 204 → 60 | 210 → 151 |
| LostUpdate-fixed-f6 | 420,646 | 1.24 | 0.567 | 0.343 | 3.61x | 0.295 | 0.175 | 0.102 | 2.90x | 201 → 57 | 161 → 147 |
| LeaseLock-fixed-f5 | 122,728 | 0.362 | 0.175 | 0.109 | 3.32x | 0.128 | 0.063 | 0.041 | 3.10x | 68 → 27 | 74 → 101 |
| **total** | | 5.27 | 2.28 | 1.35 | 3.91x | 1.42 | 0.744 | 0.449 | 3.17x | | |

On this machine 28fd7c5 takes 5.25 s CPU on one worker and 1.53 s wall on 8, so against the goal's base
RFD0002 is 3.9× and 3.4×. On 8 workers it also takes less CPU than 0.4.3 (2.83 s against 7.82 s).

**The 12 models of BENCHMARK.md.** Wall seconds, ratio = 0.4.3 / RFD0002.

| model | distinct | 1 worker wall s: 0.4.3 | RFD0001 | RFD0002 | ratio | 8 workers wall s: 0.4.3 | RFD0001 | RFD0002 | ratio | RSS MB 1 worker | RSS MB 8 workers |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| TCommit | 34 | 0.004 | 0.004 | 0.004 | 1.03x | 0.003 | 0.003 | 0.004 | 0.71x | 5 → 11 | 5 → 23 |
| ACP_SB_TLC | 54,944 | 0.165 | 0.153 | 0.159 | 1.04x | 0.094 | 0.058 | 0.042 | 2.25x | 22 → 16 | 44 → 92 |
| StaleShrinkV6Wait2x | 43,348 | 0.161 | 0.164 | 0.165 | 0.97x | 0.096 | 0.062 | 0.045 | 2.13x | 23 → 17 | 39 → 91 |
| Barriers | 29,279 | 1.10 | 1.11 | 1.11 | 0.99x | 0.305 | 0.273 | 0.268 | 1.14x | 15 → 23 | 45 → 112 |
| SimpleRegular | 277,726 | 2.10 | 2.18 | 1.55 | 1.36x | 0.659 | 0.514 | 0.339 | 1.94x | 156 → 60 | 140 → 200 |
| Paxos | 1,207 | 0.489 | 0.495 | 0.500 | 0.98x | 0.186 | 0.194 | 0.193 | 0.96x | 46 → 53 | 131 → 191 |
| VoteProof | 6,962 | 4.17 | 4.19 | 4.17 | 1.00x | 0.804 | 0.808 | 0.806 | 1.00x | 10 → 16 | 42 → 100 |
| MCNanoMedium | 530,587 | 9.64 | 9.76 | 9.74 | 0.99x | 1.76 | 1.52 | 1.53 | 1.15x | 609 → 632 | 444 → 448 |
| MCBakery | 655,200 | 5.15 | 4.81 | 4.44 | 1.16x | 2.34 | 2.29 | 2.25 | 1.04x | 211 → 197 | 374 → 443 |
| MCLamportMutex | 724,274 | 5.52 | 5.65 | 5.75 | 0.96x | 1.02 | 0.946 | 0.925 | 1.10x | 528 → 601 | 240 → 266 |
| MCbtree | 374,727 | 7.39 | 7.28 | 7.01 | 1.05x | 1.43 | 1.20 | 1.14 | 1.26x | 188 → 78 | 431 → 157 |
| GameOfLife | 65,536 | 7.10 | 7.20 | 7.20 | 0.99x | 7.10 | 1.01 | 1.00 | 7.08x | 32 → 41 | 32 → 198 |
| **total** | | 42.99 | 42.99 | 41.79 | 1.03x | 15.79 | 8.88 | 8.54 | 1.85x | | |

**Eleven smaller Feynman configurations** (7,000 to 130,000 states).

| model | distinct | 1 worker wall s: 0.4.3 | RFD0002 | ratio | 8 workers wall s: 0.4.3 | RFD0002 | ratio | 8 workers CPU s: 0.4.3 | RFD0002 | RSS MB 8 workers |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| LeaseLock-fixed-f1 | 15,009 | 0.036 | 0.017 | 2.08x | 0.036 | 0.018 | 1.93x | 0.035 | 0.070 | 13 → 85 |
| LeaseLock-buggy-f1 | 16,318 | 0.037 | 0.018 | 2.10x | 0.037 | 0.018 | 2.07x | 0.036 | 0.071 | 13 → 85 |
| OrSet-fixed-f0 | 39,568 | 0.124 | 0.050 | 2.48x | 0.096 | 0.036 | 2.64x | 0.185 | 0.204 | 66 → 111 |
| OrSet-fixed-f1 | 129,242 | 0.429 | 0.118 | 3.63x | 0.166 | 0.053 | 3.10x | 0.682 | 0.321 | 119 → 134 |
| OrSet-buggy-f1 | 7,126 | 0.022 | 0.011 | 2.05x | 0.022 | 0.014 | 1.55x | 0.021 | 0.045 | 8 → 82 |
| ReadRepair-fixed-f0 | 8,972 | 0.036 | 0.019 | 1.91x | 0.036 | 0.018 | 1.99x | 0.035 | 0.073 | 11 → 82 |
| ReadRepair-fixed-f1 | 37,309 | 0.149 | 0.048 | 3.11x | 0.086 | 0.030 | 2.85x | 0.192 | 0.150 | 57 → 97 |
| ReadRepair-buggy-f0 | 9,332 | 0.037 | 0.019 | 1.94x | 0.037 | 0.018 | 2.01x | 0.036 | 0.075 | 11 → 82 |
| ReadRepair-buggy-f1 | 38,437 | 0.150 | 0.049 | 3.08x | 0.087 | 0.031 | 2.81x | 0.196 | 0.153 | 57 → 97 |
| LostUpdate-fixed-f1 | 13,926 | 0.030 | 0.015 | 1.97x | 0.030 | 0.016 | 1.83x | 0.029 | 0.063 | 12 → 86 |
| LostUpdate-buggy-f1 | 22,799 | 0.044 | 0.021 | 2.16x | 0.044 | 0.018 | 2.43x | 0.043 | 0.075 | 16 → 88 |
| **total** | | 1.10 | 0.385 | 2.85x | 0.676 | 0.272 | 2.48x | 1.49 | 1.30 | |

What got worse:

- **Models where the cache does not pay, one worker: up to 4 % slower.** MCLamportMutex 5.52 → 5.75 s
  (the three runs of each build are within 0.6 % of each other: 5.518–5.520 s against 5.713–5.753 s),
  StaleShrinkV6Wait2x 2.9 %, Paxos 2.2 %, GameOfLife 1.4 %, MCNanoMedium 1.0 %. About half comes with
  RFD0001 (MCLamportMutex 5.65 s). Counted on MCLamportMutex (`/usr/bin/time -l`; two runs of each agree within 0.2 %): 68.8 G
  instructions on 0.4.3, 69.2 G on RFD0001, 69.9 G on RFD0002 (+1.6 %), and 17.5, 17.8 and 18.1 G cycles
  (+3.6 %); with the cache off, 69.0, 69.3 and 69.6 G instructions and 17.2, 17.7 and 17.7 G cycles. So
  RFD0001's part is memory (its peak RSS is 600 MB against 528 MB: more cycles per instruction), and
  RFD0002's part is spent while the cache is on but measured as not paying (all 27 units there). Not
  yet located more precisely.
- **Small models with `-workers 8`: no faster than one worker, at more CPU and memory.** A model of
  7,000 to 23,000 states runs in its one-worker time (LeaseLock-fixed-f1: 0.018 s, against 0.017 s on
  one worker and 0.036 s on 0.4.3) but takes 0.070 s of CPU instead of 0.016 s, and 85 MB instead of
  14 MB. Its levels of 512 to 2,000 states now go to the workers (RFD0001 gave them levels from 2,048
  states, or after 50 ms), and each worker starts cold: it loads the specification and fills its own
  value table, step cache and memos (`Applied` alone is 4 MB). Larger models gain (OrSet-fixed-f0,
  39,568 states: 0.036 s against 0.050 s on one worker). A model too small for any level to go
  parallel pays 10–15 MB for the idle workers (Counter: 4 → about 15 MB). The default is one worker.
- **Peak memory.** On one worker it is lower than 0.4.3's where the cache pays (OrSet-fixed-f4:
  314 → 78 MB) and up to 14 % higher where it does not (MCLamportMutex 528 → 601 MB, from RFD0001). On
  8 workers it is higher on most of the 12 models, most where a level went parallel that did not
  before (GameOfLife 32 → 198 MB, for 7.10 → 1.00 s), and lower on MCbtree (431 → 157 MB).
- **8 workers scale less well than before.** On the five models, 8 workers take 2.1× the CPU of one
  (0.4.3: 1.5×), so the speed-up from 1 to 8 workers is 3.0× (0.4.3: 3.7×): one worker got faster
  than the parts that do not shrink ("What parallel levels still cost").

## Validation

Against 0.4.3 (68d7036), with `scripts/gates/engine-diff.mjs` (every model run by both sides, `-json` and
text output compared, timings aside), over the Examples recorded at up to 5 s, the 12 models of
BENCHMARK.md, every (spec, cfg) pair of TLC's test models and the five larger Feynman configurations:
553 models.

| check | result |
|---|---|
| engine-diff, one worker, 68d7036 against RFD0002 | 549 identical; 1 different: EWD840 timed out (150 s) on 0.4.3's side only, and gives identical output without the limit (169 s against 80 s); 3 timed out on both |
| engine-diff, 8 workers, every level parallel (`EVERYSTATE_PAR_MIN=1`) | 550 identical, 0 different, 3 timed out on both |
| engine-diff, RFD0002 with the cache off against always on | 549 identical, 0 different, 4 timed out on both |
| engine-diff, `EVERYSTATE_VERIFY_DELTAS=1`, cache always on, 1 worker | 549 identical; 1 different: EWD840's progress line, which depends on speed (the verifying side builds every successor); 3 timed out on both |
| engine-diff, `EVERYSTATE_VERIFY_DELTAS=1`, cache always on, 8 workers | 550 identical, 0 different, 3 timed out on both |
| `scripts/gates/fuzz-specs.mjs`, 300 generated specs, 1 worker / 8 workers | 299 identical at 1 worker and at 8; the other one timed out (20 s) on 0.4.3's side only, and without the limit both give identical output (0.4.3: 29–39 s; this branch: 15 s on one worker, 8 s on 8; loaded machine) |
| the 125 Feynman configurations against Feynman's checker, 1 worker / 8 workers (`EVERYSTATE_PAR_MIN=1`) | 0 disagreements / 0 |
| `npm test` (unit, community modules, workers) | pass |
| `npm run gates` (but pcal: no Java here): examples, statechart, workers, tlc | 122/122, 33/33, SAME 122/122, 389 of 414 (the 20 not passing are those of `test/tlc/expected-nonpass.txt`; 5 skipped, as TLC times out) |
| `cargo test --release` | pass |

`EVERYSTATE_VERIFY_DELTAS=1` builds every successor whose fingerprint came from a cache entry and
stops the run if the two fingerprints differ. The WebAssembly module is rebuilt from this code.

## Plan and gates

| step | gate | status |
|---|---|---|
| M1: skeleton, lazy values, probe before building | large5 one worker ≤ 2.0 s (3× over 28fd7c5); engine-diff identical; bench12 within 3 % | met but for one model: one worker 3.9× (gate: 3×); engine-diff identical; the 12 models 1.03× in total, each within 3 % but MCLamportMutex (4.1 % slower) |
| M2: cheaper hits | large5 one worker ≤ 1.2 s (5×) | not met: 3.9× (gate: 5×) |
| M3: one id space | large5 8 workers: CPU per state within 1.3× of one worker | not built: 1.68× now, 1.21× of it the machine's; worth 10–15 % (above) |
| M4: deterministic merge | large5 8 workers ≤ 0.156 s wall (10×) | not met: 3.4× over 28fd7c5 (gate: 10×) |

## Drawbacks

- **More engine.** Two ways to run an action's top (the skeleton on ids, the closures on values),
  two ways to find successors on one worker (`successors_ids`, `successors_flat`) and two ways to
  run a parallel level (`level_ids`, `level`). Each pair must give the same successors in the same
  order; the gates, `engine-diff` and `test/stepcache.test.ts` check that they do, but a change to
  one side has to be made to the other.
- **`unsafe`.** Memos and the seen set come from zeroed memory (`stepcache::zeroed` with a
  `Zeroable` marker for integers, cells and tuples of them; `checker::zeroed_u64` with the alignment
  of the atomics asserted at compile time), the path of a skeleton is a fixed array of
  `MaybeUninit` steps, `hashcons::Local` keeps a pointer to the thread's table to skip the
  thread-local lookup on every id (it is neither `Send` nor `Sync`), `StateData::refill` writes a
  state's values through its `UnsafeCell`, and the seen set's probes are prefetched with an
  instruction hint. Each has its `SAFETY` comment.
- **Fingerprints changed.** Composite words are sums of per-entry terms (a multiset hash) instead of
  a sequential hash of the parts, so that a change can be applied to a word. The width (64 bits), the
  collision estimate and every result are the same; the probability that two distinct values get
  one word is of the same order, but it is a different function.
- **Memory and CPU per worker.** Each worker has its own value table, step cache and memos (about 7 MB
  once filled), and workers start when the search does and take levels from 512 states. With
  `-workers 8` a model of under about 25,000 states is no faster than on one worker, with 4× the CPU
  and 70 MB more peak RSS (Results); one too small for any parallel level pays 10–15 MB.
- **Limits.** A thread's value table and the numbers of `Dict` stop the run past 2^30 distinct
  values (as RFD0001's table did).

## Alternatives

- **A JIT, or compiling the specification to native code (Cranelift, LLVM).** It would make the
  evaluation of a unit cheaper. On the actor models that is not where the time is: on OrSet-f4 and
  ReadRepair-f6, one worker spends 6.4 and 5.0 ms (1–2 %) evaluating units that miss; the rest is
  lookups, memos, interning and the seen set, which a JIT would call as they are. tla-mc's compiled
  checker, which has no cache, is 4.2× slower than everystate on these models [R1]. A JIT would help
  the models where no unit pays and every state is evaluated (MCLamportMutex, VoteProof, GameOfLife),
  by less than tla-mc's 1.3–1.7× of compiled over interpreted, because everystate's plans are already
  compiled to closures.
- **One id space (M3, as planned):** one concurrent value table and a shared cache. 10–15 % on 8
  workers (above), and the one-worker path would pay for the synchronisation.
- **Sharing what workers learn without one id space:** workers hand on their new `Applied`,
  `Located` and leaf entries in a form the others can adopt, and duplicates are decided exactly
  after the expansion, so that no worker builds a candidate another builds too. About 10 % on 8
  workers.
- **Cheaper hits still.** A hit costs about 455 instructions (template hash 0.25 G, template lookup
  0.17 G, locates 0.66 G, leaf 0.28 G, fingerprints 0.59 G, rows and recipes 0.40 G of instructions
  over 5.17 M lookups on OrSet-f4); first computations are 22 % of one worker's time. Each step is
  worth 5–10 % on one and on 8 workers.
- **Flattening `net` into the row** (the 70 ns prototype): 15 % faster than one id per variable,
  but it needs per-model layout inference and variable-length rows.
- **Batched joins per level:** grouping rows by the ids units read would share lookups across
  states. Not measured.

## References

- [R1] A survey and measurement note kept outside this repository (2026-11-26): LTSmin, ProB, TLC,
  SPIN, Murphi, DIVINE, Stateright, GPUexplore, tla-mc, tla-rs, tlaplusplus; everystate profiled on
  these models; tla-mc measured interpreted and compiled on them. The facts this RFD uses are
  stated here with their numbers.
