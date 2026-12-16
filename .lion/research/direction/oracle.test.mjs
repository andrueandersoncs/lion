import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { oracle } from "./oracle.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const forms = ["=", "in", "schema/fits?"];

// Independently predict which callbacks are required. Presence of one
// successful mode alone does not specify this order.
function trace({ form, known: [a, b], free: [u, v] }) {
  if (form === "=") {
    return [
      "known0",
      "known1",
      ...(a ? [] : ["free0"]),
      ...(!b && (a || u) ? ["free1"] : []),
    ];
  }
  if (form === "in") {
    return ["known1", ...(b ? ["free0"] : []), ...(b && !u ? ["known0"] : [])];
  }
  return [
    "known0",
    a ? "free1:pattern" : "free0",
    ...((a ? !v : u) ? ["known1"] : []),
  ];
}

beforeAll(async () => {
  const {
    routes,
    pairs,
    forms: actual,
    rows,
    schemas,
    scope,
    explanation,
  } = await oracle();
  expect(routes.errors).toEqual([]);
  expect(routes.checked).toBe(256);
  expect(routes.counts).toMatchObject({
    forms: 31,
    functions: 210,
    symbols: 14,
    namedCallOverlap: 95,
    expressions: 11,
  });
  expect(actual).toEqual(forms);
  expect(pairs).toEqual({
    "=": [
      [0, 1, false],
      [1, 0, false],
    ],
    in: [[0, 1, false]],
    "schema/fits?": [
      [1, 0, true],
      [0, 1, false],
    ],
  });
  expect(rows).toHaveLength(64);
  const variants = new Set();
  for (const row of rows) {
    const { form, known, free, allow } = row;
    variants.add(JSON.stringify([form, known, free, allow]));
    expect(row.trace).toEqual(trace(row));
    const mode = (list) =>
      known.every(Boolean) ||
      list.some(
        ([to, from]) =>
          known[from] &&
          free[to] &&
          (form !== "schema/fits?" || to !== 0 || allow)
      );
    expect(row.ready).toBe(mode(pairs[form]));
  }
  expect(variants.size).toBe(64);
  for (const [name, ready] of Object.entries({
    literal: true,
    integer: false,
    open: true,
    closed: false,
    pattern: true,
  })) {
    expect(schemas[name]).toMatchObject({ ready, actual: ready });
  }
  expect(scope.sourceOnly).toEqual(["y"]);
  const c = scope.cases;
  expect(c.member).toMatchObject({
    scope: ["x", "y"],
    targets: ["x"],
    fromEmpty: [],
    fromSource: ["y", "x"],
    ready: [false, false, true, true],
  });
  expect(c.was).toEqual(c.member);
  expect(c.nestedWas).toEqual(c.member);
  expect(c.hideSource.scope).toEqual(["x"]);
  expect(c.hideTarget.scope).toEqual(["y"]);
  expect(c.negative.scope).toEqual([]);
  expect(c.shadow.scope).toEqual(["y", "x"]);
  expect(c.repeated).toMatchObject({ binders: ["x", "x"], scope: ["x"] });
  expect(c.relation).toMatchObject({ binder: true, fromEmpty: ["x"] });
  for (const name of forms) {
    expect(explanation.examples[name]).toMatchObject({
      outputs: ["x"],
      targets: ["x"],
      outputVars: ["x", "y", "y"],
      extra: ["y", "y"],
    });
  }
  expect(explanation.refused.error).toBe("LogicError");
  expect(explanation.supplied.value).toEqual([
    { x: 1, ys: [1, 2] },
    { x: 2, ys: [1, 2] },
  ]);
  expect(explanation.unbounded.error).toBe("LogicError");
  expect(explanation.bounded.value).toEqual([{ x: 0 }, { x: 1 }, { x: 2 }]);
}, 60_000);

it.prop(
  "a binding step can mention a private source twice even though no answer exports it",
  {
    form: Schema.Literals(forms),
    a: int(-40, 40),
    b: int(-40, 40),
    index: int(0, 100),
  },
  ({ form, a, b, index }) => {
    const x = `x${index}`,
      y = `local${index}`;
    const source = ["find", `?${y}`, ["in", `?${y}`, ["quote", [a, b]]]];
    const ask = ["query", [form, `?${x}`, source]];
    const values = [...new Set([a, b])].sort((l, r) => l - r);
    const result = evalLionSync(ask);
    expect(result).toEqual(
      (form === "in" ? values : [values]).map((v) => ({ [x]: v }))
    );
    const explain = evalLionSync([...ask, { explain: true }]);
    expect(explain.outputs).toEqual([x]);
    expect(explain.branches[0].steps[0]).toMatchObject({
      operator: "binding",
      outputVars: [x, y, y],
    });
  },
  options
);

it.prop(
  "a private variable under negation shadows the outer binder and cannot leak",
  {
    outer: int(0, 49),
    inner: int(50, 99),
    populated: Schema.Boolean,
  },
  ({ outer, inner, populated }) => {
    const inside = ["in", "?x", ["quote", populated ? [inner] : []]];
    const ask = (condition) =>
      evalLionSync(["query", ["and", ["=", "?x", outer], ["not", condition]]]);
    expect(ask(["exists", ["?x"], inside])).toEqual(
      populated ? [] : [{ x: outer }]
    );
    expect(ask(inside)).toEqual([{ x: outer }]);
  },
  options
);
