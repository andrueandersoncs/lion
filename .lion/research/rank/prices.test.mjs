import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { enumerate } from "../forest/oracle.mjs";
import { optimal, scalar } from "../signed/oracle.mjs";
import { instantiate } from "./observe.mjs";
import { current, earlier, indexed, left, query, right } from "./prices.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

it.prop(
  "the two measured sources retain verdicts, all least edits and the external question",
  {
    x: int(-3, 2),
    y: int(-3, 2),
    signs: Schema.Literals([1, -1]),
    mask: int(1, 15),
    duplicate: Schema.Boolean,
  },
  ({ x, y, signs, mask, duplicate }) => {
    const basis = {
      atoms: 3,
      inputs: [0, duplicate ? 0 : 1],
      rules: [
        [0, x],
        [2, x, y],
        [2, 1],
      ],
    };
    const worlds = [0, 1, 2, 3].filter((i) => mask & (1 << i));
    const request = { worlds, atom: 2, sign: signs };
    expect(query(basis, request)).toMatchObject({
      signs: worlds.map((w) => scalar(basis, w)[2]),
      edits: optimal(basis, worlds, 2, signs),
    });
    for (const api of [earlier, current]) {
      const result = api.answer(basis, request);
      const more = { ...basis, rules: [...basis.rules, [2, 1]] };
      expect(api.replay(more, request, result)).toBe(false);
      expect(() => api.answer(basis, { ...request, worlds: [] })).toThrow();
    }
    const forged = current.answer(basis, request);
    forged.evidence.tables[0][0][0] = 0;
    expect(current.replay(basis, request, forged)).toBe(false);
    const p = instantiate(basis, worlds[0]);
    const a = left.evaluate(p),
      b = right.evaluate(p);
    expect(a.result).toEqual(b.result);
    expect(left.verify(p, a.evidence)).toBe(true);
    expect(right.verify(p, b.evidence)).toBe(true);
    a.evidence.trace = [];
    b.evidence[0][0] = 0;
    expect(left.verify(p, a.evidence)).toBe(false);
    expect(right.verify(p, b.evidence)).toBe(false);
  },
  options
);

it.prop(
  "indexed continuations agree with public history enumeration at every position",
  { label: int(1, 99), n: int(1, 4), merged: Schema.Boolean },
  ({ label, n, merged }) => {
    const game = {
      states: 3,
      initial: [0],
      answers: new Array(n).fill([2]),
      commands: [
        [
          [0, label, 2],
          [0, merged ? label : 0, 1],
        ],
        [
          [1, 0, 2],
          [2, 0, 2],
        ],
      ],
    };
    const expected = enumerate(game);
    const indices = expected.trees.map((_, i) => BigInt(i));
    const seen = indexed(game, indices);
    expect(seen.count).toBe(String(merged ? n : 2 * n * n));
    for (const api of [earlier, current]) {
      const family = api.forest(game);
      expect(family.depth).toBe(2);
      expect(family.bounded(1).count).toBe(0n);
      expect(indices.map(family.at)).toEqual(expected.trees);
    }
  },
  options
);
