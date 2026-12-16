import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { evalLionSync as run } from "../../../packages/core/src/index.ts";
import { cases } from "./cases.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const small = Schema.Int.check(
  Schema.isBetween({ minimum: -100, maximum: 100 })
);

it.prop(
  "the same grounded equality can support either direction but exchanging the producing rule invalidates its evidence",
  { a: small, gap: small },
  ({ a, gap }) => {
    const b = a + Math.abs(gap) + 1;
    const { directions: d, evidence, limits } = cases(a, b);
    expect(d.equalLeft.check).toEqual(d.equalRight.check);
    expect(d.equalLeft.goal).not.toEqual(d.equalRight.goal);
    expect(d.equalLeft.rows).toEqual(d.pattern.rows);
    expect(d.element.rows).toEqual(d.value.rows);
    expect(d.element.rows).toEqual([{ x: a }, { x: b }]);
    expect(evidence.validGroundRows).toBe(true);
    expect(evidence.validSwitchedEqualityRule).toBe(false);
    expect(evidence.validExistentialExamples).toBe(false);
    expect(limits.reverseMembership).toBe("LogicError");
    expect(limits.suppliedList.steps[1]).toEqual({
      operator: "binding",
      boundVars: ["xs"],
      outputVars: [],
    });
    expect(limits.integer.exists).toEqual([{}]);
    expect(limits.integer.query).toBe("LogicError");
  },
  options
);

it.prop(
  "all five directions constrain repeated variables across fields and deduplicate witnesses",
  { a: small, same: Schema.Boolean, n: small },
  ({ a, same, n }) => {
    const name = `w${Math.abs(n)}`;
    const slot = `?${name}`;
    const pair = { l: a, r: same ? a : a + 1 };
    const pattern = { l: slot, r: slot };
    const literal = ["quote", pair];
    for (const g of [
      ["=", pattern, literal],
      ["=", literal, pattern],
      ["in", pattern, ["quote", [pair, pair]]],
      ["schema/fits?", pattern, ["schema/anyOf", literal]],
      ["schema/fits?", literal, pattern],
    ]) {
      expect(run(["query", g])).toEqual(same ? [{ [name]: a }] : []);
      expect(run(["find", slot, g])).toEqual(same ? [a] : []);
    }
  },
  options
);

it.prop(
  "double negation hides an unprojected name, while an explicit existential makes it private even to find",
  { a: small, n: small },
  ({ a, n }) => {
    const name = `w${Math.abs(n)}`;
    const x = `?${name}`;
    const body = ["=", x, a];
    const nested = ["not", ["not", body]];
    const scoped = ["not", ["not", ["exists", [x], body]]];
    const outer = ["=", x, a + 1];
    expect(run(["query", nested])).toEqual([{}]);
    expect(run(["query", scoped])).toEqual([{}]);
    expect(run(["find", x, nested])).toEqual([a]);
    expect(() => run(["find", x, scoped])).toThrow(/Unsafe find/);
    expect(run(["query", ["and", outer, scoped]])).toEqual([{ [name]: a + 1 }]);
    expect(run(["query", ["and", outer, nested]])).toEqual([]);
  },
  options
);
