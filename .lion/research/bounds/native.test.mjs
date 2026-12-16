import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import { beforeAll } from "vitest";
import { evidence, finite, game, native } from "./native.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 120_000 };
const seed = Schema.Int.check(
  Schema.isBetween({ minimum: -100, maximum: 100 })
);
const index = Schema.Literals([0, 1, 2]);
const labels = (n) => [`u${n}`, `p${n}`, `n${n}`];

beforeAll(() => {
  const report = native();
  expect(report.metrics).toEqual({
    partial: true,
    rival: true,
    compound: true,
    witness: true,
    proof: true,
  });
  expect(report.compound.matched).toBe(62);
  expect(report.witness.matched).toBe(9);
  expect(report.witness.directRefusals).toBe(9);
  expect(report.proof.matched).toBe(32);
  expect(report.proof.counts).toEqual({
    proved: 5,
    counterexample: 8,
    undecided: 6,
    vacuous: 13,
  });
});

it.prop(
  "an explicit finite domain decides both signs, proof vacuity and a concrete counterexample even with duplicate values",
  {
    seed,
    reverse: Schema.Boolean,
    order: Arbitrary.array(Arbitrary.schema(index), { maxLength: 9 }),
  },
  ({ seed, reverse, order }) => {
    const nodes = labels(seed);
    const base = game(...nodes, reverse);
    const { query, proof } = finite(
      base,
      nodes,
      order.map((k) => nodes[k])
    );
    expect(query.ok).toBe(true);
    expect(proof.ok).toBe(true);
    expect(proof.result.vacuous === true).toBe(order.length === 0);
    expect(proof.result.counterexample !== undefined).toBe(order.includes(2));
  },
  options
);

it.prop(
  "failed negations expose a real counterexample or an undecided question through why on a relation",
  { seed, reverse: Schema.Boolean, which: index },
  ({ seed, reverse, which }) => {
    const nodes = labels(seed);
    const base = game(...nodes, reverse);
    const rows = evidence(base, nodes[which], [0, 1, -1][which], nodes[2]);
    expect(rows).toHaveLength(3);
    for (const { goal, tree, direct, ok } of rows) {
      expect(ok).toBe(true);
      expect(direct.error).toBe("LogicError");
      expect(evalLionSync([...base, ["query", goal]])).toEqual(
        which === 2 ? [{}] : []
      );
      expect(tree.because[0].but?.undecided !== undefined).toBe(which === 0);
    }
  },
  options
);

it.prop(
  "a pair of complementary self rules disagrees with a fact in either order until supported by a fact",
  { seed, reverse: Schema.Boolean, supported: Schema.Boolean },
  ({ seed, reverse, supported }) => {
    const p = ["p", seed],
      neg = ["not", p];
    const clauses = [p, neg].map((q) => ["rule", p, q]);
    const base = [
      "begin",
      ["relation", "p", ["id"]],
      ...(reverse ? clauses.reverse() : clauses),
      ...(supported ? [["fact", p]] : []),
    ];
    const expected = supported ? [{}] : [];
    for (const goal of [p, ["implies", p, p], ["or", p, neg]]) {
      expect(evalLionSync([...base, ["query", goal]])).toEqual(expected);
      expect(evalLionSync([...base, ["query", ["not", goal]]])).toEqual([]);
    }
  },
  options
);
