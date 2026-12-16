import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { ask } from "./ask.mjs";
import { verdict } from "./corpus.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 240_000 };
const value = Schema.Int.check(
  Schema.isBetween({ minimum: -1000, maximum: 1000 })
);
const one = (name, type, extra = {}) => ({
  name,
  params: [["x", type]],
  body: "x",
  ...extra,
});
it.prop(
  "setup calls cannot witness a statement, and a wrong, absent or failed implementation is distinct",
  { n: value },
  ({ n }) => {
    const spec = {
      functions: [one("idNum", "number")],
      constants: [{ name: "setup", value: ["idNum", n] }],
    };
    const truth = { result: "true" };
    const run = (f) => ask(spec, ["=", ["idNum", n], n], { idNum: f });
    const unused = ask(spec, true, { idNum: (x) => x });
    expect(unused.setup).toEqual(["idNum"]);
    expect(unused.calls).toEqual([]);
    expect(verdict(truth, unused)).toBe("unobserved");
    expect(
      verdict(
        truth,
        run((x) => x)
      )
    ).toBe("exercised");
    expect(
      verdict(
        truth,
        run((x) => x + 1)
      )
    ).toBe("conflict");
    expect(
      verdict(
        truth,
        run(() => {
          throw new Error("missing");
        })
      )
    ).toBe("target-error");
    expect(verdict(truth, ask(spec, ["=", ["idNum", n], n], {}))).toBe(
      "unobserved"
    );
  },
  options
);
it.prop(
  "the numeric boundary converts declared integer values exactly and rejects overflow",
  { n: value },
  ({ n }) => {
    const spec = { functions: [one("exactNext", "bigint")] },
      goal = ["=", ["exactNext", n], n + 1];
    expect(ask(spec, goal, { exactNext: (x) => x + 1n }).result).toBe("true");
    expect(ask(spec, goal, { exactNext: (x) => x + 2n }).result).toBe("false");
    expect(ask(spec, goal, { exactNext: (x) => 2n ** 64n + x }).result).toBe(
      "error"
    );
  },
  options
);
it.prop(
  "absence conventions and synchronous callbacks are separate",
  { n: value },
  ({ n }) => {
    const spec = {
      functions: [
        one("optionalValue", "number | undefined", { nullAsUndefined: true }),
        one("accepts", "(a: number) => boolean"),
      ],
    };
    const target = {
      optionalValue: (x) => (x === undefined ? n : n + 1),
      accepts: (f) => f(n) === true,
    };
    const a = ["=", ["optionalValue", null], n],
      b = ["accepts", ["lambda", ["a"], ["=", "a", n]]];
    expect(ask(spec, a, target, 2).result).toBe("false");
    expect(ask(spec, b, target, 1).result).toBe("false");
    expect(ask(spec, ["and", a, b], target).result).toBe("true");
  },
  options
);
