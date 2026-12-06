<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# Testing Guidelines

Part of Lion's developer guidelines, which start in [AGENTS.md](../AGENTS.md).

## Test Framework
- **Framework**: Vitest with @effect/vitest
- **Test files**: `src/**/*.test.ts` pattern
- **Test runner**: `vitest run` for CI, `vitest` for watch mode
- **Time limit & cache isolation**: Every workspace `vitest.config.ts` must spread `...sharedVitestTestConfig()` from `../../vitest.shared.ts` (providing load-scaled 120s–360s timeouts and per-package `fsModuleCachePath: "node_modules/.vitest-cache"` isolation) without hardcoded `testTimeout` or `fsModuleCachePath` overrides. Never add raw numeric per-test timeouts; wrap >120s budgets in `scaledTestTimeoutMs(...)`. CI runs one package's suite at a time, with `bun run test --concurrency=1`, so that a suite has the runner's cores to itself.

## Write Property-Based Tests

> **IMPORTANT**: Write property-based tests, not example-based unit tests. Do not add tests with fixed example inputs (`it(...)` or `it.effect(...)`) for new behavior. Every new feature, and every bug you come across, gets a property.

A property-based test states something that holds for every input a generator produces. The runner checks it against many generated inputs (100 by default), and shrinks any failing input to a small counterexample.

- Use `it.prop` for synchronous properties and `it.effect.prop` for Effect properties, both from `@effect/vitest`. In Effect v4, import `Arbitrary` and `Schema` from `"effect"` (never `FastCheck` from `"effect"`), pass inputs as Schemas or `Arbitrary.schema(...)` generators, and set run counts with `{ arbitrary: { runs: N } }` (not `{ numRuns: N }`).
- In Effect v4, `Schema.Literals([...])` rejects `undefined` and `null` (only strings, numbers, booleans, and bigints are allowed). To generate optional or nullable inputs, wrap a schema in `Schema.NullOr(...)` or `Schema.UndefinedOr(...)`, or generate string-tag literals and map them via a `switch` that includes an explicit `default:` branch (required by Biome's `useDefaultSwitchClause` rule).
- In `@lionlang/repl` (which runs Vitest directly without `@effect/vitest`), write property tests with `vitest` `it` + `Arbitrary.checkEffect(...)` and assert `expect(Arbitrary.formatCheckFailure(result)).toBeUndefined()`.
- In `@lionlang/metrics` policy tests, construct `RepoFacts` via `emptyFacts(overrides?)` from `packages/metrics/src/tests/policy-test-helpers.ts` instead of duplicating inline `RepoFacts` literals (enforced by `policy/invariants/policy-test-fixtures.json`).
- Check behavior against something independent of the code under test:
  - a simpler model, such as the same change made without invariants, or a count computed with a `Set`
  - a round trip, such as save, load, and save again
  - an equivalence, such as two ways of computing the same answer

  A property that restates the implementation proves little.
- Shape generators so they reach the interesting cases, then confirm they do. Sample with `Arbitrary.sampleEffect` and count which branches the generated inputs take.
- Cover every case of a new feature: each form it adds, each place the form can stand, and each existing feature it meets. If you cannot name a property for a case, the case is not specified yet.
- Turn every bug into a property. When you find a bug, in your own change or in old code, first write the property it breaks. State it for every input, not for the one input that failed, and watch it fail. Then fix the bug, and keep the property.
- Make sure each property can fail: break the code it covers on purpose, and confirm the property catches it. `bun run mutate` does this for the breaks listed in `packages/metrics/src/mutations.ts`. Add a mutation for each behavior you add, and add a property for any mutation it reports as `MISSED`.
- Before you finish a change to the evaluator or the logic engine, run its properties once with a few thousand runs each, by raising `runs`, and then put the number back. The properties of the engine's rows, levels, and weights in `packages/core/src/logic/tests/weights.test.ts` take the number from `LION_RUNS`, as in `LION_RUNS=5000 bunx vitest run src/logic/tests/weights.test.ts`.
- Run git in a test's own folder with the environment `ownEnvironment()` gives, from `packages/history/src/git.ts` or the lion-reasoning skill's `scripts/lib.mjs`. A git hook names its repository in variables such as `GIT_DIR` and `GIT_INDEX_FILE`, so a `git init` or `git commit` that inherits them, when the commit hook runs the tests, writes to the repository being committed instead: one such test once set `core.bare` and a test identity in the repository's config.
- Keep a domain's generators in a module next to its tests and reuse them across files, as `packages/core/src/logic/tests/programs.ts` does for logic programs. A generator can carry its own model: `packages/core/src/logic/tests/shapes.ts` generates a schema as a description that is written out as Lion and read by a plain TypeScript model of what fits it.
- When a property rarely reaches its interesting cases, raise its runs with the fourth argument, `{ arbitrary: { runs: 300 } }`. A failure prints a `Replay` token; pass it back as `{ arbitrary: { replay } }` to reproduce that exact run. Never pass `{ numRuns }` (silently ignored by `@effect/vitest`) or standalone fixed `setTimeout` sleeps `>= 25ms` outside a polling `while`/`for` loop — both are banned by `policy/invariants/test-determinism-guards.json` (`bun run policy`).
- When a property test evaluates against static Lion rule or schema programs (such as `history/core.json`, `docs-model/schema.json`, or research rules), preload those static steps once into a base `LogicDatabase` and clone per iteration with `copyOf(baseDb, [], true)` instead of instantiating `new LogicDatabase()` and recompiling static rules on every run.

```typescript
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { stdlib } from "@/modules";

const small = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -100, maximum: 100 }))
);

describe("number/add", () => {
  it.effect.prop("does not depend on argument order", { a: small, b: small }, ({ a, b }) =>
    Effect.gen(function* () {
      expect(yield* run(["number/add", a, b], stdlib)).toBe(
        yield* run(["number/add", b, a], stdlib)
      );
    })
  );
});
```

## Running Single Tests
- Run a specific test file from the repository root (root `vitest.config.ts` delegates to `packages/*/vitest.config.ts` with each package's `@/` aliases and load-scaled timeouts; avoid `bun run --cwd packages/<pkg> test -- <path>`, which breaks on chained test scripts like `packages/history`): `bunx vitest run packages/<pkg>/src/.../file.test.ts`
- Run tests matching pattern: `bunx vitest run --reporter=verbose "pattern"`
- Run with coverage: `bunx vitest run --coverage`
- **Anti-recurrence policy invariants**: When a bug or friction pattern represents a recurring class across files or packages, add a standalone modular policy invariant in `policy/invariants/<topic>.json` + `packages/metrics/src/policy/<topic>.ts` (registered in `packages/metrics/src/policy/extensions.ts`) with its own test file `packages/metrics/src/tests/<topic>.test.ts`, rather than appending to monolithic `policy/repo-invariants.json` or `packages/metrics/src/tests/policy.test.ts`.
- **Stratified metrics component layering**: Keep `@lionlang/metrics` components strictly acyclic (`metrics/(top) -> metrics/policy -> metrics/(root)`). Shared helpers and the extension discovery host (`policy-extensions-loader.ts`, `policy-extensions.ts`, `policy-types.ts`, `lockfile-workspace-versions.ts`, `repo-helpers.ts`) live in `packages/metrics/src/`; `policy/invariants/metrics-component-acyclicity.json` (`metrics-root-imports-policy`) rejects any upward static runtime import from `metrics/(root)` into `metrics/policy`.
