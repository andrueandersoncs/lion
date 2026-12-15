// Independent follow-up. Reuse the planner's diagram for a requested goal.
// The earlier experiment supplies the goal IDs and expectations only.
import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual as same } from "node:util";
import { createSession } from "@lionlang/core";
import { safeStdlib } from "../../../packages/core/src/index.ts";
import { lineage } from "../../../packages/core/src/modules/planning/lineage.ts";
import {
  digest,
  runtimeFor,
} from "../../../packages/core/src/modules/planning/runtime.ts";
import { prepareWorld } from "../../../packages/core/src/modules/planning/world.ts";
import { known } from "./cases.mjs";
import { named } from "./interpret.mjs";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const [primary, overlap, first, ...reports] = read("transcript.jsonl")
  .trim()
  .split("\n")
  .map(JSON.parse);
const domains = [...known, JSON.parse(read("sealed.json"))];
function diagram(input, goal) {
  const runtime = runtimeFor(() => safeStdlib);
  const p = {
    revision: digest(input),
    goal,
    budget: 128,
    preserve: [],
    program: [
      "begin",
      ...input.declarations,
      ...(input.fixed.length ? [["fact", ...input.fixed]] : []),
      ...input.rules,
    ],
    actions: input.optional.map((a, i) => ({
      id: `add_${i}`,
      cost: 1,
      edit: ["fact", a],
    })),
  };
  const { database, probeName } = prepareWorld(runtime, p).symbolic();
  return lineage(runtime, p, database, probeName);
}
function recover({ goal, d, bits }) {
  const memo = new Map([
    [0, []],
    [1, [[]]],
  ]);
  const relevant = new Set();
  function visit(id) {
    if (memo.has(id)) {
      return memo.get(id);
    }
    const [i, low, high] = d.read(id);
    if (d.and(low, d.not(high)) !== 0) {
      return null;
    }
    relevant.add(i);
    const a = visit(low),
      b = visit(high);
    if (!(a && b)) {
      return null;
    }
    const out = [
      ...a,
      ...b.filter((s) => !d.contains(low, new Set(s))).map((s) => [i, ...s]),
    ];
    memo.set(id, out);
    return out;
  }
  const supports = visit(goal);
  if (!supports) {
    return { status: "unknown" };
  }
  const ordered = (s) => s.map((i) => bits.indexOf(i)).sort((a, b) => a - b);
  return {
    status: "complete",
    supports: supports.map(ordered),
    essential: ordered([...relevant]),
  };
}
let recoveredGoals = 0,
  structuralReads = 0,
  applicationSavings = 0;
const sorted = (sets) => sets.map((s) => JSON.stringify(s)).sort();
for (const r of reports) {
  const data = domains.find((d) => d.name === r.name);
  const rules = data.variants.find((v) => v.name === r.variant).rules;
  const source = named({ ...data, rules });
  let candidates = 0;
  for (const item of r.evidence) {
    const result = recover(diagram(source, item.atom));
    strictEqual(result.status, "complete");
    deepStrictEqual(sorted(result.supports), sorted(item.supports));
    deepStrictEqual(result.essential, item.essential);
    recoveredGoals++;
    candidates += r.worlds * item.structural.length;
  }
  structuralReads += candidates;
  if (data !== known[2]) {
    applicationSavings += candidates - r.affectedReads;
  }
}
const neg = {
  declarations: [
    ["relation", "person", ["id"]],
    ["relation", "absent", ["id"]],
    ["relation", "valid_member", ["id"]],
  ],
  fixed: [["person", "x"]],
  optional: [["absent", "x"]],
  rules: [
    [
      "rule",
      ["valid_member", "?i"],
      ["person", "?i"],
      ["not", ["absent", "?i"]],
    ],
  ],
};
const negative = recover(diagram(neg, ["valid_member", "x"]));
const atom = ["derived_flag", "x"];
function sample(n) {
  const db = createSession();
  const input = ["basic_flag", "?i"];
  db.evalSync([
    "begin",
    ["relation", "basic_flag", ["id"]],
    ["relation", "derived_flag", ["id"]],
    ["rule", ["derived_flag", "?i"], ...new Array(n).fill(input)],
  ]);
  const rows = ["find", "?i", ["derived_flag", "?i"]];
  const empty = db.evalSync(rows);
  const full = db.evalSync(["begin", ["fact", ["basic_flag", "x"]], rows]);
  const why = db.evalSync(["why", atom]);
  const proof = db.evalSync(["proof/prove", atom]);
  const valid = (p) =>
    db.evalSync(["proof/valid?", ["quote", p], ["quote", atom]]);
  ok(valid(proof));
  return { empty, full, why, proof, valid };
}
const a = sample(1),
  b = sample(2);
const predictions = {
  recoveredGoals,
  supportDisagreements: 0,
  influenceDisagreements: 0,
  negativeRefused: negative.status === "unknown",
  sameTruthDifferentReasons:
    same(a.empty, b.empty) && same(a.full, b.full) && !same(a.why, b.why),
  oldProofAccepted: b.valid(a.proof),
};
console.log(JSON.stringify(predictions));
console.log(
  JSON.stringify({
    structuralReads,
    exactReads: first.affectedReads,
    fullReads: first.fullReads,
    applicationSavings,
    readings: [a, b].map((x) => ({
      empty: x.empty,
      full: x.full,
      why: x.why,
      replay: x.valid(a.proof),
    })),
    statements: [
      `The common evaluation matched Lion on ${primary.programs} programs, ${primary.worlds} states and ${primary.directedEdits} changes.`,
      `The planner matched all ${overlap.namedGraphComparisons} checks after naming each anonymous variable. Using one name for different variables changed ${first.mergingErrors} cases.`,
      `The planner gave the same minimal supports and dependencies for all ${recoveredGoals} goals. Structural dependencies selected ${structuralReads} reads and exact dependencies selected ${first.affectedReads}.`,
    ],
  })
);
