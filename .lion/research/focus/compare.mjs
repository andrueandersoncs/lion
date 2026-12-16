import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { approvals } from "./approval.mjs";
import { native } from "./clients.mjs";
import { focus } from "./focus.mjs";
import { held } from "./held.mjs";

const keys = ["remove", "absent", "single", "protect"];
const input = (c) => ({
  program: c.program,
  view: c.view,
  column: c.column,
  selected: c.tuples[c.selection],
  actions: c.actions,
  budget: 128,
});
const id = (t) => JSON.stringify(t);
const nodes = (x) =>
  Array.isArray(x) ? 1 + x.reduce((n, y) => n + nodes(y), 0) : 1;
const counts = (xs, value) => xs.filter((x) => x === value).length;
function observations(c, state) {
  const tuple = c.tuples[c.selection],
    value = tuple[c.column];
  const present = state.bindings.some((t) => id(t) === id(tuple));
  const filtered = (xs) => xs.filter((x) => x !== value);
  const absent = !state.values.includes(value);
  return {
    remove: !present,
    absent,
    single: counts(state.values, value) === 1,
    protect:
      absent && id(filtered(state.values)) === id(filtered(c.expected.before)),
  };
}
function checkHistories(c, f, total) {
  const names = c.actions.map((a) => a.id);
  const seen = new Set();
  for (const { actions, state } of f.previews) {
    const mask = actions.reduce((n, a) => n | (1 << names.indexOf(a)), 0);
    seen.add(id(actions));
    if (c.worlds) {
      invariant.deepEqual(state.values, c.worlds[mask].values);
      invariant.deepEqual(
        state.bindings.map(id).sort(),
        c.worlds[mask].active.map((i) => id(c.tuples[i])).sort()
      );
    }
    const want = observations(c, state);
    const atoms = new Set(state.bindings.map((t) => id([c.view[0], ...t])));
    const evalAt = (t) => {
      if (t[0] === "and") {
        return t.slice(1).every(evalAt);
      }
      if (t[0] === "or") {
        return t.slice(1).some(evalAt);
      }
      if (t[0] === "not") {
        return !evalAt(t[1]);
      }
      return atoms.has(id(t));
    };
    for (const k of keys) {
      invariant.equal(evalAt(f.goals[k]), want[k]);
    }
    const today = f.before.bindings.filter(
      (t) => t[c.column] === c.tuples[c.selection][c.column]
    );
    const gone = today.every((t) => !atoms.has(id([c.view[0], ...t])));
    total.missed += Number(gone !== want.absent);
    if (today.length && gone !== want.absent) {
      total.lost++;
    }
  }
  invariant.equal(seen.size, 65);
  total.histories += seen.size;
}
export function compare(createSession) {
  const total = {
    states: 0,
    histories: 0,
    missed: 0,
    lost: 0,
    changed: 0,
    answers: 0,
    proved: 0,
    absent: 0,
    goals: 0,
    native: 0,
    plans: 0,
    replayed: 0,
    incomplete: 0,
    bad: 0,
    checks: 0,
    visits: 0,
    nativeVisits: 0,
  };
  const hash = createHash("sha256");
  const record = (x) => hash.update(`${id(x)}\n`);
  let sample;
  for (const c of [...approvals(), held()]) {
    const source = input(c),
      f = focus(createSession, source);
    const client = native(
      c.view,
      c.column,
      source.selected,
      f.tuples,
      f.before
    );
    invariant.deepEqual(f.before.values, c.expected.before);
    checkHistories(c, f, total);
    const proof = f.tuples.map(f.why);
    for (const [i, certificate] of proof.entries()) {
      invariant.deepEqual(certificate.claim, [c.view[0], ...f.tuples[i]]);
      invariant.equal(
        certificate.valid,
        f.before.bindings.some((t) => id(t) === id(f.tuples[i]))
      );
      if (certificate.valid) {
        total.proved++;
      } else {
        total.absent++;
      }
    }
    total.answers += f.before.values.length;
    total.states++;
    if (c.expected.protect !== c.expected.absent) {
      total.changed++;
    }
    const prices = {};
    record([source, f.goals, client, f.before, proof]);
    for (const key of keys) {
      const { proposal, after } = f.plan(key);
      const baseline = f.cost(client[key]);
      invariant.equal(f.check(client[key], baseline), true);
      total.checks += 2;
      total.goals += nodes(f.goals[key]);
      total.native += nodes(client[key]);
      total.visits += proposal.visits.length;
      total.nativeVisits += baseline.visits.length;
      total.plans++;
      invariant.equal(
        proposal.status,
        c.expected[key] === null ? "impossible" : "optimal"
      );
      invariant.equal(proposal.cost, c.expected[key]);
      invariant.equal(proposal.status, baseline.status);
      invariant.equal(proposal.cost, baseline.cost);
      if (after) {
        invariant.ok(observations(c, after)[key]);
        total.replayed++;
      }
      if (proposal.status === "incomplete") {
        total.incomplete++;
      }
      invariant.equal(
        f.check(f.goals[key], { ...proposal, cost: (proposal.cost ?? 0) + 1 }),
        false
      );
      total.bad++;
      prices[key] = proposal.cost;
      record([
        key,
        proposal.status,
        proposal.cost,
        proposal.witness?.steps.map((x) => x.action.id),
        after,
        baseline.witness?.steps.map((x) => x.action.id),
      ]);
    }
    if (!c.worlds) {
      sample = {
        prices,
        goals: f.goals,
        before: f.before,
        after: f.plan("protect").after,
      };
    }
  }
  return { total, sample, digest: hash.digest("hex") };
}
if (import.meta.main) {
  const { createSession } = await import(process.argv[2] ?? "@lionlang/core");
  console.log(JSON.stringify(compare(createSession)));
}
