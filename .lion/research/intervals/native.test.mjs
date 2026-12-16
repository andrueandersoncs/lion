import { expect, it } from "@effect/vitest";
import { createSession } from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import { beforeAll } from "vitest";
import bids from "../breadth/bids.json";
import { answer, native, open, optimum, read } from "./native.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const mask = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 511 }));
const table = [];
beforeAll(() => {
  // The reference table comes from executing the original rule from scratch.
  for (let i = 0; i < 512; i++) {
    const live = read(open(createSession, i));
    expect(live).toEqual({ mask: i, answer: answer(i) });
    table.push(live);
  }
  const report = native(createSession);
  expect(report.native).toBe(true);
  expect(report.cases.map((c) => c.price)).toEqual([3, 3, 3, 1, null]);
  expect(report.cases.map((c) => c.path)).toEqual([
    [1, 4],
    [4, 1],
    [1, 2],
    [0],
    [],
  ]);
  for (const c of report.cases) {
    expect(c.verified).toBe(true);
    expect(c.copied).toBe(false);
    expect(c.stale).toBe(false);
    expect(c.priceChanged).toBe(false);
    expect(c.altered).toBe(false);
    if (c.status === "optimal") {
      expect(c.copiedReplay).toBe("Stale basis");
      expect(c.ends).toContain(c.final);
      expect(c.answer).toEqual(table[c.final].answer);
    } else {
      expect(c.status).toBe("impossible");
      expect(c.ends).toEqual([]);
    }
  }
  const zero = {
    actions: [{ id: "0", cost: 0, edit: ["fact", ["offer", ...bids.rows[0]]] }],
    goal: ["winners", 3, 3],
    preserve: [],
    budget: 5,
  };
  expect(() =>
    open(createSession, 0).evalSync(["plan/make-true", ["quote", zero]])
  ).toThrow("Costs must be positive safe integers");
}, 60_000);

function has(set, i) {
  return Math.floor(set / 2 ** i) % 2 === 1;
}

it.prop(
  "any ordered toggles in an assuming scope agree with a fresh database and restore the old answers",
  {
    start: mask,
    end: mask,
    order: Arbitrary.array(Arbitrary.schema(mask), {
      minLength: 9,
      maxLength: 9,
    }),
  },
  ({ start, end, order }) => {
    const actions = [...bids.rows.keys()]
      .filter((i) => has(start, i) !== has(end, i))
      .sort((i, j) => order[i] - order[j])
      .map((i) => [
        has(end, i) ? "fact" : "retract",
        ["offer", ...bids.rows[i]],
      ]);
    const s = open(createSession, start);
    expect(read(s, actions)).toEqual(table[end]);
    expect(read(s)).toEqual(table[start]);
  },
  options
);

it.prop(
  "mathematical endpoint prices including zero and forbidden toggles give every cheapest matching live subset",
  {
    start: mask,
    target: mask,
    costs: Arbitrary.array(
      Arbitrary.schema(Schema.Literals([0, 1, 2, 3, null])),
      { minLength: 9, maxLength: 9 }
    ),
  },
  ({ start, target, costs }) => {
    const key = JSON.stringify(table[target].answer);
    const ranked = table
      .filter((x) => JSON.stringify(x.answer) === key)
      .map(({ mask }) => ({
        mask,
        price: costs.reduce(
          (n, p, i) =>
            has(start, i) === has(mask, i)
              ? n
              : n + (p ?? Number.POSITIVE_INFINITY),
          0
        ),
      }))
      .filter((x) => Number.isFinite(x.price))
      .sort((a, b) => a.price - b.price);
    const minimum = ranked[0]?.price ?? null;
    const ends = ranked.filter((x) => x.price === minimum).map((x) => x.mask);
    expect(optimum(start, costs, table[target].answer)).toEqual({
      optimum: minimum,
      ends,
    });
  },
  options
);
