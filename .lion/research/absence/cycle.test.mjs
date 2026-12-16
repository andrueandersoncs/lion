import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import {
  createDatabase,
  evalLionSync,
} from "../../../packages/core/src/index.ts";
import { possibleOf, rowsOf } from "../../../packages/core/src/logic/model.ts";
import { inspect } from "./cycle.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
beforeAll(() => {
  const path = fileURLToPath(new URL("./cycle.mjs", import.meta.url));
  const report = JSON.parse(execFileSync("bun", [path], { encoding: "utf8" }));
  expect(report).toMatchObject({
    cycle: true,
    matched: true,
    bounds: true,
    witness: true,
    split: true,
    caught: true,
    odd: { prefix: ["open", "goal"], plan: { error: "LogicError" } },
    direct: { prefix: ["open", "open"], plan: { status: "impossible" } },
    lower: { bounds: [false, true], answers: [[], [{}]] },
  });
}, 120_000);

it.prop(
  "a negative cycle stays undecided until a fact fixes its truth at one point",
  {
    key: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 65_535 })),
    size: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 })),
    offset: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 59 })),
    anchored: Schema.Boolean,
  },
  ({ key, size, offset, anchored }) => {
    const at = (i) => ["r", key + (i % size)];
    const program = [
      "begin",
      ["relation", "r", ["i"]],
      ...Array.from({ length: size }, (_, i) => [
        "rule",
        at(i),
        ["not", at(i + 1)],
      ]),
    ];
    const distance = offset % size;
    if (anchored) {
      program.push(["fact", at(distance)]);
    }
    // Derive by walking back from the given atom. Each step reverses truth.
    const yes = anchored && distance % 2 === 0;
    const no = anchored && distance % 2 === 1;
    const { observation } = inspect(
      { createDatabase, evalLionSync, possibleOf, rowsOf },
      program,
      key
    );
    expect(observation).toEqual({
      bounds: [yes, !no],
      answers: [yes ? [{}] : [], no ? [{}] : []],
    });
  },
  { arbitrary: { runs }, timeout: 120_000 }
);
