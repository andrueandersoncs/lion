/**
 * Parallel Vitest worker file for full-grid skipped goal-only position
 * verification (known-exception accounting runs concurrently in
 * `grid-known.test.ts`).
 */
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { EXPRESSIONS, POSITIONS } from "../grid-cases.ts";
import { FULL_OPTIONS, gridOf, world } from "./grid-shared.ts";

describe("the interop grid (meta properties)", () => {
  it.effect.prop(
    "skips exactly the places that take a goal, for expressions that are not one",
    { facts: world },
    ({ facts }) =>
      Effect.gen(function* () {
        const cells = yield* gridOf(facts);
        const goals = new Set(
          EXPRESSIONS.filter(({ boolean }) => boolean).map(({ name }) => name)
        );
        const tests = new Set(
          POSITIONS.filter(({ booleanOnly }) => booleanOnly).map(
            ({ name }) => name
          )
        );
        for (const cell of cells) {
          expect(cell.verdict === "skipped").toBe(
            tests.has(cell.position) && !goals.has(cell.expression)
          );
        }
      }),
    FULL_OPTIONS
  );
});
