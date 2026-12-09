# ergodis

**An exact, structure-compiling solver and reasoning engine in Rust, with independent verification.**

`v0.1.0 (git-only)` · `Rust 1.95.0` · `Linux x86-64 & wasm32` · `AGPL-3.0` ([commercial licensing](#license))

> **Try it in your browser (no install):**
> **[Live interactive web demo](https://tavisrudd.github.io/ergodis/)** runs
> compiled Ergodis WebAssembly solvers, certificate checkers, and
> multi-threaded search races locally in your browser.

Ergodis solves exact problems across **discrete optimization and multi-budget
scheduling** (MILP / CP-SAT class), **recursive relational logic and graph
queries** (Datalog and Rel), and **structured Boolean satisfiability (SAT)**.
The same engine also handles specialized algebraic domains such as distributed
storage repair, GPU checkpoint recovery, and exact quantum error-correction
(QEC) code distance.

General-purpose solvers flatten structured models into generic variables,
clauses, or inequalities. Domain symmetries, linear relations, repeated blocks,
and parametric budget grids are lost in encoding and have to be rediscovered
per query. Ergodis compiles that structure up front into optimized native
and WebAssembly (WASM) kernels, then returns an original-space witness with a
replayable certificate checked by the solver-free `ergodis-verify` crate.

Ergodis runs standalone or in front of general-purpose solvers as a structure
compiler. It solves or collapses structured cores in milliseconds and fails
closed when arbitrary side constraints or continuous variables dominate, so
Gurobi, CP-SAT, Z3, or Kissat can handle the unstructured residual.

**Evolve** adds Counterexample-Guided Abstraction Refinement (CEGAR) to the
solver. It searches for useful symmetries, quotient reductions, and smaller
representations while a solve runs, and external heuristics or AI agents can
propose conjectures during long-running campaigns. Every candidate has
*proposal authority only*: before a shortcut may restrict an exact search,
`ergodis-verify` either proves it preserves the stated query or refutes it with
a concrete original-space counterexample for the next iteration.

![Flatten-and-search vs. structure compilation in Ergodis](docs/philosophy.svg)

## How Ergodis compares to other tools

Ergodis runs on its own or in front of a general-purpose solver as a structure
detector and compiler. It decides or collapses algebraic, symmetry and
repeated-interface structure in milliseconds, and fails closed on the rest, so
Gurobi, CP-SAT, Z3 or Kissat can handle any unstructured residual.

| Capability                                           | Ergodis                                | Gurobi / HiGHS (MILP)   | OR-Tools (CP-SAT)     | Z3 (SMT)                | Kissat / CMS (SAT)         | Soufflé (Datalog)    | DuckDB (SQL)          |
| :--------------------------------------------------- | :------------------------------------: | :---------------------: | :-------------------: | :---------------------: | :------------------------: | :------------------: | :-------------------: |
| Discrete optimization & resource scheduling          | ✓                                      | ✓                       | ✓                     | ◐                       | —                          | —                    | —                     |
| Recursive relational logic (Datalog / min-plus)      | ✓                                      | —                       | —                     | ◐                       | —                          | ✓                    | ◐                     |
| Structured SAT, parity & constraint solving          | ✓                                      | —                       | ◐                     | ✓                       | ✓                          | —                    | —                     |
| Compiles symmetries, spans & quotients up front      | ✓                                      | ◐                       | ◐                     | —                       | —                          | —                    | —                     |
| Prepare-once, query-many budget surfaces             | ✓                                      | —                       | —                     | —                       | —                          | —                    | —                     |
| Solver-free certificates (incl. completeness)        | ✓                                      | —                       | —                     | ◐                       | ✓ (UNSAT)                  | —                    | —                     |
| Checked adaptive shortcut discovery (Evolve)         | ✓                                      | —                       | —                     | —                       | —                          | —                    | —                     |
| Continuous variables & arbitrary side constraints    | —                                      | ✓                       | ✓ (int)               | ✓                       | —                          | —                    | —                     |
| General unstructured CDCL SAT                        | ◐ (in progress)                        | —                       | —                     | ✓                       | ✓                          | —                    | —                     |
| **Capability**                                       | **Ergodis**                            | **Gurobi / HiGHS (MILP)**| **OR-Tools (CP-SAT)** | **Z3 (SMT)**            | **Kissat / CMS (SAT)**     | **Soufflé (Datalog)**| **DuckDB (SQL)**      |
| In-browser WebAssembly build (gzip-compressed .wasm) | ✓ 0.77 MB¹                             | ◐ HiGHS 1.35 MB²        | ◐ community, 2.65 MB³ | ✓ 9.27 MB               | ◐ community CMS, 4.31 MB⁴  | ◐ source build only⁵ | ✓ 7.64 MB             |
| Callable as a Lean 4 tactic, proof checked by Lean   | ✓ weighted rules⁶                      | —                       | —                     | —⁷                      | —⁸                         | —                    | —                     |
| Proof or certificate formats emitted                 | ✓ own replayable formats⁹              | —                       | ◐ LRAT, pure SAT¹⁰    | ✓ proof objects, DRAT   | ✓ DRAT / XLRUP¹¹           | ◐ provenance trees   | —                     |
| Input formats read                                   | ◐ JSON, SMT-LIB 2 subset¹²             | ✓ MPS, LP               | ✓ protobuf            | ✓ SMT-LIB 2             | ✓ DIMACS                   | ✓ Datalog            | ✓ SQL                 |
| Incremental solving                                  | ◐ SMT push/pop, Datalog warm start     | ✓ warm start            | ◐ assumptions, hints  | ✓ push/pop, assumptions | ◐ CMS assumptions          | —                    | —                     |
| Multi-core parallel search                           | ◐ per domain¹³                         | ✓ Gurobi; HiGHS limited | ✓ worker portfolio    | ◐ off by default        | ◐ CMS threads              | ✓ `-j`               | ✓                     |
| Optimization objectives                              | ◐ min-plus, counts; not general linear | ✓ linear, quadratic     | ✓ linear              | ✓ MaxSMT                | —                          | —                    | —                     |
| Licence                                              | AGPL-3.0 / commercial                  | proprietary / MIT       | Apache-2.0            | MIT                     | MIT                        | UPL-1.0              | MIT                   |
| Language bindings                                    | Rust, Python, JS, Lean                 | C, Python, others       | C++, Python, Java, C# | C, Python, JS, others   | C, C++, Python             | C++, CLI             | C, Python, JS, others |

Legend: `✓` primary strength · `◐` partial or via generic encoding · `—` outside
scope (use the general solver directly).

Notes. Sizes are gzip-compressed (`gzip -9`) `.wasm` files measured in
December 2026. ¹ The browser package; the Datalog provider module loads
separately (0.52 MB). ² `highs` on npm, listed in the HiGHS documentation;
Gurobi has none. ³ `or-tools-wasm` on npm, not published by Google. ⁴
`@sudoku-studio/cryptominisat` on npm; no Kissat build found. ⁵ An
interpreter-only Emscripten build exists in the Soufflé repository; releases
do not ship it. ⁶ `by ergodis` closes weighted-rule goals by kernel-checking
a support certificate. ⁷ lean-smt replays cvc5 proofs; lean-auto calls Z3
without Lean-checked proofs. ⁸ Lean's `bv_decide` checks LRAT proofs from
CaDiCaL. ⁹ Checked by `ergodis-verify` per domain; no DRAT or LRAT. ¹⁰ Only
for pure SAT models. ¹¹ Kissat writes DRAT; CryptoMiniSat writes XLRUP.
¹² SMT-LIB 2 covers `QF_UFLIA`/`QF_UFIDL`; DIMACS is library-only. ¹³
Scheduling, composition, transfer towers and code distance, behind the
`parallel` feature; browser builds are single-threaded.

See [DESIGN.md](DESIGN.md) for the four-layer architecture diagram and trust
boundary (`ergodis-verify` is a small Rust trusted computing base (TCB)
depending only on `ergodis-contract`, with zero solver or host dependencies),
and [BENCHMARKS.md](BENCHMARKS.md) for measured head-to-head comparisons (wins
and losses) against these tools.

## Try a supported workflow

| Your task | Start here | What to expect |
| :--- | :--- | :--- |
| Explore Ergodis without installing | [Live web demo](https://tavisrudd.github.io/ergodis/) or [browser guide](wasm/README.md) | Scheduling surfaces, Datalog completeness proofs, shortcut checking, and Evolve races locally in WebAssembly |
| Optimize schedules, capacities, or subset sums | [Modes of use](#modes-of-use) and [Allocation guide](docs/allocation-specializations.md) | Exact assignments, multi-budget surfaces, and replayed optimality certificates |
| Evaluate recursive rules, Datalog, and Rel | [Rule contracts](docs/rule-contract.md) and [Datalog certificates](docs/datalog-certificates.md) | Graph reachability, policy audits, or weighted min-plus queries with independent completeness certificates |
| Use Ergodis from AI agents or RLVR loops | [AI agent cheatsheet](docs/agent-guide.md) | Routing table, proposer-verifier loops, counterexample feedback, and language-agnostic CLI templates |
| Build interactive IDEs, refinement-type checkers, or model checkers | [IDEs & formal methods guide](docs/datalog-and-ide-analysis.md) | Browser-native Datalog slicing, `QF_UFLIA` Liquid refinement types and checked SMT-LIB 2 solving (`ergodis-ufidl`), finite-state safety checking, shortest blame paths, and pairing with Z3 |
| Use Ergodis in computational mathematics research | [Computational math guide](docs/computational-mathematics.md) | Producer/verifier supplements, independent `F_2` rank replays with PARI/GP, and Lean 4 proof export |
| Specialized algebraic & domain case studies | [Tailoring Ergodis to domains](docs/domain-case-studies.md) and [CSS distance](docs/css-distance.md) | Storage repair, GPU recovery, supply-chain audits, and exact quantum LDPC code distance |

## Performance highlights

These are bounded exact comparisons against named commercial and open-source
controls, not universal solver rankings. Every control reproduces the same
exact optimum, support family, or feasibility verdict; timings measure the
listed implementations and controls, not Evolve's discovery cost.

| Workload | Scale | Ergodis | Matched exact control | Speedup |
| :--- | :--- | ---: | :--- | ---: |
| Precedence DAG schedule | 63 tasks | 0.020 ms | OR-Tools CP-SAT interval model (48.0 ms) | 2,439x |
| Multi-budget rollout grids | 16 completed 16-budget grids | 0.15–528.7 ms (1t) | 8-worker OR-Tools CP-SAT (86–10,772 ms) | 4.4x–23,452x |
| Capacitated repair batching | 100,000 requests | 0.0037 ms | HiGHS 1.8.0 MILP (1.85 ms) | 507x |
| GPU MDS checkpoint recovery | 10,000 shards, 64 failures | 0.462 ms | OR-Tools max-flow (58.7 ms) | 127x |
| QC-LDPC failure search | lift 50,000, weight 4 | 2.55 ms | CryptoMiniSat XOR (712.1 ms) | 280x |
| IBM gross code `[[144,12,12]]` | exact distance to weight 24 | 1.07 s (1t) / 243 ms (8t) | Gurobi 13.0.2 symmetry-broken MILP (3.78 s, 1t) | ~3.5x (1t) |
| SMT-LIB `QF_UFLIA` (standard suite) | 577 decided of 659 files | 2.39 ms median (0.019 ms check) | Z3 4.16.0 proofs-on (4.21 ms median) | 1.38x geomean (3.50x Wisa, 3.40x TwoSquares) |

**Standard SMT-LIB `QF_UFLIA` status:** On the full 659-file SMT-LIB 2025
`QF_UFLIA` suite (10 s limit, 3 rotated rounds, in-memory certificate boundary),
Ergodis decides 577 files with zero wrong answers and 577/577 independently
verified certificates (median check 0.019 ms), winning 344–254 head-to-head
against Z3 4.16.0 with proofs on (3.50x faster on Wisa, 3.40x on TwoSquares,
and near parity on Hash at 0.89x and `wisas` at 0.87x).

**Where Ergodis loses:**
- **SMT-LIB `QF_UFLIA` gaps:** Z3 with proofs on is ~11x faster on
  EufLaArithmetic (0.09x, 142 ms vs. 9.63 ms median) and decides 5 `wisas`
  files where Ergodis times out; Ergodis also refuses all 76 Certora files
  before search because their integer literals exceed 64 bits (Z3 decides 24),
  leaving overall PAR-2 at 2.554 s vs. Z3's 1.758 s, and reaches 2.5 GiB peak
  RSS on its worst `wisas` file (median 4.9 MiB vs. Z3's 27.5 MiB).
- **Tightly contended single-budget schedules:** On problems lacking reusable
  multi-budget structure (e.g., a 36-task contended DAG, 111.6 ms vs. CP-SAT's
  48.1 ms), general CP-SAT wins.
- **Datalog memory:** On several Datalog queries, Ergodis uses more peak
  resident memory than Soufflé because it retains witness columns for
  completeness certificates.

See [BENCHMARKS.md](BENCHMARKS.md) (including [Where it loses](BENCHMARKS.md#where-it-loses)
and [SMT-LIB QF_UFLIA against Z3](BENCHMARKS.md#smt-lib-qf_uflia-against-z3))
for full tables, peak RSS, protocols, raw evidence links, and exact replay
commands.

## Modes of use

Ergodis runs identically across native servers and browser WebAssembly and can
be driven from several environments:

| Mode | Best for | Start here |
| :--- | :--- | :--- |
| **Rust library** | Zero-overhead embedding, custom solvers, standalone `ergodis-verify` TCB | [Rust library](#rust-library) |
| **Browser / JavaScript (WASM)** | Interactive IDEs, zero-install demos, client-side certificate checking in Web Workers | [wasm/README.md](wasm/README.md) · [Local server](docs/local-workspace.md) |
| **CLI (`ergodis`)** | Scripting, CI pipelines, and language-agnostic JSON stdin/stdout integration | [CLI](#cli-json-stdinstdout) |
| **Python & Jupyter** | Persistent `ergodis-rpc` worker, notebooks, campaign proposer loops, and differential oracles | [python/README.md](python/README.md) |
| **DuckDB & graph analytics** | SQL/Parquet/SBOM ingestion paired with certified Ergodis Datalog reachability | [Live SBOM demo](https://tavisrudd.github.io/ergodis/demos/real-dependencies) · [Datalog certificates](docs/datalog-certificates.md) |
| **Lean 4 backend (`Ergodis` / `WeightedRules`)** | Zero-Mathlib `ergodis_solve` & `by ergodis` tactic (`lean/core/`) plus Mathlib proofs (`lean/`) | [lean/README.md](lean/README.md) |
| **Dense binary certificates** | High-throughput native/WASM binary framing with zero JSON on the hot path | [Dense certificate formats](#dense-binary-certificate-formats) |

### Rust library

Ergodis requires **Rust 1.95.0** (pinned in `rust-toolchain.toml`, selected
automatically by `rustup`) or the repository's [Nix flake](docs/getting-started.md#option-2-use-the-pinned-nix-flake).
The crates are `publish = false` (git-only at `v0.1.0`). Pass
`default-features = false` when embedding as a library to skip `clap`:

```toml
[dependencies]
ergodis = { git = "https://github.com/tavisrudd/ergodis", default-features = false }
# Or embed only the tiny, solver-free independent verifier:
ergodis-verify = { git = "https://github.com/tavisrudd/ergodis" }
```

Enable `features = ["parallel"]` when independent subproblems benefit from
Rayon. Run `cargo run --release --example library_composition` for a checked
library example, or `cargo doc --all-features --open` for complete API docs.

General solver and verification crates:

| Surface | Use it for |
| :--- | :--- |
| Scheduling, allocation surfaces & bounded subset sum (`ergodis`) | Capacitated scheduling, prepare-once multi-budget surfaces, and exact discrete optimization |
| Recursive logic & relational queries (`ergodis-rules`, `ergodis-rel-*`) | Positive Boolean Datalog, weighted min-plus rules, and bounded Rel evaluation with completeness proofs |
| Public SAT / CNF foundation (`ergodis-sat`) | Shared Conjunctive Normal Form (CNF) parsing and core Boolean satisfiability types |
| Independent verification (`ergodis-verify`, `ergodis-contract`) | Solver-free admission checks and certificate replay depending on neither the solver nor host runtime |
| Dense binary codecs (`ergodis-certificate-codec`) | Canonical byte-level certificate envelopes and dense result framing |
| Symmetry, quotient, orbit & span compilation (`ergodis`) | Finite-group reduction, observational quotients, and compressed ZDD support families |
| Portable runtime & browser bindings (`ergodis-runtime`, `wasm`) | Run records, offline bundles, and Web Worker execution on `wasm32` |

Specialized algebraic and domain-specific surfaces built on the same core:

| Surface | Use it for |
| :--- | :--- |
| `CostTable`, `CompositionTable`, `CompositionTower`, `SmallField` | Labelled min-sum composition, finite-field `GF(p^h)` / `GF(4)` transfer towers, and witness replay |
| `CompiledCssDistance`, `CompiledBinaryLinearCode`, `ergodis::bp_osd` | Exact bounded quantum CSS and binary linear code distance plus optimized BP-OSD search |
| Built-in domain demo models (`ergodis::applications`) | Worked distributed storage, repair-DAG, QC-LDPC, and GPU checkpoint recovery models |

### Browser / JavaScript and WebAssembly

Build and serve the local WebAssembly workspace (scheduling surfaces, recursive
Datalog with completeness proofs, shortcut checking, and bounded campaigns in
Web Workers):

```sh
nix run path:./nix#wasm-build
nix run path:./nix#serve          # http://127.0.0.1:8765/
```

See [wasm/README.md](wasm/README.md) for the JavaScript Worker clients
(`DatalogClient`, `RecursiveSession`, `CampaignSession`, `AllocationKernel`).

### CLI (JSON stdin/stdout)

Install the CLI with `cargo install --path . --features parallel`, or run it
directly with `cargo run --release -- ...` or `nix run path:./nix -- ...`.
Every subcommand reads JSON from `--input FILE` or `--input -` (standard input)
and writes structured JSON to standard output:

```sh
git clone https://github.com/tavisrudd/ergodis.git
cd ergodis

# Capacitated scheduling ("complete": true means every demand was assigned; it is not an optimality check)
cargo run --release -- schedule --input examples/data/schedule.json

# Bundled domain demo examples (see docs/domain-case-studies.md for all six)
cargo run --release -- demo-app --input examples/data/repair-dag.json
cargo run --release -- demo-app --input examples/data/gpu-checkpoint-recovery.json
```

| Command | Purpose |
| :--- | :--- |
| `schedule` | Optimize discrete choices under resource capacities (`--parallel`) |
| `rules-cert` | Evaluate a finite weighted/Boolean rule program and emit a checked certificate (`--support`) |
| `demo-app` | Run bundled domain case-study models ([see all 6 models](docs/domain-case-studies.md#run-the-bundled-demo-app-examples)) |
| `compose` | Compose a labelled cost table through an outer layer (`--parallel`) |
| `transfer`, `transfer-subspace`, `transfer-tower` | Exact finite-field transfer analysis and multi-layer witness replay |
| `css-distance`, `css-distance-random`, `css-distance-shard-ledger` | Exact and randomized quantum CSS code distance and sharded ledgers ([guide](docs/css-distance.md)) |
| `css-automorphism`, `css-isomorphism` | Check proposed coordinate symmetries and transport exact verdicts |
| `binary-linear-distance`, `hall`, `verify-hall` | Exact binary linear code weight and bounded projective-plane instances |

Run `ergodis <command> --help` for options; bundled input schemas live in
`examples/data/`. See [Getting started and testing guide](docs/getting-started.md)
for pure-Cargo vs. Nix setup and feature flags.

### Python, Jupyter, DuckDB, and Lean 4

- **Python & Jupyter:** Start a typed Python 3.14+ session backed by a
  persistent `ergodis-rpc` worker via `nix run path:./nix#python` (see
  [python/README.md](python/README.md)). From any Python version or Jupyter
  notebook, you can also drive `ergodis` over JSON stdin/stdout (`subprocess`),
  or attach external proposers to long-running campaigns via
  `python/ergodis_client.py` and [CONTROL_PROTOCOL.md](CONTROL_PROTOCOL.md).
- **DuckDB & graph analytics:** Pair DuckDB (native or DuckDB-WASM in the
  browser) for SQL/Parquet/SBOM ingestion with Ergodis's positive Datalog and
  weighted min-plus rules (`ergodis-rules` / `ergodis-datalog-module`) for
  certified transitive reachability — proving both which nodes are affected and
  that every omitted node is unreachable.
- **Lean 4 backend (`lean/`):** `lean/core/` is a zero-Mathlib Lake package
  providing `ergodis_solve` and the `by ergodis` tactic: it reflects a Lean
  `Program` in memory, pipes it directly to `ergodis rules-cert --input -
  --support`, and kernel-checks the one-pass support certificate with zero
  added axioms. `lean/` also includes the Mathlib-backed `WeightedRules`
  convergence and incremental-replay library (see [lean/README.md](lean/README.md)).

### Dense binary certificate formats

For high-throughput native and WebAssembly pipelines, Ergodis avoids JSON on
hot paths by encoding answers, witnesses, and proofs as canonical byte-level
**dense certificates** (`ergodis-certificate-codec`) sharing one versioned
envelope and source-identity binding:

- [Dense certificate envelope](docs/dense-certificate-envelope.md) and
  [native dense output](docs/native-dense-output.md)
- [Datalog dense framing](docs/datalog-dense-framing.md)
- [Scheduling dense certificates](docs/scheduling-dense-certificates.md) and
  [dominance dense format](docs/scheduling-dominance-dense.md)
- [Subset-sum dense certificates](docs/subset-dense-certificates.md) and
  [composition dense results](docs/composition-dense-results.md)

Long-running native discovery campaigns use the optional `ergodis-plan` crate
(`native` feature), documented in [CONTROL_PROTOCOL.md](CONTROL_PROTOCOL.md).
Ordinary solves do not compile this layer or pay its search-path costs.

## Exactness, scope, and limits

- **Witnesses and checking:** An optimum, a feasible choice, and an unfinished
  search are different results. Check the selected API's status and evidence
  fields. The [checker trust-boundary matrix](docs/verification.md#checker-coverage)
  states each family's claim, input binding, refusals, and trusted components.
- **Admission:** Checked permission to use a proposed reduction applies only to
  the stated source problem and query. Restoring a saved record does not by
  itself restore admission authority; see [bounded discovery](docs/admission.md)
  and [campaign semantics](docs/campaign-semantics.md).
- **When to use Ergodis vs. another solver:** Ergodis excels when finite
  linear, quotient, symmetry, span, syndrome, orbit, or repeated-interface
  structure removes substantial search or amortizes preparation across queries.
  When arbitrary side constraints, continuous variables, or strong linear
  relaxations dominate, CP-SAT, MILP, flow, or decision-diagram solvers may
  remain the better tool. See [OPTIMIZATION.md](OPTIMIZATION.md#scope-and-limits)
  for detailed crossover criteria.
- **Companion paper:** [Exact Compositional Transfer of Bounded Linear Recovery](https://github.com/tavisrudd/compositional-recovery)
  proves the labelled composition and transfer laws from which the recovery
  compiler is derived. The Python code in `python/` is an independent reference
  and evidence layer, not the production solver.

## Documentation map

- [Getting started and testing guide](docs/getting-started.md) — Cargo and Nix builds, feature flags, and troubleshooting.
- [AI agent cheatsheet](docs/agent-guide.md) — Routing table, JSON stdin/stdout templates, proposer-verifier loops, and pitfalls for AI agents.
- [Datalog & optimization for IDEs and formal methods](docs/datalog-and-ide-analysis.md) — Browser-native Datalog, shortest blame paths, completeness proofs, and pairing with Z3.
- [Tailoring Ergodis to specialized domains](docs/domain-case-studies.md) — Domain case studies and bundled `ergodis demo-app` models.
- [Documentation index](docs/README.md) — Complete task-oriented index of all reference guides.
- [Component guide (DESIGN.md)](DESIGN.md) — Workspace crate boundaries and trust model.
- [Optimization guide (OPTIMIZATION.md)](OPTIMIZATION.md) — Mathematical model starting from a two-state example.
- [Benchmarks (BENCHMARKS.md)](BENCHMARKS.md) — Wins, losses, controls, and replay commands.
- [CSS & binary linear distance](docs/css-distance.md) — Quantum LDPC exact distance, symmetry verification, and sharding.
- [Browser guide (wasm/README.md)](wasm/README.md) and [Local workspace server](docs/local-workspace.md).
- [Python guide (python/README.md)](python/README.md) and [Control protocol](CONTROL_PROTOCOL.md).

## License

Copyright (C) 2026 Tavis Rudd <tavis@damnsimple.com>.

ergodis is distributed under the GNU Affero General Public License, version
3.0 (AGPL-3.0); see [LICENSE](LICENSE). Contact Tavis Rudd at
<tavis@damnsimple.com> for commercial licensing.
