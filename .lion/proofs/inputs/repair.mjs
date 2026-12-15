import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import {
  absent,
  change,
  emit,
  grant,
  guards,
  out,
  pos,
  prove,
  select,
  session,
  valid,
  worlds,
} from "./forms.mjs";

const strategies = ["hidden", "opaque", "explicit", "visible"];
const counts = Object.fromEntries(
  strategies.map((k) => [
    k,
    { n: 0, initial: 0, unrelated: 0, flip: 0, undo: 0 },
  ])
);
const samples = [];
const body = (strategy, guard, positive) => {
  if (strategy === "explicit") {
    return select(positive ? grant : absent);
  }
  if (strategy === "visible") {
    return ["and", ["or", grant, absent], select(guard)];
  }
  return select(guard);
};
for (const strategy of strategies) {
  for (const [id, g, test] of guards.slice(-2)) {
    const count = counts[strategy];
    for (const w of worlds) {
      const choice = body(strategy, g, id === "grant");
      const rule = ["rule", out, choice];
      const run = session(
        [...w.forms, rule],
        strategy === "opaque" ? "opaque" : "demand"
      );
      const read = () => run(["find", "?x", out]).sort();
      const check = (which, flag) => {
        const expected = test(flag) ? w.l : w.r;
        const actual = read();
        // Direct choice on exactly the same live database isolates warm rule reuse.
        equal(run(["find", "?x", choice]).sort(), expected);
        if (!same(actual, expected)) {
          if (!count[which]) {
            samples.push({ strategy, which, id, w: w.id, expected, actual });
          }
          count[which]++;
        }
      };
      check("initial", w.g);
      run(["fact", ["other", "u"]]);
      check("unrelated", w.g);
      run(change(!w.g));
      check("flip", !w.g);
      run(change(w.g));
      check("undo", w.g);
      count.n++;
    }
  }
}
// Same answer, different evidence. Direct truth is not a general substitute.
const alt = session(worlds[1].forms);
alt(["begin", ["rule", ["grant", "?x"], ["lhs", "?x"]]]);
const control = alt({
  granted: grant,
  reused: valid(pos, grant),
  fresh: prove(grant),
});
const all = Object.values(counts);
ok(all.every((c) => c.n === 64));
emit({
  cases: counts.hidden.n,
  hiddenReadErrors: counts.hidden.flip,
  opaqueReadErrors: counts.opaque.flip,
  explicitReadErrors: counts.explicit.flip,
  visibleReadErrors: counts.visible.flip,
  unrelatedErrors: all.reduce((n, c) => n + c.unrelated, 0),
  directBreaksWhenRuleChanges:
    control.granted && !control.reused && control.fresh.proved,
});
emit({ counts, samples, control });
