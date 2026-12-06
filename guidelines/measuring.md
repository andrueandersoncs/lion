<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# Measuring Complexity

Part of Lion's developer guidelines, which start in [AGENTS.md](../AGENTS.md).

> **IMPORTANT**: Measure every change to `@lionlang/core` before you call it done, in the code and in the semantics, and aim for both to go down. Put the numbers in your final report and in the commit message, also when they went up.

`packages/metrics` holds the tools, and its README explains each number. Run them from the root. `--against` takes any commit: `main`, a tag, or a hash.

```bash
# Code and semantic complexity of the working tree, beside main
bun run measure --against main

# The same with every file, or with the whole interop grid
bun run measure --against main --files
bun run measure --grid

# The messages grouped by the rule each states, and the rules stated in several wordings
bun run measure --messages

# Whole-repo 6-cell redundancy, consistency, and cohesion scorecard with formal Lion proof
bun run quality --proof

# Speed, beside main
bun run bench --against main

# How time and memory grow with the facts, beside main
bun run scale --against main

# Break the code in each listed place and check that the tests notice
bun run mutate

# Map what each test reaches, then run only the tests and mutations a change can reach
bun run affected --map
bun run affected --run
bun run mutate --affected

# Check that picking skips no test a listed mutation names, and what it would have run lately
bun run affected --check
bun run affected --replay 30

# Run the same programs on main and on the working tree
bun run compare main programs.json

# Run every program the docs show on main and on the working tree
bun run compare main --docs

# Grade the capability corpus: how many tasks of each pillar Lion's reference programs pass
bun run capability

# Run a skill's frozen eval case with headless agents, and grade each run
bun run skill-eval lion-research verifies-company-figures --runs 2
```

- **Code complexity** is counted from the source of `@lionlang/core` without its tests: code lines, functions, paths through functions, decisions weighted by how deep they nest, and `instanceof` tests of a value's kind.
- **Semantic complexity** is how much a Lion programmer has to know: the special forms, library functions, and kinds of error; the distinct messages that tell a program it broke a rule; and the exceptions in the interop grid, the cells where an expression in some place does not give what plain code gives.
- **Messages by rule** come from `packages/metrics/src/message-rules.json`, a Lion program that reads each message as the rule it states. When you add or reword a message, give it a reading there; `bun run measure --messages` lists the messages no reading covers, and the rules stated in several wordings that nothing keeps.
- **Whole-repo quality & policy ratchets** come from `bun run quality --proof`, which scores 18 metrics across the 6-cell matrix (literal & conceptual × redundancy, consistency, cohesion — including structural constant-assembly and class-hub edges for `functional-module-cohesion`) and proves comprehensiveness, completeness, and correctness over all repository files using zero-solver `proof/valid?`. Regressions in spec module conformance, message topic splits, cross-spec/TS AST clones, circular runtime imports, duplicate spec exports, core message readings, and unextracted handwritten TypeScript surface (`quality-unextracted-surface-ceiling`, ratcheted below 30%) are enforced automatically by `policy/invariants/quality-ratchet.json` via `bun run policy`.
- **SHA-256 shrink-only baselines & invariant floors** (`policy/ratchet-baseline.json` and `policy/invariant-floor.json`) intersect append-only key-set snapshots oldest-first via true set inclusion (blocking key-swaps, hash tampering, and uncited retractions) and lock all 62+ mutable policy ceilings/floors and verified `policy/invariants/*.json` rules against silent widening or deletion while auto-recognizing target-preserving renames; run `bun run policy --ratchet-snapshot` to append tighter snapshots or `bun run policy --retire-floor <id> --reason "..."` to scaffold an explicit `history/notes/` retirement decision.
- **Fast write-time mirrors & scoped git migration advice** come from `bun run mirrors --write` (and `bun run mirrors --check`), which runs off-loop 18-bit Laplace-smoothed IDF restatement detection across the four verified classes (`hand-list`, `exact-rule`, `structured-scalar`, `json-parser`) and LCA-scoped directional git-history import migration arrow mining (`>= 85%` directionality) to write a compact version-2 `.lion/advice.json` snapshot storing linear direct `importsOf` edges tagged with `HEAD` for sub-10ms advisory `PreToolUse` lookup in `@lionlang/cli`.

How to use the numbers:

- **Pay for what you add.** A feature usually adds code. Pay for it in the same change: find the rule that makes special cases redundant, and delete them. The waiting rule and the asking rule each replaced a list of cases this way.
- **Keep the grid's exceptions at the documented ones.** A new exception fails the tests of `packages/metrics`. Fix the feature rather than add to `KNOWN`.
- **Keep the solver and plain code agreeing.** `bun run oracle` asks the solver about goals on one number and runs them in plain code at decimals, a fraction, and integers past 2^53. A proof plain code contradicts is a disagreement; keep the count at 0.
- **Keep pairs unsurprising.** `bun run pairs` writes each row of the grid inside every other, in every place. A pair's exception where neither row has one is a surprise: two features that fail together. Its count should stay at 0; fix the interaction that makes one.
- **Never buy a lower number with a worse Lion.** Do not remove a feature, a test, or a message a user needs, and do not squeeze code until it is hard to read.
- **Check the speed.** Run `bun run bench --against main` twice, since times move by a few percent between runs, and report any benchmark that got slower.
- **Check the growth.** Run `bun run scale --against main`. A benchmark times one size, so it cannot show a step that reads everything again for each row. A workload should grow as its facts do, `n^1.0`; report any that grows faster, or that keeps more memory. Add a workload to `packages/metrics/src/workloads.ts` for a way of growing the list does not cover.
- **Count what a change buys.** Complexity is judged per capability, so a change that lets Lion do more should show it in `bun run capability`. Add a task for what it makes possible to `packages/metrics/corpus/`, with its reference program; when Lion cannot express a task yet, record it as a gap rather than bend it.
- **Record figures that chain.** The project record checks that each figure a commit gives starts where the last figure of the same measure ended, so measure what a commit message gives against the commit before it, `bun run measure --against HEAD` before you commit, on the tree you commit and nothing beside it, and with the same tools: when a tool counts differently since the last figure, such as a grid with new cells, give the last commit's figure measured again with the new tool. Give the change against `main` in your report as well, never as a figure's start. The eleven `measures-chain` findings in `history/research/accepted.json` are this rule broken, and none should join them.
- **Check what you say about behavior.** Before you write that a change fixes, breaks, or keeps something, in a changelog or a report, put the program in a file and run `bun run compare`.
- **Go on working while `bun run mutate` runs.** It breaks copies of the working tree under `out/metrics/`, never the tree itself, so run it in the background. It checks the tree as it stood when the run began.
- **While you iterate, run what the change reaches.** `bun run affected --run` runs the test files and checks the changes since HEAD can reach, and `bun run mutate --affected` the mutations: those in a changed file, and those whose tests a changed file reaches, so a change that weakens a property brings back the mutations it guarded, which `--in` would not. Both read the shared cross-worktree reach map (`bun run affected --map`), which incrementally union-merges without pruning sibling worktrees' traced entries; use `bun run affected --map --unmapped` or `bun run affected --map --only <files>` (accepting comma-separated, repeated, `--only=val`, or space-separated targets, and failing fast on unknown flags) to trace newly added tests. Run `bun run affected --check --changed-packages` to verify picking soundness strictly on packages touched by your branch without blocking on untouched-package debt, and before a merge run `bun run test` and `bun run affected --check`.
