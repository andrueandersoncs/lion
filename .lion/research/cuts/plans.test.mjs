import invariant from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { accepted, hiddenCase, plans, solve } from "./plans.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
invariant.ok(Number.isSafeInteger(runs) && runs > 0);
const options = { arbitrary: { runs } };
const between = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const cases = plans().cases;
const choice = between(0, cases.length - 1);

// Positive prices make every optimum irredundant. Assign each proof one
// removed fact, then charge a shared fact only once. This oracle enumerates
// the Cartesian product of witnesses instead of possible edited databases.
function witnesses({ supports, prices }) {
  let plans = [[]];
  for (const xs of supports) {
    plans = plans.flatMap((path) => xs.map((i) => [...path, i]));
  }
  const candidates = new Map();
  for (const path of plans) {
    const distinct = [...new Set(path)].sort((x, y) => x - y);
    candidates.set(
      JSON.stringify(distinct),
      distinct.reduce((s, i) => s + prices[i], 0)
    );
  }
  const best = Math.min(...candidates.values());
  return {
    best,
    all: [...candidates]
      .filter(([, cost]) => cost === best)
      .map(([key]) => key)
      .sort(),
  };
}
it.prop(
  "every minimum native price and every enumerated tie agrees with a choice of one withdrawal per proof",
  { choice },
  ({ choice }) => {
    const r = cases[choice];
    const { best, all } = witnesses(r);
    expect(r.price).toBe(best);
    expect(r.all.map((xs) => JSON.stringify(xs)).sort()).toEqual(all);
    expect(all).toContain(JSON.stringify(r.chosen));
    expect(accepted(r)).toBe(true);
  },
  options
);

it.prop(
  "a changed verification, replay, price or selected set cannot count as a successful plan",
  { choice, amount: between(1, 1000) },
  ({ choice, amount }) => {
    const r = cases[choice];
    for (const mutation of [
      { status: "incomplete" },
      { verified: false },
      { replay: false },
      { wrong: true },
      { price: r.price + amount },
      { chosen: [] },
      {
        all: r.all.filter(
          (xs) => JSON.stringify(xs) !== JSON.stringify(r.chosen)
        ),
      },
    ]) {
      expect(accepted({ ...r, ...mutation })).toBe(false);
    }
  },
  options
);

// A fixed question has 432 possible generated price vectors. Compute
// each distinct vector in fresh sessions once, then reuse only the observed
// immutable summary on repeat draws. No database is shared between worlds.
const pricesChecked = new Map();
it.prop(
  "the cheaper withdrawal can change cardinality without changing a rule or a proof",
  { left: between(1, 12), right: between(1, 12), difference: between(-1, 1) },
  ({ left, right, difference }) => {
    const sum = left + right;
    const prices = [left, sum + difference, right];
    const key = JSON.stringify(prices);
    if (!pricesChecked.has(key)) {
      pricesChecked.set(
        key,
        solve(
          [
            [0, 1],
            [1, 2],
          ],
          prices
        )
      );
    }
    const r = pricesChecked.get(key);
    expect(accepted(r)).toBe(true);
    expect(r.price).toBe(Math.min(sum, sum + difference));
    expect(r.all).toEqual(
      difference < 0 ? [[1]] : difference > 0 ? [[0, 2]] : [[1], [0, 2]]
    );
  },
  options
);

it.prop(
  "a top-level fact can stay fixed while the certificate it contains loses its basis",
  { id: between(1, 100_000) },
  ({ id }) => {
    const { implicit, explicit, witnessed } = hiddenCase(id);
    expect(witnessed).toBe(true);
    expect(implicit.proof.facts.map(([name]) => name)).toEqual(["issued"]);
    expect(explicit.proof.facts.map(([name]) => name)).toEqual([
      "grant",
      "issued",
    ]);
    expect(explicit.worlds).toEqual(implicit.worlds);
    const retained = implicit.worlds.filter((w) => w.issued);
    expect(retained.map((w) => [w.answer, w.valid, w.check])).toEqual([
      [false, false, false],
      [true, true, true],
    ]);
    for (const w of explicit.worlds) {
      expect(w.answer).toBe(w.grant && w.issued);
    }
  },
  options
);
