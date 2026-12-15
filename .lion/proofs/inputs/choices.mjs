import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import {
  change,
  cond,
  emit,
  grant,
  guards,
  left,
  out,
  policies,
  right,
  select,
  session,
  worlds,
} from "./forms.mjs";

const rows = (vs) => vs.map((x) => ({ x }));
const shape = (vs) => (vs.length ? [{}] : []);
const sort = (xs) =>
  [...xs].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
const ask = (g) => ["query", g];
function observe(run, expr) {
  try {
    const result = run(expr);
    ok(Array.isArray(result));
    return sort(result);
  } catch (e) {
    if (e._tag !== "LogicError") {
      throw e;
    }
    return { error: e._tag, message: e.message };
  }
}
const samples = new Map(),
  matrix = [],
  outcomes = [];
let scopeLeaks = 0;
function compare(label, w, actual, expected, key) {
  const mismatch = !same(actual, expected);
  if (mismatch && !samples.has(key)) {
    samples.set(key, { label, id: w.id, actual, expected });
  }
  return Number(mismatch);
}
for (const policy of policies) {
  for (const [guard, condition, test] of guards) {
    for (const form of ["cond", "guarded"]) {
      const body =
        form === "cond" ? cond(condition, left, right) : select(condition);
      const row = {
        policy,
        guard,
        form,
        scalars: 0,
        query: 0,
        find: 0,
        prebound: 0,
        cold: 0,
        warm: 0,
        missing: 0,
        unsafeFind: 0,
        unsafeHead: 0,
        truthOnly: 0,
      };
      const label = [policy, guard, form];
      for (const w of worlds) {
        const { forms, g } = w;
        const run = session(forms, policy);
        const expected = (flag) => (test(flag) ? w.l : w.r);
        const readFlag = () => run({ v: grant }).v;
        equal(readFlag(), g);
        for (const depth of [0, 1, 2]) {
          const flag = depth === 1 ? !g : g;
          const here = (expr) =>
            depth === 0
              ? expr
              : [
                  "assuming",
                  change(!g),
                  depth === 1 ? expr : ["assuming", change(g), expr],
                ];
          const xs = expected(flag);
          // Independent native oracle. Assemble the target from its facts, and
          // select a relation directly. Also compare each value to the bit model.
          const fresh = worlds[flag ? w.id | 16 : w.id & 15];
          const oracle = session(fresh.forms);
          const value = oracle({ v: condition }).v;
          equal(value, test(flag));
          equal(sort(oracle(ask(value ? left : right))), rows(xs));
          const scalar = run(here({ v: condition })).v;
          row.scalars += compare(label, w, scalar, value, "scalar");
          const query = observe(run, here(ask(body)));
          const find = observe(run, here(["find", "?x", body]));
          const filter = observe(
            run,
            here(ask(["and", ["domain", "?x"], body]))
          );
          row.query += compare(label, w, query, rows(xs), "query");
          row.find += compare(label, w, find, xs, "find");
          row.prebound += compare(label, w, filter, rows(xs), "prebound");
          row.missing += Number(xs.length > 0 && same(query, shape(xs)));
          row.unsafeFind += Number(find.message?.includes("Unsafe") ?? false);
          row.truthOnly += Number(
            Array.isArray(query) &&
              query.length > 0 &&
              xs.length > 0 &&
              !same(query, rows(xs))
          );
          outcomes.push([
            policy,
            guard,
            form,
            w.id,
            depth,
            scalar,
            query,
            find,
            filter,
          ]);
        }
        if (readFlag() !== g) {
          scopeLeaks++;
        }
        let cold, warm;
        try {
          run(["rule", out, body]);
          cold = observe(run, ask(out));
          run(change(!g));
          warm = observe(run, ask(out));
        } catch (e) {
          if (e._tag !== "LogicError") {
            throw e;
          }
          row.unsafeHead += Number(e.message.includes("Unsafe rule head"));
          cold = { error: e._tag, message: e.message };
        }
        row.cold += compare(label, w, cold, rows(expected(g)), "cold");
        if (warm !== undefined) {
          row.warm += compare(label, w, warm, rows(expected(!g)), "warm");
        }
        outcomes.push([policy, guard, form, w.id, cold, warm]);
      }
      matrix.push(row);
    }
  }
}
const sum = (policy, form, which, k) =>
  matrix
    .filter(
      (r) => r.policy === policy && r.form === form && which.includes(r.guard)
    )
    .reduce((n, r) => n + r[k], 0);
const all = guards.map((g) => g[0]),
  portable = ["bound", "below"],
  active = ["grant", "absence"];

const result = {
  worlds: worlds.length,
  guards: guards.length,
  portableWaitLoss: sum("wait", "cond", portable, "query") > 0,
  portableDemandLoss: sum("demand", "cond", portable, "query"),
  eagerPreviewErrors: sum("current", "guarded", all, "scalars") > 0,
  demandPreviewErrors: sum("demand", "guarded", all, "scalars"),
  demandBindingLoss: sum("demand", "cond", active, "missing") > 0,
  guardedQueryErrors: sum("demand", "guarded", all, "query"),
  guardedFindErrors: sum("demand", "guarded", all, "find"),
  guardedColdRuleErrors: sum("demand", "guarded", all, "cold"),
  warmRuleErrors: sum("demand", "guarded", all, "warm") > 0,
  lostBindingWithoutProof: sum("current", "cond", ["question"], "missing") > 0,
  truthAloneMisses: sum("demand", "cond", all, "truthOnly") > 0,
  scopeLeaks,
};
equal(outcomes.length, 3 * 6 * 2 * 32 * 4);
equal(
  new Set(
    outcomes.map((r) =>
      JSON.stringify([...r.slice(0, 4), r.length === 9 ? r[4] : -1])
    )
  ).size,
  outcomes.length
);
emit(result);
emit({
  rows: matrix.length,
  perQuery: worlds.length * 3,
  perRule: worlds.length,
  examples: Object.fromEntries(samples),
});
for (const row of matrix) {
  emit(row);
}
