# spock_report

What [spock](https://github.com/leostera/spock) prints for people. The `spock` command
prints these reports, and so does a failing test in
[spock_trace](https://crates.io/crates/spock_trace). Use it to print spock's reports in your
own tools in the same words.

- **`check(&Sources, &Report)`:** a model check's report, as `spock check` prints it. It
  names the violation where it is declared, then gives a shortest behavior to it, each state
  written as the updates that reached it.
- **`trace(&Sources, &TraceFile, &trace::Report)`:** a trace check's report, as
  `spock trace` prints it. It gives the first line of the trace that no behavior explains
  and why, then a behavior that matches the lines before it.
- **`diagnostics(&errors, path, source, color)`:** the errors in a spec or a trace, as rustc
  prints them.
- **`show`:** values as spock literals, behaviors, paths such as `pc[a]`, and counts.
- **`json`:** the same reports for programs, as `spock check --json`, `spock trace --json`
  and `spock prove --json` print them, and as spock_wasm returns them. The `*_assessed`
  writers add a `json::Assessment` next to an actual check or proof report: the additive
  `expected`, `expectation_matched` and `passed` fields the suite commands print on main
  (RFD0021). They never change the actual report's fields.

```rust
let program = spock_types::load(path, &source, Some("two_procs"))?;
let report = spock_engine::check(&program, &spock_engine::Options::default());
let sources = spock_report::Sources { spec: path, source: &source, program: &program, files: &spock_report::Disk, color: false };
print!("{}", spock_report::check(&sources, &report));
```

```console
error: invariant State::no_lost_update is violated
  --> counter.spock:36:8
   |
36 |     fn no_lost_update(self) -> Bool {
   |        ^^^^^^^^^^^^^^
a shortest behavior to a state that violates it, 5 states:
  1  State::init
       x = 0
       pc = {a -> Read, b -> Read}
       reg = {a -> 0, b -> 0}
  2  State::read(a)
       pc[a] = Write
  ...
two_procs: 12 distinct states, depth 5 (13 generated in 0.00 s)
```

MIT, as spock is.
