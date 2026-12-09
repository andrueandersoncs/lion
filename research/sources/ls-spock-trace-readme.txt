# spock_trace

Check that your code does what its [spock](https://github.com/leostera/spock) spec says.
Your code records each step it takes — directly, through `tracing`, or through `log` — and
`cargo test` (or `spock trace`) checks the trace against the spec. The check passes if some
behavior of the model matches every line. It fails at the first line no behavior explains,
and says why.

- **Finds real bugs:** a lost update, a step taken twice, a message handled out of order.
- **No spock dependency in production:** emit standard `tracing` events or `log` records in
  your app, and attach a `spock_trace` collector in `[dev-dependencies]` during `cargo test`.
- **Logs only what you see:** a line may leave out any part of the state, and the spec fills
  in the rest with every value it allows.
- **Steps you can't log:** list them in the model, `hidden = [State::lose];`, and any number
  of them may come between two lines.

## Collecting from `tracing` in `cargo test`

Add `spock_trace` with the `tracing` feature in `[dev-dependencies]`:

```toml
[dev-dependencies]
spock_trace = { version = "0.13", features = ["tracing"] }
```

Production code only uses `tracing` (target `"spock"` or `"spock::*"`):

```rust
tracing::info!(target: "spock", event = "init", x = 0, done = "[]");

let mut x = counter.lock().unwrap();
*x += 1;
tracing::info!(target: "spock", action = "incr", arg = "a", x = *x);
```

In `cargo test`, capture events on the test thread (safe under parallel `cargo test`) and
verify the run against the spec — either explicitly with `assert_conforms!` or automatically
on drop with `tracing::expect`:

```rust
const COUNTER: spock_trace::Spec<'static> =
    spock_trace::Spec::new("specs/counter.spock", Some("two"));

#[test]
fn counter_follows_spec() {
    let _guard = COUNTER.expect_tracing(); // checks automatically when dropped
    run_counter();
}

#[test]
fn counter_multithreaded() {
    let run = spock_trace::tracing::capture_global(); // captures spawned / Tokio worker threads
    run_counter_across_threads();
    let matched = spock_trace::assert_conforms!(run, "specs/counter.spock", "two");
    assert!(matched.actions.contains("State::incr"));
}

#[test]
fn counter_spec_itself_holds() {
    COUNTER.assert_model_ok(); // runs spock's compiled model checker inside cargo test
}
```

Relative spec paths like `"specs/counter.spock"` resolve from the current directory or walk
up from `CARGO_MANIFEST_DIR` to the Cargo workspace root automatically. On main, a spec's
`use`s are read from the source root inferred from that path, as `spock check` infers it
without `--root`: its nearest `spec` ancestor, else its directory (RFD0020).

`assert_model_ok` asserts that the explicit-state check's actual outcome is ok. It doesn't
read the model's `expect` or prove abstract models; check bug models and suites with
`spock check` or `spock test`, which grade `expect` (RFD0021).

To compose with an existing `tracing_subscriber` pipeline or translate existing domain
events and span fields without adding `target: "spock"` calls, use `spock_trace::tracing::Layer`:

```rust
use serde_json::json;
use spock_trace::{Trace, TraceEvent};
use tracing_subscriber::layer::SubscriberExt;

let trace = Trace::new();
let layer = spock_trace::tracing::Layer::new(trace.clone())
    .with_target("my_app::counter")
    .with_mapper(|rec| {
        let p = rec.span_field("proc")?.clone();
        let x = rec.field_i64("value")?;
        Some(TraceEvent::step("incr", [p], json!({ "x": x })))
    });
let subscriber = tracing_subscriber::registry().with(layer);
```

## Collecting from `log` in `cargo test`

```toml
[dev-dependencies]
spock_trace = { version = "0.13", features = ["log"] }
```

Production code emits `log::info!` (with `kv` fields, JSON lines, or `key=value` text):

```rust
log::info!(target: "spock", event = "init", x = 0, done = "[]"; "");
log::info!(target: "spock", action = "incr", arg = "a", x = 1; "");
```

In `cargo test`, `spock_trace::log::capture()` installs a thread-isolating router once so
parallel tests capture into separate traces:

```rust
#[test]
fn counter_via_log() {
    let run = spock_trace::log::capture();
    run_counter();
    run.check("specs/counter.spock", Some("two")).unwrap();
}
```

For multi-threaded tests use `Logger::new(trace).install_global()`, or compose `Logger`
(which implements `log::Log`) into your own logger dispatcher.

## Emitting `.jsonl` traces for `spock trace` CLI

Use `Trace::for_test("my_test")` (or `tracing::capture_for_test` / `log::capture_for_test`)
and set `SPOCK_TRACE_DIR` when running `cargo test`:

```console
$ SPOCK_TRACE_DIR=target/spock-traces cargo test
$ spock trace specs/counter.spock target/spock-traces/my_test.jsonl --model two
```

`Trace::to_file` and `Trace::write_to` also write NDJSON files directly,
`spock_trace::check_file` validates a single `.jsonl` file, and `spock_trace::check_dir`
validates every `.jsonl` file in a directory and returns aggregate action coverage.

## Spec action, field & stutter coverage gates

Use `Coverage` (and `CoverageSuite` across multiple tests) to ensure tests actually exercise
the protocol rather than passing trivially on a partial or stuttering trace:

```rust
use spock_trace::Coverage;

let matched = COUNTER.assert_conforms(&trace);
matched.assert_coverage(
    &Coverage::new()
        .require_all_actions()
        .require_all_fields()
        .max_stutters(0),
);
```

## Zero-instrumentation JSON log and OpenTelemetry OTLP adapters

Feed existing `tracing_subscriber::fmt().json()` / structured JSON logs or OpenTelemetry
OTLP/JSON exports directly into `spock_trace` with zero changes to application code:

```rust
let trace = spock_trace::from_json_logs_default(ndjson_logs);
let otel_trace = spock_trace::from_otel_json_default(otlp_json)?;
```

## Direct recording with `Trace`

```rust
use serde_json::json;

let trace = spock_trace::Trace::new();
trace.init(json!({ "x": 0, "done": [] }));

let mut x = counter.lock().unwrap();
*x += 1;
trace.step("incr", "a", json!({ "x": *x }));

trace.check("specs/counter.spock", Some("two")).unwrap();
```

A trace that no behavior matches fails the test with what `spock trace` prints for it:

```text
error: no behavior of two matches line 3 of the trace
 --> the trace:3:1
  |
3 | {"action":"incr","args":["b"],"state":{"x":1}}
  | ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
the spec's State::incr(b) gives x = 2, and the line says x = 1
a behavior that matches lines 1 to 2, 2 states:
  1  State::init  // line 1
       x = 0
       done = {}
  2  State::incr(a)  // line 2
       x = 1
       done = {a}
two: a behavior matches 2 of 3 states of the trace (at most 1 candidate state, 4 generated in 0.00 s)
```

Checking brings in spock's compiler and engine. To record without them, depend on
`spock_trace` with `default-features = false`, and enable `check` (plus `tracing` / `log`)
in `[dev-dependencies]`.
