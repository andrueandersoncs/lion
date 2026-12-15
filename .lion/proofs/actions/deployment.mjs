import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSession } from "../../../packages/core/src/index.ts";
import { invariantRejected } from "../../../packages/core/src/logic/invariant-rejection.ts";

export const path = "packages/factory/src/lion/deployment.json";
const setup = JSON.parse(readFileSync(path, "utf8"));
const { program, actions, goal, preserve, protect } = setup;
const roles = ["lead", "editor", "release"];
const hold = ["suspended", "bo"];
const assign = (role) => ["fact", ["member", "bo", role]];
const choices = new Map([
  ["deployment", actions],
  [
    "deployment-control",
    [
      ...actions,
      { id: "Assign lead role", edit: assign("lead") },
      { id: "Assign editor role", edit: assign("editor") },
      { id: "Suspend Bo", edit: ["fact", hold] },
    ],
  ],
]);

const holds = (db, atom) => db.evalSync(["query", atom]).length === 1;
const valid = (db) => preserve.every((p) => holds(db, p.atom) === p.holds);
function state(db) {
  const role = db.evalSync(["find", "?r", ["member", "bo", "?r"]]);
  ok(role.length === 1 && roles.includes(role[0]));
  const status = holds(db, hold) ? "suspended" : "active";
  return { id: `${role[0]}/${status}`, view: { deploy: holds(db, goal) } };
}

// Read every base and derived tuple. History and transaction IDs are outside
// this observer. Check the protected relation independently of preservation.
const relations = program.filter((x) => x[0] === "relation");
function inventory(db) {
  return Object.fromEntries(
    relations.map(([, name, columns]) => {
      const vars = columns.map((_, i) => `?v${i}`);
      const rows = db.evalSync([
        "find",
        ["array/make", ...vars],
        [name, ...vars],
      ]);
      return [name, rows.map((row) => JSON.stringify([name, ...row])).sort()];
    })
  );
}
function protectedRows(rows) {
  return protect.map(({ relation, except }) => {
    const exceptions = new Set(except.map((row) => JSON.stringify(row)));
    return rows[relation].filter((row) => !exceptions.has(row));
  });
}

function start(role, suspended) {
  const db = createSession();
  db.evalSync(program);
  db.evalSync(assign(role));
  if (!suspended) {
    db.evalSync(["retract", hold]);
  }
  if (!valid(db)) {
    return null;
  }
  for (const p of preserve) {
    db.evalSync(["invariant", p.atom, { assert: p.holds ? "some" : "none" }]);
  }
  return db;
}

// Replay repeatable user attempts, including no-ops. No planner budget,
// action consumption, approval or publication is modeled here.
export function play(machineName, id, sequence) {
  const options = choices.get(machineName);
  ok(options);
  const [role, status] = id.split("/");
  ok(roles.includes(role));
  const db = start(role, status === "suspended");
  ok(db && state(db).id === id);
  const trace = [state(db)];
  for (const name of sequence) {
    const action = options.find((a) => a.id === name);
    ok(action);
    const before = inventory(db);
    let out = "ok";
    try {
      db.evalSync(action.edit);
    } catch (error) {
      if (!invariantRejected(error)) {
        throw error;
      }
      out = "refused";
    }
    const after = inventory(db);
    if (out === "refused") {
      equal(after, before);
    }
    equal(protectedRows(after), protectedRows(before));
    ok(valid(db));
    trace.push({ ...state(db), out });
  }
  return trace;
}

export function deployment() {
  const initial = [];
  for (const role of roles) {
    for (const suspended of [true, false]) {
      const db = start(role, suspended);
      if (db) {
        initial.push(state(db));
      }
    }
  }
  const build = (name) => {
    const labels = choices.get(name).map((a) => a.id);
    const states = initial.map((current) => {
      const edges = labels.map((label) => {
        const [before, after] = play(name, current.id, [label]);
        equal(before, current);
        const to = initial.findIndex((s) => s.id === after.id);
        ok(to >= 0);
        equal(after.view, initial[to].view);
        return { to, out: after.out };
      });
      return { ...current, edges };
    });
    return { name, actions: labels, states };
  };
  return { machine: build("deployment"), control: build("deployment-control") };
}
