import invariant from "node:assert/strict";
import { approvals } from "../focus/approval.mjs";
import { held } from "../focus/held.mjs";
import { grouping } from "./group.mjs";

const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
const nodes = (x) =>
  Array.isArray(x) ? 1 + x.reduce((n, y) => n + nodes(y), 0) : 1;
const keys = ["remove", "absent", "single", "protect"];
export function source(c) {
  return {
    program: c.program,
    actions: c.actions,
    view: c.view,
    column: c.column,
    selected: c.tuples[c.selection],
    budget: 128,
  };
}
function tests({ selected, column }, before, { bindings, values }) {
  const value = selected[column];
  const keep = before.values.filter((x) => x !== value);
  return {
    remove: !bindings.some((t) => same(t, selected)),
    absent: !values.includes(value),
    single: values.filter((x) => x === value).length === 1,
    protect: same(values, keep),
  };
}
export function histories(createSession, c, f, record) {
  const s = createSession();
  s.evalSync([...c.program, ...f.definitions]);
  const plain = createSession();
  plain.evalSync(c.program);
  const query = Object.fromEntries(keys.map((k) => [k, ["query", f.goals[k]]]));
  const view = {
    values: ["find", c.view[c.column + 1], c.view],
    bindings: ["query", c.view],
  };
  function visit(path, rest) {
    const observe = (session, q) =>
      session.evalSync(
        path.length ? ["assuming", ...path.map((i) => c.actions[i].edit), q] : q
      );
    const actual = f.preview(path),
      original = observe(plain, view);
    invariant.deepEqual(actual.values, original.values);
    invariant.deepEqual(
      actual.bindings,
      original.bindings.map((row) =>
        c.view.slice(1).map((x) => row[x.slice(1)])
      )
    );
    const expected = tests(source(c), f.before, actual);
    const response = observe(s, query);
    for (const k of keys) {
      invariant.deepEqual(response[k], expected[k] ? [{}] : []);
    }
    record.histories++;
    for (const i of rest) {
      visit(
        [...path, i],
        rest.filter((j) => j !== i)
      );
    }
  }
  visit(
    [],
    c.actions.map((_, i) => i)
  );
}
export function compare(createSession) {
  const r = {
    states: 0,
    histories: 0,
    preprocessing: 0,
    plans: 0,
    visits: 0,
    wrong: 0,
    goals: 0,
    definitions: 0,
    proofs: 0,
    excluded: 0,
    counts: 0,
    replays: 0,
  };
  for (const c of [...approvals(), held()]) {
    const code = source(c);
    let calls = 0;
    const instrumented = () => {
      const session = createSession();
      return {
        evalSync(t) {
          if (t?.[0] === "assuming") {
            calls++;
          }
          return session.evalSync(t);
        },
      };
    };
    const f = grouping(instrumented, code);
    r.states++;
    r.preprocessing += calls;
    invariant.deepEqual(f.before.values, c.expected.before);
    r.definitions += f.definitions.reduce((n, y) => n + nodes(y), 0);
    const seen = new Set([code.selected[c.column], ...f.before.values]);
    for (const value of seen) {
      const p = f.explainCount(value);
      invariant.equal(p.valid, c.expected.before.includes(value));
      r.counts++;
    }
    for (const tuple of c.tuples) {
      const e = f.explain(tuple);
      invariant.equal(
        e.valid,
        f.before.bindings.some((x) => same(x, tuple))
      );
      if (e.valid) {
        r.proofs++;
      } else {
        r.excluded++;
      }
    }
    for (const k of keys) {
      const { proposal: p, after } = f.plan(k);
      invariant.equal(p.status, "optimal");
      invariant.equal(p.cost, c.expected[k]);
      invariant.ok(tests(code, f.before, after)[k]);
      invariant.equal(f.check(f.goals[k], { ...p, cost: p.cost + 1 }), false);
      r.wrong++;
      r.goals += nodes(f.goals[k]);
      r.plans++;
      r.replays += Number(after !== undefined);
      r.visits += p.visits.length;
    }
    invariant.equal(calls, 0);
    histories(createSession, c, f, r);
  }
  return r;
}
if (import.meta.main) {
  const { createSession } = await import(process.argv[2] ?? "@lionlang/core");
  console.log(JSON.stringify(compare(createSession)));
}
