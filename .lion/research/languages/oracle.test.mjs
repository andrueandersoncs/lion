import invariant from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { beforeAll } from "vitest";
import { games } from "../strategy/oracle.mjs";
import { oracle } from "./oracle.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const integer = (maximum) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum })));
const bit = integer(1);
const edges = Arbitrary.array(Arbitrary.all([bit, bit, bit]), { maxLength: 6 });

// Direct execution of one public tree. Keep a separate outcome per actual
// hidden path, including a failure for any path that blocks.
function replay(game, tree) {
  function run(s, t) {
    if (Number.isInteger(t)) {
      return [game.answers[-1 - t].includes(s)];
    }
    const [k, zero, one] = t;
    const next = game.commands[k].filter(([from]) => from === s);
    return next.length
      ? next.flatMap(([, reply, to]) => run(to, reply === 0 ? zero : one))
      : [false];
  }
  const paths = [run(0, tree), run(1, tree)];
  const beliefs = [[], ...paths, paths.flat()];
  return [
    ...beliefs.map((xs) => xs.every(Boolean)),
    ...beliefs.map((xs) => !xs.some(Boolean)),
  ];
}

beforeAll(() => {
  // Recheck each retained finite witness independently on the full census.
  let count = 0;
  for (const game of games()) {
    count++;
    const seen = new Set();
    const rows = oracle(game);
    for (const { tree, results } of rows) {
      invariant.deepEqual(replay(game, tree), results);
      seen.add(results.join());
    }
    invariant.equal(seen.size, rows.length);
    invariant.ok(seen.size >= 1 && seen.size <= 9);
  }
  expect(count).toBe(131_072);
}, 60_000);

it.prop(
  "every vector has an actual witness and all possible leaf and two-child extensions are represented",
  {
    supports: Arbitrary.array(integer(3), { maxLength: 4 }),
    commands: Arbitrary.array(edges, { maxLength: 3 }),
  },
  ({ supports, commands }) => {
    const answers = supports.map((m) => [0, 1].filter((s) => m & (1 << s)));
    const game = { states: 2, initial: [0], commands, answers };
    const rows = oracle(game);
    const attainable = new Set();
    for (const { results, tree } of rows) {
      invariant.deepEqual(replay(game, tree), results);
      attainable.add(results.join());
    }
    expect(attainable.size).toBe(rows.length);
    const covered = (tree) =>
      invariant.ok(attainable.has(replay(game, tree).join()));
    for (const i of answers.keys()) {
      covered(-1 - i);
    }
    for (const k of commands.keys()) {
      for (const left of rows) {
        for (const right of rows) {
          covered([k, left.tree, right.tree]);
        }
      }
    }
  },
  options
);

it.prop(
  "one blocked source prevents a guarantee without erasing success in its live neighbor",
  { state: bit, reply: bit, target: bit, duplicate: Schema.Boolean },
  ({ state, reply, target, duplicate }) => {
    const edge = [state, reply, target];
    const game = {
      states: 2,
      initial: [0, 1],
      answers: [[0, 1]],
      commands: [duplicate ? [edge, edge] : [edge]],
    };
    const tree = [0, -1, -1];
    const expected = [
      true,
      state === 0,
      state === 1,
      false,
      true,
      state === 1,
      state === 0,
      false,
    ];
    expect(oracle(game)).toContainEqual({ tree, results: expected });
    const disabled = { ...game, commands: [[]] };
    expect(oracle(disabled)).toContainEqual({
      tree,
      results: [true, false, false, false, true, true, true, true],
    });
    expect(oracle({ ...disabled, answers: [] })).toEqual([]);
    expect(() =>
      oracle({ ...game, commands: [[[state, 2, target]]] })
    ).toThrow();
  },
  options
);
