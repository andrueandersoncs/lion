import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { checkKeys } from "./keys.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new Error("Invalid LION_RUNS");
}
it.prop(
  "a visible research source and claim cannot share an item id",
  { n: Schema.Int },
  ({ n }) => {
    const source = { kind: "research", id: `paper${n}`, category: "source" };
    const claim = { ...source, category: "claim" };
    expect(() => checkKeys([source, claim])).toThrow("Duplicate project item");
    expect(() => checkKeys([claim, source])).toThrow("Duplicate project item");
    expect(() => checkKeys([])).toThrow("No project items");
    expect(checkKeys([source, { ...claim, id: `result${n}` }])).toBe(2);
    expect(checkKeys([source, { ...claim, kind: "goal" }])).toBe(2);
  },
  { arbitrary: { runs } }
);
