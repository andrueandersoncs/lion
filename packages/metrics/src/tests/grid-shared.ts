/**
 * Shared generators, evaluator handle, and shard definitions for the parallel
 * interop grid test files (`grid.test.ts`, `grid-shard-2.test.ts`,
 * `grid-shard-3.test.ts`, `grid-shard-4.test.ts`, `grid-meta.test.ts`, and
 * `grid-known.test.ts`).
 */
import { join } from "node:path";
import { expect } from "@effect/vitest";
import { Arbitrary, Effect } from "effect";
import {
  type Cell,
  partitionExpressions,
  runGrid,
  runGridFor,
} from "../grid.ts";
import {
  EXPRESSIONS,
  type Expression,
  KNOWN,
  POSITIONS,
  type World,
} from "../grid-cases.ts";
import { load } from "../lion.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { loadScaledTimeout, scaledTestTimeout } from "../timeout.ts";
import { between } from "./generators.ts";

export const GRID_SHARDS = 4;
export const EXPRESSION_SHARDS = partitionExpressions(EXPRESSIONS, GRID_SHARDS);

export const SHARD_OPTIONS = {
  timeout: loadScaledTimeout(scaledTestTimeout(180_000)),
  arbitrary: { runs: 100 },
};

export const FULL_OPTIONS = {
  timeout: loadScaledTimeout(scaledTestTimeout(180_000)),
  arbitrary: { runs: 20 },
};

/** The evaluator of the working tree, loaded once per worker. */
const lion = Effect.runPromise(load(join(REPOSITORY, CORE)));

export const value = between(0, 4);

const subset = Arbitrary.map(
  Arbitrary.array(value, { maxLength: 5 }),
  (items) => [...new Set(items)].sort((a, b) => a - b)
);

export const world: Arbitrary.Arbitrary<World> = Arbitrary.all({
  link: Arbitrary.array(Arbitrary.all([value, value]), { maxLength: 5 }),
  n: subset,
  small: subset,
});

export const gridOf = (facts: World) =>
  Effect.flatMap(
    Effect.promise(() => lion),
    (evaluator) => runGrid(evaluator, facts)
  );

export const gridSliceOf = (expressions: readonly Expression[], facts: World) =>
  Effect.flatMap(
    Effect.promise(() => lion),
    (evaluator) => runGridFor(evaluator, expressions, facts)
  );

export const isKnown = ({ expression, position }: Cell) =>
  KNOWN.some(
    (known) => known.expression === expression && known.position === position
  );

const GOAL_EXPRESSIONS = new Set(
  EXPRESSIONS.filter(({ boolean }) => boolean).map(({ name }) => name)
);
const GOAL_ONLY_POSITIONS = new Set(
  POSITIONS.filter(({ booleanOnly }) => booleanOnly).map(({ name }) => name)
);

/** Asserts that `verdict === "skipped"` holds iff the position takes only goals and the expression is not one. */
export const assertSkippedExactness = (cells: readonly Cell[]): void => {
  for (const cell of cells) {
    expect(cell.verdict === "skipped").toBe(
      GOAL_ONLY_POSITIONS.has(cell.position) &&
        !GOAL_EXPRESSIONS.has(cell.expression)
    );
  }
};

export const assertGridShard = (shardIndex: number, facts: World) =>
  Effect.gen(function* () {
    const slice = EXPRESSION_SHARDS[shardIndex] ?? [];
    const cells = yield* gridSliceOf(slice, facts);
    expect(cells).toHaveLength(slice.length * POSITIONS.length);
    assertSkippedExactness(cells);
    expect(
      cells.filter(
        (cell) =>
          cell.verdict !== "same" &&
          cell.verdict !== "skipped" &&
          !isKnown(cell)
      )
    ).toEqual([]);
  });
