import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { ordinary, symbolic } from "./pattern.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const value = Schema.Int.check(
  Schema.isBetween({ minimum: -100, maximum: 100 })
);

it.prop(
  "match constructs a handler before applying the schema, including on rejection",
  { key: value, offset: value },
  ({ key, offset }) => {
    for (const n of [key, key + (offset || 1)]) {
      const { match, direct, prebound } = ordinary(n, key);
      const answer = n === key;
      const tail = answer ? ["body"] : ["fallback", "default"];
      expect(match).toEqual({
        answer,
        events: ["subject", "schema", "handler", "test", ...tail],
      });
      expect(prebound).toEqual(match);
      expect(direct).toEqual({
        answer,
        events: [
          "subject",
          "schema",
          "test",
          ...(answer ? ["handler"] : []),
          ...tail,
        ],
      });
    }
  },
  options
);

it.prop(
  "integer query skips the unreachable nonfunction but refuses it when reachable",
  { bad: value, fallback: Schema.Boolean },
  ({ bad, fallback }) => {
    const skipped = symbolic(bad, false, fallback);
    expect(skipped.closed.error).toContain(`${bad} is not a function`);
    expect(skipped.preboundClosed).toBe(fallback);
    expect(skipped.query).toEqual(fallback ? [{}] : []);

    const reached = symbolic(bad, true, fallback);
    expect(reached.closed).toEqual(skipped.closed);
    expect(reached.query.error).toContain(
      `solver cannot reason about a call of ${bad}:`
    );
    const repaired = symbolic(["lambda", ["v"], !fallback], true, fallback);
    expect(repaired.closed).toBe(!fallback);
    expect(repaired.query).toEqual(fallback ? [] : [{}]);
  },
  options
);
