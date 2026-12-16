import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { enumerate } from "../forest/oracle.mjs";
import { instantiate } from "../rank/observe.mjs";
import { solve as previous } from "../rank/rank.mjs";
import { price } from "./balance.mjs";
import { current, earlier, indexed, left, query, right } from "./prices.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

it.prop(
  "a delayed denial needs decoding in both truth and edit projections, replay needs the exact raw pair",
  { length: int(1, 14), initial: Schema.Boolean },
  ({ length, initial }) => {
    const atom = length + 1;
    const chain = Array.from({ length }, (_, i) => [i + 1, i]);
    const basis = {
      atoms: atom + 1,
      inputs: [0],
      rules: [...chain, [atom, -1 - length]],
    };
    const request = { worlds: [Number(initial)], atom, sign: -1 };
    expect(query(basis, request)).toMatchObject({
      signs: [initial ? -1 : 1],
      edits: [initial ? 0 : 1],
    });
    const result = current.answer(basis, request);
    const table = result.evidence.tables[1];
    const p = instantiate(basis, 1);
    const raw = table[atom][1];
    expect(raw).toBe((length + 1) * (p.length + 1) - 1);
    expect(raw).toBeGreaterThan(p.length);
    expect(price(p, raw)).toBe(previous(p)[atom][1]);
    expect(right.evaluate(p).result).toEqual(left.evaluate(p).result);
    expect(right.verify(p, table)).toBe(true);
    expect(current.replay(basis, request, result)).toBe(true);
    table[atom][1]--;
    expect(price(p, table[atom][1])).toBe(price(p, raw));
    expect(right.verify(p, table)).toBe(false);
    expect(current.replay(basis, request, result)).toBe(false);
  },
  options
);

it.prop(
  "each indexed reply has an independent continuation under its sibling deadline",
  { n: int(1, 5), label: int(1, 100), hide: Schema.Boolean },
  ({ n, label, hide }) => {
    const game = {
      states: 3,
      initial: [0],
      answers: new Array(n).fill([2]),
      commands: [
        [
          [0, label, 2],
          [0, hide ? label : 0, 1],
          [0, label, 2],
        ],
        [
          [1, 0, 2],
          [2, 0, 2],
        ],
      ],
    };
    const { trees } = enumerate(game);
    expect(trees.length).toBe(hide ? n : 2 * n * n);
    const indices = trees.map((_, i) => BigInt(i));
    expect(indexed(game, indices).depth).toBe(2);
    for (const api of [earlier, current]) {
      const answer = api.forest(game);
      expect(indices.map(answer.at)).toEqual(trees);
      expect(answer.bounded(1).count).toBe(0n);
      expect(() => answer.at(-1n)).toThrow();
    }
  },
  options
);
