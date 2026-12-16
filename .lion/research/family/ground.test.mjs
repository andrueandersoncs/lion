import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { safeStdlib } from "../../../packages/core/src/modules/index.ts";
import { UnsupportedFamily } from "../../../packages/core/src/modules/planning/families.ts";
import { lineage } from "../../../packages/core/src/modules/planning/lineage.ts";
import { runtimeFor } from "../../../packages/core/src/modules/planning/runtime.ts";
import {
  prepareWorld,
  validateProblem,
} from "../../../packages/core/src/modules/planning/world.ts";
import { scalar } from "../signed/oracle.mjs";
import { ground } from "./ground.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const int = (maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));
const runtime = runtimeFor(() => safeStdlib);
const problem = (program, edits, goal) => ({
  revision: "test",
  budget: 2048,
  program: ["begin", ...program],
  preserve: [],
  goal,
  actions: edits.map((edit, i) => ({ edit, id: String(i), cost: i + 1 })),
});
function snapshot(p) {
  validateProblem(p);
  return prepareWorld(runtime, p).symbolic();
}
function compile(p) {
  const { database, probeName } = snapshot(p);
  return ground(p, database, probeName);
}
// Direct well-founded semantics on the signed program, one valuation at a time.
// External action i maps to input atom bits[i].
function evaluate({ atoms, initial, bits, rules }, mask) {
  const state = scalar(
    { atoms, inputs: bits, rules: [...rules, ...initial.map((i) => [i])] },
    mask
  );
  expect(state).not.toContain(0);
  return (lit) => (lit < 0 ? state[~lit] === -1 : state[lit] === 1);
}
const graph = {
  ...problem(
    [
      ["relation", "edge", ["a", "b"]],
      ["relation", "reach", ["a", "b"]],
      ["relation", "self", ["i"]],
      ["relation", "watched", ["id"]],
      ["fact", ["edge", 0, 1], ["reach", 0, 2]],
      [
        "rule",
        ["reach", "?x", "?z"],
        ["reach", "?x", "?y"],
        ["edge", "?y", "?z"],
      ],
      ["rule", ["reach", "?x", "?y"], ["edge", "?x", "?y"]],
      ["rule", ["self", "?x"], ["reach", "?x", "?x"]],
      ["rule", ["watched", "?y"], ["reach", 0, "?y"]],
      ["invariant", ["self", "?x"], { assert: "none" }],
      ["invariant", ["reach", 0, 2], { assert: "some" }],
    ],
    [
      ["fact", ["edge", 1, 2]],
      ["retract", ["reach", 0, 2]],
      ["fact", ["edge", 2, 3]],
      ["fact", ["edge", 1, 2]],
      ["retract", ["reach", 0, 2]],
      ["fact", ["edge", 2, 2]],
    ],
    ["or", ["edge", 2, 3], ["self", 2]]
  ),
  preserve: [{ atom: ["edge", 1, 2], holds: false }],
  observe: [["edge", 9, 9]],
  protect: [{ relation: "watched", except: [["watched", 2]] }],
};
const graphDB = snapshot(graph);
it.prop(
  "a retracted row can still have recursive support, and equivalent writes keep distinct prices",
  {
    mask: int(63),
    price: int(91),
  },
  ({ mask, price }) => {
    const p = {
      ...graph,
      actions: graph.actions.map((a) => ({ ...a, cost: a.cost + price })),
    };
    const g = ground(p, graphDB.database, graphDB.probeName);
    expect(g.bits).toEqual([1, 3, 0, 2, 4, 5]);
    expect(g.costs).toEqual([3, 1, 4, 2, 5, 6].map((x) => x + price));
    const read = evaluate(g, mask);
    const link = !!(mask & 9),
      loop = !!(mask & 32),
      last = !!(mask & 4);
    const reach2 = link || !(mask & 18);
    expect(g.goals.map(read)).toEqual([last || loop, !link]);
    expect(g.guards.map(read)).toEqual([!loop, reach2]);
    const root = evaluate(g, 0);
    expect(g.protectedRows).toHaveLength(2);
    expect(g.protectedRows.every((i) => read(i) === root(i))).toBe(
      !(reach2 && last)
    );
  },
  options
);

function quantified(n, alternate) {
  const nodes = Array.from({ length: n }, (_, i) => ["node", i]);
  const body = alternate ? ["or", ["on", "?x"], ["skip", "?x"]] : ["on", "?x"];
  return problem(
    [
      ...["on", "node", "skip"].map((name) => ["relation", name, ["id"]]),
      ["fact", ...nodes, ["skip", 0]],
    ],
    nodes.map(([, i]) => ["fact", ["on", i]]),
    ["forall", ["?x"], ["implies", ["node", "?x"], body]]
  );
}
const domains = new Map();
it.prop(
  "the universal probe binds the counterexample to the same domain row even across alternatives",
  {
    n: int(6),
    mask: int(127),
    alternate: Schema.Boolean,
  },
  ({ n, mask, alternate }) => {
    const size = n + 1;
    const id = 2 * n + Number(alternate);
    if (!domains.has(id)) {
      domains.set(id, compile(quantified(size, alternate)));
    }
    const g = domains.get(id);
    const all = (1 << size) - 1;
    const read = evaluate(g, mask & all);
    expect(g.goals.map(read)).toEqual([
      ((mask | Number(alternate)) & all) === all,
    ]);
  },
  options
);

it.prop(
  "opposite edits, schema snapshots, absence cycles and equality as a binder require fallback",
  {
    i: int(500),
    fault: Schema.Literals(["opposite", "schema", "cycle", "binder"]),
  },
  ({ i, fault }) => {
    const rel = ["relation", "r", ["id"]];
    const atom = ["r", i];
    const p = problem([rel], [["fact", atom]], atom);
    if (fault === "opposite") {
      p.actions.push({ id: "z", cost: 1, edit: ["retract", atom] });
    }
    if (fault === "schema") {
      p.program.push(["schema", "integer", "value/integer?"]);
    }
    if (fault === "cycle") {
      p.program.push(["rule", atom, ["not", atom]]);
    }
    if (fault === "binder") {
      p.program.push(
        ["relation", "s", ["id"]],
        ["rule", ["s", "?x"], ["r", "?x"], ["=", "?x", i]]
      );
    }
    const { database, probeName } = snapshot(p);
    expect(() => lineage(runtime, p, database, probeName)).toThrow(
      UnsupportedFamily
    );
    expect(() => ground(p, database, probeName)).toThrow(UnsupportedFamily);
  },
  options
);
