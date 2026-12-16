import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { replay } from "../forest/language.mjs";
import { enumerate } from "../forest/oracle.mjs";
import { check } from "./check.mjs";
import { question } from "./games.mjs";
import { solve } from "./rank.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

function certified(game) {
  const { program, plans } = question(game);
  const cert = solve(program);
  expect(check(program, cert)).toBe(true);
  const result = plans(cert);
  expect(result).toEqual(enumerate(game));
  const wrong = structuredClone(cert);
  wrong[0][0] = cert[0][0] === 1 ? 2 : 1;
  expect(check(program, wrong)).toBe(false);
  return { program, cert, ...result };
}

it.prop(
  "two replies to the same child allow independent answers, duplicate occurrences of one reply do not",
  { n: int(1, 5), r: int(1, 50), repeats: int(1, 4), same: Schema.Boolean },
  ({ n, r, repeats, same }) => {
    const game = {
      states: 2,
      initial: [0],
      answers: Array.from({ length: n }, () => [1]),
      commands: [
        [
          [0, r, 1],
          [0, same ? r : 0, 1],
          ...new Array(repeats).fill([0, r, 1]),
        ],
      ],
    };
    const { trees, program } = certified(game);
    expect(program[0]).toEqual([same ? [1] : [1, 1]]);
    expect(trees.length).toBe(same ? n : n * n);
    expect(
      trees.map(([, edges]) => edges.map(([, [move]]) => -1 - move))
    ).toEqual(
      Array.from({ length: trees.length }, (_, i) =>
        same ? [i] : [Math.floor(i / n), i % n]
      )
    );
  },
  options
);

it.prop(
  "each permitted delay of the easy branch ties at the hard branch deadline",
  { n: int(1, 7), r: int(1, 50) },
  ({ n, r }) => {
    const game = {
      states: n + 2,
      initial: [0],
      answers: [[1]],
      commands: [
        [
          [0, r, 1],
          [0, 0, n + 1],
        ],
        [[1, 0, 1], ...Array.from({ length: n }, (_, k) => [k + 2, 0, k + 1])],
      ],
    };
    const { depth, trees } = certified(game);
    expect(depth).toBe(n + 1);
    expect(trees.map((t) => replay(game, t).map(([, h]) => h.length))).toEqual(
      Array.from({ length: n + 1 }, (_, k) => [k + 1, n + 1])
    );
  },
  options
);

it.prop(
  "the cost table cannot authenticate erased labels, and hidden state never supplies a public test",
  { r: int(1, 100), blocked: Schema.Boolean },
  ({ r, blocked }) => {
    const sensor = (edges) => ({
      states: 2,
      initial: [0, 1],
      answers: [[0], [1]],
      commands: [edges],
    });
    const a = sensor([
      [0, r, 0],
      [1, 0, 1],
    ]);
    const b = sensor([
      [0, 0, 0],
      [1, r, 1],
    ]);
    const old = certified(a),
      next = certified(b);
    expect(old.program).toEqual(next.program);
    expect(check(next.program, old.cert)).toBe(true);
    expect(question(b).plans(old.cert).trees).toEqual(next.trees);
    expect(replay(b, old.trees[0]).map(([, , s, i]) => [s, i])).toEqual([
      [0, 1],
      [1, 0],
    ]);
    const hidden = sensor(
      blocked
        ? [[0, r, 0]]
        : [
            [0, r, 0],
            [1, r, 1],
          ]
    );
    const lost = certified(hidden);
    expect(lost.program).toEqual(blocked ? [[]] : [[[0]]]);
    expect(lost.cert[0]).toEqual([2, 0, 0]);
    expect(lost.trees).toEqual([]);
  },
  options
);
