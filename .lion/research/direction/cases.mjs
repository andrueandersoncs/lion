import invariant from "node:assert/strict";
import { evalLionSync as run } from "../../../packages/core/src/index.ts";

const quote = (x) => ["quote", x];
const exists = (g) => ["exists", ["?x"], g];
const double = (g) => ["not", ["not", g]];
const explain = (g) => ["query", g, { explain: true }];
const find = (g) => ["find", "?x", g];
const picked = (value) => ["picked", value];
const valid = (proof, claim) => ["proof/valid?", proof, quote(claim)];
const viaRule = (goal, request) => [
  "begin",
  ["relation", "picked", ["v"]],
  ["rule", picked("?x"), goal],
  request,
];

function refused(request, message) {
  try {
    run(request);
  } catch (error) {
    invariant.equal(error._tag, "LogicError");
    invariant.match(error.message, message);
    return error._tag;
  }
  invariant.fail(`Expected refusal of ${JSON.stringify(request)}`);
}

function steps(plan, outputs) {
  invariant.deepEqual(plan.outputs, outputs);
  invariant.equal(plan.branches.length, 1);
  return plan.branches[0].steps.map(({ operator, boundVars, outputVars }) => ({
    operator,
    boundVars,
    outputVars,
  }));
}

// Expected values and grounded checks come from the fixtures, independently
// of both the compiled plan and the proposed binding directions.
function observe(goal, expected, ground) {
  const row = picked(expected[0]);
  const claim = exists(goal);
  const proof = ["proof/prove", row];
  const example = ["proof/prove", claim];
  const result = run(
    viaRule(goal, {
      rows: ["query", goal],
      found: find(goal),
      plan: explain(goal),
      derived: ["query", picked("?x")],
      why: ["why", row],
      proof,
      example,
      accepted: valid(proof, row),
      changed: valid(proof, picked(expected.at(-1) + 1)),
      exampleAccepted: valid(example, claim),
    })
  );
  const rows = expected.map((x) => ({ x }));
  invariant.deepEqual(result.rows, rows);
  invariant.deepEqual(result.derived, rows);
  invariant.deepEqual(result.found, expected);
  invariant.deepEqual(steps(result.plan, ["x"]), [
    { operator: "binding", boundVars: [], outputVars: ["x"] },
  ]);
  invariant.deepEqual(result.why, {
    fact: row,
    rule: ["rule", picked("?x"), goal],
    because: [{ check: ground }],
  });
  invariant.equal(run(result.why.because[0].check), true);
  invariant.deepEqual(result.proof, { proved: true, proof: result.why });
  invariant.equal(result.accepted, true);
  invariant.equal(result.changed, false);
  invariant.deepEqual(result.example, {
    proved: true,
    proof: { check: claim },
    example: { "?x": expected[0] },
  });
  invariant.equal(result.exampleAccepted, false);
  return result;
}

function scope(a, b) {
  const inner = ["in", "?x", quote([a, b])];
  const local = exists(["=", "?x", b]);
  const shadow = ["and", ["=", "?x", a], local];
  const nested = double(inner);
  const hidden = double(exists(inner));
  const result = run(
    viaRule(nested, {
      shadow: ["query", shadow],
      shadowPlan: explain(shadow),
      unscoped: ["query", ["and", ["=", "?x", a], ["=", "?x", b]]],
      standalone: ["query", local],
      nested: ["query", nested],
      plan: explain(nested),
      found: find(nested),
      findPlan: explain(find(nested)),
      published: ["query", picked("?x")],
      hidden: ["query", hidden],
      empty: ["query", double(["in", "?x", quote([])])],
    })
  );
  invariant.deepEqual(result.shadow, [{ x: a }]);
  invariant.deepEqual(result.unscoped, []);
  invariant.deepEqual(result.standalone, [{}]);
  // The private counter can vary between runs. Check it before projecting it out.
  const [outer, innerStep] = steps(result.shadowPlan, ["x"]);
  invariant.deepEqual(outer.outputVars, ["x"]);
  invariant.match(innerStep.outputVars[0], /^x#\d+$/);
  invariant.deepEqual(result.nested, [{}]);
  invariant.deepEqual(result.hidden, [{}]);
  invariant.deepEqual(result.empty, []);
  invariant.deepEqual(result.found, [a, b]);
  invariant.deepEqual(result.published, [{ x: a }, { x: b }]);
  const binding = steps(result.plan, []);
  invariant.deepEqual(binding, [
    { operator: "binding", boundVars: [], outputVars: ["x"] },
  ]);
  invariant.deepEqual(steps(result.findPlan, ["x"]), binding);
  return {
    shadow: result.shadow,
    unscoped: result.unscoped,
    existential: result.standalone,
    doubleNegative: {
      stepOutputs: binding[0].outputVars,
      queryOutputs: result.plan.outputs,
      query: result.nested,
      find: result.found,
      rule: result.published,
      empty: result.empty,
    },
    private: {
      query: result.hidden,
      find: refused(find(hidden), /Unsafe find/),
      rule: refused(
        viaRule(hidden, ["query", picked("?x")]),
        /Unsafe rule head/
      ),
    },
  };
}

function limits(a, b) {
  const reverse = ["in", a, "?xs"];
  const late = ["and", reverse, ["=", "?xs", quote([a, b])]];
  const integer = ["schema/fits?", "?x", "value/integer?"];
  const predicate = ["schema/fits?", "?x", "value/string?"];
  const result = run({
    late: ["query", late],
    checked: ["query", ["and", predicate, ["=", "?x", "ok"]]],
    plan: explain(late),
    integer: explain(integer),
    exists: ["query", exists(integer)],
  });
  invariant.deepEqual(result.late, [{ xs: [a, b] }]);
  invariant.deepEqual(result.checked, [{ x: "ok" }]);
  invariant.deepEqual(result.exists, [{}]);
  const scheduled = steps(result.plan, ["xs"]);
  invariant.deepEqual(scheduled, [
    { operator: "binding", boundVars: [], outputVars: ["xs"] },
    { operator: "binding", boundVars: ["xs"], outputVars: [] },
  ]);
  invariant.equal(JSON.parse(result.plan.branches[0].steps[1].clause)[0], "in");
  const symbolic = steps(result.integer, ["x"]);
  invariant.deepEqual(symbolic, [
    { operator: "filter", boundVars: [], outputVars: ["x"] },
  ]);
  return {
    reverseMembership: refused(["query", reverse], /Unsafe goal.*\?xs/),
    unknownEquality: refused(["query", ["=", "?x", "?y"]], /Unsafe goal/),
    unknownSchema: refused(
      ["query", ["schema/fits?", "?x", "?s"]],
      /Unsafe goal/
    ),
    predicateEnumeration: refused(["query", predicate], /is a predicate/),
    predicateCheck: result.checked,
    suppliedList: { rows: result.late, steps: scheduled },
    integer: {
      step: symbolic[0],
      query: refused(["query", integer], /infinitely many values/),
      exists: result.exists,
    },
  };
}

export function cases(a = 2, b = 4) {
  invariant(Number.isSafeInteger(a) && Number.isSafeInteger(b) && a < b);
  const list = quote([a, b, a]);
  const schema = ["schema/anyOf", a, b];
  const record = quote({ v: a });
  const left = ["=", "?x", a];
  const right = ["=", a, "?x"];
  const checked = [];
  const producer = (goal, expected, ground) => {
    const result = observe(goal, expected, ground);
    checked.push(result);
    return { goal, rows: result.rows, check: result.why.because[0].check };
  };
  const directions = {
    equalLeft: producer(left, [a], ["=", a, a]),
    equalRight: producer(right, [a], ["=", a, a]),
    element: producer(["in", "?x", list], [a, b], ["in", a, list]),
    value: producer(
      ["schema/fits?", "?x", schema],
      [a, b],
      ["schema/fits?", a, schema]
    ),
    pattern: producer(
      ["schema/fits?", record, { v: "?x" }],
      [a],
      ["schema/fits?", record, { v: a }]
    ),
  };
  const proof = checked[0].proof;
  const switched = run(viaRule(right, valid(quote(proof), picked(a))));
  invariant.equal(switched, false);
  return {
    directions,
    evidence: {
      checkedDirections: checked.length,
      validGroundRows: checked.every((r) => r.accepted),
      validChangedRows: checked.some((r) => r.changed),
      validSwitchedEqualityRule: switched,
      existentialExamplesReturned: checked.every((r) => r.example.proved),
      validExistentialExamples: checked.some((r) => r.exampleAccepted),
    },
    scope: scope(a, b),
    limits: limits(a, b),
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(cases()));
}
