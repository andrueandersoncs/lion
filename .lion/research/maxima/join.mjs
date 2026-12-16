// One reading of selected native evidence supplies every price objective
// below. Calls here index an independently evaluated exhaustive truth table.
import invariant from "node:assert/strict";
import { least, range, recover, reply, verify } from "./language.mjs";
import { plans } from "./plans.mjs";

function first(sets, order) {
  if (sets.length === 0) {
    return null;
  }
  return sets
    .map((xs) => order.filter((i) => xs.includes(i)))
    .sort((a, b) => {
      for (let i = 0; i < Math.min(a.length, b.length); i++) {
        if (a[i] !== b[i]) {
          return order.indexOf(a[i]) - order.indexOf(b[i]);
        }
      }
      return a.length - b.length;
    })[0];
}
export function join() {
  const { cases, checks, reordered, timing } = plans();
  const results = cases.map(({ n, prices, path, cost, sets }, i) => {
    const { id, route, visits, obligations, worlds } = checks[i];
    const initial = range(n);
    const retained = (gone) => initial.filter((x) => !gone.includes(x));
    const index = new Map(
      worlds.map((w) => [retained(w.gone).join(), w.selected])
    );
    const ask = (xs) => {
      const value = index.get(xs.join());
      invariant.notEqual(value, undefined);
      return { need: value ?? [], value };
    };
    const q = recover(n, ask);
    invariant.ok(verify(n, ask, q.rows));
    let replacement = 0;
    for (const { gone, selected, oldValid } of worlds) {
      const v = reply(q, retained(gone)).value;
      invariant.deepEqual(v, selected);
      if (v && !oldValid) {
        replacement++;
      }
    }
    const optimum = least(q, initial, prices, (v) => v === null);
    invariant.equal(optimum.cost, cost);
    invariant.deepEqual(optimum.sets, sets.toSorted());
    invariant.deepEqual(first(optimum.sets, initial), path);
    const reversed = reordered.find((r) => r.id === id);
    if (reversed) {
      invariant.deepEqual(first(optimum.sets, reversed.order), reversed.path);
      invariant.equal(optimum.cost, reversed.cost);
    }
    return {
      id,
      route,
      visits,
      obligations,
      worlds: worlds.length,
      calls: q.calls,
      cost,
      path,
      ties: sets.length,
      replacement,
    };
  });
  const total = (k) => results.reduce((n, x) => n + x[k], 0);
  return {
    results,
    reordered,
    timing,
    worlds: total("worlds"),
    calls: total("calls"),
    plans: total("ties"),
    replacement: total("replacement"),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(join()));
}
