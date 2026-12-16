import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { induction, program } from "./induction.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const kind = Schema.Literals(["argMin", "argMax"]);
const small = Schema.Int.check(
  Schema.isBetween({ minimum: -512, maximum: 512 })
);

beforeAll(async () => {
  const report = await induction();
  expect(report.proofGap).toBe(true);
  expect(report.projection).toBe(true);
  expect(report.falseAccepts).toBe(6);
  expect(report.rejectedMatchingRows).toBe(6);
  expect(report.wrongRelationRejected).toBe(44);
  for (const row of report.rows) {
    for (const field of ["proved", "valid", "bound"]) {
      expect(row.current[field]).toBe(row.claim === "key");
      expect(row.payload[field]).toBe(row.fits);
    }
    expect(row.fits).toBe(
      row.claim === "value" || (row.claim === "key" && row.sample === "both")
    );
  }
}, 60_000);

// These properties characterize a defect of the unmodified executable.
// They must be revisited if rule induction starts returning the payload.
function check(expr, answer, proved, fits) {
  const result = evalLionSync(expr);
  expect(result.baseFits).toBe(true);
  expect(result.rows).toEqual([{ answer }]);
  expect(result.fits).toBe(fits);
  expect(result.proof.proved).toBe(proved);
  expect(result.valid).toBe(proved);
  expect(result.bound).toBe(proved);
  expect(result.wrong).toBe(false);
}

it.prop(
  "a singleton whose key differs from its answer separates the literal induction target from the actual row",
  {
    kind,
    key: small,
    value: small,
    same: Schema.Boolean,
    claim: Schema.Literals(["key", "value", "other"]),
  },
  ({ kind, key, value, same, claim }) => {
    const payload = same ? key : value;
    const target = { key, value: payload, other: 1000 }[claim];
    check(
      program(kind, key, payload, [[key, payload]], target),
      payload,
      key === target,
      payload === target
    );
  },
  options
);

it.prop(
  "two typed inputs separate key and payload schemas regardless of key direction, ties and input order",
  {
    kind,
    a: small,
    b: small,
    tie: Schema.Boolean,
    reverse: Schema.Boolean,
    checkKey: Schema.Boolean,
  },
  ({ kind, a, b, tie, reverse, checkKey }) => {
    const k = tie ? a : b;
    const rows = [
      [a, "red"],
      [k, "blue"],
    ];
    if (reverse) {
      rows.reverse();
    }
    const answer = (kind === "argMin" ? a < k : a > k) ? "red" : "blue";
    const key = "value/integer?",
      value = "value/string?";
    check(
      program(kind, key, value, rows, checkKey ? key : value),
      answer,
      checkKey,
      !checkKey
    );
  },
  options
);
