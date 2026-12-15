import {
  notDeepStrictEqual as differs,
  deepStrictEqual as equal,
  ok,
} from "node:assert/strict";

const base = [
  ["schema", "Numbers", { v: "value/integer?" }],
  ["relation", "score", ["v"], { schema: "Numbers" }],
  ["relation", "out", ["v"]],
  ["relation", "blocked", ["v"]],
  ["rule", ["out", "?v"], ["score", "?v"]],
  ["relation", "initial", ["st"]],
  ["relation", "step", ["from", "action", "to"]],
  ["relation", "safe", ["st"]],
  ["relation", "ideal", ["from", "action", "to"]],
  [
    "fact",
    ["score", 1],
    ["initial", "idle"],
    ["step", "idle", "go", "done"],
    ["step", "done", "wait", "done"],
    ["safe", "idle"],
    ["safe", "done"],
    ["ideal", "idle", "go", "done"],
    ["ideal", "done", "wait", "done"],
  ],
];
const add = ["fact", ["score", 3]];
const bad = [
  "fact",
  ["step", "idle", "bad", "fail"],
  ["step", "fail", "wait", "fail"],
];
const neg = [
  "rule",
  ["out", "?v"],
  ["score", "?v"],
  ["not", ["blocked", "?v"]],
];
const invalid = ["fact", ["out", "bad"]];
const prove = (x) => ["proof/prove", x];
const md = (mode, attrs) => prove({ mode, ...attrs });
const read = ["score", "?v"];
const model = { init: "initial", step: "step" },
  liveness = { ...model, p: "idle", q: "done", wf: ["array/make", "go"] };

const added = ["score", 3];
const identity = ["lambda", ["x"], "x"];
const trace = {
  init: ["lambda", ["x"], ["=", "x", 0]],
  next: ["lambda", ["x", "y"], ["=", "y", ["number/add", "x", 1]]],
  trace: ["quote", [0, 1]],
};
const laws = ["quote", ["commutative"]];
const tasks = [
  ["goal added score", prove(added)],
  [
    "single removal sensitivity",
    ["proof/sensitivity", added],
    add,
    "minCutSize",
  ],
  ["maximum score", ["proof/optimize", "max", "?v", read], add, "optimal"],
  ["upper score bound", ["proof/bounds", "?v", read], add, "max"],
  ["calm negative rule", md("calm", { relation: "out" }), neg],
  [
    "rules spec invalid fact",
    md("rules", { target: "out", schema: "Numbers" }),
    invalid,
  ],
  ["rules relation and schema", ["proof/prove", "out", "Numbers"], invalid],
  ["liveness spec failed branch", md("liveness", liveness), bad],
  ["liveness failed branch", ["proof/liveness", liveness], bad],
  [
    "bmc unsafe branch",
    md("bmc", { ...model, depth: 2, property: "safe" }),
    bad,
  ],
  [
    "invariant unsafe branch",
    md("invariant", { ...model, invariant: "safe" }),
    bad,
  ],
  [
    "refines unmatched branch",
    md("refines", {
      concrete: model,
      abstract: { init: "initial", step: "ideal" },
      map: identity,
    }),
    bad,
  ],
  ["verify embedded goal", md("verify", { goal: added }), add, "verdict"],
  [
    "verify callback",
    md("verify", {
      fn: identity,
      ensures: ["lambda", ["x", "y"], added],
      fuzzCases: 2,
    }),
    add,
    "verdict",
  ],
  [
    "laws callback",
    md("laws", {
      op: [
        "lambda",
        ["x", "y"],
        ["cond", [added, ["boolean/and", "x", "y"]], ["else", "x"]],
      ],
      laws,
      domain: "value/boolean?",
    }),
    add,
    ["proved", "valid"],
  ],
  ["trace callback", md("trace", { ...trace, init: ["lambda", ["x"], added] })],
  [
    "control pure laws",
    md("laws", { domain: "value/integer?", op: "number/add", laws }),
  ],
  ["control pure trace", md("trace", trace)],
  ["control pure sat", md("sat", { clauses: ["quote", [[1], [-1]]] })],
  [
    "control pure smt",
    md("smt", { formula: ["quote", ["and", "p", ["not", "p"]]] }),
  ],
];
function seed(core) {
  const db = core.createSession();
  db.evalSync(["begin", ...base]);
  return db;
}
export function proofCases(core) {
  return tasks.map(([test, expr, edit = add, field = "proved"]) => {
    const source = seed(core),
      edited = seed(core);
    const project = (value) =>
      Array.isArray(field) ? field.map((k) => value[k]) : value[field];
    // The live oracle must succeed. Every non-control must expose its edit.
    const observe = (db) => {
      const value = project(db.evalSync(expr));
      ok(value !== undefined, test);
      return value;
    };
    const state = () => [
      source.database.revision,
      source.database.nextTxId,
      observe(source),
    ];
    const before = state();
    edited.evalSync(edit);
    const expected = observe(edited);
    const check = test.startsWith("control ") ? equal : differs;
    check(before[2], expected, test);
    let actual;
    try {
      actual = project(source.evalSync(["assuming", edit, expr]));
    } catch (error) {
      actual = { error: error._tag ?? error.name };
    }
    equal(state(), before, test);
    return { name: expr[0], test, expected, actual };
  });
}
