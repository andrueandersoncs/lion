# everystate: benchmarks

What is measured: the whole process (start-up, parsing and checking) doing an exhaustive breadth-first
check of a model, one process at a time on the machine described at the end. Every engine in a table
must report the same generated and distinct state counts for a row to count.

- Against other checkers the unit is wall-clock seconds, median of 3 runs; peak RSS is the largest of
  the runs.
- Between builds or settings of everystate the unit is CPU seconds (user + system), median of 5 runs,
  the variants run in turn within each round, because the machine is shared and CPU time drifts less.
- Single runs vary by about 4 %, medians of 5 by 2 to 3 %. A difference smaller than that is noise.

Earlier measurements, the optimisation notes and the design notes that went with them are in
[docs/history/performance.md](docs/history/performance.md); their raw runs are in `bench/history/`.

## Against tla-ts, tlc-rs and Java TLC (2026-11-29, everystate 0.4.2)

- [tla-ts](https://github.com/aidenybai/tla-ts) is a TLC-compatible model checker written in TypeScript:
  version 0.0.10 from npm, run by Node v22.
- [tlc-rs](https://github.com/polvi/tlc-rs) is a Rust port of TLC's safety checking, built to run in a
  Cloudflare Worker: commit 59a3142, `cargo build --release -p tlc-cli`. By its own description it has
  no liveness, symmetry, simulation or `INSTANCE ... WITH`, and it runs on one thread.
- Java TLC 2026.11.06, OpenJDK 21, `-XX:+UseParallelGC`.
- everystate 0.4.2, native binary, default settings.

The models: the three benchmark specifications of the tla-ts repository (Commit, Philosophers, Queue),
12 models of tlaplus/Examples, and the tlaplus/Examples models that the Examples manifests record at
5 s or less.

- "faster than" is the other engine's time divided by everystate's.
- tla-ts and TLC get the same library path (the TLAPS and CommunityModules sources); everystate has
  those modules built in; tlc-rs takes no library path. All run with the options the Examples CI uses
  where they accept them.
- "unsupported" is tlc-rs reporting that the model needs something it does not implement, or, in the
  four-worker table, that it has no worker option. State counts agree on every row an engine completes.
- tlc-rs keeps fingerprints and parent links only and rebuilds a counterexample by running the actions
  again, which is why its peak memory is the lowest in every row it completes.
- The 4-core machine is the limit for the worker comparison: tla-ts publishes its own multi-worker
  figures for 8 workers on an Apple M4 Pro, which this does not reproduce. Here its times with
  `-workers 4` are about the same as with one.
- In the corpus table a model counts when the engine gives the result kind recorded in the manifest
  and, for a successful check, the recorded number of distinct states. It was not investigated whether
  another configuration of tla-ts or tlc-rs would run the models they do not get right here.
- The machine was slower in this series than in the one of 2026-11-27 (every engine's times are up by a
  similar share), so compare within the tables, not with earlier ones.

### One worker (median of 3)

| model | distinct | everystate s | tla-ts s | TLC s | tlc-rs s | faster than tla-ts | faster than TLC | faster than tlc-rs | RSS MB everystate / tla-ts / TLC / tlc-rs | counts agree |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| Commit | 282251 | 4.14 | 6.76 | 7.20 | 13.44 | 1.6x | 1.7x | 3.2x | 121 / 210 / 1040 / 40 | yes |
| Philosophers | 128889 | 0.83 | 2.12 | 2.33 | 3.64 | 2.5x | 2.8x | 4.4x | 51 / 152 / 371 / 14 | yes |
| Queue | 44044 | 0.08 | 0.55 | 0.94 | 0.27 | 6.6x | 11.3x | 3.2x | 23 / 126 / 171 / 13 | yes |
| TCommit | 34 | 0.01 | 0.25 | 0.62 | 0.00 | 34.3x | 84.4x | 0.3x | 13 / 100 / 107 / 13 | yes |
| ACP_SB_TLC | 54944 | 0.37 | 1.32 | 1.74 | 1.48 | 3.6x | 4.7x | 4.0x | 29 / 141 / 245 / 13 | yes |
| StaleShrinkV6Wait2x | 43348 | 0.35 | 1.10 | 1.98 | 1.86 | 3.2x | 5.7x | 5.3x | 29 / 139 / 270 / 14 | yes |
| Barriers | 29279 | 2.16 | 6.27 | 4.56 | unsupported | 2.9x | 2.1x | n/a | 23 / 180 / 1026 / - | yes |
| SimpleRegular | 277726 | 4.00 | 7.24 | 6.62 | unsupported | 1.8x | 1.7x | n/a | 163 / 222 / 1101 / - | yes |
| Paxos | 1207 | 0.95 | 6.47 | 2.25 | unsupported | 6.8x | 2.4x | n/a | 53 / 136 / 363 / - | yes |
| VoteProof | 6962 | 6.55 | 14.87 | 16.59 | unsupported | 2.3x | 2.5x | n/a | 18 / 170 / 1242 / - | yes |
| MCNanoMedium | 530587 | 17.41 | 25.51 | 25.62 | unsupported | 1.5x | 1.5x | n/a | 618 / 1148 / 1344 / - | yes |
| MCBakery | 655200 | 8.29 | 20.86 | 13.26 | unsupported | 2.5x | 1.6x | n/a | 215 / 676 / 1334 / - | yes |
| MCLamportMutex | 724274 | 13.78 | 27.80 | 17.31 | 41.26 | 2.0x | 1.3x | 3.0x | 533 / 338 / 1358 / 97 | yes |
| MCbtree | 374727 | 12.47 | 17.95 | 34.86 | unsupported | 1.4x | 2.8x | n/a | 194 / 226 / 1361 / - | yes |
| GameOfLife | 65536 | 11.28 | 17.47 | 13.10 | 128.26 | 1.5x | 1.2x | 11.4x | 38 / 164 / 1246 / 42 | yes |

### Four workers (median of 3)

| model | distinct | everystate s | tla-ts s | TLC s | tlc-rs s | faster than tla-ts | faster than TLC | faster than tlc-rs | RSS MB everystate / tla-ts / TLC / tlc-rs | counts agree |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| Commit | 282251 | 1.78 | 6.55 | 4.66 | unsupported | 3.7x | 2.6x | n/a | 109 / 212 / 1037 / - | yes |
| SimpleRegular | 277726 | 1.98 | 6.31 | 4.79 | unsupported | 3.2x | 2.4x | n/a | 146 / 225 / 1105 / - | yes |
| VoteProof | 6962 | 1.83 | 12.88 | 5.63 | unsupported | 7.0x | 3.1x | n/a | 47 / 177 / 1236 / - | yes |
| MCNanoMedium | 530587 | 5.57 | 22.69 | 8.96 | unsupported | 4.1x | 1.6x | n/a | 420 / 1149 / 1330 / - | yes |
| MCBakery | 655200 | 4.76 | 13.81 | 9.63 | unsupported | 2.9x | 2.0x | n/a | 360 / 661 / 1338 / - | yes |
| MCLamportMutex | 724274 | 3.66 | 25.15 | 10.70 | unsupported | 6.9x | 2.9x | n/a | 222 / 356 / 1359 / - | yes |
| MCbtree | 374727 | 4.34 | 17.43 | 12.78 | unsupported | 4.0x | 2.9x | n/a | 376 / 231 / 1372 / - | yes |
| GameOfLife | 65536 | 2.52 | 18.08 | 4.66 | unsupported | 7.2x | 1.8x | n/a | 71 / 165 / 1252 / - | yes |

### tlaplus/Examples, 122 models recorded at up to 5 s (one run each, 1 worker)

| engine | result and distinct count as recorded | total s, all models | total s, models every engine gets right |
|---|---:|---:|---:|
| everystate | 122 of 122 | 46.8 | 13.1 |
| tla-ts | 116 of 122 | 180.1 | 37.4 |
| TLC | 122 of 122 | 203.3 | 47.7 |
| tlc-rs | 39 of 122 | 165.2 | 165.0 |

tla-ts differs on: FiniteMonotonic/MCCRDT (assumption failure); FiniteMonotonic/MCReplicatedLog (assumption failure); TLC/TestGraphs (error); YoYo/YoYoAllGraphs (error, 0 distinct); ewd998/EWD998ChanTrace (assumption failure); glowingRaccoon/product (error)

tlc-rs: 61 models end with its own "unsupported feature" status (liveness, SYMMETRY, `I!Op`, modules with proofs), 22 with another error; `bench/vs.jsonl` has each one.

## What the compiled evaluator and the step cache buy

everystate has three ways to compute the successors of a state (see [ARCHITECTURE.md](ARCHITECTURE.md)):
the tree-walking interpreter (`EVERYSTATE_EVAL=tree`), compiled plans (the default, here with
`EVERYSTATE_STEP_CACHE=off`), and compiled plans with the step cache (the default). Three sets of models:

- five actor-style models (replicas, a bag of messages, faults) and 11 smaller configurations of the
  same kind, with at least 5,000 states each. They are the TLA+ models that ship in the repository of
  [Feynman](https://github.com/leostera/feynman), a model checker written in TypeScript, and Feynman
  (commit 80e674b, run by Bun) was measured on them in the same hour: the five as a whole process, the
  11 in-process without start-up;
- the 12 tlaplus/Examples models of the first table above.

CPU seconds, one worker, median of 5 (2026-11-18, the step cache switched on for every action, 32 MB):

| model | distinct | tree-walker | compiled | compiled + step cache | Feynman |
|---|---:|---:|---:|---:|---:|
| OrSet, 1 fault | 129242 | 1.45 | 1.08 | 0.76 | 1.70 |
| OrSet, 4 faults | 524832 | 5.70 | 4.36 | 3.50 | 4.18 |
| ReadRepair, 6 faults | 383579 | 4.80 | 3.14 | 2.78 | 2.88 |
| LostUpdate, 6 faults | 420646 | 3.97 | 2.71 | 2.24 | 2.53 |
| LeaseLock, 5 faults | 122728 | 1.05 | 0.75 | 0.76 | 1.51 |
| **the five, total** | | 16.98 | 12.04 | 10.03 | 12.80 |
| **the 11 configurations, total** | | 3.30 | 2.23 | 1.97 | 1.88 |
| **the 12 Examples models, total** | | 71.32 | 66.98 | 68.81 | |

Since 0.4.1 the step cache is given to an action only while it measures faster during the run
(the policy is described in ARCHITECTURE.md). With that default, CPU seconds, median of 5 (2026-11-19):

| set | compiled, no step cache | default | ratio |
|---|---:|---:|---:|
| the five actor-style models | 10.81 | 9.00 | 0.83 |
| the 11 configurations | 2.09 | 1.92 | 0.92 |
| the 12 Examples models | 59.46 | 59.68 | 1.00 |

With one worker the step cache also lowers peak RSS on the actor-style models (OrSet with 4 faults:
386 MB to 320 MB) and leaves it within 4 MB elsewhere. With `-workers 4` there is one 32 MB table per
worker; measured peak RSS is between equal and 20 MB higher.

## The search on value ids (2026-11-26)

Values are hash-consed and the search works on their ids; design, validation and every number in
[`docs/rfds/RFD0001-search-on-value-ids.md`](docs/rfds/RFD0001-search-on-value-ids.md). Apple M4 Pro
(8 performance + 4 efficiency cores, 48 GB), whole processes, builds interleaved round by round;
raw runs in `bench/search/*.json` (`scripts/bench/bench-search.ts`), tables and charts generated from them
(`scripts/bench/plot-bench.ts`; `bench/search/README.md` has the commands). Each step is a commit of branch
`perf/interned-values`: 28fd7c5 (0.4.1), afa9e05 (interning), db119b1 (step cache and one-worker search
on ids), e1cf1ce (workers on ids, merge overlapping them, immediate integers).

**The five larger models** (CPU seconds on 1 worker, wall seconds on 8; median of 5)

| model | distinct | 1 worker 28fd7c5 | afa9e05 | db119b1 | e1cf1ce | ratio | 8 workers 28fd7c5 | e1cf1ce | ratio | RSS MB 1 worker before / after |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| OrSet-fixed-f1 | 129,242 | 0.486 | 0.503 | 0.197 | 0.200 | 2.43x | 0.182 | 0.080 | 2.28x | 82 / 24 |
| OrSet-fixed-f4 | 524,832 | 2.04 | 2.16 | 0.731 | 0.761 | 2.67x | 0.528 | 0.237 | 2.23x | 314 / 86 |
| ReadRepair-fixed-f6 | 383,579 | 1.69 | 1.93 | 0.873 | 0.861 | 1.97x | 0.386 | 0.201 | 1.92x | 204 / 59 |
| LostUpdate-fixed-f6 | 420,646 | 1.38 | 1.51 | 0.644 | 0.676 | 2.03x | 0.320 | 0.175 | 1.83x | 201 / 55 |
| LeaseLock-fixed-f5 | 122,728 | 0.408 | 0.453 | 0.197 | 0.205 | 1.99x | 0.141 | 0.064 | 2.20x | 68 / 25 |
| **total** | | 6.00 | 6.55 | 2.64 | 2.70 | 2.22x | 1.56 | 0.757 | 2.06x | |

![five larger models, 1 worker](bench/search/large5-w1.svg)
![five larger models, 8 workers](bench/search/large5-w8.svg)

**The 12 tlaplus/Examples models of the tables above** (wall seconds, median of 3; `bench/search/bench12.md` has CPU
and RSS): on 1 worker 45.28 s before, 45.25 s after (1.00x), every model within 3 % (SimpleRegular,
MCLamportMutex 0.97x; MCBakery 1.05x); on 8 workers 16.88 s before, 9.97 s after (1.69x).

![12 models, 1 worker](bench/search/bench12-w1.svg)
![12 models, 8 workers](bench/search/bench12-w8.svg)

**The 125 Feynman configurations** (`scripts/bench/feynman-bench.ts`, CPU ms, median of 5): 1,708 ms before,
1,184 ms after (1.44x), 0 disagreements (`bench/search/corpus125/`).

## The id-native engine core (2026-11-30)

A step-cache hit is integer work: an action's top runs on the state's ids, a successor's fingerprint
comes from the cache entry before the successor is built, and parallel levels are expanded on ids and
decided by the workers in a one-worker run's order. Design, validation and every number in
[`docs/rfds/RFD0002-id-native-engine.md`](docs/rfds/RFD0002-id-native-engine.md). Apple M1 Max (8
performance + 2 efficiency cores, 64 GB), idle; whole processes, builds interleaved round by round;
raw runs in `bench/search/rfd2-*.json`, full tables (wall, CPU and RSS of every build) and charts
generated from them (`bench/search/rfd2-*.md`, `.svg`). Builds: 68d7036 (0.4.3), 5fc002c (RFD0001
rebased onto it) and ef838d1 (RFD0002). The section above was measured on another machine, against 0.4.1.

**The five larger models** (CPU seconds on 1 worker, wall seconds on 8; median of 5; ratio = 0.4.3 /
RFD0002)

| model | distinct | 1 worker CPU s: 0.4.3 | RFD0001 | RFD0002 | ratio | 8 workers wall s: 0.4.3 | RFD0001 | RFD0002 | ratio | RSS MB 1 worker | RSS MB 8 workers |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| OrSet-fixed-f1 | 129,242 | 0.415 | 0.167 | 0.115 | 3.60x | 0.165 | 0.076 | 0.052 | 3.15x | 82 → 26 | 119 → 134 |
| OrSet-fixed-f4 | 524,832 | 1.76 | 0.625 | 0.422 | 4.17x | 0.483 | 0.233 | 0.140 | 3.45x | 314 → 78 | 314 → 211 |
| ReadRepair-fixed-f6 | 383,579 | 1.50 | 0.743 | 0.359 | 4.17x | 0.351 | 0.197 | 0.114 | 3.09x | 204 → 60 | 210 → 151 |
| LostUpdate-fixed-f6 | 420,646 | 1.24 | 0.567 | 0.343 | 3.61x | 0.295 | 0.175 | 0.102 | 2.90x | 201 → 57 | 161 → 147 |
| LeaseLock-fixed-f5 | 122,728 | 0.362 | 0.175 | 0.109 | 3.32x | 0.128 | 0.063 | 0.041 | 3.10x | 68 → 27 | 74 → 101 |
| **total** | | 5.27 | 2.28 | 1.35 | 3.91x | 1.42 | 0.744 | 0.449 | 3.17x | | |

![five larger models, 1 worker](bench/search/rfd2-large5-w1.svg)
![five larger models, 8 workers](bench/search/rfd2-large5-w8.svg)

**The 12 tlaplus/Examples models of the tables above** (wall seconds, median of 3)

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

![12 models, 1 worker](bench/search/rfd2-bench12-w1.svg)
![12 models, 8 workers](bench/search/rfd2-bench12-w8.svg)

What it costs: models where the step cache does not pay are up to 4 % slower on one worker
(MCLamportMutex 5.52 → 5.75 s; StaleShrinkV6Wait2x, Paxos 2–3 %); with `-workers 8`, a model of under
about 25,000 states runs no faster than on one worker, with 4× its CPU and 70 MB more peak memory
(LeaseLock-fixed-f1: 0.018 s, 0.070 s CPU, 85 MB; eleven smaller Feynman configurations in
`bench/search/rfd2-large11.md`).

## Memory of a safety check (2026-12-01)

A state is not kept once it has been expanded (ARCHITECTURE.md, "Which states are kept"). Peak RSS and
wall time of 0.4.5 against the build with that change, one run each on a quiet machine:

| model | distinct | workers | 0.4.5: s | MB | now: s | MB |
|---|---:|---:|---:|---:|---:|---:|
| MCLamportMutex | 724,274 | 1 | 13.67 | 605 | 13.82 | 121 |
| MCLamportMutex | 724,274 | 4 | 4.21 | 246 | 4.11 | 140 |
| MCNanoMedium | 530,587 | 1 | 19.73 | 639 | 19.76 | 215 |
| MCNanoMedium | 530,587 | 4 | 6.11 | 327 | 6.32 | 271 |
| MCbtree | 374,727 | 1 | 15.67 | 76 | 13.55 | 49 |
| Detlefs (PlusCal test model) | 952,912 | 1 | 48.68 | 1004 | 46.20 | 142 |
| Detlefs (PlusCal test model) | 952,912 | 4 | 15.00 | 618 | 13.64 | 215 |
| Philosophers, 7 philosophers | 14,267,241 | 1 | 85.52 | 1087 | 78.82 | 732 |
| Philosophers, 7 philosophers | 14,267,241 | 4 | 33.15 | 1075 | 31.21 | 888 |
| MCBakery (every state is initial) | 655,200 | 1 | 8.54 | 87 | 8.81 | 92 |

The last row is the case that gains nothing: no state can be released before all are found, and the
fingerprint kept per state costs 5 MB.

## The state store (2026-12-01)

`-store sqlite:FILE` keeps the states in a SQLite database instead of memory (ARCHITECTURE.md, "The
state store"). One worker, medians of 3 runs, the same binary with and without the option:

| model | distinct | memory: wall s | peak RSS MB | sqlite: wall s | peak RSS MB | disk MB |
|---|---:|---:|---:|---:|---:|---:|
| MCLamportMutex | 724,274 | 13.63 | 119 | 14.57 | 63 | 98 |
| MCNanoMedium | 530,587 | 21.01 | 215 | 23.09 | 66 | 197 |
| MCbtree | 374,727 | 13.28 | 49 | 16.36 | 41 | 233 |
| SimpleRegular | 277,726 | 2.91 | 59 | 4.56 | 38 | 40 |

Since a safety check no longer keeps expanded states, what a store still takes out of memory is the
values that states share (the first two rows). Where the search on value ids already keeps those
small it saves little and costs more time, because with a store the search runs on values and
without the step cache: several times more on the actor-style models of the previous section.

## Action properties (2026-12-01)

An action property is evaluated once for each combination of the values it reads instead of on every
step, and the search stays on value ids (ARCHITECTURE.md, "The flat path"). Philosophers with six
meals each (1,356,113 distinct states, 6,623,413 steps), wall seconds, mean of two runs on a quiet
machine, 0.4.6 against the build with that change:

| property | workers | 0.4.6 | now |
|---|---:|---:|---:|
| none | 1 | 7.3 | 7.4 |
| `[][\A p \in DOMAIN meals : meals[p]' >= meals[p]]_vars` | 1 | 21.7 | 8.9 |
| none | 4 | 3.5 | 3.6 |
| `[][\A p \in DOMAIN meals : meals[p]' >= meals[p]]_vars` | 4 | 6.4 | 3.1 |

The property reads one variable in each state of a step: 3,645 combinations in 6.6 million steps.
A property the analysis cannot follow (ENABLED, the parameter of a LAMBDA or of a LET operator under
a prime) is evaluated on every step as before, and so is one that reads most of the state, whose
combinations do not repeat. What is left of the gain then is the search on ids: the same property
made opaque to the analysis took 29.6 s before and 26.0 s after with one worker, 7.2 s and 7.1 s
with four.

## Machine and versions

- Intel Xeon @ 2.10 GHz, 4 cores (1 thread per core), 15 GB RAM, Linux 6.18 (Firecracker VM), shared
  with other jobs.
- rustc 1.97.0, release profile with `lto = "fat"`, `codegen-units = 1`, `panic = "abort"`, mimalloc.
- OpenJDK 21.0.12 with `-XX:+UseParallelGC`, TLC 2026.11.06; Node v22; tla-ts 0.0.10 from npm.

## How to reproduce

```sh
scripts/fetch-refs.sh                    # Examples, tla-ts, the TLC jar, ... into $EVERYSTATE_REFS (default ./refs)
cargo build --release
node scripts/bench/bench-vs.mjs --runs 3 --out /tmp/vs.jsonl   # the three tables against tla-ts and TLC
```

`bench-vs.mjs` appends every run to `--out` and skips runs it finds there, so use a new file for a new
measurement (the default, `bench/vs.jsonl`, holds the runs behind the tables above). It prints the
tables as Markdown at the end.

For the evaluator comparison, build the binaries to compare and run them in turn:

```sh
python3 scripts/bench/bench-steps.py --out /tmp/steps.json --sets bench12 target/release/everystate [OTHER_BINARY ...]
```

`bench-steps.py` measures binaries, not settings: to compare settings, pass small wrapper scripts that
set `EVERYSTATE_EVAL=tree` or `EVERYSTATE_STEP_CACHE=off` and exec the binary. The sets `large5` and
`large11` and the Feynman column need a local clone of Feynman, which has no licence and is therefore
neither fetched by `fetch-refs.sh` nor copied here: `bun scripts/bench/feynman-bench.ts --large --out DIR`
(with `FEYNMAN=<clone>`) writes the TLA+ configurations to `DIR/cfg` and times both checkers, and
`FEYNMAN_CFG=DIR/cfg` points `bench-steps.py` at them.
