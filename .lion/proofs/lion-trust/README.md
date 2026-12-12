# What the evidence establishes

The subject is the implementation commit in the receipt. The later receipt commit only adds evidence. Run `bun .lion/proofs/lion-trust/check.ts` from the repository root at that revision of the evidence. Supplying a capture directory as the next argument also checks the local logs. The Lion proof checks the accounting of observations. The host compares their hashes with the files and removes each observation in turn to check that the omission becomes visible.

## Mutation campaign

- `campaign.jsonl` records the first 629 catalog entries. Four survived and eight had invalid runs. Two more apparent detections, IDs 535 and 536, took the test timeout and receive no credit. That leaves 615 usable detections from the first pass. The capture used the working definitions and tests while the clean source copies were based on ffc9f82f4. The home directory in runner diagnostics is abbreviated with a tilde.
- `reruns.jsonl` contains paired reruns of those 14 cases on 0928fabb5. `final-targets.jsonl` refreshes 15 cases with changed source files or mutation definitions on 42f75d656. `recursive.jsonl` refreshes one more on f8e79e07d. Their union is a multi-revision result. It does not establish that a single invocation on the final commit exercised every test.
- `account.ts` checks identity, source and definition hashes against the catalog, equal nonempty assertion populations, a passing control, named failures and exact coverage. The original population hashes use sorted assertion names. The replay helper also includes canonical relative paths. Identical clean controls may be shared within a capture. Each mutant runs in a separate test process. Test timeouts, worker exits and incomplete reports are errors.
- To repeat, install with the frozen lockfile, build from a clean checkout, then run `bun .lion/proofs/lion-trust/campaign.ts`. Optional positional arguments are zero-based catalog IDs. Set `LOGS` to an existing directory and `JOBS` to the available concurrency. Each worker creates a disposable local clone. Replays need disk for installed dependencies and build outputs. No model is invoked.
- `diff-original.json` and the two diff logs describe an additional 20 generated faults on the changed lines. The first run caught 12. Expanded properties caught all 20 on the repeat. This is a bounded sample. `cycle-probe.ts` independently challenges the slow recursive-value case before there are any rows to derive.

## Factory controls

Run `bun .lion/proofs/lion-trust/calibrate.ts` to require a failed assertion on each public pin and a complete pass on the controller. The optional `--private` includes the local suite when installed. Its prompts, tests, repository pins and raw rollouts remain outside Git.

The scripted harness asserted success on an unchanged tree, an unrelated edit, and the reversal of each seeded defect. The controller rejected the first two and accepted each repair. Configuration labels select scripted paths in this exercise. They convey no model ranking. Missing token usage remains unknown. The single read-only observation has no completed tasks, so there is no live completion or survival rate to report.

The state-machine proof covers the modeled transitions. Repository observations depend on Git and the selected detectors. A later clear result is evidence about those detectors, without a causal claim about independent changes. The local Git clone isolates files. It does not sandbox arbitrary execution.
