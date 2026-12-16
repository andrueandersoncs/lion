import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { authority } from "./authority.mjs";
import { live } from "./live.mjs";
import { samples, valid, wrap } from "./routes.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("LION_RUNS");
}
const options = { arbitrary: { runs, size: 24 } };
const int = (maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));
const bool = Schema.Boolean;
const inputs = Schema.Array(
  Schema.Struct({ signal: int(3), accept: bool, truth: bool })
).check(Schema.isMaxLength(32));
it.prop(
  "the greatest safe approval agrees with enumerating all 16 possible decisions",
  { inputs },
  ({ inputs }) => {
    const rule = authority(
      inputs,
      (x) => x.accept,
      (a, b) => a.signal === b.signal,
      (x) => x.truth
    );
    const allowed = new Set();
    for (let mask = 0; mask < 16; mask++) {
      const accepts = inputs.filter((x) => x.accept && mask & (1 << x.signal));
      if (accepts.every((x) => x.truth)) {
        for (const x of accepts) {
          allowed.add(x);
        }
      }
    }
    expect(inputs.filter(rule)).toEqual(inputs.filter((x) => allowed.has(x)));
    expect(rule({ signal: 4, truth: true, accept: true })).toBe(false);
  },
  options
);

const rows = Object.entries(samples());
it.prop(
  "JSON evidence under stacks of arrays and wrappers preserves replay and rejects a single damaged child",
  {
    index: int(rows.length - 1),
    frames: Schema.Array(bool).check(Schema.isMaxLength(7)),
  },
  ({ index, frames }) => {
    const [key, s] = rows[index];
    const nested = (w) =>
      frames.reduce((x, b) => (b ? wrap(x) : [s.witness, x]), w);
    expect(valid(nested(s.witness))).toBe(key !== "finite-exhaustion");
    expect(valid(nested(s.bad))).toBe(false);
    expect(valid(nested({ ...s.witness, vacuous: true }))).toBe(false);
    expect(valid(nested(s.witness), s.wrong)).toBe(false);
  },
  options
);
it.prop(
  "live withdrawal, restoration and an independent withdrawal preserve the right fact and conjunction",
  { n: int(1_000_000) },
  ({ n }) => {
    const { first, after, restored, unrelated, portable, portableGroup } =
      live(n);
    expect([
      first.bound,
      first.wrapped,
      first.group,
      first.array,
      first.other,
      portable,
      portableGroup,
    ]).toEqual(new Array(7).fill(true));
    expect(first.wrong || first.substitution || first.vacant).toBe(false);
    expect(restored).toEqual(first);
    expect(Object.keys(after).filter((k) => after[k])).toEqual(["other"]);
    expect(unrelated).toEqual({
      ...first,
      cases: false,
      group: false,
      other: false,
    });
  },
  options
);
