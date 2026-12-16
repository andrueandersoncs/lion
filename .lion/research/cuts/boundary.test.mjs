import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { boundary, caseFor, classify, oracle, reader } from "./boundary.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const position = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: 72 })
);
const report = boundary(true);
const rows = report.examples;
const transition = rows
  .map(classify)
  .every((row, i) => (i < 64 ? row.found : row.missed));

it.prop(
  "each order has exactly one defeating pair, but sensitivity only returns it for the first 64 positions",
  { position },
  ({ position: n }) => {
    expect(report.metrics).toEqual({ basis: true, edge: true, late: true });
    expect(transition).toBe(true);
    expect([
      report.positions,
      report.found,
      report.missed,
      report.subsets,
    ]).toEqual([72, 64, 8, 72 * 2 ** 17]);
    const { facts, pair } = caseFor(n);
    const row = rows[n - 1];
    expect(row.position).toBe(n);
    expect(row.pairs).toEqual([pair]);
    expect(9 * pair[0] + pair[1] - 7).toBe(n);
    expect(row.native.minimalCuts).toEqual(
      n <= 64 ? [pair.map((i) => facts[i])] : []
    );
    expect(row.native.minCutSize).toBe(n <= 64 ? 2 : null);
    expect(row.truth).toEqual({ subsets: 2 ** 17, defeats: 2 ** 15 });
    expect(rows[0].pairs).toEqual([[0, 8]]);
    expect(rows[63].pairs).toEqual([[7, 8]]);
    expect(rows[64].pairs).toEqual([[7, 9]]);
    expect(rows[71].pairs).toEqual([[7, 16]]);
  },
  options
);

it.prop(
  "the verified proof after a withdrawal cites the first rule still supported, or the claim fails when both singleton supports disappear",
  {
    position,
    mask: Schema.Int.check(
      Schema.isBetween({ minimum: 0, maximum: 2 ** 17 - 1 })
    ),
  },
  ({ position: n, mask }) => {
    const c = caseFor(n);
    const gone = new Set(
      [...c.facts.keys()].filter((i) => (mask & (1 << i)) !== 0)
    );
    const expected = c.supports.find((indices) =>
      indices.every((i) => !gone.has(i))
    );
    const actual = reader(c)(gone);
    expect(actual).toEqual(expected ?? null);
    expect(actual === null).toBe(c.pair.every((i) => gone.has(i)));
  },
  options
);

it.prop(
  "a missing singleton, spurious cut, or reordered proof invalidates the measured basis",
  {
    position,
    second: Schema.Boolean,
    slot: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 7 })),
  },
  ({ position: n, second, slot }) => {
    const c = caseFor(n);
    const row = rows[n - 1];
    const side = Number(second);
    const omitted = {
      ...c,
      supports: c.supports.filter((_, i) => i !== 2 + side),
    };
    expect(oracle(omitted, row.pairs)).toHaveProperty("mismatch");
    const other = [...c.pair];
    other[side] =
      other[side] === 0 || other[side] === 8
        ? other[side] + 1
        : other[side] - 1;
    expect(oracle(c, [c.pair, other])).toHaveProperty("mismatch");
    expect(classify({ ...row, pairs: [other] }).basis).toBe(false);
    const reordered = structuredClone(row);
    reordered.alternatives[slot].reverse();
    expect(classify(reordered).basis).toBe(false);
    const forged = structuredClone(row);
    forged.native.minCutSize = 2;
    forged.native.minimalCuts = [other.map((i) => c.facts[i])];
    expect(classify(forged)).toEqual({
      basis: true,
      found: false,
      missed: false,
    });
  },
  options
);
