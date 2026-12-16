import invariant from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { ports } from "./ports.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new Error("LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const any = (n) =>
  Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: n }))
  );
const bit = any(1);
const edges = Arbitrary.array(Arbitrary.all([any(2), bit, any(2)]), {
  maxLength: 12,
});
const generated = {
  a: edges,
  b: edges,
  x: any(7),
  y: any(7),
  l: any(31),
  m: any(31),
  n: any(31),
  s: any(15),
};
function game({ a, b, x, y }) {
  const support = (m) => [0, 1, 2].filter((i) => m & (1 << i));
  return {
    states: 3,
    initial: [0, 1, 2],
    commands: [a, b],
    answers: [support(x), support(y)],
  };
}
function term(k) {
  if (k < 2) {
    return -1 - k;
  }
  return [k % 2, term(Math.floor(k / 4)), term(Math.floor(k / 2) - 1)];
}
const apply = (t, f) =>
  t < 0 ? f[-1 - t] : [t[0], ...t.slice(1).map((x) => apply(x, f))];
it.prop(
  "a public substitution has the same requirements after any further caller",
  generated,
  (v) => {
    const p = ports(game(v)),
      { compile, bind } = p;
    const x = term(v.l),
      next = [term(v.m), term(v.n)];
    const direct = compile(apply(x, next), 2);
    const folded = bind(
      compile(x, 2),
      next.map((t) => compile(t, 2)),
      2
    );
    expect(folded).toEqual(direct);
    const y = p.machine.ids[v.s];
    const u = direct[y],
      r = compile(x, 2)[y];
    const witness = p.distinguish(u, r);
    if (witness === null) {
      invariant.deepEqual(u, r);
    } else {
      const answer = (t) => p.machine.check(v.s, apply(t, witness));
      expect(answer(x)).not.toBe(answer(apply(x, next)));
    }
    const fill = p.finish(u);
    if (fill !== null) {
      invariant.ok(p.machine.check(v.s, apply(apply(x, next), fill)));
    }
    const k = [term(v.n), term(v.l)];
    expect(p.accepts(r, k)).toBe(p.machine.check(v.s, apply(x, k)));
  },
  options
);
it.prop(
  "an invalid continuation hidden in an unreachable branch cannot count as evidence",
  generated,
  (v) => {
    const g = game(v);
    g.commands[0] = [];
    const p = ports(g);
    const row = p.compile(-1, 2)[p.machine.ids[0]];
    expect(() => p.accepts(row, [term(v.l), [0, -1, -3]])).toThrow();
    expect(() => p.compile([0, term(v.m), -3], 2)).toThrow();
  },
  options
);
it.prop(
  "one report lost after a single read changes the joint requirement",
  { i: bit, j: bit },
  ({ i, j }) => {
    const p = ports({
      states: 4,
      initial: [0, 1],
      commands: [
        [
          [0, 0, 2],
          [1, 1, 3],
        ],
      ],
      answers: [[2], [3]],
    });
    const row = p.compile([0, -1 - i, -1 - j], 2)[p.machine.ids[3]];
    expect(p.finish(row) === null).toBe(i === j);
  },
  options
);
