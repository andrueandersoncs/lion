import invariant from "node:assert/strict";
import { evalLionSync } from "../../../packages/core/src/index.ts";
import { close, execute, readout, targets } from "./closure.mjs";

export function lion(term) {
  if (typeof term === "boolean") {
    return term;
  }
  if (typeof term === "string") {
    return ["read", ["quote", term]];
  }
  const [op, ...args] = term;
  const items = args.map(lion);
  return op === "cond"
    ? ["cond", [items[0], items[1]], [true, items[2]]]
    : [op, ...items];
}
const denied = new Error("denied reply");
export function observe(term, replies, fail, native) {
  const trace = [];
  const read = (x) => {
    trace.push(x);
    if (fail === trace.length) {
      throw denied;
    }
    return !!(replies & (1 << (trace.length - 1)));
  };
  try {
    const value = native
      ? evalLionSync(lion(term), { environment: { read } })
      : execute(term, read);
    invariant.equal(typeof value, "boolean");
    return { trace, value };
  } catch (error) {
    invariant.equal(error, denied);
    return { trace, denied: true };
  }
}
const size = (t) => (Array.isArray(t) ? t.reduce((s, x) => s + size(x), 0) : 1);
const basis = [["not", "and"], ["not", "or"], ["implies"], ["cond"]];
export function collision() {
  const all = close(["cond"], true);
  const possible = close(["implies"], true);
  const missing = { atom: 0, polarity: 0 };
  for (const tree of all.keys()) {
    const probes = tree.match(/[xyz](?:01|10)/g) ?? [];
    const different = probes.length === 2 && probes[0] !== probes[1];
    invariant.equal(!possible.has(tree), different, tree);
    if (different) {
      missing[probes[0][0] === probes[1][0] ? "polarity" : "atom"]++;
    }
  }
  return missing;
}
export function client() {
  let terms = 0,
    runs = 0,
    failures = 0;
  const check = (t) => {
    for (let replies = 0; replies < 4; replies++) {
      for (let fail = 0; fail <= 2; fail++) {
        const expected = observe(t, replies, fail, false);
        invariant.deepEqual(observe(t, replies, fail, true), expected);
        if (expected.denied) {
          failures++;
        }
        runs++;
      }
    }
    terms++;
  };
  // Exercise a representative from each minimal implementation, rather than
  // relying on the terms used to construct the abstract upper bound.
  const costs = [];
  for (const ops of basis) {
    const m = close(ops, true);
    for (const t of m.values()) {
      check(t);
    }
    const expansions = targets.slice(0, 5).map((t) => m.get(readout(t, true)));
    let calls = 0;
    for (const [i, t] of expansions.entries()) {
      for (let replies = 0; replies < 4; replies++) {
        for (let fail = 0; fail <= 2; fail++) {
          invariant.deepEqual(
            observe(t, replies, fail, true),
            observe(targets[i], replies, fail, true)
          );
          calls++;
        }
      }
    }
    costs.push({
      ops,
      witnesses: m.size,
      calls,
      source: targets.slice(0, 5).map(size),
      definitions: expansions.map(size),
      lion: expansions.map((t) => size(lion(t))),
      literal: targets.slice(0, 5).map((t) => size(lion(t))),
    });
  }
  const condition = targets[5];
  const rewritten = ["or", ["and", "x", "y"], ["and", ["not", "x"], "z"]];
  invariant.equal(readout(condition, false), readout(rewritten, false));
  const cases = [condition, rewritten].map((t) => ({
    term: lion(t),
    again: observe(t, 2, 0, true),
    error: observe(t, 2, 2, true),
  }));
  // Initially false, then true. The rewrite asks x again instead of asking z.
  const [a, b] = cases;
  const delayed = [condition, rewritten].map((t) => observe(t, 1, 3, true));
  invariant.deepEqual(a.again.trace, ["x", "z"]);
  invariant.deepEqual(b.again.trace, ["x", "x"]);
  invariant.equal(a.again.value, true);
  invariant.equal(b.again.value, false);
  invariant.equal(delayed[0].value, false);
  invariant.equal(delayed[1].denied, true);
  const missing = collision();
  invariant.deepEqual(missing, { atom: 72, polarity: 18 });
  return {
    terms,
    runs,
    failures,
    costs,
    cases,
    delayed,
    missing,
    metrics: {
      closed: terms === 2090 && failures > 0,
      late: a.again.value !== b.again.value && delayed[1].denied,
    },
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(client()));
}
