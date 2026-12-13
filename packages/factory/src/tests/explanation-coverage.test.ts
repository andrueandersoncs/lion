import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Schema } from "effect";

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
      [
        "fact",
        ["task_snapshot", "t", "base", "head", "rev", "low", true],
        ["scope", "t", "implement", false],
        ["directive", `source-${n}`, "structure", "must"],
        ["material", "goal", "recursive tree"],
      ],
    ];
    const solve = (field?: string) =>
      evalLionSync([
        ...input,
        ...program("judgment-plan")
          .slice(1)
          .map((row) => {
            if (field && Array.isArray(row) && row[1] === "explain") {
              const item = row[2][2].at(-1);
              item[field] =
                field === "benefit" ? -400 : ["quote", [`forged-${n}`]];
            }
            return row;
          }),
      ]);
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
      const model = program(name);
      expect(evalLionSync(model)).toMatchObject({ [key]: true });
      const altered = model.map((x) =>
        Array.isArray(x) && x[1] === "projection"
          ? ["define", "projection", ["lambda", ["s"], positive ? 1 : 0]]
          : x
      );
      expect(evalLionSync(altered)).toMatchObject({ [key]: false });
    }
  },
  { arbitrary: { runs: 2 } }
);
