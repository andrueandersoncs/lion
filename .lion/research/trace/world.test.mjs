import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { basis, publicReading, read } from "./world.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}

it.prop(
  "unknown is preserved by a rule and lost when an empty query becomes Boolean false",
  { key: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 65_535 })) },
  ({ key }) => {
    const states = (kind, negative = true) =>
      read(basis(key, kind, negative)).map((x) => x.state);
    expect(states("odd")).toEqual(["open", "goal"]);
    expect(states("odd", false)).toEqual(["open", "open"]);
    expect(states("fact")).toEqual(["open", "open"]);
    expect(states("absent")).toEqual(["goal", "goal"]);
    expect(publicReading(key)).toEqual([[], []]);
  },
  { arbitrary: { runs }, timeout: 120_000 }
);
