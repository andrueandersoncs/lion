/** Shared evaluator and generated interop properties. */
import { readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect } from "effect";
import { type Cell, partitionExpressions, rowOf, runGrid } from "../grid.ts";
import { EXPRESSIONS, KNOWN, POSITIONS, type World } from "../grid-cases.ts";
import { load } from "../lion.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { loadScaledTimeout, scaledTestTimeout } from "../timeout.ts";
import { between } from "./generators.ts";

// Use the actual worker files. A missing file must redistribute its rows.
const workers = readdirSync(import.meta.dirname)
  .filter((name) => /^grid-shard-\d+\.test\.ts$/.test(name))
  .sort();
const rows = partitionExpressions(EXPRESSIONS, workers.length);

const SHARD_OPTIONS = {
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

/** Each independent expression gets its own counterexample and time budget.
 * Keep all 100 worlds and all positions even as the catalog grows. */
export const registerGridShard = (file: string) => {
  const slice = rows[workers.indexOf(basename(file))];
  if (!slice?.length) {
    throw new Error(`No interop expressions assigned to ${file}`);
  }
  for (const expression of slice) {
    it.effect.prop(
      `agrees with plain code in every applicable position for ${expression.name}`,
      { facts: world },
      ({ facts }) =>
        Effect.gen(function* () {
          const evaluator = yield* Effect.promise(() => lion);
          const cells = yield* rowOf(evaluator, expression, facts);
          expect(cells).toHaveLength(POSITIONS.length);
          assertSkippedExactness(cells);
          expect(
            cells.filter(
              (cell) =>
                cell.verdict !== "same" &&
                cell.verdict !== "skipped" &&
                !isKnown(cell)
            )
          ).toEqual([]);
        }),
      SHARD_OPTIONS
    );
  }
};
