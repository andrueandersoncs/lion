import invariant from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { oracle } from "../languages/oracle.mjs";
import { closure, verdict } from "./oracle.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const int = (maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));
const edge = Arbitrary.all(
  Array.from({ length: 3 }, () => Arbitrary.schema(int(1)))
);
const edges = Arbitrary.array(edge, { maxLength: 5 });
const commands = Arbitrary.all([edges, edges]);

// Execute a tree by visiting each path. No transition yields one blocked
// occurrence. A prefix return resumes on the same concrete hidden state.
function paths(g, s, t) {
  if (typeof t === "number") {
    return [[-1 - t, s]];
  }
  const next = g.commands[t[0]].filter(([from]) => from === s);
  return next.length
    ? next.flatMap(([, r, to]) => paths(g, to, t[r + 1]))
    : [null];
}

function encode(xs, s) {
  const values = xs.map((x) => (x === null ? 4 : 2 * x[0] + x[1]));
  return [...new Set(values)].reduce((n, i) => n + 2 ** (5 * s + i), 0);
}

function complete(g, prefix, left, right) {
  const at = (s) =>
    paths(g, s, prefix).flatMap((p) => {
      if (p === null) {
        return [false];
      }
      return paths(g, p[1], p[0] === 0 ? left : right).map(
        (x) => x !== null && g.answers[x[0]].includes(x[1])
      );
    });
  const xs = at(0),
    ys = at(1);
  const beliefs = [[], xs, ys, [...xs, ...ys]];
  const tests = [
    ...beliefs.map((a) => a.every(Boolean)),
    ...beliefs.map((a) => !a.some(Boolean)),
  ];
  return tests.reduce((m, pass, i) => m + (pass ? 2 ** i : 0), 0);
}

it.prop(
  "the saturated set has actual witnesses and contains every ordered command product",
  { commands },
  ({ commands }) => {
    const g = { states: 2, commands };
    const { codes, trees, step } = closure(g);
    expect(codes.slice(0, 2).map((i) => trees[i])).toEqual([-1, -2]);
    const reached = new Set(codes);
    expect(reached.size).toBe(codes.length);
    expect(codes.length).toBeLessThanOrEqual(31 ** 2);
    for (const a of codes) {
      const t = trees[a];
      invariant.equal(a, encode(paths(g, 0, t), 0) + encode(paths(g, 1, t), 1));
      for (const b of codes) {
        for (const k of commands.keys()) {
          invariant.ok(reached.has(step(k, a, b)));
        }
      }
    }
  },
  options
);

it.prop(
  "actual hidden paths through a prefix and two shared public continuations give all eight verdicts",
  {
    commands,
    both: Schema.Boolean,
    choices: Arbitrary.array(Arbitrary.schema(int(7)), {
      minLength: 31,
      maxLength: 31,
    }),
    a: int(8),
    b: int(8),
  },
  ({ commands, both, choices, a, b }) => {
    const g = { states: 2, commands, answers: both ? [[0], [1]] : [[0]] };
    const { codes, step } = closure(g);
    const build = (i) => {
      const x = choices[i];
      return i >= 15 || x < 2
        ? -1 - (x % 2)
        : [x % 2, build(2 * i + 1), build(2 * i + 2)];
    };
    const evaluate = (t) =>
      typeof t === "number"
        ? codes[-1 - t]
        : step(t[0], evaluate(t[1]), evaluate(t[2]));
    const tree = build(0),
      code = evaluate(tree);
    expect(code).toBe(
      encode(paths(g, 0, tree), 0) + encode(paths(g, 1, tree), 1)
    );
    expect(codes).toContain(code);
    const vectors = oracle(g);
    const l = vectors[a % vectors.length],
      r = vectors[b % vectors.length];
    expect(verdict(code, l.results, r.results)).toBe(
      complete(g, tree, l.tree, r.tree)
    );
  },
  options
);

it.prop(
  "discarding a blocked alternative changes the guarantee even with the same set of successful endpoints",
  { s: int(1), r: int(1) },
  ({ s, r }) => {
    const g = {
      states: 2,
      commands: [
        [
          [s, r, s],
          [s, 1 - r, s],
        ],
        [],
      ],
      answers: [[0, 1]],
    };
    const { codes, step } = closure(g);
    const leaf = codes[0];
    const stopped = step(1, leaf, leaf);
    const mixed = step(0, leaf, stopped);
    const good = step(0, leaf, leaf);
    const v = oracle(g)[0].results;
    expect(good | (16 << (5 * s))).toBe(mixed);
    expect(verdict(good, v, v) ^ verdict(mixed, v, v)).toBe(1 << (s + 1));
  },
  options
);
