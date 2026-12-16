import invariant from "node:assert/strict";
import { cases, check } from "../cycle/native.mjs";
import { ordered as initial } from "./initial.mjs";
import { ordered } from "./progress.mjs";

const opt = { stuttering: false };
export function reads(size, distinct, reverse) {
  const states = Array.from({ length: size }, (_, i) => i);
  const s = {
    states,
    initial: [0],
    pIndices: [0],
    qIndices: [size - 1],
    edges: states.slice(1).map((to) => ({
      from: to - 1,
      to,
      action: distinct ? `label${to}` : "move",
    })),
  };
  if (reverse) {
    s.edges.reverse();
  }
  const native = check(s, opt);
  invariant.ok(native.holds);
  const measure = (fn) => {
    let count = 0;
    const edges = new Proxy(s.edges, {
      get(target, key) {
        if (typeof key === "string" && /^\d+$/.test(key)) {
          count++;
        }
        return target[key];
      },
    });
    invariant.equal(
      JSON.stringify(fn({ ...s, edges }, opt)),
      JSON.stringify(native)
    );
    return count;
  };
  const old = measure(initial),
    current = measure(ordered);
  invariant.equal(old, (size + 2) * (size - 1));
  invariant.equal(current, 2 * (size - 1));
  return { size, distinct, reverse, old, current, first: native.edges[0] };
}
export function emit() {
  const work = [];
  for (const n of [2, 7, 64, 512]) {
    for (const many of [false, true]) {
      work.push(reads(n, many, false), reads(n, many, true));
    }
  }
  const pair = work.slice(-2).map((w) => w.first);
  invariant.deepEqual(pair, [
    [0, 0, 1],
    [510, 0, 511],
  ]);
  let reports = 0;
  for (const [, s, o] of cases()) {
    invariant.equal(
      JSON.stringify(initial(s, o)),
      JSON.stringify(ordered(s, o))
    );
    reports++;
  }
  return { work, pair, reports };
}
if (import.meta.main) {
  console.log(JSON.stringify(emit()));
}
