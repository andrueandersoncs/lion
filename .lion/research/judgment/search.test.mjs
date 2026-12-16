import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { beforeAll } from "vitest";
import { oracle, search, singleton } from "./search.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const n = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 20 }));
const kind = Schema.Literals(["accept", "reject", "error", "blocked"]);

beforeAll(() => {
  const result = oracle();
  const lengths = [0, 1, 2, 3, 4, 5, 6];
  const words = lengths.reduce((s, k) => s + 4 ** k, 0);
  const splits = lengths.reduce((s, k) => s + (k + 1) * 4 ** k, 0);
  // Every length has one all-reject word. Permuting the other three
  // labels yields equally many stops of each kind.
  const reject = lengths.length,
    accept = (words - reject) / 3;
  expect(result).toMatchObject({
    words,
    splits,
    singletons: 4,
    order: words - 5,
    stops: { accept, reject, blocked: accept, error: accept },
    paidFailures: 2 * accept,
  });
  expect(result.hiddenError).toBe(result.hiddenBlock);
  for (const count of [
    result.hiddenError,
    result.changedVerdict,
    result.changedWinner,
  ]) {
    expect(count).toBeGreaterThan(0);
  }
});
const row = Arbitrary.all([
  Arbitrary.schema(kind),
  Arbitrary.schema(n),
  Arbitrary.schema(Schema.Boolean),
]);
it.prop(
  "every issued event contributes its cost, trace and optional state update exactly once",
  {
    rows: Arbitrary.array(row, { maxLength: 18 }),
    seed: n,
  },
  ({ rows, seed }) => {
    const initial = { seed };
    const candidates = rows.map(([, value]) => ({ value }));
    const events = rows.map(([k, cost, update], i) => ({
      kind: k,
      cost,
      trace: [{ i }, cost],
      ...(update ? { state: { i } } : {}),
    }));
    const stop = events.findIndex((e) => e.kind !== "reject");
    const prefix = stop < 0 ? events : events.slice(0, stop + 1);
    const result = events[stop]?.kind ?? "reject";
    const at = result === "accept" ? stop : -1;
    const state = (xs) =>
      xs.findLast((e) => Object.hasOwn(e, "state"))?.state ?? initial;
    let calls = 0;
    const out = search(
      candidates,
      (w, s) => {
        expect(w).toBe(candidates[calls]);
        expect(s).toBe(state(prefix.slice(0, calls)));
        return events[calls++];
      },
      initial
    );
    expect(calls).toBe(prefix.length);
    expect(out.kind).toBe(result);
    expect(out.index).toBe(at);
    expect(out.witness).toBe(candidates[at] ?? null);
    expect(out.state).toBe(state(prefix));
    expect(out.cost).toBe(prefix.reduce((sum, e) => sum + e.cost, 0));
    expect(out.trace).toEqual(prefix.flatMap((e) => e.trace));
    expect(out.events.every((e, i) => e === prefix[i])).toBe(true);
    expect(out.events).toHaveLength(calls);
  },
  options
);

it.prop(
  "a plain JSON checker receives the exact first matching object and never observes the suffix",
  {
    count: n,
    selected: n,
  },
  ({ count, selected }) => {
    const first = { proof: [selected] },
      duplicate = structuredClone(first);
    const candidates = [
      ...Array.from({ length: count }, () => ({ proof: [] })),
      first,
      duplicate,
    ];
    const check = (w) => {
      if (w === duplicate) {
        throw new Error("Repeated accepted evidence");
      }
      return { kind: w.proof[0] === selected ? "accept" : "reject" };
    };
    const answer = search(candidates, check);
    expect(answer.witness).toBe(first);
    expect(answer.kind).toBe("accept");
    expect(answer.index).toBe(count);
    expect(answer.events).toHaveLength(count + 1);
    expect(singleton(first, check)).toEqual({
      ...answer,
      index: 0,
      events: [{ kind: "accept" }],
    });
  },
  options
);

it.prop(
  "an explicit undefined state replaces the old state and a failed request remains observable",
  {
    seed: n,
    stop: Schema.Literals(["blocked", "error"]),
  },
  ({ seed, stop }) => {
    const error = new Error(String(seed));
    const e = { kind: stop, error, cost: seed + 1, trace: ["pay", "ask"] };
    const out = search(
      [0, 1, 2],
      (x, s) => {
        if (x === 0) {
          expect(s).toBe(seed);
          return { kind: "reject", state: undefined };
        }
        expect(s).toBeUndefined();
        expect(x).toBe(1);
        return e;
      },
      seed
    );
    expect(out.events[1]).toBe(e);
    expect(out.events[1].error).toBe(error);
    expect(out.kind).toBe(stop);
    expect(out.cost).toBe(seed + 1);
    expect(out.trace).toEqual(e.trace);
    expect(out.state).toBeUndefined();
    let caught;
    try {
      singleton(null, () => {
        throw error;
      });
    } catch (x) {
      caught = x;
    }
    expect(caught).toBe(error);
  },
  options
);

it.prop(
  "malformed responses and overflow cannot count as rejection or success",
  {
    seed: n,
    kind,
  },
  ({ seed, kind }) => {
    for (const bad of [
      { kind: seed },
      { kind, cost: -seed - 1 },
      { kind, cost: seed + 0.5 },
      { kind, trace: seed },
    ]) {
      expect(() => singleton(seed, () => bad)).toThrow();
    }
    expect(() =>
      search([Number.MAX_SAFE_INTEGER, seed + 1], (cost) => ({
        kind: "reject",
        cost,
      }))
    ).toThrow(RangeError);
  },
  options
);
