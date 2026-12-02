/**
 * Parallel Vitest worker file for full-grid known-exception accounting
 * (split from `grid-meta.test.ts` so both full-grid meta properties execute
 * concurrently instead of serially in one worker).
 */
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { isException } from "../grid.ts";
import { KNOWN } from "../grid-cases.ts";
import { FULL_OPTIONS, gridOf, isKnown, value, world } from "./grid-shared.ts";

describe("the interop grid (known-exception meta property)", () => {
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
