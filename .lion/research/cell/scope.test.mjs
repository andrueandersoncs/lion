import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { evalLionSync as source } from "../../../packages/core/src/index.ts";
import { capture, evidence, minimum, overwrite, scope } from "./scope.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const built = scope();
const fresh = scope(source);

it.prop(
  "outer thunks preserve computed names for guard, read, write and escaped closure",
  {
    id: Schema.Literals(["slot", "guard", "pass", "reject"]),
    cut: int(0, 59),
    n: int(-1000, 1000),
    yes: Schema.Boolean,
  },
  ({ id, cut, n, yes }) => {
    const row = capture(id, 1 + (cut % (id.length - 1)), n, yes);
    const outer = { now: n, escaped: true, guarded: true, outer: n + 1 };
    expect(row.native).toEqual(outer);
    expect(row.lifted).toEqual(outer);
    expect(row.inline).toEqual(
      id === "slot"
        ? { now: null, escaped: false, guarded: false, outer: n }
        : outer
    );
    expect(built.slot[Number(yes)]).toEqual(fresh.slot[Number(yes)]);
  },
  options
);

it.prop(
  "writing false to the computed name saved can run an otherwise skipped error",
  { cut: int(1, 4), value: Schema.Boolean },
  ({ cut, value }) => {
    expect(overwrite(cut, value)).toEqual({
      native: value,
      bind: value || {
        error: "IndexOutOfBoundsError",
        message: "Index 0 is outside a list of length 0.",
      },
      inline: value,
      lifted: value,
    });
    const key = value ? "unchanged" : "saved";
    expect(built[key]).toEqual(fresh[key]);
  },
  options
);

it.prop(
  "each executed lambda costs one step beyond the chosen identity call",
  { yes: Schema.Boolean, prefix: int(0, 4) },
  ({ yes, prefix }) => {
    expect(minimum(yes, prefix)).toEqual({
      native: prefix + 1,
      bind: prefix + 2,
      inline: prefix + 2,
      lifted: prefix + 4,
    });
    expect(built.limits[Number(yes)]).toEqual(fresh.limits[Number(yes)]);
  },
  options
);

it.prop(
  "existential answers agree while the computed proof head or verdict differs",
  { present: Schema.Boolean, n: int(-1000, 1000), i: int(0, 1000) },
  ({ present, n, i }) => {
    const rows = evidence(present, n, `?u${i}`);
    for (const row of Object.values(rows)) {
      expect(row.query).toEqual(present ? [{}] : []);
    }
    expect(rows.native.value).toBe(present);
    expect(rows.native.head).toBeNull();
    expect(rows.native.proof.proved).toBe(present);
    expect(rows.bind.head).toBe("implies");
    expect(rows.bind.proof.proved).toBe(present);
    expect(rows.inline.value).toBe(false);
    expect(rows.inline.proof).toEqual({ proved: false });
    expect(rows.lifted).toEqual(rows.inline);
    const key = present ? "full" : "empty";
    expect(built[key]).toEqual(fresh[key]);
    expect(built.metrics).toEqual({
      capture: true,
      suspend: true,
      work: true,
      proof: true,
    });
  },
  options
);
