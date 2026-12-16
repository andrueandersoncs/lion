// GF.CONFLICT. Predictions fixed from the producers alone and the consumers
// on singletons. Equality here is serialized output equality, including order.
import { evalLionSync } from "@lionlang/core";

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const v = "?v";
const fact = (r) => ["fact", ["pick", r]];
const keys = (r) => ["object/keys", r];
const quote = (x) => ["quote", x];
const firstIs = (key) => [
  "lambda",
  ["row"],
  ["=", ["array/at", keys("row"), 0], key],
];
const relation = ["relation", "pick", ["record"]];
const kinds = ["fact", "assuming", "anyOf", "allOf"];
const aspects = ["equality", "keys", "proof", "why", "higher"];

function source(kind, x, y) {
  switch (kind) {
    case "fact":
      return [
        ["pick", v],
        (form) => ["begin", relation, fact(x), fact(y), form],
      ];
    case "assuming":
      return [
        ["pick", v],
        (form) => ["begin", relation, fact(x), ["assuming", fact(y), form]],
      ];
    case "anyOf":
    case "allOf":
      return [["schema/fits?", v, [`schema/${kind}`, x, y]], (form) => form];
    default:
      throw new Error("Unknown producer");
  }
}

// A complete proof contains the formula too. This projection asks for its
// verdict, validity, method and witness or counterexample, not its syntax.
function proof(p, valid) {
  const method = p.counterexample
    ? "counterexample"
    : (p.proof?.exhaustion?.method ??
      (p.proof?.because?.[0]?.because?.[0]?.given ? "given" : null));
  return [p.proved, valid, method, p.witness?.[v] ?? p.counterexample?.[v]];
}

function why(tree) {
  const branch = tree.rule ? tree : tree.because[0];
  const [leaf, ok] = branch.because;
  return [
    Boolean(tree.fact),
    leaf.given ? "given" : "checked",
    leaf.given ? leaf.fact[1] : leaf.check[1][1],
    ok?.check ? "passed" : branch.but?.absent ? "failed" : null,
  ];
}

// Only flat records of integer fields in this finite comparison.
const agrees = (x, y) =>
  Object.keys(x).length === Object.keys(y).length &&
  Object.keys(x).every((k) => Object.hasOwn(y, k) && x[k] === y[k]);
function predict(kind, x, y, reference, key) {
  if (!agrees(x, y)) {
    throw new RangeError("Expected equal fields");
  }
  // Equal duplicate facts keep the first. A union's final representative
  // wins, while a conjunction uses the first finite source.
  const record = kind === "anyOf" ? y : x;
  const names = Object.keys(record);
  const passed = names[0] === key;
  const given = kind === "fact" || kind === "assuming";
  return {
    selected: [{ v: record }],
    equality: [agrees(record, reference)],
    keys: [names],
    proof: [
      passed,
      passed,
      passed ? (given ? "given" : "listed") : "counterexample",
      record,
    ],
    why: [
      passed,
      given ? "given" : "checked",
      record,
      passed ? "passed" : "failed",
    ],
    higher: [passed],
  };
}

export function compose(kind, x, y, reference, key) {
  const expected = predict(kind, x, y, reference, key);
  const [g, wrap] = source(kind, x, y);
  const evaluate = (form) => evalLionSync(wrap(form));
  const find = (what) => ["find", what, g];
  const test = ["schema/fits?", v, firstIs(quote(key))];
  const universal = ["proof/prove", ["forall", [v], ["implies", g, test]]];
  const report = ["report", true];
  const p = evaluate(universal);
  const tree = evaluate([
    "begin",
    ["relation", "report", ["done"]],
    ["rule", report, ["and", g, test]],
    ["why", report],
  ]);
  const raw = { proof: p, why: tree };
  const actual = {
    selected: evaluate(["query", g]),
    equality: evaluate(find(["=", v, quote(reference)])),
    keys: evaluate(find(keys(v))),
    proof: proof(p, evaluate(["proof/valid?", universal])),
    why: why(tree),
    higher: evaluate([
      "array/map",
      find(v),
      [["lambda", ["key"], firstIs("key")], quote(key)],
    ]),
  };
  return { actual, expected, raw };
}

function groups(outputs) {
  const classes = new Map();
  for (const [i, value] of outputs.entries()) {
    const label = JSON.stringify(value);
    if (!classes.has(label)) {
      classes.set(label, []);
    }
    classes.get(label).push(i);
  }
  return [...classes.values()];
}

export function observers() {
  const a = { a: 0, b: 0 },
    b = { b: 0, a: 0 };
  const worlds = [],
    differences = [],
    traces = [];
  for (const kind of kinds) {
    for (const [order, x, y] of [
      ["AB", a, b],
      ["BA", b, a],
    ]) {
      const name = kind + order;
      const { actual, expected, raw } = compose(kind, x, y, a, "a");
      worlds.push({ name, source: [x, y], ...actual });
      traces.push(raw);
      if (!same(actual, expected)) {
        differences.push({ name, expected });
      }
    }
  }
  const answers = Object.fromEntries(
    aspects.map((k) => [k, groups(worlds.map((w) => w[k]))])
  );
  const detail = Object.fromEntries(
    ["proof", "why"].map((k) => [k, groups(traces.map((t) => t[k]))])
  );
  const keys = [
    [0, 2, 5, 6],
    [1, 3, 4, 7],
  ];
  const predicted = {
    equality: [[0, 1, 2, 3, 4, 5, 6, 7]],
    keys,
    proof: [
      [0, 2],
      [1, 3, 4, 7],
      [5, 6],
    ],
    why: [
      [0, 2],
      [1, 3],
      [4, 7],
      [5, 6],
    ],
    higher: keys,
  };
  const full = [[0, 2], [1, 3], [4], [5], [6], [7]];
  const predictedDetail = { proof: full, why: full };
  const order =
    differences.length === 0 &&
    same(answers, predicted) &&
    same(detail, predictedDetail);
  return {
    metrics: { order },
    worlds,
    answers,
    detail,
    predicted,
    predictedDetail,
    differences,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(observers()));
}
