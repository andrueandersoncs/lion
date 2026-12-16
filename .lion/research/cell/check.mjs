import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { evalLionSync as run } from "../../../packages/core/src/index.ts";
import { close } from "../term/closure.mjs";
import { bind, cell } from "./language.mjs";

const reference = (g, t, f) => ["cond", [g, t], [true, f]];
const suspended = (g, t, f) => cell(g, t, f, true);
const variants = { reference, bind, cell, suspended };
const atom = (x) => ["read", ["quote", x]];
export function emit(tree, choose, output) {
  let i = 0;
  function branch() {
    const name = tree[i++];
    if (name === "0" || name === "1") {
      const value = name === "1";
      return output ? ["take", value] : value;
    }
    invariant.ok(["x", "y", "z"].includes(name));
    return choose(atom(name), branch(), branch());
  }
  const t = branch();
  invariant.equal(i, tree.length);
  return t;
}
const err = new Error("denied reply");
export function trial(program, word, fail, values, remember = false) {
  const calls = [];
  let result;
  const seen = new Map();
  function read(name) {
    if (remember && seen.has(name)) {
      return seen.get(name);
    }
    calls.push(name);
    if (calls.length === fail) {
      throw err;
    }
    const v = Boolean((word >>> (calls.length - 1)) & 1);
    seen.set(name, v);
    return v;
  }
  function take(b) {
    calls.push(b);
    if (calls.length === fail) {
      throw err;
    }
    return values[Number(b)];
  }
  try {
    result = run(program, { environment: { read, take } });
  } catch (e) {
    invariant.equal(e, err);
    return { calls, error: true };
  }
  return { calls, result };
}
export const tests = Object.keys(variants);
export const at = (tree, k, payload = false) =>
  emit(tree, variants[k], payload);
const sum = (t) => (Array.isArray(t) ? t.reduce((s, a) => s + sum(a), 0) : 1);
const control = (x) =>
  Array.isArray(x)
    ? Number(["cond", "implies"].includes(x[0])) +
      x.reduce((s, y) => s + control(y), 0)
    : 0;
const count = (t) => ({
  symbols: sum(t),
  tests: control(t),
  bytes: Buffer.byteLength(JSON.stringify(t)),
});
const add = (old, t) => {
  for (const [name, cost] of Object.entries(count(t))) {
    old[name] = (old[name] ?? 0) + cost;
  }
};
export function experiment() {
  const trees = close(["cond"], true);
  const subset = close(["implies"], true);
  const values = [
    { chosen: "left", x: [null, 0] },
    { chosen: "right", x: [1, false] },
  ];
  const results = {};
  for (const output of [false, true]) {
    const alternatives = tests.filter((k) => !(k === "bind" && output));
    const costs = Object.fromEntries(alternatives.map((k) => [k, {}]));
    const hash = createHash("sha256");
    let trials = 0,
      rejections = 0,
      comparisons = 0,
      excluded = 0;
    for (const tree of trees.keys()) {
      const programs = alternatives.map((k) => {
        const t = at(tree, k, output);
        add(costs[k], t);
        if (k !== "reference") {
          invariant.ok(!JSON.stringify(t).includes('"cond"'));
        }
        return t;
      });
      if (!subset.has(tree)) {
        excluded++;
      }
      for (let word = 0; word < 4; word++) {
        for (let fail = 0; fail <= (output ? 3 : 2); fail++) {
          const [original, ...rest] = programs.map((t) =>
            trial(t, word, fail, values)
          );
          for (const row of rest) {
            invariant.deepEqual(row, original);
            comparisons++;
          }
          trials++;
          if (original.error) {
            rejections++;
          }
          hash.update(JSON.stringify([tree, word, fail, original]));
        }
      }
    }
    results[output ? "payload" : "boolean"] = {
      size: trees.size,
      excluded,
      trials,
      rejections,
      comparisons,
      costs,
      digest: hash.digest("hex"),
    };
  }
  const repeated = at("xx100", "reference");
  const local = trial(at("xx100", "bind"), 1, 0, values);
  const naive = trial(repeated, 1, 0, values, true);
  invariant.deepEqual(trial(repeated, 1, 0, values), local);
  const typed = bind(true, ["take", true], ["take", false]);
  let failure;
  try {
    run(typed, { environment: { take: (v) => values[Number(v)] } });
  } catch (e) {
    invariant.equal(e._tag, "LogicError");
    failure = e.message;
  }
  const { boolean: b, payload: p } = results;
  return {
    results,
    local,
    naive,
    failure,
    metrics: {
      all:
        b.size === 590 &&
        p.size === 590 &&
        b.excluded === 90 &&
        p.excluded === 90 &&
        b.rejections > 0 &&
        p.rejections > 0,
      repeat:
        !local.result &&
        naive.result &&
        local.calls.length === 2 &&
        naive.calls.length === 1,
      payload: p.comparisons === 18_880 && p.rejections > 0,
      growth: [b, p].every((r) =>
        Object.entries(r.costs).every(
          ([k, c]) => k === "reference" || c.symbols > r.costs.reference.symbols
        )
      ),
    },
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(experiment()));
}
