import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { check } from "../balance/balance.mjs";
import { current } from "../balance/prices.mjs";
import { routes } from "./bundles.mjs";
import { recover } from "./language.mjs";
import { answer, replay } from "./signed.mjs";

const integer = (lo, hi) =>
  Schema.Int.check(Schema.isBetween({ minimum: lo, maximum: hi }));
const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 90_000 };

it.prop(
  "a winning chain recovers both prices, while a blocked final step makes every earlier public depth infinite",
  {
    length: integer(1, 18),
    gap: Schema.Boolean,
    label: integer(0, 500),
  },
  ({ length, gap, label }) => {
    const n = length + 1;
    const game = {
      states: n,
      initial: [0],
      answers: [[length]],
      commands: [
        Array.from({ length: length - Number(gap) }, (_, i) => [
          i,
          label,
          i + 1,
        ]),
      ],
    };
    for (const route of routes) {
      const x = route.forest(game);
      const { rows } = x.certificate;
      const a = rows.length;
      expect(a).toBe(gap ? length : n);
      expect(x.depth).toBe(gap ? null : length);
      expect(recover(rows, a)).toEqual(x.evidence);
      expect(
        x.evidence.every(([p, q], i) =>
          gap ? p === a + 1 && q === 0 : p === n - i && p + q === (n + 1) ** 2
        )
      ).toBe(true);
      const bad = structuredClone(x.certificate);
      bad.rows.at(-1)[1] = gap ? 0 : null;
      expect(route.valid(game, bad)).toBe(false);
      expect(route.valid(game, x.certificate)).toBe(true);
      if (!gap) {
        expect(route.accepts(game, x.certificate, x.at(0n))).toBe(true);
      }
    }
  },
  options
);

it.prop(
  "a denial that depends on itself prevents reconstructing the raw cost from a missing positive proof",
  {
    n: integer(1, 16),
    seed: integer(0, 100),
  },
  ({ n, seed }) => {
    const i = seed % n;
    const program = Array.from({ length: n }, () => []);
    program[i].push([-1 - i]);
    const unproved = program.map((_, j) => [[j], null, []]);
    expect(check(program, recover(unproved, n))).toBe(false);
    program[i] = [[i]];
    expect(check(program, recover(unproved, n))).toBe(true);
  },
  options
);

it.prop(
  "the standalone signed client keeps the prior results and refuses evidence submitted for the other sign",
  {
    choice: Schema.Boolean,
    polarity: Schema.Boolean,
    side: Schema.Boolean,
  },
  ({ choice, polarity, side }) => {
    const basis = {
      atoms: 3,
      inputs: [0, 1],
      rules: [
        [2, choice ? -1 : 0],
        [2, 1],
      ],
    };
    const q = {
      atom: 2,
      sign: polarity ? 1 : -1,
      worlds: side ? [0, 2] : [1, 3],
    };
    const x = answer(basis, q);
    expect(x).toEqual(current.answer(basis, q));
    expect(replay(basis, q, x)).toBe(true);
    expect(replay(basis, { ...q, sign: -q.sign }, x)).toBe(false);
  },
  options
);
