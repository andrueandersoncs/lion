# Conformance

Real TLC (`tla2tools.jar`) is the reference. Results below are for the Rust engine.

All of it in one command, against reference material pinned by commit and checksum:

```sh
scripts/fetch-refs.sh     # into $EVERYSTATE_REFS, default ./refs
cargo build --release
npm run gates             # -- --skip tlc leaves out the slow comparison with TLC's test models
```

The sections below name the script behind each gate; each takes the directory it checks as an optional
argument and otherwise finds it under `$EVERYSTATE_REFS`.

## tlaplus/Examples manifest

`npm run conformance:examples -- --max-runtime 5` (run from the Examples checkout, as the Examples CI runs TLC)

Models whose upstream runtime is 5 seconds or less: **122 of 122** match on result kind and exact
generated and distinct state counts.

- State depth is not compared: the upstream numbers were recorded with several workers.
- The script passes `-Dtlc2.tool.impl.Tool.cdot=true`, as the Examples CI does for TLC; two models
  need action composition.
- Models up to 60 seconds: 161 of 161, measured before the last round of fixes and not repeated.

## TLC's own `test-model` directory

`npm run conformance:tlc -- --cache test/tlc/tlc-cache.json --jobs 1`

Each model is run with TLC and with everystate; outcome, state counts and trace length are
compared. TLC's results are kept in `test/tlc/tlc-cache.json` (TLC 2026.11.06; without `--cache` every
model is run with live TLC), and the models that do not match are listed in
`test/tlc/expected-nonpass.txt`, which `npm run gates` enforces in both directions. **389 of 414** match.
5 are skipped because TLC itself times out. `pcal/Detlefs` takes about 40 of the 60 seconds allowed and may time out on a
slower machine; the expected list allows that.

| Reason for mismatch | Count | Specs |
|---|---|---|
| Result depends on TLC's random seed | 5 | `RandomElement`, `RandomElementXandY`, `RandomSubsetNext`, `SpanTreeRandom`, `Github648` |
| TLC fingerprints strings by low byte, so distinct states collide (not copied: it drops reachable states) | 3 | `Unicode*Fingerprint` |
| Java class module override | 1 | `UserModuleOverride` |
| SANY-only semantic errors | 4 | `suite/test212`, `213`, `214`, `217` |
| Large assumption suites on TLC value internals | 3 | `EmptySetEqAssume`, `ValueSemanticsAssume`, `KSubsetAssume` |
| TLC normalizes sets lazily | 3 | `NormalizationAssume`, `NormalizationLiveness`, `NormalizationTLCSet` |
| TLC evaluates the predicates of temporal properties as each state is found, and reports an error in one then | 1 | `InitialLivenessEvaluationError` |

## pstack `statechart` corpus

`npm run conformance:statechart`

The unmodified script runs with `everystate java` standing in for Java: **33 of 33** charts and
reports are byte-identical to those recorded from TLC 2.19.

## Self-contained tests

`npm test`: the WebAssembly API (6 cases), the value pretty-printer against 337 outputs recorded
from the Java implementation, and the community-module operators (21 of 21 runnable fixtures).

## Known differences from TLC

- A liveness violation prints "Temporal properties were violated." as TLC 2.19 does; newer TLC
  names the violated properties.
- TLC's warnings and the "Trace exploration spec path" line are not printed.
- Periodic liveness checking (TLC's default, `-lncheck default`): TLC checks the partial state graph 3 s
  after the search starts and then once a minute, by the clock; everystate when 65536 states have been
  expanded and then at every fourfold growth. When such a check finds a violation, the run stops with
  exit status 13 in both, at a different point, so the state counts and the counterexample differ (TLC's
  differ from run to run). With `-lncheck final` both check once, on the complete graph.
- `RandomElement` and the `Randomization` module use a different generator.
- Reproductions of behaviours fixed during the port are in `test/regress/port/` and run as part of `npm test`.
