/**
 * Parallel Vitest worker file for full-grid meta properties (skipped goal-only
 * positions and exact known-exception accounting).
 */
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { isException } from "../grid.ts";
import { EXPRESSIONS, KNOWN, POSITIONS } from "../grid-cases.ts";
import { FULL_OPTIONS, gridOf, isKnown, value, world } from "./grid-shared.ts";

describe.concurrent("the interop grid (meta properties)", () => {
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

  it.effect.prop(
    "lists as known only cells that are exceptions",
    { facts: world, x: value },
    ({ facts, x }) =>
      Effect.gen(function* () {
        // An exception shows once the variable has a value to take.
        const cells = yield* gridOf({
          ...facts,
          n: [...new Set([...facts.n, x])],
        });
        const known = cells.filter(isKnown);
        expect(known).toHaveLength(KNOWN.length);
        expect(known.filter((cell) => !isException(cell))).toEqual([]);
      }),
    FULL_OPTIONS
  );
});
