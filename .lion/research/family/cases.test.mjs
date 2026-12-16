import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { cover, seeded, seedTruth } from "./cases.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const rows = seeded();

it.prop(
  "the action mask and its signed cube agree even when edits are read in reverse order",
  {
    index: int(0, 95),
    mask: int(0, 31),
  },
  ({ index, mask }) => {
    const p = rows[index];
    const n = p.actions.length;
    const choice = mask % 2 ** n;
    const actual = seedTruth(p, choice);
    expect(() => seedTruth(p, choice + 2 ** n)).toThrow();
    const initial = p.actions.reduce(
      (m, a, i) => (a.edit[0] === "retract" ? m + (1 << i) : m),
      0
    );
    const target = initial ^ choice;
    const matches = (name) =>
      p.program.some(
        ([op, head, ...body]) =>
          op === "rule" &&
          head[0] === name &&
          body.reduce(
            (sum, literal, i) => sum + ((literal[0] === "not" ? 0 : 1) << i),
            0
          ) === target
      );
    expect(actual).toEqual({ goal: matches("hit"), safe: !matches("blocked") });
    const reverse = [...p.actions.keys()].reduce(
      (sum, i) => sum * 2 + ((choice >>> i) & 1),
      0
    );
    expect(
      seedTruth({ ...p, actions: p.actions.toReversed() }, reverse)
    ).toEqual(actual);
    expect(seedTruth(p, 0).safe).toBe(true);
  },
  options
);

// Each graph vertex appears once, even when its priority ties another's.
// Enumerate all subsets without using the two-state recurrence.
const keys = Arbitrary.array(
  Arbitrary.schema(Schema.Tuple([int(0, 5), int(1, 7)])),
  { minLength: 2, maxLength: 8 }
);
it.prop(
  "the path oracle finds the cheapest cover and the first action order among all tied covers",
  {
    keys,
  },
  ({ keys }) => {
    const ids = [...keys.keys()];
    const order = ids.toSorted((i, j) => keys[i][0] - keys[j][0]);
    const actions = keys.map(([, cost]) => ({ cost }));
    const edges = order
      .slice(1)
      .map((v, i) => ["or", ["on", order[i]], ["on", v]]);
    const solutions = [];
    for (let mask = 0; mask < 2 ** keys.length; mask++) {
      const path = ids.filter((i) => mask & (1 << i));
      if (
        edges.every(([, a, b]) => path.includes(a[1]) || path.includes(b[1]))
      ) {
        const price = path.reduce((s, i) => s + actions[i].cost, 0);
        solutions.push({ price, path });
      }
    }
    const best = Math.min(...solutions.map((s) => s.price));
    // Every index is a single decimal digit here.
    const first = solutions
      .filter((s) => s.price === best)
      .map((s) => s.path)
      .sort()[0];
    expect(cover({ goal: ["and", ...edges], actions })).toEqual({
      price: best,
      path: first,
    });
  },
  options
);
