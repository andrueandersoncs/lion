// Same 64 inputs and three observations as NEED. Synthetic privilege
// tests use the previously irrelevant field "other" as one guarded fact.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSession } from "../../../packages/core/src/index.ts";
import source from "../conditions/example.lion.json";

const input = readFileSync(
  new URL("../conditions/transcript.jsonl", import.meta.url),
  "utf8"
)
  .trim()
  .split("\n")
  .map(JSON.parse);
export const fields = input.find((r) => r.name === "rules" && r.fields).fields;
const initial = input
  .filter((r) => r.name === "rules" && r.id)
  .map((r) => ({ id: r.id, view: r.answers }));
const base = source.slice(
  0,
  source.findIndex((r) => r[1] === "explain")
);
const writes = fields.flatMap((field) => [`+${field}`, `-${field}`]);
const revoke = fields.slice(0, 4).map((field) => `-${field}`);
const policies = {
  all: writes,
  revoke,
  report: revoke,
  guard: writes.slice(0, -2),
};
const atom = (field) => ["enabled", field];
const goal = ["permitted", "alice"];
const request = ["may", "direct"];
const query = {
  allowed: goal,
  proof: ["why", goal],
  count: ["aggregate/count", ["find", "?s", ["active", "?s"]]],
};
const idOf = (held) => fields.map((f) => Number(held.includes(f))).join("");
equal(fields, ["group", "a", "b", "direct", "blocked", "other"]);
equal(
  initial.map((s) => s.id),
  Array.from({ length: 64 }, (_, i) => i.toString(2).padStart(6, "0"))
);

export function play(name, id, sequence) {
  const db = createSession();
  const facts = fields.filter((_, i) => id[i] === "1").map(atom);
  db.evalSync([
    ...base,
    ["relation", "may", ["action"]],
    ["rule", request, atom("other")],
    ...(facts.length ? [["fact", ...facts]] : []),
  ]);
  const snapshot = () => {
    const { allowed, proof, count } = db.evalSync(query);
    const reason = allowed
      ? proof.because.find((r) => r.fact?.[0] === "active").fact[1]
      : null;
    return {
      id: idOf(db.evalSync(["find", "?x", ["enabled", "?x"]])),
      view: { allowed, reason, count },
    };
  };
  const history = () => db.evalSync(["array/length", ["db/tx-log"]]);
  const events = [snapshot()];
  for (const action of sequence) {
    ok(policies[name].includes(action));
    const before = history();
    const permitted =
      name !== "guard" ||
      action !== "+direct" ||
      db.evalSync(["query", request]).length === 1;
    if (permitted) {
      db.evalSync([
        action[0] === "+" ? "fact" : "retract",
        atom(action.slice(1)),
      ]);
    }
    const delta = history() - before;
    ok(delta === 0 || delta === 1);
    if (!permitted) {
      equal(delta, 0);
    }
    const out = permitted
      ? name === "report"
        ? delta
          ? "changed"
          : "unchanged"
        : "ok"
      : "refused";
    events.push({ ...snapshot(), out });
  }
  return events;
}

// Predict the entire table from the prior readings and requested change.
// Fresh native runs in check.mjs separately test every edge and witness.
export function permissions() {
  return Object.entries(policies).map(([name, actions]) => ({
    name,
    actions,
    states: initial.map(({ id, view }, i) => ({
      id,
      view,
      edges: actions.map((action) => {
        if (name === "guard" && action === "+direct" && id.at(-1) === "0") {
          return { out: "refused", to: i };
        }
        const pos = fields.indexOf(action.slice(1));
        const next =
          id.slice(0, pos) +
          (action[0] === "+" ? "1" : "0") +
          id.slice(pos + 1);
        return {
          to: Number.parseInt(next, 2),
          out:
            name === "report" ? (next === id ? "unchanged" : "changed") : "ok",
        };
      }),
    })),
  }));
}
