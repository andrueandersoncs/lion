# @lionlang/metrics

Verified-kernel extraction, repository policy checking, release tooling, and language quality/benchmark/mutation/oracle instruments for Lion.

| Purpose | Command |
| --- | --- |
| Verify/extract `specs/*.lion.json` | `bun run extract [--changed\|--check\|--bootstrap]` |
| Run repo Datalog policy invariants | `bun run policy [--attest <dir>]` |
| Unified language scoreboard | `bun run scoreboard [--quick\|--json]` |
| 6-cell quality proof & clone/cycle check | `bun run packages/metrics/quality.ts [--no-proof]` |
| Core complexity & grid/message surface deltas | `bun run packages/metrics/measure.ts --against main` |
| Side-by-side behavior / docs comparison | `bun run packages/metrics/compare.ts main [--docs]` |
| Microbenchmarks | `bun run packages/metrics/bench.ts [--against main]` |
| Empirical scaling workloads (`n^k`) | `bun run packages/metrics/scale.ts [--against main]` |
| AST-reanchoring mutation suite | `bun run packages/metrics/mutate.ts` |
| Capability & external verification suites | `bun run packages/metrics/capability.ts` |
| Differential numeric + `metaEval` oracle | `bun run packages/metrics/oracle.ts` |
| Repo-wide Datalog lint sweep | `bun run packages/metrics/variants.ts` |
| Pairwise interop composition checks | `bun run packages/metrics/pairs.ts` |
| Package release status & tarball checks | `bun run release <status\|verify [--attest <dir>]>` |

Run commands from the repository root (`--against <commit>` checks out the baseline temporarily under `out/metrics/`). This package is private and not published.

## Tests

```bash
turbo test --filter=@lionlang/metrics
```
