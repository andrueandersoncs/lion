/** Independent validation of an approved implementation. Prove a stronger
 * postcondition than the finite inputs used by the synthesis adapter. */
import { strict as ensure } from "node:assert/strict";
import { evalLionSync } from "@lionlang/core";
import { approveProgram, planProgram, verifyProgram } from "@lionlang/factory";

const task = {
  template: [
    "lambda",
    ["x"],
    [
      "number/add",
      ["func/hole", "term", "number"],
      ["func/hole", "offset", "number"],
    ],
  ],
  grammar: [
    {
      name: "term",
      choices: [
        { body: "x", cost: 1 },
        { body: ["number/add", "x", "x"], cost: 2 },
        { body: ["number/multiply", 2, "x"], cost: 4 },
      ],
    },
    {
      name: "offset",
      choices: [
        { body: 0, cost: 1 },
        { body: 3, cost: 2 },
      ],
    },
  ],
  domain: [Array.from({ length: 21 }, (_, i) => i - 10)],
  properties: [
    {
      name: "balance",
      predicate: [
        "lambda",
        ["n", "y"],
        ["=", ["number/subtract", "y", "n"], ["number/add", "n", 3]],
      ],
      reject: -100,
    },
  ],
  budget: 300,
};
const proposal = await planProgram(task);
ensure(await verifyProgram(task, proposal));
ensure.equal(proposal.cost, 4);
const fn = await approveProgram(task, proposal, proposal.digest);
ensure(Array.isArray(fn) && fn.length === 3 && fn[0] === "lambda");
ensure.deepEqual(fn[1], ["x"]);
const bound = 1_000_000;
const guard = [
  "and",
  ["schema/fits?", "?n", "value/integer?"],
  ["number/greaterThanOrEqualTo", "?n", -bound],
  ["number/lessThanOrEqualTo", "?n", bound],
];
const ranges: unknown[] = [];
function checkRange(expr: unknown) {
  const report = evalLionSync([
    "begin",
    ["define", "p", ["proof/bounds", expr, guard]],
    {
      min: ["object/get", "p", "min"],
      max: ["object/get", "p", "max"],
      valid: [
        "and",
        ["proof/valid?", ["object/get", "p", "minProof"]],
        ["proof/valid?", ["object/get", "p", "maxProof"]],
      ],
    },
  ]) as { min: number; max: number; valid: boolean };
  ensure(
    report.valid &&
      Number.isSafeInteger(report.min) &&
      Number.isSafeInteger(report.max) &&
      report.min <= report.max
  );
  ranges.push(report);
  return expr;
}
// This grammar has no local binding forms, aliases or quoted subexpressions.
function symbolic(ast: unknown): unknown {
  if (ast === "x") {
    return "?n";
  }
  if (Number.isSafeInteger(ast)) {
    return ast;
  }
  ensure(
    Array.isArray(ast) &&
      ast.length === 3 &&
      ["number/add", "number/subtract", "number/multiply"].includes(ast[0])
  );
  return checkRange([ast[0], symbolic(ast[1]), symbolic(ast[2])]);
}
const expression = symbolic(fn[2]);
const obligation = (value: unknown) =>
  evalLionSync([
    "begin",
    [
      "define",
      "p",
      [
        "proof/prove",
        [
          "forall",
          ["?n"],
          [
            "implies",
            guard,
            [
              "=",
              checkRange(["number/subtract", value, "?n"]),
              checkRange(["number/add", "?n", 3]),
            ],
          ],
        ],
      ],
    ],
    {
      proved: ["object/get", "p", "proved"],
      valid: ["proof/valid?", "p"],
      vacuous: ["object/get", "p", "vacuous", false],
      counterexample: ["object/get", "p", "counterexample", null],
    },
  ]) as {
    proved: boolean;
    valid: boolean;
    vacuous: boolean;
    counterexample: Record<string, number> | null;
  };
const proof = obligation(expression);
ensure.deepEqual(proof, {
  proved: true,
  valid: true,
  vacuous: false,
  counterexample: null,
});
const broken = ["number/add", fn[2], 1];
const control = obligation(symbolic(broken));
const x = control.counterexample?.["?n"];
ensure(
  !(control.proved || control.valid) &&
    typeof x === "number" &&
    Number.isSafeInteger(x) &&
    Math.abs(x) <= bound
);
ensure.notEqual(evalLionSync([["lambda", ["x"], broken], x]), 2 * x + 3);
for (const n of [-bound, -1, 0, 1, bound]) {
  ensure.equal(evalLionSync([fn, n]), 2 * n + 3);
}
console.log(
  JSON.stringify({
    fn,
    cost: proposal.cost,
    rejected: proposal.refinement.previous.length,
    synthesizedOn: 21,
    provedOn: 2 * bound + 1,
    proof,
    ranges,
    control,
  })
);
