import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { enumerate } from "../forest/oracle.mjs";
import slack from "../forest/slack.json";
import { challenge, delays, hidden, ordered } from "./adversary.mjs";
import { shared, validated } from "./language.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

it.prop(
  "a malformed action is rejected even if the root could answer immediately",
  { label: int(0, 100), extra: int(1, 12) },
  ({ label, extra }) => {
    const game = {
      states: 2,
      initial: [0],
      answers: [[0]],
      commands: [[[1, label, 1]]],
    };
    const rows = [[[0], 0, [-1]]];
    for (const api of [shared, validated]) {
      expect(api.accepts(game, { basis: game, rows }, [-1, []])).toBe(true);
      for (const change of [
        { initial: [] },
        { initial: [1, 0] },
        { initial: [0, 0] },
        { commands: [[[1, label, 1 + extra]]] },
        { commands: [[[1, -extra, 1]]] },
        { commands: [[[1, label, 1, extra]]] },
      ]) {
        const bad = { ...game, ...change };
        const claim = { basis: bad, rows };
        expect(() => api.inspect(bad)).toThrow();
        expect(api.valid(bad, claim)).toBe(false);
        expect(api.accepts(bad, claim, [-1, []])).toBe(false);
      }
    }
  },
  options
);

it.prop(
  "a shared omission may invent success or preserve every price while both independent checks detect disagreement",
  { r: int(0, 200), dormant: Schema.Boolean },
  ({ r, dormant }) => {
    const row = challenge(dormant, r, r + 1);
    const actual = enumerate(row.game);
    expect(actual.depth).toBe(dormant ? 0 : null);
    expect(actual.trees).toEqual(dormant ? [row.offered] : []);
    expect(row.commonReader).toEqual([true, true]);
    expect(row.correlatedReader).toEqual(row.commonReader);
    expect(row.correctReader).toEqual([dormant, dormant]);
    expect(row.disagreements).toBe(2);
  },
  options
);

it.prop(
  "replies keep first occurrence order, each repeated edge has an outcome and equal labels cannot reveal the private state",
  { low: int(0, 100), gap: int(1, 40), reverse: Schema.Boolean },
  ({ low, gap, reverse }) => {
    const high = low + gap;
    const [r, s] = reverse ? [high, low] : [low, high];
    const row = ordered(r, s);
    expect(row.paths.map(([, h]) => h)).toEqual([[r], [s], [r]]);
    expect(row.omitted.map((x) => x[3])).toEqual([0, null, 0]);
    expect(
      hidden(r).map(([, h, state, answer]) => [h, state === answer])
    ).toEqual([
      [[r], true],
      [[r], false],
    ]);
  },
  options
);

it.prop(
  "the easy branch may use its sibling deadline but a more expensive offered certificate cannot extend it",
  { delay: int(0, 7) },
  ({ delay }) => {
    expect(delays().horizons).toEqual([
      [2, 1],
      [2, 2],
      [2, 3],
    ]);
    const term = [-1, []];
    const wait = (tree) => [1, [[0, tree]]];
    let easy = term;
    for (let i = 0; i < delay; i++) {
      easy = wait(easy);
    }
    const plan = [
      0,
      [
        [0, wait(term)],
        [1, easy],
      ],
    ];
    const claim = {
      basis: slack,
      rows: [
        [[0], 2, [0]],
        [[1], 1, [1]],
        [[2], 0, [-1]],
        [[3], 0, [-1]],
      ],
    };
    for (const api of [shared, validated]) {
      expect(api.accepts(slack, claim, plan)).toBe(delay <= 1);
      const forged = structuredClone(claim);
      forged.rows[0][1] = 3 + delay;
      expect(api.accepts(slack, forged, plan)).toBe(false);
    }
  },
  options
);
