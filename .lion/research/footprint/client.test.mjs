import { expect, it } from "@effect/vitest";
import { createSession } from "@lionlang/core";
import { Schema } from "effect";
import { client, inspect, probe, programs } from "./client.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const mask = Schema.Literals([0, 1, 2, 3, 4, 5, 6, 7]);
const schedules = [
  [2, 3, 5],
  [1, 1, 1],
  [5, 3, 1],
];
const correct = {
  answer: true,
  evidence: true,
  hypothetical: true,
  withdrawal: true,
  plan: true,
  replay: true,
};
const results = new Map();
it.prop(
  "the selected witness can stay fixed while additional reports change the verified optimum",
  { mask, schedule: Schema.Literals([0, 1, 2]) },
  ({ mask, schedule }) => {
    const prices = schedules[schedule];
    const key = 8 * schedule + mask;
    if (!results.has(key)) {
      results.set(key, probe(programs(mask, prices)));
    }
    const row = results.get(key);
    expect(inspect(row, mask, prices)).toEqual(correct);
    expect(row.price).toBe(
      mask & 1
        ? prices[1] + (mask & 2 ? prices[0] : 0) + (mask & 4 ? prices[2] : 0)
        : 0
    );
    expect(row.evidence.facts?.[0]?.[2]).toBe(
      mask & 1 ? (mask & 2 ? 10 : 20) : undefined
    );
    const damaged = {
      ...row,
      evidence: { ...row.evidence, proved: !row.evidence.proved },
      preview: row.preview.length
        ? []
        : row.answer.concat({ device: "router" }),
      price: row.price + 1,
      replay: { ...row.replay, monitored: [] },
      withdraw: { ...row.withdraw, valid: !row.withdraw.valid },
    };
    expect(inspect(damaged, mask, prices)).toEqual({
      answer: true,
      evidence: false,
      hypothetical: false,
      withdrawal: false,
      plan: false,
      replay: false,
    });
  },
  options
);

let table;
it.prop(
  "adding source 10 changes a positive proof, adding 30 only changes the repair and sometimes the preview",
  { mask },
  ({ mask }) => {
    table ??= client();
    expect(table.checks).toEqual(correct);
    const { rows } = table;
    const row = rows[mask];
    for (const bit of [2, 4]) {
      const next = rows[mask ^ bit];
      expect(next.answer).toEqual(row.answer);
      expect(
        JSON.stringify(next.evidence) === JSON.stringify(row.evidence)
      ).toBe(bit === 4 || !(mask & 1));
      expect(next.price === row.price).toBe(!(mask & 1));
      expect(next.preview.length).toBe(
        Number(Boolean(mask & 1 && (mask ^ bit) & 6))
      );
    }
    expect(row.withdraw.answer).toEqual(row.answer);
    expect(row.withdraw.valid).toBe((mask & 3) === 1);
    expect(row.replay.answer).toEqual([]);
  },
  options
);

// A definition scoped to a begin does not bind a later evalSync. A test
// split at that boundary could report a lost witness even without a change.
const scopes = new Map();
it.prop(
  "a witness survives the no-op withdrawal when explicitly passed across separate evaluations",
  { mask: Schema.Literals([1, 5]) },
  ({ mask }) => {
    if (!scopes.has(mask)) {
      const s = createSession();
      const { combined } = programs(mask);
      const { before, withdraw } = s.evalSync(combined);
      scopes.set(mask, {
        scoped: withdraw.valid,
        name: s.evalSync("prior"),
        missing: s.evalSync(["proof/valid?", "prior"]),
        supplied: s.evalSync(["proof/valid?", ["quote", before.evidence]]),
      });
    }
    expect(scopes.get(mask)).toEqual({
      scoped: true,
      name: "prior",
      missing: false,
      supplied: true,
    });
  },
  options
);
