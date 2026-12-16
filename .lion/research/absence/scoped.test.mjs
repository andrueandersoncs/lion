import { expect, it } from "@effect/vitest";
import { createSession, evalLionSync } from "@lionlang/core";
import { Schema } from "effect";
import { judge, probe } from "./clients.mjs";
import { coverageProgram, positive, programs } from "./scoped.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
// Include the other singleton and both orders of the doubleton. The native
// worker comparison separately checks exact steps in fresh processes.
const cache = new Map();
it.prop(
  "one premise edit preserves the surrounding rule and exposes a specific witness",
  {
    helper: Schema.Boolean,
    first: Schema.Boolean,
    second: Schema.Boolean,
    reverse: Schema.Boolean,
    request: Schema.Literals(["matched", "exhausted"]),
  },
  ({ helper, first, second, reverse, request }) => {
    const ids = [0, 1].filter((i) => [first, second][i]);
    if (reverse) {
      ids.reverse();
    }
    const { native, projected } = programs(request, helper, ids);
    expect(projected).toEqual(native);
    const original = programs("exhausted", helper, ids).native;
    expect(projected.slice(0, -1)).toEqual(original.slice(0, -1));
    const oldRule = original.at(-1);
    const matched = request === "matched";
    expect(projected.at(-1)).toEqual(
      matched ? [...oldRule.slice(0, 3), oldRule[3][1]] : oldRule
    );
    const key = JSON.stringify(projected);
    if (!cache.has(key)) {
      cache.set(
        key,
        probe(createSession, helper, ids, undefined, undefined, projected)
      );
    }
    const row = cache.get(key);
    const j = judge(row, matched);
    expect(j.query && j.preview && j.restored && j.valid).toBe(true);
    expect(matched ? positive(row) : j.evidence && j.proof).toBe(true);
    for (const mode of ["family", "ordered"]) {
      const p = row[mode];
      expect(j[mode].verified).toBe(true);
      expect(p.price).toBe(
        matched
          ? Number(!(first || second))
          : Number(first) + 3 * Number(second)
      );
      expect(p.replay).toEqual({
        answer: [{}],
        rows: (matched ? (ids.length ? ids : [0]) : []).map((id) => ({ id })),
        other: [{}],
      });
    }
    if (matched) {
      const altered = structuredClone(row);
      altered.why.because = [];
      // A matching proof and verdict with no reason is insufficient.
      if (ids.length) {
        altered.proof.proof = altered.why;
      } else {
        altered.proof.reason = altered.why;
      }
      expect(positive(altered)).toBe(false);
    }
  },
  options
);

const sets = new Map();
it.prop(
  "the ordinary coverage program distinguishes equal sets from a missing root visit",
  {
    n: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 })),
    reverse: Schema.Boolean,
  },
  ({ n, reverse }) => {
    const names = ["root", ...Array.from({ length: n }, (_, i) => `step${i}`)];
    if (reverse) {
      names.reverse();
    }
    const k = JSON.stringify(names);
    if (!sets.has(k)) {
      sets.set(k, evalLionSync(coverageProgram(names)));
    }
    const out = sets.get(k);
    expect(out.equal).toEqual([]);
    expect(out.withdrawn).toEqual(["root"]);
    expect(out.proof.proved).toBe(true);
    expect(out.valid).toBe(true);
    expect(out.proof.proof.absent).toEqual(["missing", "?p"]);
  },
  options
);
