import invariant from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { enumerate } from "../forest/oracle.mjs";
import { closed } from "./induction.mjs";
import { accepts, solve } from "./language.mjs";
import { oracle } from "./oracle.mjs";
import { complete, shortest } from "./ordered.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new TypeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const index = (n) =>
  Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: n }))
  );
const bit = index(1),
  edge = Arbitrary.all([bit, bit, bit]);
const generator = {
  supports: Arbitrary.array(index(3), { maxLength: 4 }),
  commands: Arbitrary.array(Arbitrary.array(edge, { maxLength: 8 }), {
    maxLength: 3,
  }),
};
const inputs = ({ supports, commands }) => ({
  states: 2,
  initial: [0, 1],
  answers: supports.map((m) => [0, 1].filter((i) => m & (1 << i))),
  commands,
});
it.prop(
  "a witness separates each pair omitted from the exact equivalence relation",
  { ...generator, i: index(7), j: index(7) },
  (c) => {
    const game = inputs(c),
      { i, j } = c,
      answer = solve(game);
    const vectors = oracle(game);
    invariant.ok(closed(game, answer, vectors));
    if (vectors.length) {
      expect(closed(game, answer, vectors.slice(1))).toBe(false);
      const index = answer.ids[i];
      const table = structuredClone(answer.table);
      table[index].returns[0] = !table[index].returns[0];
      expect(closed(game, { ids: answer.ids, table }, vectors)).toBe(false);
    }
    const equal = vectors.every((row) => row.results[i] === row.results[j]);
    const tree = answer.separate(i, j);
    expect(answer.ids[i] === answer.ids[j]).toBe(equal);
    expect(tree === null).toBe(equal);
    if (!equal) {
      expect(accepts(answer.nodes, i, tree)).not.toBe(
        accepts(answer.nodes, j, tree)
      );
      expect(answer.check(i, tree)).not.toBe(answer.check(j, tree));
    }
    expect(shortest(game, answer)).toEqual(enumerate(game));
  },
  options
);
it.prop(
  "alphabet order determines continuation positions independently of physical occurrence order",
  {
    edges: Arbitrary.array(Arbitrary.all([bit, index(2), bit]), {
      maxLength: 10,
    }),
    a: bit,
    b: bit,
    c: bit,
  },
  ({ edges, a, b, c }) => {
    const labels = [9, 5, 7];
    const game = {
      states: 2,
      initial: [0, 1],
      answers: [[0], [1]],
      commands: [edges.map(([s, r, t]) => [s, labels[r], t])],
    };
    const picks = [a, b, c],
      tree = [0, ...picks.map((x) => -1 - x)];
    const answers = [0, 1].flatMap((s) => {
      const out = edges.filter((e) => e[0] === s);
      return out.length ? out.map(([, r, t]) => t === picks[r]) : [false];
    });
    const expected = {
      may: answers.some(Boolean),
      must: answers.every(Boolean),
    };
    const first = solve(game, [labels]);
    expect(first.result(tree)).toEqual(expected);
    expect(
      solve(game, [labels.toReversed()]).result([0, ...tree.slice(1).reverse()])
    ).toEqual(expected);
    expect(shortest(game, first)).toEqual(enumerate(game));
    expect(() => first.result(tree.slice(0, -1))).toThrow("Invalid program");
    expect(() => solve(game, [[9, 7, 7]])).toThrow("Invalid reply");
    expect(() => first.result(tree, [2])).toThrow("Invalid program");
    expect(() => complete([0, [[0, [-1, []]]]], [labels])).toThrow(
      "Invalid reply"
    );
    expect(() =>
      complete(
        [
          0,
          [
            [9, [-1, []]],
            [9, [-1, []]],
          ],
        ],
        [labels]
      )
    ).toThrow("Invalid reply");
    labels.pop();
    game.answers.length = 0;
    game.initial.length = 0;
    expect(first.result(tree)).toEqual(expected);
  },
  options
);
it.prop(
  "a nullary blocked command can witness no success even with no return syntax",
  { n: index(3) },
  ({ n }) => {
    const g = {
      states: 2,
      initial: [0, 1],
      answers: [],
      commands: Array.from({ length: n + 1 }, () => []),
    };
    const empty = solve(g);
    expect(empty.table.length).toBe(1);
    expect(empty.depth.every((x) => x === null)).toBe(true);
    const nullary = solve(
      g,
      g.commands.map(() => [])
    );
    expect(nullary.result([n])).toEqual({ may: false, must: false });
    expect(nullary.result([n], [])).toEqual({ may: false, must: true });
    expect(nullary.depth[7]).toBe(1);
    expect(nullary.table.length).toBe(2);
    invariant.ok(nullary.separate(7, 3));
  },
  options
);
