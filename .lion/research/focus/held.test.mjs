import { expect, it } from "@effect/vitest";
import { createDatabase, evalLionSync } from "@lionlang/core";
import { copyOf } from "@lionlang/core/logic";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { held } from "./held.mjs";

const { actions, column, expected, program, selection, tuples, view } = held();
const paths = [];
const seen = new Set();

// Each action changes a different fact, unconditionally and idempotently.
// All orders without repeats cover the cheapest paths at any positive prices.
function visit(database, path) {
  const { rows, values } = evalLionSync(
    { rows: ["query", view], values: ["find", view[column + 1], view] },
    { database }
  );
  const keys = rows.map(({ route, city }) => JSON.stringify([route, city]));
  for (const key of keys) {
    seen.add(key);
  }
  const lima = values.filter((v) => v === "Lima").length;
  paths.push({
    path,
    values,
    remove: !keys.includes(JSON.stringify(tuples[selection])),
    single: lima === 1,
    absent: lima === 0,
    protect: lima === 0 && values.length === 1 && values[0] === "Rome",
  });
  for (const [index, action] of actions.entries()) {
    if (!path.includes(index)) {
      const next = copyOf(database, [], "clone");
      evalLionSync(action.edit, { database: next });
      visit(next, [...path, index]);
    }
  }
}
function minima(prices) {
  const best = {
    before: paths[0].values,
    remove: Number.POSITIVE_INFINITY,
    absent: Number.POSITIVE_INFINITY,
    single: Number.POSITIVE_INFINITY,
    protect: Number.POSITIVE_INFINITY,
  };
  for (const row of paths) {
    const cost = row.path.reduce((total, i) => total + prices[i], 0);
    for (const k of ["remove", "absent", "single", "protect"]) {
      if (row[k]) {
        best[k] = Math.min(best[k], cost);
      }
    }
  }
  return best;
}

beforeAll(() => {
  const database = createDatabase();
  evalLionSync(program, { database });
  visit(database, []);
  expect(paths).toHaveLength(65);
  expect(seen).toEqual(new Set(tuples.map((row) => JSON.stringify(row))));
  expect(minima(actions.map((a) => a.cost))).toEqual(expected);
  expect(paths[1].remove).toBe(true);
  expect(paths[1].values).toEqual(expected.before);
});

const price = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 }));
const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
it.prop(
  "the route requirements predict independent native minima under repricing",
  { west: price, east: price, standby: price, express: price },
  ({ west, east, standby, express }) => {
    const dropEastLima = Math.min(east, express);
    expect(minima([west, east, standby, express])).toEqual({
      before: expected.before,
      remove: west,
      absent: west + standby + dropEastLima,
      single: Math.min(west + standby, dropEastLima),
      protect: west + standby + express,
    });
  },
  { arbitrary: { runs } }
);
