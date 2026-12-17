import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { evalLionSync, quoteFactExpr } from "../lion-runtime.ts";

const program = (name: string): unknown[] =>
  JSON.parse(
    readFileSync(join(import.meta.dirname, "../lion", `${name}.json`), "utf8")
  );
it.prop(
  "rejects individually forged explanation fields even if the schedule is unchanged",
  { n: Schema.Int },
  ({ n }) => {
    const input = [
      ...program("engineering"),
      ...program("judgment").slice(1),
      ...[
        ["task_snapshot", "t", "base", "head", "rev", "low", true],
        ["scope", "t", "implement", false],
        ["directive", `source-${n}`, "structure", "must"],
        ["material", "goal", "recursive tree"],
      ].map(quoteFactExpr),
    ];
    const solve = (field?: string) => {
      const plan = program("judgment-plan");
      const letForm = plan[1] as [string, [string, unknown][], unknown];
      if (field) {
        for (const binding of letForm[1]) {
          if (binding[0] === "explain") {
            const fnBody = (binding[1] as unknown[])[2] as unknown[];
            const item = fnBody[2] as Record<string, unknown>;
            item[field] =
              field === "benefit" ? -400 : ["quote", [`forged-${n}`]];
          }
        }
      }
      return evalLionSync([...input, letForm]);
    };
    expect(solve()).toMatchObject({ valid: true });
    for (const field of [
      "benefit",
      "calibration",
      "prerequisites",
      "requiredBy",
      "reasons",
    ]) {
      expect(solve(field)).toMatchObject({
        valid: false,
        errors: expect.arrayContaining(["unfounded explanation"]),
      });
    }
  },
  { arbitrary: { runs: 2 } }
);
it.prop(
  "rejects constant state projections despite abstract stuttering",
  { positive: Schema.Boolean },
  ({ positive }) => {
    for (const [name, key] of [
      ["judgment-model", "simulation"],
      ["worker-clock-model", "refinement"],
    ] as const) {
      const model = program(name) as [string, [string, unknown][], unknown];
      expect(evalLionSync(model)).toMatchObject({ [key]: true });
      const altered = [
        model[0],
        model[1].map(([k, v]) =>
          k === "projection" ? [k, ["fn", ["s"], positive ? 1 : 0]] : [k, v]
        ),
        model[2],
      ];
      expect(evalLionSync(altered)).toMatchObject({ [key]: false });
    }
  },
  { arbitrary: { runs: 2 } }
);
