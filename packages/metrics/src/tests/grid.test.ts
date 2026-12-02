/**
 * The interop grid as a property: for any facts, every kind of expression
 * gives in every place what plain code gives, except where Lion documents
 * that it does not.
 */
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect } from "effect";
import {
  type Cell,
  isException,
  partitionExpressions,
  runGrid,
  runGridFor,
  substitute,
} from "../grid.ts";
import {
  EXPRESSIONS,
  type Expression,
  KNOWN,
  POSITIONS,
  type World,
  X,
} from "../grid-cases.ts";
import { load } from "../lion.ts";
import {
  loadScaledTimeout,
  scaledTestTimeout,
  traceTimeoutScale,
} from "../reach.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { between, element, oneOf, word } from "./generators.ts";

const GRID_SHARDS = 4;
const EXPRESSION_SHARDS = partitionExpressions(EXPRESSIONS, GRID_SHARDS);
const SHARD_OPTIONS = {
  timeout: loadScaledTimeout(scaledTestTimeout(180_000)),
  arbitrary: { runs: 100 },
};
const FULL_OPTIONS = {
  timeout: loadScaledTimeout(scaledTestTimeout(180_000)),
  arbitrary: { runs: 20 },
};

/** The evaluator of the working tree, loaded once. */
const lion = Effect.runPromise(load(join(REPOSITORY, CORE)));

const value = between(0, 4);

const subset = Arbitrary.map(
  Arbitrary.array(value, { maxLength: 5 }),
  (items) => [...new Set(items)].sort((a, b) => a - b)
);

const world: Arbitrary.Arbitrary<World> = Arbitrary.all({
  link: Arbitrary.array(Arbitrary.all([value, value]), { maxLength: 5 }),
  n: subset,
  small: subset,
});

const gridOf = (facts: World) =>
  Effect.flatMap(
    Effect.promise(() => lion),
    (evaluator) => runGrid(evaluator, facts)
  );

const gridSliceOf = (expressions: readonly Expression[], facts: World) =>
  Effect.flatMap(
    Effect.promise(() => lion),
    (evaluator) => runGridFor(evaluator, expressions, facts)
  );

const isKnown = ({ expression, position }: Cell) =>
  KNOWN.some(
    (known) => known.expression === expression && known.position === position
  );

describe("the interop grid", () => {
  for (const [index, slice] of EXPRESSION_SHARDS.entries()) {
    it.effect.prop(
      `gives in every place what plain code gives, or is a documented exception (shard ${index + 1}/${EXPRESSION_SHARDS.length})`,
      { facts: world },
      ({ facts }) =>
        Effect.gen(function* () {
          const cells = yield* gridSliceOf(slice, facts);
          expect(cells).toHaveLength(slice.length * POSITIONS.length);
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

describe("partitionExpressions and scaledTestTimeout", () => {
  it.prop(
    "partitions any list into balanced contiguous non-empty shards whose concatenation equals the input",
    {
      items: Arbitrary.array(between(0, 100), { maxLength: 40 }),
      shards: between(0, 10),
    },
    ({ items, shards }) => {
      const parts = partitionExpressions(items, shards);
      expect(parts.flat()).toEqual(items);
      if (items.length === 0) {
        expect(parts).toEqual([]);
        return;
      }
      const expectedCount = Math.max(1, Math.min(items.length, shards || 1));
      expect(parts).toHaveLength(expectedCount);
      const sizes = parts.map((part) => part.length);
      expect(Math.min(...sizes)).toBeGreaterThan(0);
      expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
    }
  );

  it.prop(
    "scales per-test timeouts only when LION_TRACE_TIMEOUT_SCALE is > 1",
    {
      base: between(1000, 300_000),
      scale: element([undefined, "", "abc", "0", "1", "2", "4"]),
    },
    ({ base, scale }) => {
      const env =
        scale === undefined ? {} : { LION_TRACE_TIMEOUT_SCALE: scale };
      const factor = traceTimeoutScale(env);
      const parsed = Number(scale ?? 1);
      const expectedFactor = Number.isFinite(parsed) && parsed > 1 ? parsed : 1;
      expect(factor).toBe(expectedFactor);
      expect(scaledTestTimeout(base, env)).toBe(
        Math.round(base * expectedFactor)
      );
    }
  );
});

/** A form, or a place where the variable goes. */
type Shape =
  | { readonly kind: "hole" }
  | { readonly kind: "leaf"; readonly value: string | number | boolean | null }
  | { readonly items: readonly Shape[]; readonly kind: "list" }
  | {
      readonly entries: readonly (readonly [string, Shape])[];
      readonly kind: "record";
    };

const leafShape: Arbitrary.Arbitrary<Shape> = oneOf<Shape>(
  element<Shape>([{ kind: "hole" }, { kind: "leaf", value: null }]),
  Arbitrary.map(word, (text) => ({ kind: "leaf", value: text })),
  Arbitrary.map(value, (number) => ({ kind: "leaf", value: number }))
);

const shape = (depth: number): Arbitrary.Arbitrary<Shape> =>
  depth === 0
    ? leafShape
    : oneOf<Shape>(
        leafShape,
        Arbitrary.map(
          Arbitrary.array(shape(depth - 1), { maxLength: 3 }),
          (items) => ({ items, kind: "list" })
        ),
        Arbitrary.map(
          Arbitrary.array(Arbitrary.all([word, shape(depth - 1)]), {
            maxLength: 3,
          }),
          (entries) => ({ entries, kind: "record" })
        )
      );

/** Builds the form a shape describes, with `hole` where the variable goes. */
const build = (item: Shape, hole: unknown): unknown => {
  switch (item.kind) {
    case "hole":
      return hole;
    case "leaf":
      return item.value;
    case "list":
      return item.items.map((inner) => build(inner, hole));
    default:
      return Object.fromEntries(
        item.entries.map(([key, inner]) => [key, build(inner, hole)])
      );
  }
};

describe("substitute", () => {
  it.prop(
    "writes the value wherever the variable stands, and changes nothing else",
    { form: shape(3), replacement: value },
    ({ form, replacement }) => {
      expect(substitute(build(form, X), replacement)).toEqual(
        build(form, replacement)
      );
    }
  );
});
