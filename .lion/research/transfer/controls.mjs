import invariant from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { evalLionSync, stdlib } from "@lionlang/core";
import ts from "typescript";
import { emitModuleRaw } from "../../../packages/metrics/src/lion-compiler.ts";
import { constants, evaluate, source } from "../orbits/language.mjs";
import { representatives } from "../orbits/orders.mjs";
import { target } from "../orbits/target.mjs";
import { compile } from "./goal.mjs";

const name = "stockAvailable";
const fn = {
  name,
  params: [["stock", "number"]],
  returns: "number",
  body: ["number/max", "stock", 0],
};
const definition = ["define", name, ["lambda", ["stock"], fn.body]];
const moduleText = emitModuleRaw(
  {
    module: "stock",
    target: "stock.ts",
    description: "Stock on hand",
    functions: [fn],
    theorems: [],
  },
  "specs/stock.lion.json",
  []
);
const bindings = [{ name, left: source(fn), right: target(moduleText, name) }];
// Execute only the closed generated module for the fixed stock definition.
// Both decoders consume their own input, not the other's representation.
const generated = {};
runInNewContext(
  ts.transpileModule(moduleText, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ESNext,
    },
  }).outputText,
  { exports: generated }
);
const pins = ({ left, right }) =>
  [...new Set([...constants(left), ...constants(right)])].sort((a, b) => a - b);
const variable = "?s";
const domain = ["schema/fits?", variable, "value/integer?"];
const match = (n) => ["=", [name, variable], n];
const denial = (n) => [
  "not",
  ["exists", [variable], ["and", domain, match(n)]],
];
const universal = (n) => [
  "forall",
  [[variable, "value/integer?"]],
  ["not", match(n)],
];
const closed = ["=", [name, -1], 0];

function run(clause, limits) {
  const calls = [],
    failures = [];
  const environment = {
    ...stdlib,
    [name]: (x) => {
      const result = generated[name](x);
      calls.push(x);
      return result;
    },
  };
  const types = clause.left.params.map(([, t]) => t);
  for (const args of representatives(types, limits)) {
    const goal = clause.ground(args);
    const lion = evalLionSync(["begin", definition, goal]);
    const actual = evalLionSync(goal, { environment });
    invariant.equal(lion, evaluate(clause.left, args));
    invariant.equal(actual, evaluate(clause.right, args));
    invariant.equal(actual, lion);
    if (!actual) {
      failures.push(args);
    }
  }
  return { calls, failures };
}

// The only integer in the two function bodies is zero. A caller can
// introduce a further equality class whose sole possible member is n.
export function probe(n, forall) {
  const [test] = compile(forall ? universal(n) : denial(n), bindings);
  return { old: run(test, pins(bindings[0])), full: run(test, pins(test)) };
}

const refused = (action) => {
  try {
    action();
    return false;
  } catch (error) {
    if (!(error instanceof RangeError)) {
      throw error;
    }
    return true;
  }
};
export function controls() {
  const [base, negated, positive] = compile(
    ["and", closed, denial(7), universal(7)],
    bindings
  );
  const ground = run(base, pins(base));
  const { old, full } = probe(7, false);
  invariant.deepEqual(full, run(negated, pins(negated)));
  invariant.deepEqual(full, run(positive, pins(positive)));
  const arithmetic = ["=", ["number/add", 1, 2], 4];
  const failures = {
    missingDomain: ["not", ["exists", [variable], ["and", match(7)]]],
    arithmetic: ["=", [name, ["number/add", 1, 2]], 3],
    skippedConjunct: ["and", closed, arithmetic],
    skippedBranch: ["or", closed, arithmetic],
    missingBinder: [
      "forall",
      [[variable, "value/integer?"]],
      ["=", [name, "?other"], variable],
    ],
    omittedVariable: [
      "forall",
      [
        [variable, "value/integer?"],
        ["?other", "value/integer?"],
      ],
      match(7),
    ],
    arity: ["=", [name], 0],
    type: ["=", [name, false], 0],
  };
  const rejected = Object.fromEntries(
    Object.entries(failures).map(([k, g]) => [
      k,
      refused(() => compile(g, bindings)),
    ])
  );
  rejected.missingValue = refused(() => negated.ground([]));
  return {
    literal:
      ground.calls.length === 1 &&
      ground.failures.length === 0 &&
      old.calls.length === 3 &&
      old.failures.length === 0 &&
      full.calls.includes(7) &&
      full.failures.length === 1 &&
      full.failures[0][0] === 7,
    negative:
      Object.values(rejected).every(Boolean) &&
      evalLionSync(arithmetic) === false,
    ground,
    old,
    full,
    rejected,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(controls()));
}
