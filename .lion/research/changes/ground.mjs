// GF.READS. Real Lion programs over three removable facts. Each true row
// supplies one conjunction in a disjunctive normal form for the table.
import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { evalLionSync } from "@lionlang/core";
import { instructions } from "./decisions.mjs";
import { trace } from "./reads.mjs";

const goal = ["goal", 0];
const facts = [0, 1, 2].map((i) => ["bit", i]);
const schema = [
  "begin",
  ["relation", "goal", ["x"]],
  ["relation", "bit", ["x"]],
];
const bit = (n, i) => Boolean(n & (1 << i));

function source(table) {
  const body = ["or"];
  for (let row = 0; row < 8; row++) {
    if (bit(table, row)) {
      body.push([
        "and",
        ...facts.map((atom, i) => (bit(row, i) ? atom : ["not", atom])),
      ]);
    }
  }
  return [...schema, ["fact", ...facts], ["rule", goal, body]];
}

function controls() {
  const [b, x] = facts;
  const start = [...schema, ["fact", x], ["fact", b]];
  const compile = (...extra) =>
    instructions([...start, ...extra], goal).program;
  const test = (expr) => compile(["rule", goal, expr]);
  // Swapped declarations distinguish slot order from atom order. The
  // constant suffix cases require a read even when the result is fixed.
  invariant.equal(compile(), false);
  invariant.equal(test(["and", false, b]), false);
  invariant.equal(test(["or", true, b]), true);
  invariant.deepEqual(test(["or", b, true]), [1, true, true]);
  invariant.deepEqual(test(["and", b, false]), [1, false, false]);
  invariant.deepEqual(test(["and", b, b]), [1, [1, true, false], false]);
  invariant.deepEqual(test(["or", b, x]), [1, true, [0, true, false]]);
  invariant.deepEqual(test(["and", ["not", b], x]), [
    1,
    false,
    [0, true, false],
  ]);
  invariant.deepEqual(compile(["rule", goal, x], ["fact", goal]), [
    0,
    true,
    [2, true, false],
  ]);

  const invalid = {
    unusedUnknown: [["rule", b, ["unknown", 0]]],
    deadCycle: [["rule", b, ["or", true, b]]],
    indirectCycle: [
      ["rule", b, ["not", x]],
      ["rule", x, b],
    ],
    variable: [["rule", ["goal", "?x"], b]],
    negationArity: [["rule", goal, ["not", x, b]]],
    builtin: [["rule", goal, ["=", x, b]]],
    emptyBody: [["rule", goal]],
    unknown: [["rule", goal, ["unknown", 0]]],
    duplicateFact: [["fact", b]],
    factArity: [["fact", ["bit", 0, 1]]],
    computedArgument: [["fact", ["bit", ["+", 1, 1]]]],
    duplicateRelation: [["relation", "goal", ["y"]]],
    reserved: [["relation", "and", ["x"]]],
    update: [["retract", x]],
  };
  for (const [name, forms] of Object.entries(invalid)) {
    invariant.throws(
      () => compile(...forms),
      /Cyclic ground rule|Unsupported ground program/,
      name
    );
  }
  return Object.keys(invalid);
}

export function ground() {
  const digest = createHash("sha256");
  let cases = 0,
    holds = 0;
  for (let table = 0; table < 256; table++) {
    const root = source(table);
    const compiled = instructions(root, goal);
    invariant.deepEqual(compiled.facts, facts);
    digest.update(JSON.stringify([table, root, compiled]));
    for (let world = 0; world < 8; world++) {
      const initial = facts.map((_, i) => bit(world, i));
      const removed = facts.filter((_, i) => !initial[i]);
      const changes = removed.length ? [["retract", ...removed]] : [];
      const actual = evalLionSync([
        ...root,
        ...changes,
        { value: goal, rows: ["query", ["bit", "?x"]] },
      ]);
      const result = trace(compiled.program, initial);
      const label = JSON.stringify({ table, world });
      invariant.deepEqual(
        actual.rows,
        facts.filter((_, i) => initial[i]).map(([, x]) => ({ x })),
        label
      );
      invariant.equal(actual.value, bit(table, world), label);
      invariant.equal(result.value, actual.value, label);
      digest.update(JSON.stringify([world, removed, actual, result]));
      cases++;
      if (actual.value) {
        holds++;
      }
    }
  }
  invariant.equal(cases, 2048);
  invariant.equal(holds, 1024);
  const rejected = controls();
  invariant.equal(rejected.length, 14);
  return {
    tables: 256,
    cases,
    holds,
    hash: digest.digest("hex"),
    rejected: rejected.length,
    controls: rejected,
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(ground()));
}
