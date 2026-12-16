import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { optimal, scalar } from "./oracle.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const atom = int(0, 2);
const rules = Arbitrary.array(
  Arbitrary.all([
    Arbitrary.schema(atom),
    Arbitrary.array(Arbitrary.schema(int(-3, 2)), { maxLength: 3 }),
  ]),
  { maxLength: 8 }
);

// Independent characterization of the least fixed point. Enumerate every
// three-atom partial interpretation closed under every ground consequence
// and EVERY unfounded subset. Keep only an interpretation contained in all.
const ids = [0, 1, 2];
const sets = Array.from({ length: 8 }, (_, w) =>
  ids.filter((i) => w & (1 << i))
);
const states = Array.from({ length: 27 }, (_, k) =>
  ids.map((i) => (Math.floor(k / 3 ** i) % 3) - 1)
);
function least(clauses, world) {
  const program = [...clauses, ...sets[world].map((i) => [i, []])];
  const models = states.filter((state) => {
    const holds = (lit) =>
      lit >= 0 ? state[lit] === 1 : state[-1 - lit] === -1;
    for (const [head, body] of program) {
      if (body.every(holds) && !holds(head)) {
        return false;
      }
    }
    for (const candidate of sets) {
      if (candidate.every((i) => state[i] === -1)) {
        continue;
      }
      const unfounded = program.every(
        ([head, body]) =>
          !candidate.includes(head) ||
          body.some((lit) => holds(-1 - lit) || candidate.includes(lit))
      );
      if (unfounded) {
        return false;
      }
    }
    return true;
  });
  const minimal = models.filter((x) =>
    models.every((y) => x.every((v, i) => v === 0 || v === y[i]))
  );
  expect(minimal).toHaveLength(1);
  return minimal[0];
}
it.prop(
  "each signed atom matches the least closed partial interpretation, irrespective of duplicate rules or evaluation order",
  { rules, world: int(0, 7) },
  ({ rules, world }) => {
    const rows = rules.map(([x, body]) => [x, ...body]);
    const program = { atoms: 3, inputs: ids, rules: rows };
    const expected = least(rules, world);
    expect(scalar(program, world)).toStrictEqual(expected);
    expect(
      scalar({ ...program, rules: [...rows.toReversed(), ...rows] }, world)
    ).toStrictEqual(expected);
  },
  options
);

it.prop(
  "missing support makes positive cycles false while a cycle via negation stays unknown, and either can be grounded by a fact",
  { n: int(1, 12), neg: Schema.Boolean, seed: Schema.Boolean },
  ({ n, neg, seed }) => {
    const rows = Array.from({ length: n }, (_, i) => [
      i,
      i === 0 && neg ? ~(n - 1) : (i + n - 1) % n,
    ]);
    const p = { atoms: n, inputs: [0], rules: rows };
    expect(scalar(p, Number(seed))).toStrictEqual(
      new Array(n).fill(seed ? 1 : neg ? 0 : -1)
    );
    expect(optimal(p, [0], 0, -1)).toEqual(neg ? [] : [0]);
    expect(optimal(p, [0, 1], 0, 1)).toEqual([]);
  },
  options
);

it.prop(
  "all solutions have the least shared cost, even when separate worlds have disjoint cheapest solutions",
  {
    rules,
    atom,
    sign: Schema.Literals([-1, 1]),
    worlds: Arbitrary.array(Arbitrary.schema(int(0, 7)), {
      minLength: 1,
      maxLength: 4,
    }),
  },
  ({ rules, atom, sign, worlds }) => {
    const p = {
      atoms: 3,
      inputs: ids,
      rules: rules.map(([x, body]) => [x, ...body]),
    };
    // Start at acceptable destinations and intersect their translated masks.
    const destinations = sets
      .map((_, i) => i)
      .filter((i) => scalar(p, i)[atom] === sign);
    const allowed = worlds.map((w) => new Set(destinations.map((d) => d ^ w)));
    const common = [...allowed[0]].filter((e) =>
      allowed.every((group) => group.has(e))
    );
    const expected = common
      .filter((e) => !common.some((t) => sets[t].length < sets[e].length))
      .sort((a, b) => a - b);
    expect(optimal(p, worlds, atom, sign)).toStrictEqual(expected);
  },
  options
);

it.prop(
  "one selected witness misses the cost of destroying all alternative supports",
  { n: int(2, 7), collapse: Schema.Boolean },
  ({ n, collapse }) => {
    const inputs = Array.from({ length: n }, (_, i) => (collapse ? 0 : i));
    const p = { atoms: n + 1, inputs, rules: inputs.map((i) => [n, i]) };
    expect(optimal(p, [0], n, 1)).toEqual(inputs.map((_, i) => 2 ** i));
    expect(optimal(p, [2 ** n - 1], n, -1)).toEqual([2 ** n - 1]);
    expect(optimal(p, [1, 2], n, -1)).toEqual([]);
  },
  options
);

it.prop(
  "empty knowledge and malformed encodings cannot establish truth by vacuity or bit conversion",
  { atom },
  ({ atom }) => {
    const p = { atoms: 3, inputs: ids, rules: [] };
    expect(() => optimal(p, [], atom, 1)).toThrow();
    expect(() => optimal(p, [0], atom, 0)).toThrow();
    expect(() => optimal(p, [0, 8], atom, -1)).toThrow();
    expect(() =>
      scalar({ ...p, inputs: new Array(33).fill(atom) }, 0)
    ).toThrow();
    for (const malformed of [
      String(~atom),
      ~atom - 2 ** 32,
      ~atom + 0.5,
      3,
      Number.NaN,
    ]) {
      expect(() => scalar({ ...p, rules: [[0, malformed]] }, 0)).toThrow();
    }
  },
  options
);
