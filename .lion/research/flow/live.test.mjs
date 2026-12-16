import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { live, query, sample } from "./live.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const inputs = {
  labels: Schema.Boolean,
  links: Schema.Tuple(
    Array.from({ length: 10 }, () => Schema.Literals([1, 2]))
  ),
  count: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 })),
};
let receipt;
beforeAll(async () => {
  receipt = await live();
});

it.prop(
  "projecting the hidden witnesses preserves label order and saves slots but loses observed work",
  inputs,
  ({ labels, links, count }) => {
    const program = sample(links.slice(0, count), labels);
    const rows = (labels ? [1, 2] : [2, 1]).map((x) => ({ x, y: x * 10 }));
    const width = 3 * (count + 2);
    expect(query(program, false, 6)).toEqual({ rows });
    expect(query(program, false, 5).error).toBe("ResourceLimitError");
    expect(query(program, true, width)).toEqual({
      rows,
      clauses: [{ rowsIn: 1, rowsOut: count + 2, hidden: true }],
    });
    expect(query(program, true, width - 1).error).toBe("ResourceLimitError");
    expect(receipt.projection).toBe(true);
  },
  options
);

it.prop(
  "placing the witness relation first makes both paths follow its distinct order and charge for every match",
  inputs,
  ({ labels, links, count }) => {
    const program = sample(links.slice(0, count), labels, true);
    const rows = [
      { x: 1, y: 10 },
      { x: 2, y: 20 },
    ];
    const slots = 3 * (count + 2);
    expect(query(program, false, slots)).toEqual({ rows });
    expect(query(program, false, slots - 1).error).toBe("ResourceLimitError");
    expect(query(program, true, slots)).toEqual({
      rows,
      clauses: [{ rowsIn: 1, rowsOut: count + 2, hidden: true }],
    });
    expect(query(program, true, slots - 1).error).toBe("ResourceLimitError");
    expect(receipt.timing).toBe(true);
  },
  options
);
