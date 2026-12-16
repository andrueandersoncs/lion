import { resolve } from "node:path";
import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { bids, held } from "./held.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
beforeAll(async () => {
  const entry = resolve("packages/core/dist/index.mjs");
  // Checking the real baseline against the opposite tie policy must fail
  // independently on the scan, counterexamples and hypothetical winner.
  for (const reverse of [false, true]) {
    expect(await held(entry, reverse)).toMatchObject({
      scan: !reverse,
      guard: !reverse,
      withdraw: !reverse,
      refusal: true,
    });
  }
});

it.prop(
  "translating every bid shifts just the symbolic boundary while retaining each vendor and restoring the withdrawn offer",
  {
    greatest: Schema.Boolean,
    shift: Schema.Int.check(
      Schema.isBetween({ minimum: -10_000, maximum: 10_000 })
    ),
  },
  ({ greatest, shift }) => {
    const b = bids(evalLionSync, greatest, shift);
    const winner = greatest ? 90 : 240;
    expect(b).toEqual({
      direct: winner,
      grouped: [winner],
      before: [730],
      withdrawn: [winner],
      restored: [730],
      strict: greatest ? [] : [{ x: 12 + shift }],
      weak: greatest ? [{ x: 18 + shift }] : [],
      concrete: 240,
      payload: { error: "LogicError", unbounded: true, operation: true },
    });
  },
  { arbitrary: { runs } }
);
