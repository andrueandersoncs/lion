// Public observations only. Use ordered key arrays and serialized query
// results because structural equality itself ignores the evidence at issue.
import { evalLionSync } from "@lionlang/core";

const eq = (x, y) => JSON.stringify(x) === JSON.stringify(y);
const variable = "?v";
const accepts = (v, shape) => ["schema/fits?", v, shape];
const both = (s, t) => ["schema/allOf", s, t];
const either = (s, t) => ["schema/anyOf", s, t];
const keys = (v) => ["object/keys", v];
const query = (goal) => ["query", goal];

function observe(program) {
  try {
    return evalLionSync(program);
  } catch (error) {
    return { error: error._tag ?? error.name, message: error.message };
  }
}

function prove(goal) {
  const form = ["proof/prove", goal];
  return { result: observe(form), valid: observe(["proof/valid?", form]) };
}

function hypothetical(value, goal) {
  return observe([
    "begin",
    ["relation", "candidate", ["value"]],
    [
      "assuming",
      ["fact", ["candidate", value]],
      query(["and", ["candidate", variable], goal]),
    ],
  ]);
}

export const firstIs = (name) => [
  "lambda",
  ["r"],
  ["=", ["array/at", keys("r"), 0], ["quote", name]],
];

// Check each concrete value independently, before asking Lion to bind v.
// No query reuses a database from a different invocation.
export function inspect(shape, predicate, records, details = false) {
  const filtered = both(shape, predicate);
  const goal = accepts(variable, filtered);
  const inclusion = ["schema/includes?", shape, predicate];
  const universal = [
    "forall",
    [variable],
    ["implies", accepts(variable, shape), accepts(variable, predicate)],
  ];
  const row = {
    shape,
    predicate,
    supplied: records.map((record) => ({
      keys: observe(keys(record)),
      member: observe(accepts(record, shape)),
      accepted: observe(accepts(record, predicate)),
      filtered: observe(accepts(record, filtered)),
    })),
    listed: observe(["find", keys(variable), accepts(variable, shape)]),
    binding: observe(query(goal)),
    inclusion: observe(inclusion),
  };
  if (details) {
    row.assuming = records.map((r) => hypothetical(r, goal));
    row.universal = observe(query(universal));
    row.all = prove(universal);
    row.some = prove(["exists", [variable], goal]);
    row.includes = prove(inclusion);
  }
  return row;
}

export function order() {
  const a = { a: 0, b: 0 },
    b = { b: 0, a: 0 };
  const same = observe(["=", a, b]);
  const predicate = firstIs("a");
  const records = [a, b];
  const shapes = {
    a,
    b,
    unionAB: either(a, b),
    unionBA: either(b, a),
    meetAB: both(a, b),
    meetBA: both(b, a),
  };
  const cases = Object.fromEntries(
    Object.entries(shapes).map(([name, s]) => [
      name,
      inspect(s, predicate, records, true),
    ])
  );
  const rows = Object.values(cases);
  const supplied =
    same === true &&
    rows.every(({ supplied }) =>
      eq(supplied, [
        { keys: ["a", "b"], member: true, accepted: true, filtered: true },
        { keys: ["b", "a"], member: true, accepted: false, filtered: false },
      ])
    );
  const selected = [a, b, b, a, a, b];
  const retained = rows.every((row, i) =>
    eq(row.listed, [Object.keys(selected[i])])
  );
  const yes = [{ v: a }];
  const binding = rows.every(
    (row, i) =>
      eq(row.binding, selected[i] === a ? yes : []) &&
      eq(row.assuming, [yes, []])
  );
  const inclusion = rows.every(
    (row, i) => row.inclusion === (selected[i] === a)
  );

  // Changing a field makes both candidates distinct even under Lion equality.
  // Holding equality fixed and replacing the observer with structural equality
  // makes the truth independent of which representation wins.
  const changed = { b: 1, a: 0 };
  const invariant = ["lambda", ["r"], ["=", "r", ["quote", a]]];
  const unequal = [either(a, changed), either(changed, a)].map((s) =>
    inspect(s, predicate, [a, changed])
  );
  const constant = [shapes.unionAB, shapes.unionBA].map((s) =>
    inspect(s, invariant, records)
  );
  const controls =
    observe(["=", a, changed]) === false &&
    unequal.every(
      (r) =>
        r.listed.length === 2 && eq(r.binding, yes) && r.inclusion === false
    ) &&
    constant.every(
      (r) =>
        r.binding.length === 1 &&
        r.inclusion === true &&
        r.supplied.every((v) => v.filtered === true)
    );

  // Verdict relative to all raw records accepted by the schema. This is
  // distinct from quantification over just the listed representatives.
  const observed = rows.every((row, i) => {
    const ok = selected[i] === a;
    return (
      eq(row.universal, ok ? [{}] : []) &&
      row.all.result.proved === ok &&
      row.all.valid === ok &&
      (ok
        ? eq(row.all.result.proof?.exhaustion, {
            checkedCases: 1,
            kind: "finite-exhaustion",
            method: "listed",
          })
        : eq(row.all.result.counterexample, { "?v": b })) &&
      row.some.result.proved === ok &&
      row.some.valid === false &&
      row.includes.result.proved === ok &&
      row.includes.valid === ok
    );
  });
  return {
    metrics: {
      binding: supplied && retained && controls && binding,
      inclusion: supplied && retained && controls && inclusion,
    },
    same,
    supplied,
    retained,
    controls,
    observed,
    missedWitness: Object.keys(cases).filter((k) => eq(cases[k].binding, [])),
    missedCounterexample: Object.keys(cases).filter(
      (k) => cases[k].inclusion === true
    ),
    cases,
    unequal,
    constant,
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(order()));
}
