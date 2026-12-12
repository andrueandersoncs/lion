/** Independent oracle for every desired truth table, every initially safe
 * protection table, and both strict cost orders and ties on two insertions. */
import { strict as ensure } from "node:assert/strict";
import {
  approveChange,
  type MakeTrueProblem,
  makeTrue,
  verifyChange,
} from "@lionlang/core";

const matches = (table: number, state: number) => (table & (1 << state)) !== 0;
const ids = [1, 2];
const orders = [[], [1], [2], [1, 2], [2, 1]];
const states = [0, 1, 2, 3];
const rules = (table: number, name: string) =>
  states
    .filter((s) => matches(table, s))
    .map((s) => [
      "rule",
      [name, 1],
      ...ids.map((id) => (s & id ? ["on", id] : ["not", ["on", id]])),
    ]);
const counts = { worlds: 0, impossible: 0, already: 0, changed: 0, cut: 0 };
for (const costs of [
  [1, 1],
  [1, 2],
  [2, 1],
] as const) {
  const rate = (id: number) => (id === 1 ? costs[0] : costs[1]);
  for (let wanted = 0; wanted < 16; wanted++) {
    for (let forbidden = 0; forbidden < 16; forbidden += 2) {
      const p: MakeTrueProblem = {
        program: [
          "begin",
          ["relation", "on", ["id"]],
          ["relation", "desired", ["id"]],
          ["relation", "unsafe", ["id"]],
          ...rules(wanted, "desired"),
          ...rules(forbidden, "unsafe"),
        ],
        revision: JSON.stringify([costs, wanted, forbidden]),
        goal: ["desired", 1],
        preserve: [],
        protect: [{ relation: "unsafe", except: [] }],
        budget: 5,
        actions: ids.map((id) => ({
          id: String(id),
          cost: rate(id),
          edit: ["fact", ["on", id]],
        })),
      };
      const price = (seq: number[]) =>
        seq.reduce((sum, id) => sum + rate(id), 0);
      const allowed = orders.filter((order) => {
        let state = 0;
        for (const id of order) {
          state |= id;
          if (matches(forbidden, state)) {
            return false;
          }
        }
        return matches(wanted, state);
      });
      const optimum = allowed.sort((a, b) => price(a) - price(b))[0];
      const q = makeTrue(p);
      counts.worlds++;
      ensure.equal(verifyChange(p, q), true);
      ensure.equal(q.coverage?.valid, true);
      const less = { ...p, budget: q.visits.length - 1 };
      const unfinished = makeTrue(less);
      ensure.equal(unfinished.status, "incomplete");
      ensure.equal(unfinished.coverage, null);
      ensure.throws(() => approveChange(less, unfinished, unfinished.digest));
      counts.cut++;
      if (!optimum) {
        ensure.equal(q.status, "impossible");
        ensure.equal(q.witness, null);
        counts.impossible++;
        continue;
      }
      ensure.equal(q.status, "optimal");
      ensure.equal(q.cost, price(optimum));
      ensure.deepEqual(
        q.witness?.steps.map((s) => Number(s.action.id)),
        optimum
      );
      const added = optimum.length
        ? [
            ["desired", 1],
            ...ids.filter((id) => optimum.includes(id)).map((id) => ["on", id]),
          ]
        : [];
      ensure.deepEqual(q.witness?.delta, { added, removed: [] });
      if (optimum.length) {
        counts.changed++;
      } else {
        counts.already++;
      }
    }
  }
}
ensure.equal(counts.worlds, 3 * 16 * 8);
console.log(JSON.stringify(counts));
