import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { observe } from "./client.mjs";
import {
  branch,
  close,
  operators,
  readout,
  targets,
  verify,
} from "./closure.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 90_000 };
const n = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 65_535 }));
const atom = Schema.Literals(["x", "y", "z"]);
const base = (s) => [true, false, "x", "y", "z"][s % 5];
const bits = (items, mask) => items.filter((_, i) => mask & (1 << i));
const structure = (op, x, y, z) => [
  op,
  ...[x, y, z].slice(
    0,
    ["not", "was"].includes(op) ? 1 : op === "cond" ? 3 : 2
  ),
];
const sample = (s) =>
  structure(operators[s % 6], base(s >>> 3), base(s >>> 6), base(s >>> 9));
const cache = new Map();
const get = (s, mode) => {
  const k = (s % 64) + (mode ? 64 : 0);
  if (!cache.has(k)) {
    cache.set(k, close(bits(operators, s), mode));
  }
  return cache.get(k);
};
it.prop(
  "composing decision trees retains exactly the reachable requests at the depth cutoff",
  { a: n, b: n, c: n },
  ({ a, b, c }) => {
    const terms = [sample(a), sample(b), sample(c)];
    const branches = terms.map((t) => readout(t, true));
    expect(branch(...branches)).toEqual(readout(["cond", ...terms], true));
  },
  options
);
it.prop(
  "an unreachable deep request is erasable and a reachable one remains too deep",
  { atom, b: Schema.Boolean, depth: n },
  ({ atom, b, depth }) => {
    let term = atom;
    for (let i = 0; i < 2 + (depth % 20); i++) {
      term = ["and", atom, term];
    }
    expect(readout(term, true)).toBeNull();
    const skip = ["cond", b, b ? atom : term, b ? term : atom];
    expect(readout(skip, true)).toEqual(readout(atom, true));
    expect(readout(["cond", b, skip[3], skip[2]], true)).toBeNull();
  },
  options
);
it.prop(
  "closure retains every generated term of observable depth at most two and every static function",
  { seed: n, a: n, b: n, c: n },
  ({ seed, a, b, c }) => {
    const ops = bits(operators, seed);
    const build = (k, x, y, z) =>
      ops.length === 0 ? base(k) : structure(ops[k % ops.length], x, y, z);
    const t = build(
      seed,
      build(a, base(c), base(a), base(b)),
      build(b, base(a), base(b), base(c)),
      build(c, base(b), base(c), base(a))
    );
    for (const mode of [true, false]) {
      const v = readout(t, mode);
      if (v !== null) {
        expect(get(seed, mode).has(v)).toBe(true);
      }
    }
  },
  options
);
it.prop(
  "a removed literal or substituted operation invalidates a supplied certificate",
  { seed: n, index: n },
  ({ seed, index }) => {
    const ops = bits(operators, seed);
    const members = new Map(get(seed, true));
    const k = [...members.keys()][index % members.size];
    const former = members.get(k);
    members.set(k, k === "0");
    expect(() => verify(members, ops, true)).toThrow();
    members.set(k, former);
    members.delete("1");
    expect(() => verify(members, ops, true)).toThrow();
  },
  options
);
it.prop(
  "public evaluation observes the same order and the same callback failure as the witness",
  { seed: n, index: n, fail: n },
  ({ seed, index, fail }) => {
    const m = get(seed, true);
    const term = [...m.values()][index % m.size];
    expect(observe(term, seed >>> 6, fail % 3, true)).toEqual(
      observe(term, seed >>> 6, fail % 3, false)
    );
  },
  options
);
it.prop(
  "unary or binary connectives cannot supply a choice between opposite tests or two different tests",
  { atom, seed: n },
  ({ atom, seed }) => {
    const right = seed % 2 ? ["not", atom] : { x: "y", y: "z", z: "x" }[atom];
    const key = readout(["cond", targets[seed % 5][1], atom, right], true);
    expect(get(31, true).has(key)).toBe(false);
    expect(get(32, true).has(key)).toBe(true);
  },
  options
);
