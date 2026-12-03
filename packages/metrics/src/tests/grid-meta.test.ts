/**
 * Parallel Vitest worker file for full-grid meta properties (skipped goal-only
 * positions and exact known-exception accounting), consolidated into a single
 * `gridOf` evaluation pass per sampled world so full-grid meta checks run in
 * half the wall time while cell-level skip checks also run on all 4 shards.
 */
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { isException } from "../grid.ts";
import { KNOWN } from "../grid-cases.ts";
import {
  assertSkippedExactness,
  FULL_OPTIONS,
  gridOf,
  isKnown,
  value,
  world,
} from "./grid-shared.ts";

describe.concurrent("the interop grid (meta properties)", () => {
  it.effect.prop(
    "checks skipped positions and known exceptions in one pass",
    { facts: world, x: value },
    ({ facts, x }) =>
      Effect.gen(function* () {
        // An exception shows once the variable has a value to take.
        const cells = yield* gridOf({
          ...facts,
          n: [...new Set([...facts.n, x])],
        });
        assertSkippedExactness(cells);
        const known = cells.filter(isKnown);
        expect(known).toHaveLength(KNOWN.length);
        expect(known.filter((cell) => !isException(cell))).toEqual([]);
      }),
    FULL_OPTIONS
  );
});
