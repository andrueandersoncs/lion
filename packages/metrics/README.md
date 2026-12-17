# @lionlang/metrics

Kernel health scoreboard, declarative Lion repository policy checker, knowledge/decision verification, and release tooling for the Lion monorepo (private package, not published).

| Purpose | Command |
| --- | --- |
| Full 17-check local verification gate | `bun run verify` |
| Unified 9-gate `@lionlang/core` health scoreboard | `bun run scoreboard [--json]` |
| Declarative Lion repo policy invariants | `bun run policy [--changed\|--files <csv>]` |
| Lint & formatting gate (Ultracite / Biome) | `bun run check` / `bun run fix` |
| Knowledge inventory & discrimination checks | `bun run knowledge [--check\|--challenge\|--predict]` |
| File/topic context lookup | `bun run context <file-or-topic>` |
| Decision discovery & detector controls | `bun run decisions:discover [--check\|--database]` |
| Clean-context decision audit & calibration | `bun run decisions:audit [--base main]` / `bun run decisions:bench` / `bun run decisions:stats` |
| Package release status & tarball verification | `bun run release <status\|verify [--attest <dir>]>` |

Run all commands from the repository root.

## Tests

```bash
turbo test --filter=@lionlang/metrics
```
