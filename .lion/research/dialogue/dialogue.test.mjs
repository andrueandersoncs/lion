import invariant from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { brute, worlds } from "../maxima/oracle.mjs";
import { explore } from "./client.mjs";
import { check, discover } from "./dialogue.mjs";
import { inspect } from "./oracle.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
invariant.ok(Number.isSafeInteger(runs) && runs > 0);
const options = { arbitrary: { runs } };
const between = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const cases = {
  n: between(1, 5),
  seed: between(0, 1023),
  x: between(0, 31),
  y: between(0, 31),
};
function task({ n, seed, x, y }) {
  return (read) => {
    const bit = read(x % n);
    if (!bit) {
      return read(y % n);
    }
    if (read(x % n) !== bit) {
      throw new Error("State changed");
    }
    if (seed % 2 === 0) {
      return bit;
    }
    return read((x + seed) % n) !== read((y + seed) % n);
  };
}
const yes = (row) => row.result === true;
it.prop(
  "discover every complete ordered record once, including a repeated observation",
  cases,
  (v) => {
    const { proof, t } = inspect(v.n, task(v));
    const all = t.replies.map((r) => JSON.stringify(r.value));
    expect(proof.records.length).toBe(new Set(all).size);
    expect(
      proof.records.some((x) => new Map(x.events).size < x.events.length)
    ).toBe(true);
    const reversed = { ...proof, records: proof.records.toReversed() };
    const q = check(v.n, task(v), reversed);
    expect(t.xs.map((w) => q.at(w))).toEqual(t.replies.map((r) => r.value));
  },
  options
);
it.prop(
  "a partial assignment suffices precisely when every agreeing run returns true",
  cases,
  (v) => {
    const { t, database } = inspect(v.n, task(v));
    const world = t.xs[v.x % t.xs.length];
    const keys = t.xs[v.y % t.xs.length];
    const info = keys.map((i) => [i, world.includes(i)]);
    const answers = t.xs.flatMap((xs, i) =>
      info.every(([k, b]) => xs.includes(k) === b)
        ? [yes(t.replies[i].value)]
        : []
    );
    expect(database.decide(info, yes)).toEqual({
      guaranteed: answers.every(Boolean),
      possible: answers.some(Boolean),
    });
  },
  options
);
it.prop(
  "minimum positive price from an arbitrary current assignment, fixing protected coordinates",
  cases,
  (v) => {
    const { t, database } = inspect(v.n, task(v));
    const initial = t.xs[v.x % t.xs.length];
    const locked = t.xs[v.y % t.xs.length];
    const prices = Array.from(
      { length: v.n },
      (_, i) => 1 + ((i * v.seed) % 5)
    );
    expect(database.edit(initial, prices, yes, locked)).toEqual(
      brute(t, initial, prices, yes, locked)
    );
  },
  options
);
it.prop(
  "each omission, repetition in place of an equally likely branch and changed result is rejected",
  cases,
  (v) => {
    const run = task(v),
      p = discover(v.n, run);
    const index = v.seed % p.records.length;
    expect(p.records.length).toBeGreaterThan(1);
    const attempt = (records) => check(v.n, run, { ...p, records });
    expect(() => attempt(p.records.toSpliced(index, 1))).toThrow();
    const r = p.records[index];
    const duplicate = p.records[(index + 1) % p.records.length];
    expect(() => attempt(p.records.with(index, duplicate))).toThrow();
    expect(() =>
      attempt(p.records.with(index, { ...r, result: !r.result }))
    ).toThrow();
    expect(() =>
      attempt(p.records.with(index, { ...r, events: r.events.slice(1) }))
    ).toThrow();
    const other = discover(v.n, (read) => read(0));
    const row = other.records[index % 2];
    expect(() => attempt([row, row])).toThrow();
    expect(() =>
      check(v.n, (read) => read(0), { ...other, records: [row, row] })
    ).toThrow();
  },
  options
);
it.prop(
  "truncation is unknown, malformed inputs cannot establish a proof",
  cases,
  (v) => {
    const run = task(v),
      p = discover(v.n, run);
    const short = discover(v.n, run, v.x % p.records.length);
    expect(short.status).toBe("unknown");
    expect(() => check(v.n, run, short)).toThrow();
    expect(() => discover(v.n, (read) => read(v.n))).toThrow();
    expect(() => discover(v.n, () => Number.NaN)).toThrow();
    expect(() =>
      check(v.n, run, p).decide(
        [
          [0, true],
          [0, false],
        ],
        yes
      )
    ).toThrow();
  },
  options
);
it.prop(
  "the service preserves observed step refusals separately from a returned false value",
  cases,
  (v) => {
    const input = {
      bits: v.n,
      program: ["read-bit", v.seed % v.n],
      start: worlds(v.n)[v.x % 2 ** v.n],
    };
    const done = explore({ ...input, maxSteps: 1 });
    expect(done.actual.result.returned).toBe(
      input.start.includes(v.seed % v.n)
    );
    const refused = explore({ ...input, maxSteps: 0 });
    expect(refused.actual.result.stopped._tag).toBe("ResourceLimitError");
    expect(Object.hasOwn(refused.actual.result, "returned")).toBe(false);
    expect(explore({ ...input, limit: 0 })).toEqual({
      status: "unknown",
      calls: 0,
    });
  },
  options
);
it.prop(
  "public key order survives nested records and copied evidence",
  cases,
  (v) => {
    const run = (read) => ({ payload: [{ a: v.x, b: read(v.y % v.n) }] });
    const proof = discover(v.n, run);
    const fresh = check(v.n, run, proof);
    const want = (row) => Object.keys(row.result.payload[0])[0] === "a";
    const prices = Array.from({ length: v.n }, () => 1);
    const row = proof.records[v.seed % proof.records.length];
    const { a, b } = row.result.payload[0];
    row.result.payload[0] = { b, a };
    expect(() => check(v.n, run, proof)).toThrow();
    expect(fresh.decide([], want)).toEqual({
      possible: true,
      guaranteed: true,
    });
    expect(fresh.edit([], prices, want)).toEqual({ cost: 0, sets: [[]] });
    expect(() => fresh.edit([], prices, async () => false)).toThrow();
    expect(() => fresh.decide([[0, true, v.seed]], want)).toThrow();
  },
  options
);
