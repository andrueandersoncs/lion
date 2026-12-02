/**
 * The interop grid as a property (shard 1/4, plus sharding, timeout scaling,
 * and `substitute` properties). Shards 2–4 and full-grid meta properties run
 * in parallel Vitest workers via `grid-shard-{2,3,4}.test.ts`,
 * `grid-meta.test.ts`, and `grid-known.test.ts`.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect } from "effect";
import { partitionExpressions, substitute } from "../grid.ts";
import { EXPRESSIONS, POSITIONS, X } from "../grid-cases.ts";
import {
  loadScaledTimeout,
  scaledTestTimeout,
  traceTimeoutScale,
} from "../timeout.ts";
import { between, element, oneOf, word } from "./generators.ts";
import {
  EXPRESSION_SHARDS,
  gridSliceOf,
  isKnown,
  value,
  world,
} from "./grid-shared.ts";

const SHARD_OPTIONS = {
  timeout: loadScaledTimeout(scaledTestTimeout(180_000)),
  arbitrary: { runs: 100 },
};

describe("the interop grid (shard 1/4)", () => {
  const slice = EXPRESSION_SHARDS[0] ?? [];
  it.effect.prop(
    `gives in every place what plain code gives, or is a documented exception (shard 1/${EXPRESSION_SHARDS.length})`,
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
    "covers every expression in EXPRESSIONS across all parallel shard files",
    { index: between(0, EXPRESSIONS.length - 1) },
    ({ index }) => {
      const target = EXPRESSIONS[index];
      const matches = EXPRESSION_SHARDS.flat().filter((e) => e === target);
      expect(matches).toHaveLength(1);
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
