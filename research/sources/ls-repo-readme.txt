# spock 🖖

**Know your system does what you meant.**

Write down what your system must do, in a language that reads like a little Rust. spock
checks every way it can run, shows the shortest path to each bug, and tells you the first
step where your real code stops matching. Every answer is exact and machine-readable, so
you, your CI or your coding agent can fix, rerun and see it get closer.

[Try it in your browser](https://spock.leostera.dev/try) · [Install](#install) ·
[Examples](examples/README.md) · [Book (draft)](https://spock.leostera.dev/book)

## Design and code check each other

A spec only helps if the code follows it. spock closes the loop:

1. **Check the design.** spock explores every state the spec can reach and prints the
   shortest run that breaks a property.
2. **Pick the inputs that matter.** Name a behavior you care about, and spock finds the
   shortest sequence of actions that reaches it.
3. **Replay them against the real system.** Log what the code did, one JSON line per step,
   and `spock trace` points at the first step where it stopped following the spec.
4. **Fix either side and replay the same case.** The saved inputs become a regression test.

Two workers each add one to a shared counter. In a log of the real run, the second write
produced 1:

```console
$ spock trace counter.spock run.jsonl --model two_procs
error: no behavior of two_procs matches line 5 of run.jsonl
 --> run.jsonl:5:1
  |
5 | {"action":"write","args":["b"],"state":{"x":1}}
  | ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
the spec's State::write(b) gives x = 2, and the line says x = 1
```

The [bug-hunting examples](examples/README.md#a-bug-hunting-pattern-swap-the-order-read-both-views)
run the whole loop against SQLite, RxJS and lru-cache.

## Exact answers, not samples

- **Every state, not a sample.** spock explores every state your model can reach and stores
  each one exactly, on the CPU and the GPU. A pass means no reachable state breaks the
  property, not that a thousand random runs didn't. Suite pass/fail separately compares
  that actual answer with the model's declared `expect`, so an expected bug can pass CI.
- **The shortest path to each bug,** showing only what each step changed.
- **Proofs for every size.** `spock prove` checks inductive invariants for any number of
  processes or values. A failed inductive obligation produces a CTI; bounded reachability
  triage may exhibit a real bug, or leave its reachability unresolved.
- **A separate TLC parity oracle** compares actual verdicts and states against the
  translated TLA+ examples; historical corpus results are not a fresh release-wide proof.
- **A defined meaning.** Core semantics and temporal operators are mechanized in Lean 4,
  in [`formal/TypedTLA`](formal/TypedTLA/). That meta-theory is not a verification of the
  Rust checker or a theorem about every newer surface feature.

spock is exact about the model you wrote, and `spock trace` about the runs you logged.

## A signal your agent can climb

Every check ends in a verdict an agent can act on: an exit code for what was found, `--json`
with the shortest failing run, the first line where the code diverged, and the actions or
fields a run never exercised. An agent can fix, rerun and know it got closer; a pass means
the check holds, not that the output looked right. `spock skill` teaches agents to write,
check and trace specs:

```console
$ mkdir -p ~/.agents/skills/spock && spock skill > ~/.agents/skills/spock/SKILL.md
```

## Questions spock answers

| Ask | Write | Try |
|---|---|---|
| Can anything bad happen? | `invariants = [State::safe]` | [Museum capacity](examples/museum_capacity.spock) |
| Does every step keep its promise? | `step_properties = [..]` | [Seat reservations](examples/seat_reservations.spock) |
| Can stock ever become negative? | `Nat`, checked Int boundaries | [Natural stock](examples/natural_stock.spock) |
| Does it hold for every size? | `inductive = [..]`, `spock prove` | [Stock ledger](examples/stock_ledger.spock) |
| Does it always finish? | `eventually(P)` with `fairness` | [Tide ferry](examples/tide_ferry.spock) |
| From every state, is there still a way back? | `always(possibly(P))` | [Recovery routes](examples/recovery_routes.spock) |
| Must every path get back? | `inevitably(P)` | [Recovery routes](examples/recovery_routes.spock) |
| Within how many steps? | `within(2) { leads_to(A, B) }` | [Lease deadline](examples/lease_deadline.spock) |
| Did the review happen first, on this run? | `always(B ==> once(A))` | [Signed release](examples/signed_release.spock) |
| Do random retries get through? | `almost_surely(eventually(P))` | [Retry delivery](examples/retry_delivery.spock) |
| Does a counter wrap where the code's does? | `u8`, `wrapping_add` | [Sequence window](examples/sequence_window.spock) |

Each example pairs a model that holds with one that is supposed to fail.

## Fast enough for every commit

Specs compile to machine code, share a configurable worker budget, or run exactly on Apple
and NVIDIA GPUs when eligible. See the [benchmarks](bench/README.md) for named historical
builds, workloads and measurement limits; those numbers are not a new-release speed claim. An unchanged check answers from the cache.
`spock check` checks every model in CI against what it expects, including models that must
fail. It runs from Cargo or npm, in Vitest, in the browser and in Cloudflare Workers.

On main, `check` and `prove` share recursive discovery under `./spec`, explicit
files/directories, `--model`, `--filter`, and one total `--workers` budget, and bare `spock`
is `spock check` with the same arguments. Both grade each model's `expect`; full output
shows expected counterexamples too. Use `--quiet` for dots/E and unexpected details, or
`--ignore-expect` for raw actual-outcome exits. JSON is actual-report JSONL with additive
assessment fields. `spock test` is removed on main; run `spock check` with the same arguments.
Proof progress shows real phases and obligation counts on stderr, without inventing states
or treating unknown/unchecked work as proved. Published 0.13.0 still has the older separate
command behavior.

Main also adds `Nat` (nonnegative, unbounded in SMT; CPU overflow is an error), Boolean
`exists` distinct from nondeterministic `any`, and rooted `use lib/module` imports. Imports
resolve from one containing `spec` root, otherwise the entry directory, or `--root DIR`;
cycles and root escapes are rejected. These changes are not yet in published 0.13.0.

On main, `spock fmt` formats every `.spock` file under `./spec`, including helper libraries.
Use `spock fmt spec/ examples/foo.spock` for explicit paths, `spock fmt --check` in CI
(exit 1 when formatting differs), or `spock fmt -` for stdin-to-stdout editor integration.
It preserves comments and meaning; invalid syntax prevents batch writes. Formatting is
not a model check. This command is not yet in the published 0.13.0 release.

## Install

For the published **0.13.0** CLI, keep its examples at the same tag:

```sh
cargo install --locked spock-cli --version 0.13.0
# npm alternative: npm install -D spock-cli@0.13.0
git clone --branch v0.13.0 https://github.com/leostera/spock && cd spock
spock examples/
```

For **unreleased main**, build the matching checkout instead of mixing new specs with an
older installed binary:

```sh
git clone https://github.com/leostera/spock && cd spock
cargo gc build --release -p spock-cli
./target/release/spock check examples/natural_stock.spock
./target/release/spock prove examples/natural_stock.spock --model two_units
```

The repository uses the `cargo gc` build wrapper. Nothing here publishes a new release.
See [moving from 0.13.0 to main](docs/migration.md) before upgrading syntax or automation.

## Go deeper

- [Migration guide](docs/migration.md) covers `exists`/`any`, `Nat`, rooted imports,
  suite exits, JSON and formatter behavior on unreleased main.
- [Editor support](editors/README.md) includes one-line Neovim installation, a
  [Tree-sitter grammar](editors/tree-sitter-spock/README.md) with highlighting/fold/indent
  queries for the editor ecosystem, and VS Code. Both start `spock lsp`
  ([RFD0023](docs/rfds/RFD0023-language-server.md)) for the compiler's diagnostics, hover,
  inlay types, formatting, symbols and go to definition; it does not model-check, and
  highlighting works without it.
- [The book (draft)](https://spock.leostera.dev/book) teaches spock from the first spec.
- [The examples](examples/README.md) each ask one question about a system.
- [The language guide](docs/rfds/RFD0001-spock-language.md#guide-level-explanation) covers
  types, actions, properties, fairness and models. `spock skill` has a TLA+ translation table.
- [Questions about time](docs/rfds/RFD0012-branching-and-bounded-properties.md): possible and
  inevitable, deadlines, history and probability. [Liveness](docs/rfds/RFD0006-liveness.md)
  covers `eventually`, `leads_to` and fairness.
- [Trace validation](docs/rfds/RFD0008-trace-validation.md) and the
  [`spock_trace`](crates/spock_trace/README.md) crate check real runs, including from Rust
  tests.
- [Proofs](docs/rfds/RFD0009-contracts-and-proofs.md), [the GPU](docs/rfds/RFD0010-gpu-model-checking.md),
  [WebAssembly and Workers](docs/rfds/RFD0011-wasm-and-workers.md) and
  [benchmarks](bench/README.md).
- [`specs/`](specs/) has over 120 specs ported from the TLA+ examples, among them Paxos,
  two-phase commit and the bakery algorithm.
- `spock --help` lists every command and option.

## Papers

- [*Spock: Statically Typed Temporal Logic of Actions with Native Compilation, Automatic
  Proofs, and Trace Conformance*](https://spock.leostera.dev/paper.pdf) ([source](paper/spock.tex))
- [*Typed Temporal Logic of Actions*](https://spock.leostera.dev/typed-tla.pdf)
  ([source](paper/typed-tla.tex))

To cite either, use [`CITATION.cff`](CITATION.cff) or GitHub's **Cite this repository**.

## License

MIT, in [`LICENSE`](LICENSE). The specs in [`specs/`](specs/) are ports of
[tlaplus/Examples](https://github.com/tlaplus/Examples), MIT-licensed by the TLA+ project and
its contributors.
