import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { oracle, problem } from "./oracle.mjs";
import { search, verify } from "./solve.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Bad run count");
}
const options = { arbitrary: { runs } };
const int = (m) =>
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: m }));
const slots = [0, 1, 2, 3];
it.prop(
  "positive existential joins need a hit on every possible complete path",
  { edges: int(15), starts: int(3), ends: int(3), swap: Schema.Boolean },
  ({ edges, starts, ends, swap }) => {
    const facts = [];
    for (const x of [0, 1]) {
      if (starts & (2 ** x)) {
        facts.push(["s", x]);
      }
      if (ends & (2 ** x)) {
        facts.push(["t", x]);
      }
      for (const y of [0, 1]) {
        if (edges & (1 << (x * 2 + y))) {
          facts.push(["e", x, y]);
        }
      }
    }
    if (swap) {
      facts.reverse();
    }
    const plan = {
      columns: { s: 1, t: 1, e: 2 },
      facts,
      goal: [
        "exists",
        ["?x", "?y"],
        ["and", ["s", "?x"], ["e", "?x", "?y"], ["t", "?y"]],
      ],
    };
    const paths = [];
    for (const [i, [name, x, y]] of facts.entries()) {
      if (name !== "e") {
        continue;
      }
      const first = facts.findIndex(([op, z]) => op === "s" && z === x);
      const last = facts.findIndex(([op, z]) => op === "t" && z === y);
      if (first !== -1 && last !== -1) {
        paths.push([first, i, last]);
      }
    }
    const expected = oracle(facts.length, paths);
    const result = search(plan);
    expect(verify(plan, result)).toBe(true);
    expect(result.cuts).toStrictEqual(expected.cuts);
    expect(result.cost).toEqual(expected.cost);
  },
  options
);

it.prop(
  "every smaller work allowance is incomplete and editing the result cannot certify it",
  { mask: int(65_535), limit: int(64) },
  ({ mask, limit }) => {
    const family = Array.from({ length: 16 }, (_, i) => i)
      .filter((i) => mask & (1 << i))
      .map((i) => slots.filter((j) => i & (1 << j)));
    const p = problem(4, family);
    const r = search(p);
    expect(verify(p, r)).toBe(true);
    expect(r.cuts).toEqual(oracle(4, family).cuts);
    const shorter = search(p, limit % r.visits);
    expect(shorter.complete).toBe(false);
    expect(verify(p, { ...r, tree: shorter.tree })).toBe(false);
    expect(verify(p, { ...r, pending: true })).toBe(false);
    expect(verify(p, { ...r, cuts: [...r.cuts, []] })).toBe(false);
    expect(verify({ ...p, goal: ["not", p.goal] }, r)).toBe(false);
    expect(verify(p, r)).toBe(true);
  },
  options
);
it.prop(
  "a string is not a tuple and an unrecognized input cannot receive a proof",
  { n: int(9) },
  ({ n }) => {
    const x = String(n);
    const p = { columns: { r: 1 }, facts: [["r", x]], goal: ["r", x] };
    const r = search(p);
    for (const q of [
      { ...p, facts: [`r${x}`] },
      { ...p, notes: [] },
      { ...p, columns: ["r"] },
      { ...p, facts: `r${x}` },
    ]) {
      expect(() => search(q)).toThrow();
      expect(verify(q, { ...r, basis: JSON.stringify(q) })).toBe(false);
    }
    expect(verify(p, r)).toBe(true);
  },
  options
);
