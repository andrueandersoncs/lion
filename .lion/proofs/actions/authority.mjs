// Evaluate only the finite plan model. No Factory service or real authority.
import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { evalLionSync } from "../../../packages/core/src/index.ts";
import source from "../../../packages/factory/src/lion/plan-model.json";

function definition(name) {
  const matches = source.filter(
    (row) => row[0] === "define" && row[1] === name
  );
  strictEqual(matches.length, 1);
  return matches[0];
}

const concrete = definition("refinement")[2][1].concrete;
const live = definition("live")[2][1];
deepStrictEqual(concrete.actions, live.actions);
strictEqual(live.step, concrete.step);
const actions = evalLionSync(concrete.actions);
ok(actions.includes("approve") && !actions.includes("handoff"));
const step = definition(concrete.step);
const project = definition(definition("refinement")[2][1].map);
const terminal = definition(live.q);

// Allow every source phase as a starting point, including a prior approval
// made by someone else before a limited actor takes over.
const phases = source
  .at(-1)
  .projection.slice(1)
  .map(([fn, phase]) => {
    strictEqual(fn, project[1]);
    return phase;
  });
deepStrictEqual(phases, [0, 1, 2, 3, 4, 5]);
const positions = (role) => phases.map((phase) => ({ phase, role }));
const scenarios = [
  { name: "authority-all", actions, starts: positions(null) },
  {
    name: "authority-limited",
    actions: actions.filter((a) => a !== "approve"),
    starts: positions(null),
  },
  {
    name: "authority-handoff",
    actions: [...actions, "handoff"],
    starts: [...positions("worker"), ...positions("authority")],
  },
];

function id({ phase, role }) {
  return role === null ? String(phase) : `${role}:${phase}`;
}

function view({ phase }) {
  const landed = evalLionSync(["begin", project, [project[1], phase]]);
  const done = evalLionSync(["begin", terminal, [terminal[1], phase]]);
  ok(landed === 0 || landed === 1);
  strictEqual(typeof done, "boolean");
  return { landed: landed === 1, terminal: done };
}

function attempt(state, action) {
  // Synthetic, one-way and idempotent. Handoff changes no plan fact.
  if (action === "handoff") {
    return { next: { ...state, role: "authority" }, out: "ok" };
  }
  const phase = evalLionSync([
    "begin",
    step,
    [step[1], state.phase, ["quote", action]],
  ]);
  // The original returns null for a disabled event. Treat that as a
  // visible refusal with an unchanged state, including after termination.
  if (phase === null) {
    return { next: state, out: "refused" };
  }
  // Synthetic policy for an enabled event in the two-role experiment.
  // A worker's denied attempt has the same visible result as source null.
  if (state.role === "worker" && action === "approve") {
    return { next: state, out: "refused" };
  }
  return { next: { ...state, phase }, out: "ok" };
}

export function authority() {
  return scenarios.map(({ name, actions: alphabet, starts }) => {
    const indices = new Map(starts.map((s, i) => [id(s), i]));
    const states = starts.map((s) => ({
      id: id(s),
      view: view(s),
      edges: alphabet.map((action) => {
        const { next, out } = attempt(s, action);
        const to = indices.get(id(next));
        ok(to !== undefined);
        return { to, out };
      }),
    }));
    return { name, actions: [...alphabet], states };
  });
}

// Re-evaluate the selected events and views from source, without a graph.
export function play(machineName, startId, sequence) {
  const scenario = scenarios.find((s) => s.name === machineName);
  ok(scenario, machineName);
  let state = scenario.starts.find((s) => id(s) === startId);
  ok(state, startId);
  const trace = [{ id: id(state), view: view(state) }];
  for (const action of sequence) {
    ok(scenario.actions.includes(action), action);
    const { next, out } = attempt(state, action);
    state = next;
    trace.push({ id: id(state), view: view(state), out });
  }
  return trace;
}
