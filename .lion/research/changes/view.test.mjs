import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import { oracle } from "./oracle.mjs";
import { analyze } from "./view.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const labels = ["a", "b", "c", "d", "e"];
const leaf = (id) => ["leaf", labels[id]];
const head = ["ok", "target"];
const integer = (maximum) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum })));
const index = integer(labels.length - 1);

it.prop(
  "ground rule sensitivity matches Lion while the complete minimum matches every possible deletion",
  {
    order: Arbitrary.array(index, { maxLength: 8 }),
    available: integer(31),
    family: Arbitrary.array(
      Arbitrary.array(index, { minLength: 1, maxLength: 5 }),
      { minLength: 1, maxLength: 7 }
    ),
    mode: integer(5),
    duplicate: Schema.Boolean,
    reverse: Schema.Boolean,
  },
  ({ order, available, family, mode, duplicate, reverse }) => {
    const ids = [...new Set([...order, ...labels.keys()])];
    // Include disjoint singletons requiring three edits and two disjoint
    // pairs with four equally cheap solutions alongside arbitrary families.
    const facts = mode < 2 ? ids : ids.filter((i) => available & (1 << i));
    const bodies =
      mode === 0
        ? ids.slice(0, 3).map((i) => [i])
        : mode === 1
          ? [ids.slice(0, 2), ids.slice(2, 4)]
          : family.slice();
    if (duplicate) {
      bodies.push(bodies[0]);
    }
    if (reverse) {
      bodies.reverse();
    }
    const sequence = [
      "begin",
      ["relation", "leaf", ["id"]],
      ["relation", "ok", ["id"]],
      ...facts.map((i) => ["fact", leaf(i)]),
      ...bodies.map((body) => ["rule", head, ...body.map(leaf)]),
    ];
    const native = evalLionSync([...sequence, ["proof/sensitivity", head]]);
    const view = analyze(sequence);
    expect(view.sensitivity).toStrictEqual(native);

    // Monotone deletions cannot enable a body missing an original input.
    // Exhaust the subsets of the actual fact identifiers in insertion order.
    const active = bodies.filter((body) =>
      body.every((i) => facts.includes(i))
    );
    const expected = oracle(
      facts.length,
      active.map((body) => body.map((i) => facts.indexOf(i)))
    );
    expect(view.verified).toBe(true);
    expect(view.receipt.cost).toBe(expected.cost);
    expect(view.receipt.cuts).toStrictEqual(expected.cuts);
    const cuts = expected.cuts
      .map((cut) =>
        cut
          .map((i) => facts[i])
          .sort()
          .map(leaf)
      )
      .sort();
    expect(view.proposals).toStrictEqual(cuts);
    // Native search stops at pairs. If the answer is already false, its
    // native list is empty while the exact plan is the single empty edit.
    expect(native.holds).toBe(active.length > 0);
    expect(native.minCutSize).toBe(expected.cost <= 2 ? expected.cost : null);
    expect(native.minimalCuts).toStrictEqual(
      expected.cost > 0 && expected.cost <= 2 ? cuts : []
    );
  },
  { arbitrary: { runs } }
);
