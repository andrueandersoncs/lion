import invariant from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { least, range, recover, reply, verify } from "./language.mjs";
import { brute, ordered, table, worlds } from "./oracle.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
invariant.ok(Number.isSafeInteger(runs) && runs > 0);
const options = { arbitrary: { runs } };
const between = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const inputs = {
  n: between(0, 5),
  a: between(0, 31),
  b: between(0, 31),
  c: between(0, 31),
  k: between(0, 31),
  s: between(0, 31),
  r: between(0, 31),
};
function setup({ n, a, b, c, k, s, r }) {
  const xs = worlds(n);
  const sample = (i) => xs[i % xs.length];
  const ask = ordered([a, b, c, k].map(sample));
  const actual = recover(n, ask);
  return { ask, actual, t: table(n, ask), start: sample(s), fixed: sample(r) };
}
it.prop(
  "one query per response maximum determines the whole ordered result",
  { ...inputs },
  (v) => {
    const { ask, actual, t } = setup(v);
    expect(t.failures).toEqual([]);
    expect(actual.calls).toBe(t.maxima.length);
    expect(t.xs.map((x) => reply(actual, x))).toEqual(t.replies);
    expect(verify(v.n, ask, actual.rows.toReversed())).toBe(true);
  },
  options
);
it.prop(
  "allowing arbitrary ties and protected facts matches exhaustive pricing",
  inputs,
  (v) => {
    const { actual, t, start, fixed } = setup(v);
    const prices = range(v.n).map((i) => 1 + ((i * v.k) % 3));
    const target = (j) => j !== t.askAt(start).value;
    expect(least(actual, start, prices, target, fixed)).toEqual(
      brute(t, start, prices, target, fixed)
    );
  },
  options
);
it.prop(
  "an isolated replacement contracts exactly at the required queries",
  inputs,
  (v) => {
    const { ask, start, actual } = setup(v);
    const change = (xs) =>
      xs.join() === start.join() ? { need: xs, value: "other" } : ask(xs);
    const ok = table(v.n, change).failures.length === 0;
    expect(ok).toBe(actual.rows.some((r) => r.top.join() === start.join()));
  },
  options
);
it.prop(
  "truncation and missing or duplicate certificate entries cannot authorize an answer",
  inputs,
  (v) => {
    const { ask, actual } = setup(v);
    const index = v.s % actual.calls;
    const less = recover(v.n, ask, actual.calls - 1);
    expect(less.status).toBe("unknown");
    expect(() => reply(less, [])).toThrow();
    expect(() => verify(v.n, ask, actual.rows.toSpliced(index, 1))).toThrow();
    expect(() =>
      verify(v.n, ask, [...actual.rows, actual.rows[index]])
    ).toThrow();
  },
  options
);
it.prop(
  "fully opaque readers keep all observations and permit no skipped query",
  inputs,
  (v) => {
    const ask = (xs) => ({ need: xs, value: xs.length > v.a });
    const q = recover(v.n, ask);
    expect(q.calls).toBe(2 ** v.n);
    expect(reply(q, range(v.n))).toStrictEqual(ask(range(v.n)));
  },
  options
);
it.prop(
  "a reply with an omitted positive dependency defeats sampling and its own verifier",
  inputs,
  (v) => {
    const n = v.n + 1,
      forgot = v.s % n;
    const ask = (xs) => ({ need: [], value: xs.includes(forgot) });
    const q = recover(n, ask);
    expect(verify(n, ask, q.rows)).toBe(true);
    expect(reply(q, [])).not.toEqual(ask([]));
  },
  options
);
it.prop(
  "reordering public keys, even inside an array, does not preserve an observation",
  inputs,
  (v) => {
    const ask = () => ({ need: [], value: [{ a: v.a, b: v.b }] });
    const q = recover(v.n, ask);
    expect(verify(v.n, ask, q.rows)).toBe(true);
    const bad = structuredClone(q.rows);
    bad[0].value = [{ b: v.b, a: v.a }];
    expect(() => verify(v.n, ask, bad)).toThrow();
    expect(() =>
      least(
        q,
        [],
        range(v.n).map(() => 1),
        async () => false
      )
    ).toThrow();
    const want = (values) => {
      values[0].a++;
      return true;
    };
    least(
      q,
      [],
      range(v.n).map(() => 1),
      want
    );
    expect(verify(v.n, ask, q.rows)).toBe(true);
  },
  options
);
