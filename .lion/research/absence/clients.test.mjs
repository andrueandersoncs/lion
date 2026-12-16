import { expect, it } from "@effect/vitest";
import { createSession } from "@lionlang/core";
import { Schema } from "effect";
import { expected, judge, probe, scenario } from "./clients.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const prices = Schema.Literals([1, 2]);
const fields = {
  helper: Schema.Boolean,
  first: Schema.Boolean,
  second: Schema.Boolean,
  reverse: Schema.Boolean,
  a: prices,
  b: prices,
};
const samples = new Map();
// At most 2 rule shapes × 5 ordered initial subsets × 4 price pairs.
it.prop(
  "a held item stays unavailable until the last of its own holds is withdrawn",
  fields,
  ({ helper, first, second, reverse, a, b }) => {
    const ids = [0, 1].filter((i) => [first, second][i]);
    if (reverse) {
      ids.reverse();
    }
    const costs = [a, b, 7, 11];
    const key = JSON.stringify([helper, ids, costs]);
    if (!samples.has(key)) {
      samples.set(key, probe(createSession, helper, ids, undefined, costs));
    }
    const row = samples.get(key);
    const actual = judge(row, false, costs);
    const price = Number(first) * a + Number(second) * b;
    const expectedPlan = {
      price,
      proposed: true,
      verified: true,
      replayed: true,
    };
    expect(actual).toEqual({
      query: true,
      evidence: true,
      preview: true,
      restored: true,
      proof: true,
      valid: true,
      ordered: expectedPlan,
      family: expectedPlan,
    });
    expect(row.answer).toEqual(first || second ? [] : [{}]);
    expect(row.preview).toEqual(first && !second ? [{}] : []);
    if (helper && ids.length) {
      expect(row.why.because[0].but.because[0].fact).toEqual([
        "hold",
        1,
        Math.min(...ids),
      ]);
    }
    if (helper && first && second) {
      const swapped = structuredClone(row);
      swapped.why.because[0].but.because[0].fact[2] = 1;
      expect(judge(swapped, false, costs).evidence).toBe(false);
    }
    // A plausible total alone cannot recover a changed signed explanation,
    // a refused plan or a replayed world with the wrong answer.
    const altered = {
      ...row,
      why: { fact: ["clear", 1], because: [] },
      family: { ...row.family, verify: false },
      ordered: {
        ...row.ordered,
        replay: { ...row.ordered.replay, answer: [] },
      },
    };
    const check = judge(altered, false, costs);
    expect(check.evidence).toBe(false);
    expect(check.family.proposed).toBe(true);
    expect(check.family.verified).toBe(false);
    expect(check.ordered.verified).toBe(true);
    expect(check.ordered.replayed).toBe(false);
  },
  options
);
it.prop(
  "complementing the sign changes the required edits without making unrelated writes helpful",
  fields,
  ({ helper, first, second, a, b }) => {
    const ids = [0, 1].filter((i) => [first, second][i]);
    const { edits } = scenario(helper, ids, [a, b, 7, 11]);
    const positive =
      first || second
        ? { price: 0, winners: [[]] }
        : {
            price: Math.min(a, b),
            winners: [...(a <= b ? [["0"]] : []), ...(b <= a ? [["1"]] : [])],
          };
    for (const changes of [edits, edits.slice(0, 2)]) {
      expect(expected(ids, changes, true)).toEqual(positive);
      expect(expected(ids, changes, false)).toEqual({
        price: ids.reduce((s, i) => s + [a, b][i], 0),
        winners: [ids.map(String)],
      });
    }
  },
  options
);
