import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { check, inspect } from "./census.mjs";
import { changes, project } from "./changes.mjs";
import { accepts } from "./check.mjs";
import { two } from "./controls.mjs";
import { forest, replay } from "./language.mjs";
import { atDepth } from "./oracle.mjs";
import permission from "./permission.json";
import slack from "./slack.json";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 90_000 };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const word = int(0, 65_535);

it.prop(
  "each live public label supplies an independent choice, each occurrence a trace",
  { a: word, b: word, ordinal: word },
  ({ a, b, ordinal }) => {
    const g = two(a, b);
    const f = forest(g);
    const width = a === b ? 2 : 4;
    expect(f.count).toBe(BigInt(width));
    const i = ordinal % width,
      t = f.at(BigInt(i));
    const traces = replay(g, t);
    const first = a === b ? i : Math.floor(i / 2);
    expect(traces).toEqual([
      [0, [a], 1, first],
      [0, [b], 1, i % 2],
      [0, [a], 1, first],
    ]);
    expect(accepts(g, f.certificate, t)).toBe(true);
    const dropped = [0, t[1].slice(1)];
    expect(accepts(g, f.certificate, dropped)).toBe(false);
    expect(() => f.at(f.count + BigInt(ordinal))).toThrow(RangeError);
  },
  options
);

it.prop(
  "a slow branch admits slack on a separate branch including repeats",
  { delay: int(1, 7), a: word, b: word },
  ({ delay, a, b }) => {
    const game = structuredClone(slack);
    game.commands[0][0][1] = a;
    game.commands[0][1][1] = a === b ? b + 1 : b;
    game.states += delay - 1;
    for (let i = 0; i < delay - 1; i++) {
      game.commands[1].push([3 + i, b, 4 + i]);
    }
    game.answers = [[2, game.states - 1]];
    const result = forest(game);
    expect(result.depth).toBe(delay + 1);
    expect(result.count).toBe(BigInt(delay + 1));
    const trees = atDepth(game, delay + 1);
    inspect(game, result, trees);
    expect(result.bounded(delay).count).toBe(0n);
    expect(accepts(game, result.certificate, trees.at(-1))).toBe(true);
    expect(
      accepts(
        game,
        result.certificate,
        result.bounded(delay + 2).at(BigInt(delay + 1))
      )
    ).toBe(false);
  },
  options
);

it.prop(
  "rank, proof order, hidden histories and extra time agree with direct enumeration",
  { bits: word, mask: int(0, 15), start: int(0, 2) },
  ({ bits, mask, start }) => {
    const g = {
      states: 2,
      initial: [[0], [1], [0, 1]][start],
      answers: [0, 1].map((k) =>
        [0, 1].filter((s) => (mask >> (2 * k + s)) & 1)
      ),
      commands: [[], []],
    };
    for (let i = 15; i >= 0; i--) {
      if (bits & (1 << i)) {
        g.commands[i >> 3].push([(i >> 2) & 1, (i >> 1) & 1, i & 1]);
      }
    }
    const f = forest(g);
    inspect(g, f.bounded(1), atDepth(g, 1));
    const { depth } = check(g);
    expect(depth).toBe(f.depth);
  },
  options
);

it.prop(
  "permission prices count one public decision paid before either branch",
  { p: word, a: word, b: word, tie: Schema.Boolean },
  ({ p, a, b, tie }) => {
    const c = tie ? a : b;
    const spec = { ...permission, costs: [p + 1, a + 1, c + 1] };
    const { least, choices } = changes(spec);
    expect(least).toEqual(BigInt(p + 2 + Math.min(a, c)));
    expect(choices.map((x) => x.edits)).toEqual(
      [
        [1, 3],
        [1, 2],
      ].filter((_, i) => [c, a][i] === Math.min(a, c))
    );
    const no = project(spec, [2, 3]);
    expect(forest(no).count).toBe(0n);
    for (const { game, answer } of choices) {
      expect(answer.count).toBe(1n);
      expect(accepts(game, answer.certificate, answer.at(0n))).toBe(true);
      expect(accepts(no, answer.certificate, answer.at(0n))).toBe(false);
    }
  },
  options
);
it.prop(
  "reject a malformed hidden edge even under a disabled guard, bad prices and duplicate edits",
  { extra: word, k: int(1, 3) },
  ({ extra, k }) => {
    const cost = structuredClone(permission);
    cost.costs[k - 1] = -extra;
    expect(() => changes(cost)).toThrow();
    const bad = structuredClone(permission);
    bad.commands[0].push([bad.states + extra, 0, 0, k]);
    expect(() => project(bad, [])).toThrow();
    expect(() => project(permission, [k, k])).toThrow();
    expect(() => project(permission, [extra + 4])).toThrow();
  },
  options
);
it.prop(
  "successful traces cannot hide a missing edge or a false terminal claim",
  { label: word, side: int(0, 1) },
  ({ label, side }) => {
    const game = {
      states: 3,
      initial: [0, 1],
      answers: [[2]],
      commands: [[[side, label, 2]]],
    };
    const t = [0, [[label, [-1, []]]]];
    const f = forest(game);
    expect(replay(game, t).map((r) => r[3])).toEqual(
      side ? [null, 0] : [0, null]
    );
    expect(accepts(game, f.certificate, t)).toBe(false);
    game.commands[0].push([1 - side, label, 1]);
    expect(forest(game).count).toBe(0n);
    expect(accepts(game, forest(game).certificate, t)).toBe(false);
  },
  options
);
