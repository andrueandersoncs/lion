import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { checkClaims } from "./claims.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new Error("Invalid LION_RUNS");
}
const program = JSON.parse(readFileSync("factory/project.json", "utf8"));
const names = [...checkClaims(program)];
const claim = (id, n) => [
  "fact",
  [
    "claim",
    ["quote", id],
    ["quote", "parity_report"],
    ["quote", "sample"],
    ["quote", n],
  ],
];
it.prop(
  "a repeated study name cannot hide a result even with a changed observation or a repeated fact",
  {
    index: Schema.Int.check(
      Schema.isBetween({ minimum: 0, maximum: names.length - 1 })
    ),
    value: Schema.Int,
  },
  ({ index, value }) => {
    const name = names[index];
    const a = claim(name, value),
      b = claim(name, value + 1);
    expect(() => checkClaims([a, a])).toThrow("duplicate claim");
    expect(() => checkClaims([b, a])).toThrow("duplicate claim");
    expect(() => checkClaims([])).toThrow("missing claims");
    expect(checkClaims([a, claim(`${name}_2`, value)]).size).toBe(2);
  },
  { arbitrary: { runs } }
);
