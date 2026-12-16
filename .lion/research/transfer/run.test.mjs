import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { source } from "../orbits/language.mjs";
import { compile } from "./goal.mjs";
import { check } from "./run.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}

it.prop(
  "a changed binding has a witness exactly on a flagged tie, even when an argument is discarded",
  {
    n: Schema.Int.check(Schema.isBetween({ minimum: 4, maximum: 10_000 })),
    changed: Schema.Boolean,
  },
  ({ n, changed }) => {
    const name = "supplyTie",
      f = {
        name,
        params: [
          ["amount", "number"],
          ["flag", "boolean"],
          ["dropped", "number"],
        ],
        returns: "boolean",
        body: "flag",
      };
    const bad = ["and", "flag", ["not", ["=", "amount", n]]];
    const entry = {
      name,
      f,
      left: source(f),
      right: source({ ...f, body: changed ? bad : f.body }),
    };
    const goal = [
      "forall",
      [
        ["?x", "value/integer?"],
        ["?b", "value/boolean?"],
      ],
      ["=", [name, "?x", "?b", 2], "?b"],
    ];
    const clauses = compile(goal, [entry]);
    const trial = check(clauses, [entry], {
      [name]: (x, b) => b && (!changed || x !== n),
    });
    const expected = changed ? { args: [n, true], x: true, y: false } : null;
    expect(trial.observed).toEqual([name]);
    expect(trial.holds).toBe(!changed);
    expect(trial.decisions[0].witness).toEqual(expected);
    expect(trial.decisions[0].first).toEqual(expected);
    expect(trial.decisions[0].pins).toEqual(changed ? [2, n] : [2]);
    expect(trial.calls).toBe(changed ? 10 : 6);
  },
  { arbitrary: { runs } }
);
