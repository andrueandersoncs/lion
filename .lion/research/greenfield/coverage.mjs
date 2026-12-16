// GF.COVER. Count observations against the frozen inventory, never by matching spellings.
import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { evalLionSync } from "@lionlang/core";
import { evaluate, run } from "./language.mjs";

const path = (file) => new URL(file, import.meta.url);
const read = (file) => readFileSync(path(file), "utf8");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const audit = "../../kernel-audit/";
const rowsPath = `${audit}rows.json`;
const original = JSON.parse(read(`${audit}transcript.jsonl`).split("\n")[0]);
const pin = "18117e9ef9b2ac03b4dd4a3a45c11f24a974f3aa52d193428b7bd1de532399d5";
invariant.equal(original.generated[".lion/kernel-audit/rows.json"], pin);
invariant.equal(hash(read(rowsPath)), pin);
const inventory = JSON.parse(read(rowsPath));
const key = ({ area, name, source }) => JSON.stringify([area, name, source]);
const identities = new Set(inventory.map(key));
invariant.equal(identities.size, 1668);
const group = (xs) =>
  Object.fromEntries(
    Object.entries(Object.groupBy(xs, (x) => x)).map(([k, v]) => [k, v.length])
  );
invariant.deepEqual(
  group(inventory.map((r) => r.area)),
  JSON.parse(read(`${audit}coverage.json`)).areas
);

const observations = {};
const credit = new Map();
function record(area, name, kind, test) {
  const hits = inventory.filter((r) => r.area === area && r.name === name);
  invariant.equal(hits.length, 1, `${area} / ${name}`);
  const k = key(hits[0]);
  invariant(!credit.has(k), k);
  credit.set(k, [kind, test]);
}
const quote = (x) => ["quote", x];
const square = (xs) => xs.flatMap((x) => xs.map((y) => ({ x, y })));
const fn = (body) => ["fn", ["v"], body];
const identity = fn("$v");
const positive = fn(["<", 0, "$v"]);
const increasing = ["lambda", ["v"], ["number/greaterThan", "v", 0]];
const sum = ["fn", ["n", "v"], ["+", "$n", "$v"]];
const added = ["number/add", "v", 1];
const not = (x) => ["$not", x];
const P = "primitive",
  D = "derived",
  C = "changed";
const paired = (area, kind, name, expr, oracle) => ({
  area,
  kind,
  name,
  expr,
  oracle,
});
const lib = (...args) => paired("Library", ...args);
const form = (...args) => paired("Forms", ...args);
const task = (...args) => paired("Workloads", D, ...args);

// Each column is a claim with an independently executable Lion expression.
// Reporting one row for a column requires every input in its declared domain.
function check(id, domain, inputs, columns) {
  invariant(inputs.length && columns.length);
  const program = ["list", ...columns.map((c) => c.expr)];
  for (const values of inputs) {
    const control = ["array/make", ...columns.map((c) => c.oracle(values))];
    const expected = evalLionSync(control);
    const result = evaluate(program, values);
    invariant.equal(result.status, "complete");
    invariant.deepEqual(result.value, expected, JSON.stringify({ id, values }));
  }
  for (const c of columns) {
    record(c.area, c.name, c.kind, id);
  }
  observations[id] = {
    domain,
    inputs: inputs.length,
    columns: columns.length,
    expressionBytes: Buffer.byteLength(JSON.stringify(program)),
  };
}

const bools = [false, true];
check("logic", "All Boolean pairs, strict value context", square(bools), [
  ...[
    [P, "equals?", ["=", "$x", "$y"]],
    [D, "and", ["$and", "$x", "$y"]],
    [D, "or", ["$or", "$x", "$y"]],
    [D, "xor", not(["=", "$x", "$y"])],
    [D, "nand", not(["$and", "$x", "$y"])],
    [D, "nor", not(["$or", "$x", "$y"])],
  ].map(([k, name, e]) =>
    lib(k, `boolean/${name}`, e, ({ x, y }) => [`boolean/${name}`, x, y])
  ),
  lib(D, "boolean/not", not("$x"), ({ x }) => ["boolean/not", x]),
  form(D, "not", not("$x"), ({ x }) => ["not", x]),
  form(D, "and", ["if", "$x", "$y", false], ({ x, y }) => ["and", x, y]),
  form(D, "or", ["if", "$x", true, "$y"], ({ x, y }) => ["or", x, y]),
  form(D, "implies", ["if", "$x", "$y", true], ({ x, y }) => ["implies", x, y]),
  form(P, "cond", ["if", "$x", "$y", not("$y")], ({ x, y }) => [
    "cond",
    [x, y],
    ["else", ["not", y]],
  ]),
  form(
    D,
    "forall",
    ["$all", ["list", false, true], fn(["if", "$v", "$x", "$y"])],
    ({ x, y }) => [
      "forall",
      [["?v", "value/boolean?"]],
      ["or", ["and", ["=", "?v", true], x], ["and", ["=", "?v", false], y]],
    ]
  ),
]);

const small = [-3, -2, -1, 0, 1, 2, 3];
function comparisons(ns) {
  return [
    [P, "equals?", ["=", "$x", "$y"]],
    [P, "lessThan", ["<", "$x", "$y"]],
    [D, "greaterThan", ["<", "$y", "$x"]],
    [D, "greaterThanOrEqualTo", not(["<", "$x", "$y"])],
    [D, "lessThanOrEqualTo", not(["<", "$y", "$x"])],
  ].map(([k, name, e]) =>
    lib(k, `${ns}/${name}`, e, ({ x, y }) => [
      `${ns}/${name}`,
      quote(x),
      quote(y),
    ])
  );
}
check("integers", "All integer pairs in [-3,3], ground values", square(small), [
  ...comparisons("number"),
  lib(P, "number/add", ["+", "$x", "$y"], ({ x, y }) => ["number/add", x, y]),
  lib(D, "number/min", ["if", ["<", "$x", "$y"], "$x", "$y"], ({ x, y }) => [
    "number/min",
    x,
    y,
  ]),
  lib(D, "number/max", ["if", ["<", "$x", "$y"], "$y", "$x"], ({ x, y }) => [
    "number/max",
    x,
    y,
  ]),
  form(P, "=", ["=", "$x", "$y"], ({ x, y }) => ["=", x, y]),
  form(D, "!=", not(["=", "$x", "$y"]), ({ x, y }) => ["!=", x, y]),
  form(
    P,
    "lambda",
    [[["fn", ["k"], fn(["+", "$k", "$v"])], "$x"], "$y"],
    ({ x, y }) => [
      [["lambda", ["k"], ["lambda", ["v"], ["number/add", "k", "v"]]], x],
      y,
    ]
  ),
  form(
    D,
    "define",
    ["let", ["z", ["+", "$x", 1]], ["+", "$z", "$y"]],
    ({ x, y }) => [
      [
        "lambda",
        [],
        [
          "begin",
          ["define", "z", ["number/add", x, 1]],
          ["number/add", "z", y],
        ],
      ],
    ]
  ),
  lib(
    D,
    "func/partial",
    ["let", ["add", fn(["+", "$v", "$x"])], ["$add", "$y"]],
    ({ x, y }) => [["func/partial", "number/add", x], y]
  ),
  lib(D, "value/identity", [identity, "$x"], ({ x }) => ["value/identity", x]),
]);
check(
  "text",
  "All pairs of empty, a, aa, b and a supplementary character",
  square(["", "a", "aa", "b", "😀"]),
  comparisons("string")
);
check(
  "data",
  "Sample of each external data shape, including both Booleans",
  [true, false, null, 0, 1, "", ["x"], { x: [1] }].map((x) => ({ x })),
  [
    lib(D, "value/null?", ["=", "$x", null], ({ x }) => [
      "value/null?",
      quote(x),
    ]),
    lib(
      D,
      "value/boolean?",
      ["$member", ["list", true, false], "$x"],
      ({ x }) => ["value/boolean?", quote(x)]
    ),
    lib(D, "value/any?", [fn(true), "$x"], ({ x }) => ["value/any?", quote(x)]),
  ]
);

const words = [[]];
for (let n = 0; n < 4; n++) {
  for (const word of words.filter((x) => x.length === n)) {
    for (const a of [-1, 0, 1]) {
      words.push([...word, a]);
    }
  }
}
const lists = words.map((xs) => ({ xs }));
const unary = (kind, name, expr, ...args) =>
  lib(kind, name, expr, ({ xs }) => [name, quote(xs), ...args]);
const sorted = (xs) => ["$sort", xs, identity];
const unique = ["$distinct", "$xs"];
const scan = [
  "fold",
  "$xs",
  ["list", 0],
  [
    "fn",
    ["a", "v"],
    ["$push", "$a", ["+", ["get", ["$reverse", "$a"], 0], "$v"]],
  ],
];
check(
  "lists",
  "All words of length 0 to 4 over {-1,0,1}. Pure callbacks and integer results.",
  lists,
  [
    lib(P, "array/make", ["list", "$xs", 1], ({ xs }) => [
      "array/make",
      quote(xs),
      1,
    ]),
    unary(P, "array/concat", ["concat", "$xs", ["list", 0]], ["array/make", 0]),
    unary(D, "array/length", ["$count", "$xs"]),
    unary(D, "array/includes?", ["$member", "$xs", 0], 0),
    unary(
      D,
      "array/map",
      ["$map", "$xs", fn(["+", "$v", 1])],
      ["lambda", ["v"], added]
    ),
    unary(
      D,
      "array/flat-map",
      ["$bind", "$xs", fn(["list", "$v", "$v"])],
      ["lambda", ["v"], ["array/make", "v", "v"]]
    ),
    unary(D, "array/filter", ["$where", "$xs", positive], increasing),
    unary(P, "array/reduce", ["fold", "$xs", 0, sum], 0, "number/add"),
    unary(D, "array/reductions", scan, 0, "number/add"),
    unary(D, "array/some?", ["$any", "$xs", positive], increasing),
    unary(D, "array/every?", ["$all", "$xs", positive], increasing),
    unary(D, "array/reverse", ["$reverse", "$xs"]),
    unary(D, "array/sort", sorted("$xs")),
    unary(D, "aggregate/collect", sorted("$xs")),
    unary(D, "aggregate/count", ["$count", "$xs"]),
    unary(D, "aggregate/countUnique", ["$count", unique]),
    unary(D, "aggregate/sum", ["$sum", "$xs", identity]),
    unary(D, "aggregate/unique", sorted(unique)),
    lib(P, "array/range", ["range", ["$count", "$xs"]], ({ xs }) => [
      "array/range",
      0,
      xs.length,
    ]),
    task("sicp-ex-2.18-reverse", ["$reverse", "$xs"], ({ xs }) => [
      "array/reverse",
      quote(xs),
    ]),
    form(C, "quote", "$xs", ({ xs }) => quote(xs)),
    form(D, "in", ["$member", "$xs", 0], ({ xs }) => ["in", 0, quote(xs)]),
    form(D, "exists", ["$any", "$xs", fn(true)], ({ xs }) => [
      "exists",
      ["?v"],
      ["in", "?v", quote(xs)],
    ]),
    form(D, "find", sorted(unique), ({ xs }) => [
      "find",
      "?v",
      ["in", "?v", quote(xs)],
    ]),
    form(D, "query", ["$map", unique, fn({ v: "$v" })], ({ xs }) => [
      "query",
      ["in", "?v", quote(xs)],
    ]),
  ]
);
check(
  "nonempty",
  "As lists, require at least one item. Index 0 only.",
  lists.slice(1),
  [
    unary(P, "array/head", ["get", "$xs", 0]),
    unary(P, "array/at", ["get", "$xs", 0], 0),
    unary(D, "array/tail", [
      "$map",
      ["$where", ["range", ["$count", "$xs"]], positive],
      fn(["get", "$xs", "$v"]),
    ]),
    unary(D, "aggregate/min", ["get", sorted("$xs"), 0]),
    unary(D, "aggregate/max", ["get", ["$reverse", sorted("$xs")], 0]),
  ]
);

// Read the original grid expressions themselves. No setup or relational context is inferred.
const grid = {
  "function call": ["+", "$x", 1],
  "call that combines its arguments": ["+", ["+", "$x", 1], "$x"],
  comparison: ["<", 1, "$x"],
  cond: ["if", ["<", 1, "$x"], "big", "little"],
  record: { next: ["+", "$x", 1], x: "$x" },
  "record with the empty key": { "": ["+", "$x", 1], x: "$x" },
  list: ["list", "$x", ["+", "$x", 1]],
  "some item": ["$any", ["list", "$x", 0], fn(["<", 1, "$v"])],
  "filtered list": [
    "$where",
    ["list", "$x", 0, ["+", "$x", 1]],
    fn(["<", 1, "$v"]),
  ],
  "reversed list": ["$reverse", ["list", "$x", ["+", "$x", 1]]],
  "sorted list": sorted(["list", ["+", "$x", 1], "$x", 0]),
  "lambda made by a lambda": [[["fn", ["k"], fn(["+", "$v", "$k"])], "$x"], 1],
  "and, or, not": ["$and", ["<", 0, "$x"], not(["<", 2, "$x"])],
  equality: ["=", "$x", 2],
  membership: ["$member", ["list", 1, 3], "$x"],
  "value equality": ["=", { v: "$x" }, { v: 2 }],
  "disequality (!=)": not(["=", "$x", 2]),
};
check(
  "grid",
  "Plain evaluation with x in [-3,3]. No interoperation credit.",
  small.map((x) => ({ x })),
  Object.entries(grid).map(([name, expr]) => {
    const row = inventory.find(
      (r) => r.area === "Grid expressions" && r.name === name
    );
    invariant(row.detail.startsWith("[]"));
    return paired(row.area, D, name, expr, ({ x }) =>
      JSON.parse(row.recipe, (_, v) => (v === "?x" ? x : v))
    );
  })
);

// GF.WIN. Decision not supplied by ordinary quantifiers: use alternating bounds.
// The fold is in the candidate language. The host supplies only nodes and edge pairs.
const game = [
  "let",
  [
    "gamma",
    [
      "fn",
      ["bound"],
      [
        "$where",
        "$nodes",
        [
          "fn",
          ["x"],
          [
            "$any",
            "$edges",
            [
              "fn",
              ["e"],
              [
                "$and",
                ["=", ["get", "$e", 0], "$x"],
                ["$not", ["$member", "$bound", ["get", "$e", 1]]],
              ],
            ],
          ],
        ],
      ],
    ],
  ],
  [
    "lower",
    [
      "fold",
      "$nodes",
      ["list"],
      ["fn", ["s", "ignored"], ["$gamma", ["$gamma", "$s"]]],
    ],
  ],
  ["upper", ["$gamma", "$lower"]],
  {
    won: "$lower",
    lost: ["$where", "$nodes", fn(not(["$member", "$upper", "$v"]))],
    drawn: ["$where", "$upper", fn(not(["$member", "$lower", "$v"]))],
  },
];

function games() {
  const nodes = ["a", "b", "c"];
  const moves = nodes.flatMap((a) => nodes.map((b) => [a, b]));
  const win = (x) => ["win", x],
    neg = (x) => ["not", win(x)];
  const tests = nodes
    .flatMap((x) => [win(x), neg(x), ["or", win(x), neg(x)]])
    .map((t) => ["query", t]);
  let graphs = 0,
    mismatches = 0,
    undecided = 0,
    checked = 0;
  let cycle;
  for (let mask = 0; mask < 1 << moves.length; mask++) {
    const edges = moves.filter((_, i) => (mask >> i) & 1);
    const replies = evalLionSync([
      "begin",
      ["relation", "move", ["u", "v"]],
      ["relation", "win", ["x"]],
      ...edges.map((pair) => ["fact", ["move", ...pair]]),
      ["rule", win("?x"), ["move", "?x", "?y"], neg("?y")],
      ["array/make", ...tests],
    ]);
    const { won, lost, drawn } = evaluate(game, { nodes, edges }).value;
    invariant.deepEqual([...won, ...lost, ...drawn].sort(), nodes);
    const flags = nodes.flatMap((x) => [
      won.includes(x),
      lost.includes(x),
      !drawn.includes(x),
    ]);
    flags.forEach((v, i) => {
      checked++;
      mismatches += Number(v !== replies[i].length > 0);
    });
    graphs++;
    undecided += drawn.length;
    if (mask === 10) {
      // Enumerate ordinary two-valued fixed points without calling either implementation.
      const models = Array.from({ length: 8 }, (_, i) =>
        nodes.filter((_, j) => (i >> j) & 1)
      ).filter((w) =>
        nodes.every(
          (x) =>
            w.includes(x) === edges.some(([u, v]) => u === x && !w.includes(v))
        )
      );
      cycle = { edges, models, won, lost, drawn, atA: flags.slice(0, 3) };
      invariant.deepEqual(models, [["a"], ["b"]]);
      invariant.deepEqual(cycle.atA, [false, false, false]);
    }
  }
  invariant.deepEqual(
    [graphs, checked, undecided, mismatches],
    [512, 4608, 1134, 0]
  );
  return {
    graphs,
    checked,
    undecided,
    mismatches,
    cycle,
    expressionBytes: Buffer.byteLength(JSON.stringify(game)),
  };
}
observations.win = games();
record("Workloads", "datalog-win-move-well-founded", D, "win");
record("Workloads", "lion-well-founded-win-move", D, "win");
record("Forms", "rule", C, "win");
console.log(JSON.stringify(observations.win));

const keys = ["a", "b", "c"];
const orders = keys.flatMap((a) =>
  keys
    .filter((b) => a !== b)
    .map((b) => [a, b, keys.find((c) => c !== a && c !== b)])
);
const records = orders.map((order) =>
  Object.fromEntries(order.map((k) => [k, 1]))
);
check(
  "records",
  "36 pairs of permutations of a,b,c with all values 1. Ground data.",
  square(records),
  [
    lib(P, "value/equals?", ["=", "$x", "$y"], ({ x, y }) => [
      "value/equals?",
      quote(x),
      quote(y),
    ]),
    lib(P, "object/get", ["get", "$x", "b"], ({ x }) => [
      "object/get",
      quote(x),
      "b",
    ]),
    lib(
      D,
      "object/has?",
      [
        "list",
        ["$member", ["keys", "$x"], "a"],
        ["$member", ["keys", "$x"], "d"],
      ],
      ({ x }) => [
        "array/make",
        ["object/has?", quote(x), "a"],
        ["object/has?", quote(x), "d"],
      ]
    ),
  ]
);
let changed = 0;
for (const x of records) {
  const got = evaluate(["keys", "$x"], { x }).value;
  const old = evalLionSync(["object/keys", quote(x)]);
  invariant.deepEqual(got, keys);
  if (JSON.stringify(old) !== JSON.stringify(got)) {
    changed++;
  }
}
invariant.equal(changed, 5);
record("Library", "object/keys", C, "order");
observations.order = {
  inputs: 6,
  changed,
  domain: "Canonical key order on the same six records",
};

function changes() {
  const worlds = ["A", "B"].flatMap((source) =>
    bools.map((allow) => ({ source, allow, reports: [source] }))
  );
  for (const { x, y } of square(worlds)) {
    const inputs = { worlds: [x, y] },
      old = structuredClone(inputs);
    const out = run("grant", inputs);
    invariant.deepEqual(inputs, old);
    invariant.deepEqual(
      out.after,
      [x, y].map((w) => (w.source === "A" ? null : w.source))
    );
    invariant.equal(out.must, x.allow && y.allow);
  }
  observations.grant = {
    inputs: 16,
    domain: "Hypothetical deletion of A in two worlds with reliable reads",
  };
  record("Forms", "assuming", D, "grant");
  record("Forms", "retract", C, "grant");
}
changes();

// Only the specified slices below earn credit. These same cases are measured by GF.PORT.
const { old, scenarios, prepare, src } = await import(
  "../../observations/cases.mjs"
);
const { verifyLog } = await import("./certificates.mjs");
for (const name of ["engineering", "ontology", "consensus", "bisim"]) {
  observations[name] = {
    source: src[name].path,
    presets: scenarios[name].map(([label]) => label),
  };
  for (const [, x] of scenarios[name]) {
    const a = await old(name, x),
      inputs = prepare(name, x),
      b = run(name, inputs);
    if (name === "engineering") {
      for (const [question, reply] of [
        ["blast", "impact"],
        ["direct", "dependency"],
      ]) {
        invariant.deepEqual(
          b[reply].left ?? b[reply].value,
          a.before[question]
        );
        invariant.deepEqual(
          b[reply].right ?? b[reply].value,
          a.after[question]
        );
      }
    }
    if (name === "ontology") {
      for (const [k, { budget, units, rows, detail }] of [
        ["left", a.before],
        ["right", a.after],
      ]) {
        invariant.deepEqual(b.summary[k] ?? b.summary.value, {
          budget,
          units,
          rows,
        });
        invariant.deepEqual(b.detail[k] ?? b.detail.value, detail);
      }
    }
    if (name === "consensus") {
      for (const [key, mode] of [
        ["c", "perEntry"],
        ["pairs", "perPair"],
      ]) {
        const source = a[key],
          result = b[mode];
        if (source.refines) {
          invariant.equal(source.valid, true);
          invariant.deepEqual(result, {
            verdict: "yes",
            states: source.checkedStates,
            transitions: source.checkedTransitions,
            stutters: source.stutters,
          });
          const c = { basis: x, claim: mode, result, states: b.witness };
          invariant(verifyLog(x, mode, c));
          invariant(!verifyLog(x, mode, { ...c, states: b.witness.slice(1) }));
        } else {
          const { abstractFrom, abstractTo, action } = source.counterexample;
          invariant.deepEqual(result, {
            verdict: "no",
            path: [action],
            from: abstractFrom,
            to: abstractTo,
          });
        }
      }
    }
    if (name === "bisim") {
      const pairs = b.groups.flatMap((g) =>
        g.flatMap((x) => g.map((y) => [x, y]))
      );
      invariant.deepEqual(pairs.sort(), a.pairs.toSorted());
    }
  }
  if (name !== "bisim") {
    record("Examples", src[name].path.split("/").at(-1), D, name);
  }
}
record("Workloads", "ontology-safe-preaggregation", D, "ontology");
record("Proof modes", "refines", C, "consensus");

// Where only an argument is available, name its domain and the untested boundary.
const sketches = {
  "array/zip":
    "Two lists: map paired indexed reads over range of the smaller count.",
  "array/slice":
    "Two ordered natural bounds: filter indices in range(count) and map get. Negative indices excluded.",
  "array/find":
    "Total pure predicate: take head of filtered list or the given fallback on empty.",
  "array/indexOf":
    "Filter indices by equality of get with target. Return first surviving index or -1.",
  "number/multiply":
    "Natural multiplier: fold range over repeated addition, assuming safe intermediates and materializable range.",
  "number/power":
    "Natural exponent: iterate the multiplication construction from 1. Assume positive base and bounded intermediates.",
  "object/values": "Map get over keys, accepting canonical order.",
  "object/entries":
    "Map each canonical key k to the list of k and get(record,k).",
  "object/get-path":
    "Fold get along a valid path. Invalid paths and defaults excluded.",
  "func/apply":
    "Known fixed arity: get each indexed argument then call explicitly.",
  "graph/stronglyConnected":
    "On a supplied finite vertex list use walk from each vertex for at least the vertex count of rounds. Group by mutual reachability.",
  "graph/components":
    "Add a reversed copy of each edge before grouping by mutual reachability.",
  "aggregate/union":
    "For supplied lists of integers: flatten by bind, distinct and sort.",
};
for (const name of Object.keys(sketches)) {
  record("Library", name, D, "sketch");
}
const gaps = {
  api: [
    "host",
    "Package export, API, typed builder or external protocol. Even a pure body needs a separate adapter.",
  ],
  live: [
    "host",
    "Requires foreign identity, effects or interaction with an actual host.",
  ],
  practice: [
    "host",
    "Requires the project tooling, repository or a supplied quality rubric.",
  ],
  declaration: [
    "unsupported",
    "No corresponding declaration, option, state service or source evaluator.",
  ],
  checking: [
    "unsupported",
    "No implementation of this proof, schema or certificate contract.",
  ],
  value: [
    "unsupported",
    "No corresponding operation on these input values in the prototype.",
  ],
  programs: [
    "unresolved",
    "Full program behavior, input range and required evidence have not been established.",
  ],
  sites: [
    "unresolved",
    "No cross-context run against the grid's binding and evaluation conventions.",
  ],
  package: [
    "unresolved",
    "A collection of claims. Evidence for one observation cannot establish the entire family.",
  ],
  lowering: [
    "unsupported",
    "No loader, extraction or correspondence check for this Lion source module.",
  ],
  terms: [
    "unresolved",
    "No checked translation yet for the old interpretation and its limits.",
  ],
  ui: [
    "unsupported",
    "No UI node constructors or recognizer with these normalization rules.",
  ],
};
const defaultGap = {
  "API spec": "api",
  "JS exports": "api",
  DSL: "api",
  Commands: "api",
  MCP: "api",
  Symbols: "live",
  "UI skills": "practice",
  "Local gates": "practice",
  Policy: "practice",
  Lints: "practice",
  "UI bindings": "ui",
  TypeSafe: "api",
  Options: "declaration",
  "Lion specs": "lowering",
  "Certificate keys": "checking",
  "Proof modes": "checking",
  Workloads: "programs",
  Examples: "programs",
  "Grid positions": "sites",
  "Grid expressions": "sites",
  Atlas: "package",
  Systems: "package",
};
function gap({ area, name, kind }) {
  if (area === "Forms") {
    if (
      [
        "fact",
        "relation",
        "set!",
        "delay",
        "eval",
        "snapshot",
        "invariant",
        "schema",
      ].includes(name)
    ) {
      return "declaration";
    }
    return "terms";
  }
  if (area === "Workloads") {
    if (
      /^(smt-comp|sv-comp|tptp|induction-|hoare-|rule-induction-|math-)/.test(
        name
      )
    ) {
      return "checking";
    }
    if (
      [
        "r7rs-3.5-proper-tail-recursion",
        "r7rs-6.10-generators-from-continuations",
        "r7rs-6.7-string-reverse-by-characters",
        "sicp-3.5.2-sieve-of-eratosthenes",
        "sicp-2.1.1-rational-numbers",
      ].includes(name)
    ) {
      return "value";
    }
  }
  if (area !== "Library") {
    return defaultGap[area];
  }
  if (kind === "Host") {
    return "live";
  }
  const ns = name.split("/")[0];
  if (["schema", "proof"].includes(ns)) {
    return "checking";
  }
  if (
    [
      "time",
      "quantity",
      "string",
      "value",
      "object",
      "number",
      "func",
    ].includes(ns)
  ) {
    return "value";
  }
  if (["db", "plan"].includes(ns)) {
    return "declaration";
  }
  return "terms";
}

const inputs = Object.fromEntries(
  [
    "coverage.mjs",
    "language.mjs",
    "library.json",
    "certificates.mjs",
    "programs/grant.json",
    "../../observations/cases.mjs",
    ...Object.keys(src).flatMap((n) => [
      `programs/${n}.json`,
      `../../observations/${n}-source.mjs`,
      `../../../${src[n].path}`,
    ]),
  ].map((f) => [f, hash(read(f))])
);

// The last field is a *full historical contract* theorem reference. The current
// proof establishes a mathematical fold law and cannot be promoted to such a theorem.
const theorems = new Map();
function assessment(r) {
  const test = credit.get(key(r));
  const reason = test?.[1] ?? gap(r);
  const status = test?.[0] ?? gaps[reason][0];
  const evidence = test ? (reason === "sketch" ? "sketch" : "tested") : "none";
  return [
    r.area,
    r.name,
    r.source,
    status,
    evidence,
    reason,
    theorems.get(key(r)) ?? null,
  ];
}
const rows = inventory.map(assessment);
const columns = Object.values(observations).filter((o) => o.columns);
const summary = {
  identities: rows.length,
  dispositions: group(rows.map((r) => r[3])),
  evidence: group(rows.map((r) => r[4])),
  implemented: rows.filter((r) => r[4] === "tested").length,
  pairedChecks: columns.reduce((n, c) => n + c.inputs * c.columns, 0),
  pairedExpressionBytes: columns.reduce((n, c) => n + c.expressionBytes, 0),
  proved: theorems.size,
  parity: rows.every((r) => r[6] !== null),
};
const matrix = {
  revision: original.rev,
  sha256: pin,
  inputs,
  summary,
  observations,
  sketches,
  gaps,
  fields: [
    "area",
    "name",
    "source",
    "disposition",
    "evidence",
    "scope",
    "proved",
  ],
  rows,
};
function validate(m) {
  invariant.equal(m.sha256, pin);
  invariant.deepEqual(m.inputs, inputs);
  invariant.deepEqual(m.observations, observations);
  invariant.deepEqual(m.summary, summary);
  const seen = new Set();
  for (const [i, row] of m.rows.entries()) {
    const id = JSON.stringify(row.slice(0, 3));
    invariant(!seen.has(id) && identities.has(id), id);
    seen.add(id);
    if (row[4] === "tested") {
      invariant(Object.hasOwn(m.observations, row[5]));
    }
    if (row[4] === "none") {
      invariant(Object.hasOwn(m.gaps, row[5]));
    }
    if (row[4] === "sketch") {
      invariant(Object.hasOwn(m.sketches, row[1]));
    }
    if (row[6] !== null) {
      invariant(theorems.has(id));
    }
    invariant.deepEqual(row, assessment(inventory[i]));
  }
  invariant.deepEqual(seen, identities);
  invariant.equal(credit.size, rows.filter((r) => r[4] !== "none").length);
}
validate(matrix);
const api = rows.filter(([a, n]) => a === "API spec" && n === "max-ms");
invariant.equal(api.length, 2);
invariant.notEqual(api[0][2], api[1][2]);
const unproved = rows.findIndex(
  ([a, n]) => a === "Certificate keys" && n === "refinement"
);
invariant(unproved >= 0);
const replace = (i, changes) => ({
  ...matrix,
  rows: rows.with(i, Object.assign([...rows[i]], changes)),
});
const faults = [
  { ...matrix, rows: rows.slice(0, -1) },
  { ...matrix, rows: rows.with(rows.indexOf(api[1]), api[0]) },
  replace(unproved, { 2: "wrong source" }),
  replace(unproved, { 3: "derived", 4: "tested", 5: "consensus" }),
  replace(unproved, { 6: "../../proofs/finite/Fold.lean" }),
  { ...matrix, inputs: { ...inputs, "language.mjs": "stale" } },
  { ...matrix, observations: { ...observations, win: null } },
];
for (const bad of faults) {
  invariant.throws(() => validate(bad), invariant.AssertionError);
}
const { rows: _, ...header } = matrix;
const bytes =
  JSON.stringify(header, null, 2).slice(0, -2) +
  ',\n  "rows": [\n' +
  rows.map((r) => `    ${JSON.stringify(r)}`).join(",\n") +
  "\n  ]\n}\n";
if (process.argv.includes("--write")) {
  writeFileSync(path("coverage.json"), bytes);
}
const saved = read("coverage.json");
invariant(
  hash(saved) === hash(bytes),
  "Coverage changed. Review and replay before regenerating the matrix."
);
validate(JSON.parse(saved));
console.log(JSON.stringify({ ...summary, controls: faults.length }));
