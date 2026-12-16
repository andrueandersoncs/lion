import invariant from "node:assert/strict";
import { defaultInput, prepare, scenarios } from "../../observations/cases.mjs";
import { chain } from "./faults.mjs";
import { read } from "./grant.mjs";
import { evaluate, expand, library, program, run } from "./language.mjs";
import { measure, nodes } from "./metrics.mjs";
import { prepareMuseum } from "./museum.mjs";

// Delete one evaluation clause in the core AST. A use fails with a distinct
// unbound reference. Keep parameter positions, object keys and operator names.
function rewrite(term, change) {
  if (Array.isArray(term)) {
    const [op, ...args] = term;
    if (op === "fn") {
      return change("fn", [op, args[0], rewrite(args[1], change)]);
    }
    const application = Array.isArray(op) || op.startsWith("$");
    return change(application ? "application" : op, [
      application ? rewrite(op, change) : op,
      ...args.map((a) => rewrite(a, change)),
    ]);
  }
  if (term && typeof term === "object") {
    return change(
      "record",
      Object.fromEntries(
        Object.entries(term).map(([k, v]) => [k, rewrite(v, change)])
      )
    );
  }
  return change(
    typeof term === "string" && /^\$[^$]/.test(term) ? "lookup" : "literal",
    term
  );
}
const index = [
  "fn",
  ["xs", "i"],
  [
    "get",
    [
      "fold",
      "$xs",
      { n: 0, value: null },
      [
        "fn",
        ["a", "x"],
        {
          n: ["+", "$a.n", 1],
          value: ["if", ["=", "$a.n", "$i"], "$x", "$a.value"],
        },
      ],
    ],
    "value",
  ],
];
const root = (expr, input) => evaluate(expr, input, { bindings: [] }).value;
const bytes = (x) => Buffer.byteLength(JSON.stringify(x));

export async function cut() {
  const names = [
    "grant",
    "engineering",
    "bisim",
    "ontology",
    "consensus",
    "museum",
  ];
  const actual = Object.fromEntries(names.map((n) => [n, []]));
  const disabled = new Set();
  let expanded = 0,
    indexCases = 0;
  for (const name of names) {
    const p = program(name);
    const input =
      name === "grant"
        ? await read("grant.input.json")
        : name === "museum"
          ? prepareMuseum(await read("museum.input.json"))
          : defaultInput(name);
    const { helpers, inventory } = measure("candidate", p, library);
    const body = expand([
      "let",
      ...library.filter((b) => helpers.includes(b[0])),
      p,
    ]);
    const expected = run(name, input);
    invariant.deepEqual(root(body, input), expected);
    expanded++;
    for (const op of inventory.rules) {
      const removed = rewrite(body, (kind, node) =>
        kind === op ? "$absent" : node
      );
      try {
        root(removed, input);
      } catch (e) {
        invariant.match(e.message, /Unbound absent/);
        actual[name].push(op);
        disabled.add(op);
      }
    }
    // Closed programs use numeric indexing only at valid fixed indices or p.i.
    const noIndex = rewrite(body, (k, x) =>
      k === "get" &&
      (typeof x[2] === "number" || (Array.isArray(x[2]) && x[2][2] === "i"))
        ? [index, x[1], x[2]]
        : x
    );
    invariant.deepEqual(root(noIndex, input), expected);
  }
  for (let n = 1; n <= 12; n++) {
    for (let i = 0; i < n; i++) {
      const xs = Array.from({ length: n }, (_, j) => [j, j]);
      invariant.deepEqual(root([index, "$xs", i], { xs }), xs[i]);
      indexCases++;
    }
  }
  invariant.equal(disabled.size, 15);
  // Bounds can be input collections. The host now supplies consecutive
  // indices. An arbitrary list of the same length would give wrong answers.
  const unary = {};
  for (const name of ["consensus", "museum"]) {
    const p = program(name);
    const expr = rewrite(expand(p), (k, x) => (k === "range" ? "$ticks" : x));
    const cases =
      name === "museum"
        ? [prepareMuseum(await read("museum.input.json"))]
        : Array.from({ length: 7 }, (_, depth) =>
            [true, false].map((fault) => prepare(name, { depth, fault }))
          ).flat();
    invariant(
      !measure("candidate", expr, library).inventory.host.includes("range")
    );
    for (const input of cases) {
      const ticks = Array.from(
        { length: name === "museum" ? input.n : input.depth + 2 },
        (_, i) => i
      );
      const extended = { ...input, ticks };
      invariant.deepEqual(evaluate(expr, extended).value, run(name, input));
      unary[name] = {
        inputBytes: bytes(input),
        extendedBytes: bytes(extended),
        cases: cases.length,
      };
    }
  }
  // Direct data loss control. No ticks at depth three cannot cover the graph.
  const insufficient = rewrite(expand(program("consensus")), (k, x) =>
    k === "range" ? "$ticks" : x
  );
  invariant.equal(
    evaluate(insufficient, { ...defaultInput("consensus"), ticks: [] }).value
      .perPair.verdict,
    "open"
  );

  const fixed = structuredClone(program("bisim"));
  fixed.find((x) => x[0] === "moves")[1][2][2][1] = [
    "if",
    ["=", "$row", {}],
    ["list"],
    ["list", "left", "right"],
  ];
  for (const [, x] of scenarios.bisim) {
    const input = prepare("bisim", x);
    invariant.deepEqual(evaluate(fixed, input).value, run("bisim", input));
  }
  invariant.throws(
    () => evaluate(fixed, chain(7)),
    /Missing or invalid key left/
  );
  const relational = structuredClone(program("bisim"));
  relational.find((x) => x[0] === "rounds")[1] = ["$square", "$vertices"];
  relational.find((x) => x[0] === "moves")[1] = [
    "fn",
    ["s"],
    [
      "$bind",
      "$edges",
      [
        "fn",
        ["e"],
        [
          "if",
          ["=", "$e.from", "$s"],
          ["list", { label: "$e.label", target: "$e.target" }],
          ["list"],
        ],
      ],
    ],
  ];
  invariant(
    !measure("candidate", relational, library).inventory.host.includes("keys")
  );
  let transfer;
  for (const x of [
    chain(7),
    ...scenarios.bisim.map(([, x]) => prepare("bisim", x)),
  ]) {
    const vertices = Object.keys(x.slots);
    const edges = vertices.flatMap((from) =>
      Object.keys(x.slots[from])
        .sort()
        .map((label) => ({ from, label, target: x.slots[from][label] }))
    );
    const alternate = { labels: x.labels, roots: x.roots, vertices, edges };
    invariant.deepEqual(evaluate(relational, alternate).value, run("bisim", x));
    transfer = {
      original: bytes(x),
      relational: bytes(alternate),
      nodeDelta: nodes(relational) - nodes(program("bisim")),
    };
  }
  // A common policy cannot branch on a hidden world. Moving construction inside
  // the world loop leaks the answer and is outside the theorem's premise.
  const reading = (answer) => [
    "$interpret",
    ["fn", ["c", "w"], ["list"]],
    ["list"],
    ["fn", ["h"], answer],
  ];
  const meets = (policy) => [
    "$all",
    ["list", 0, 1],
    [
      "fn",
      ["w"],
      ["=", ["get", ["get", [policy, ["list"], "$w"], 0], "answer"], "$w"],
    ],
  ];
  invariant.equal(
    evaluate(["let", ["policy", reading(0)], meets("$policy")]).value,
    false
  );
  invariant.equal(evaluate(meets(reading("$w"))).value, true);
  return {
    expanded,
    disabled: [...disabled].sort(),
    actual,
    indexCases,
    indexNodes: nodes(index),
    binaryShortcutFails: true,
    relationalGraph: true,
    unaryBounds: true,
    unary,
    transfer,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(await cut()));
}
