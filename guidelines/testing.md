<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# Testing Guidelines

Part of Lion's developer guidelines, which start in [AGENTS.md](../AGENTS.md).

## Test Framework

- **Framework:** Vitest with `@effect/vitest` (`effect` and `@effect/vitest` live strictly in `devDependencies` for `it.prop` / `Arbitrary` / `Schema`—never in runtime `dependencies`).
- **Test files:** `src/**/*.test.ts` (in `@lionlang/core`: `layer0.test.ts` through `layer4.test.ts`, `eval.test.ts`, `extensions.test.ts`, and `adversarial.test.ts`).
- **Timeouts & cache isolation:** Every workspace `vitest.config.ts` must spread `...sharedVitestTestConfig()` from `../../vitest.shared.ts` without hardcoded `testTimeout` or `fsModuleCachePath` overrides. Wrap >120s budgets in `scaledTestTimeoutMs(...)`.

## Write Property-Based Tests

> **IMPORTANT**: Write property-based tests (`it.prop`), not fixed-example unit tests (`it(...)`), for new behavior and bug fixes. Every bug you discover gets a property that fails without the fix and passes with it.

- Use `it.prop` for synchronous kernel/engine properties (and `it.effect.prop` only when testing async Playwright/I/O flows). Import `Arbitrary` and `Schema` from `"effect"` (never `FastCheck`), and pass run counts via `{ arbitrary: { runs: N } }` (never `{ numRuns: N }`).
- `Schema.Literals([...])` only accepts strings, numbers, booleans, and bigints; wrap nullable/optional values in `Schema.NullOr(...)` or `Schema.UndefinedOr(...)`, and give every `switch` an explicit `default:` branch.
- In `@lionlang/repl` (plain Vitest without `@effect/vitest`), use `Arbitrary.checkEffect(...)` and assert `expect(Arbitrary.formatCheckFailure(result)).toBeUndefined()`.
- Check against an independent oracle or algebraic law—never restate the implementation:
  - **Algebraic laws:** total order (`valCmp`/`valEq`/`valKey`), bilattice De Morgan/monotonicity (`Bel`), Z-set abelian group laws, Prolly tree insertion-order independence.
  - **Round trips:** `decodeWire(encodeWire(v))`, `loadDatabase(saveDatabase(db))`, `parseRational(ratToString(r))`.
  - **Soundness & negative cases:** forged/tampered proof certificates must be rejected by `verifyProof`; foreign `{ $unknown: N }` literals and cross-engine Skolems must never collide with DB-minted Skolems; unconverged WFS must return `BEL_U` and emit no `WfsCert`.
- **Reuse preloaded static databases:** When a property test evaluates against static Lion programs (such as `docs-model/schema.json` or `factory/project.json`), load them once into a base `DatalogEngine` and call `baseDb.clone()` per iteration.
- **Determinism & isolation:** Never use `{ numRuns }` or standalone `setTimeout` sleeps `>= 25ms` outside a polling loop (banned by `policy/invariants/test-determinism-guards.json`). Isolate git subprocesses in temp directories with sanitized git env vars (`policy/invariants/unsanitized-git-spawn.json`).
- **Verify discrimination:** Confirm every new property fails when the fix is reverted or mutated. For Lean-verified kernel modules, add mutations to `.lion/proofs/kernel-v2/{replay,phase2,phase3,phase4}.mjs` and confirm `missed: {}`.

```typescript
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { evaluate } from "../index.ts";

const small = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -100, maximum: 100 }))
);

describe("exact addition", () => {
  it.prop("is commutative", { a: small, b: small }, ({ a, b }) => {
    expect(evaluate(["+", a, b])).toEqual(evaluate(["+", b, a]));
  });
});
```

## Running Targeted & Policy Tests

- Single test file from root: `bunx vitest run packages/<pkg>/src/.../file.test.ts`
- Single package suite: `turbo test --filter=@lionlang/<pkg>`
- Anti-recurrence policy invariants: add standalone modular rules in `policy/invariants/<topic>.json` + `packages/metrics/src/policy/<topic>.ts` (registered in `packages/metrics/src/policy/extensions.ts`) with a companion test file in `packages/metrics/src/tests/`.
