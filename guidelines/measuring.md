<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# Measuring Complexity

Part of Lion's developer guidelines, which start in [AGENTS.md](../AGENTS.md).

> **IMPORTANT**: Measure every change to `@lionlang/core` before calling it done—file count, non-test LOC, max file LOC (`<= 600`), raw/gzip bundle size, runtime dependencies (`0`), `api_spec/v2` export parity, Lean 4 replays, and property test timing—and report exact before/after numbers in your summary and commit message.

## Measurement Commands

Run all commands from the repository root:

```bash
# Unified 9-gate @lionlang/core health scoreboard (files, LOC, max LOC, bundle, deps, exports, Lean, tests)
bun run scoreboard

# Full 20-check local verification gate (lint, policy, knowledge, docs, build, scoreboard, typecheck, tests, packed consumers, Lean, Playwright)
bun run verify

# Declarative Lion repo policy gate (600-LOC ceiling, shrink-only baselines, dead exports, CLI/docs parity, decision protocol)
bun run policy [--changed|--files <csv>]

# Lean 4.21.0 kernel-v2 proof & adversarial mutation replays (all 6 phases)
bun .lion/proofs/kernel-v2/replay.mjs
bun .lion/proofs/kernel-v2/phase2.mjs
bun .lion/proofs/kernel-v2/phase3.mjs
bun .lion/proofs/kernel-v2/phase4.mjs
bun .lion/proofs/kernel-v2/effect-wp.mjs
bun .lion/proofs/kernel-v2/phase6.mjs

# Knowledge inventory & negative-control discrimination checks
bun run knowledge --check
```

## What the Scoreboard Tracks

- **Structural footprint (`packages/core/src/`):** Non-test `.ts` file count, total non-test LOC, maximum single-file LOC (`<= 600`), and per-subsystem file/LOC caps enforced mechanically by `policy/core-budget.json`, `bun run policy`, and `bun run scoreboard` (no hardcoded `PASS`).
- **1:1 Lean 4 specification coverage:** Every non-test `packages/core/src/*.ts` module maps in `policy/core-lean-map.json` to either verified zero-sorry Lean 4.21.0 theorems in `.lion/proofs/kernel-v2/` or the bounded `plumbing` allowlist (enforced by `bun run policy`).
- **Distribution footprint (`packages/core/dist/index.mjs`):** Raw and gzip bundle bytes (enforced against `maxBundleGzipBytes` in `policy/core-budget.json`) and runtime dependency count (must remain **0**).
- **API surface integrity:** Exact runtime export parity between `packages/core/dist/index.mjs`, `packages/core/src/index.ts`, and `api_spec/v2/modules/*.json` (no accidental leaks of internal helpers, no undocumented exports, no dead handwritten exports).
- **Machine-checked soundness:** All six Lean 4.21.0 `kernel-v2` phases (`leanZeroSorry: true`, 46 modules unified) and their mutation suites (`missed: {}`).
- **Shrink-only ratchets & feature budgets:** `policy/file-size-baseline.json` and `policy/dead-handwritten-exports-baseline.json` are strictly shrink-only. `policy/core-budget.json` ratchets down on existing subsystems and permits expanding or adding a subsystem ONLY for a genuinely new/missing Lean-backed feature (`kind: "lean"` in `policy/core-lean-map.json`) citing a real `featureBasis` ID in `factory/project.json`.

## How to Use the Numbers

- **Pay for what you add.** Look for the general semantic rule or algebraic structure that deletes ad-hoc special cases rather than stacking patches.
- **Never buy a smaller number by weakening rigor.** Do not drop invariants, skip tests, obscure code readability, or loosen schemas just to trim lines.
- **Report exact baselines and deltas.** Replace vague claims (`faster`, `smaller`, `cleaner`) with measured before/after counts, timings, and byte sizes.
