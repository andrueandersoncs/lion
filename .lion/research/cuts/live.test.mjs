import invariant from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { verify } from "./language.mjs";
import { live } from "./live.mjs";
import { explicit, inspect } from "./oracle.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
invariant.ok(Number.isSafeInteger(runs) && runs > 0);
const options = { arbitrary: { runs } };
const memo = new Map();
function scenario(price, fee, shape) {
  const key = JSON.stringify([price, fee, shape]);
  if (!memo.has(key)) {
    const supports = [
      [],
      [[]],
      [[0], [1]],
      [[1, 0, 0]],
      [
        [0, 1],
        [1, 2],
      ],
      [[0, 1], []],
    ][shape];
    const question = { prices: [price, fee, price], supports };
    memo.set(key, { question, result: live(question) });
  }
  return memo.get(key);
}
const range = (maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));
it.prop(
  "one authored question supplies a proof, every cheapest edit and an unchanged original after each preview",
  { price: range(4), fee: range(4), shape: range(5) },
  ({ price, fee, shape }) => {
    const { question, result } = scenario(price + 1, fee + 1, shape);
    const { candidate, previews, before } = result;
    expect(verify(question, candidate)).toBe(true);
    expect(inspect(question, candidate, explicit(question))).toBe(true);
    expect(previews).toHaveLength(candidate.cuts.length);
    expect(before.answer.length).toBe(Number(question.supports.length > 0));
    for (const { edits, after } of previews) {
      expect(after).toEqual({ answer: [], clear: [{}], monitored: [{}] });
      expect(
        edits.reduce((bill, edit) => bill + question.prices[edit[1][1]], 0)
      ).toBe(candidate.price);
    }
  },
  options
);

it.prop(
  "an unconditional rule keeps an empty proof support distinct from failure",
  { price: range(4), extra: Schema.Boolean },
  ({ price, extra }) => {
    const { result } = scenario(price + 1, 1, extra ? 5 : 1);
    expect(result.candidate.status).toBe("impossible");
    expect(result.candidate.learned.at(-1)).toEqual([]);
    expect(result.candidate.cuts).toEqual([]);
    expect(scenario(price + 1, 1, 0).result.candidate.cuts).toEqual([[]]);
  },
  options
);
