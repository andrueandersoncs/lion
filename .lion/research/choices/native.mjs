// GF.CHOICES. Each fixture instantiates a complete ordinary Lion document.
// Only data, the binder, guard, inactive arm and optional fields vary.
// All reuse at execution time is through native define and lambda.
import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createDatabase, evalLionSync, safeStdlib } from "@lionlang/core";
import { runWithMetrics } from "@lionlang/core/evaluation";
import { Effect } from "effect";
import { cases } from "../requests/cases.mjs";

function fields({ left, right, shared, delayed, b, inactive }) {
  const goal = shared
    ? ["exists", ["?y"], ["or", ["left", "?x", "?y"], ["right", "?x", "?y"]]]
    : [
        "or",
        ["exists", ["?y"], ["left", "?x", "?y"]],
        ["exists", ["?y"], ["right", "?x", "?y"]],
      ];
  const guard = delayed
    ? ["cond", [["grant", "b"], true], ["else", true]]
    : true;
  const setup = [
    "begin",
    ["relation", "grant", ["who"]],
    ["relation", "left", ["x", "y"]],
    ["relation", "right", ["x", "y"]],
    [
      "fact",
      ["grant", "a"],
      ...(b ? [["grant", "b"]] : []),
      ...left.map((t) => ["left", ...t]),
      ...right.map((t) => ["right", ...t]),
    ],
    ["define", "old", ["proof/prove", ["grant", "a"]]],
  ];
  return {
    setup,
    goal,
    guard,
    other: inactive ? ["number/divide", 1, 0] : false,
  };
}

export function client(c, eager = false) {
  const { setup, goal, guard, other } = fields(c);
  const code = [
    ...setup,
    ["define", "goal", goal],
    ["define", "guard", eager ? guard : ["lambda", [], guard]],
    [
      "define",
      "valid",
      ["lambda", [], ["proof/valid?", "old", ["quote", ["grant", "a"]]]],
    ],
    [
      "define",
      "check",
      [
        "lambda",
        [],
        ["cond", [eager ? "guard" : ["guard"], ["valid"]], ["else", other]],
      ],
    ],
    {
      before: ["valid"],
      preview: [
        "assuming",
        ["retract", ["grant", "a"]],
        {
          grant: ["grant", "a"],
          guard: eager ? "guard" : ["guard"],
          valid: ["check"],
          truth: "goal",
          rows: ["query", "goal"],
          values: ["find", "?x", "goal"],
          why: ["why", ["grant", "a"]],
          ...(c.nested
            ? {
                inner: [
                  "assuming",
                  ["fact", ["grant", "a"]],
                  {
                    grant: ["grant", "a"],
                    valid: ["check"],
                    why: ["why", ["grant", "a"]],
                  },
                ],
                restored: ["grant", "a"],
              }
            : {}),
        },
      ],
      after: ["grant", "a"],
    },
  ];
  return JSON.parse(JSON.stringify(code));
}

// A second plain Lion program builds the literal target before execution.
// Quotation keeps logic inert. No host traversal or substitution is needed.
export function stage(c) {
  const { setup, goal, guard, other } = fields(c);
  return [
    "begin",
    ["define", "claim", ["quote", ["grant", "a"]]],
    [
      "define",
      "valid",
      ["quote", ["proof/valid?", "old", ["quote", ["grant", "a"]]]],
    ],
    ["define", "guard", ["quote", guard]],
    [
      "define",
      "check",
      [
        "array/make",
        ["quote", "cond"],
        ["array/make", "guard", "valid"],
        ["quote", ["else", other]],
      ],
    ],
    ["define", "goal", ["quote", goal]],
    ["define", "reason", ["array/make", ["quote", "why"], "claim"]],
    [
      "array/concat",
      ["quote", setup],
      [
        "array/make",
        {
          before: "valid",
          preview: [
            "array/make",
            ["quote", "assuming"],
            ["quote", ["retract", ["grant", "a"]]],
            {
              grant: "claim",
              guard: "guard",
              valid: "check",
              truth: "goal",
              rows: ["array/make", ["quote", "query"], "goal"],
              values: [
                "array/make",
                ["quote", "find"],
                ["quote", "?x"],
                "goal",
              ],
              why: "reason",
              ...(c.nested
                ? {
                    inner: [
                      "array/make",
                      ["quote", "assuming"],
                      ["quote", ["fact", ["grant", "a"]]],
                      { grant: "claim", valid: "check", why: "reason" },
                    ],
                    restored: "claim",
                  }
                : {}),
            },
          ],
          after: "claim",
        },
      ],
    ],
  ];
}

// Serialize so every occurrence has fresh identity, as in the original.
export function execute(source) {
  const text = JSON.stringify(evalLionSync(source));
  const value = evalLionSync(JSON.parse(text));
  return { text, value };
}

// One node per JSON value, plus each field name. Include input data.
function nodes(x) {
  if (Array.isArray(x)) {
    return 1 + x.reduce((n, y) => n + nodes(y), 0);
  }
  if (x && typeof x === "object") {
    return 1 + Object.values(x).reduce((n, y) => n + 1 + nodes(y), 0);
  }
  return 1;
}
const json = JSON.stringify;
const same = (a, b) => json(a) === json(b);
const newCosts = () => ({
  nodes: 0,
  bytes: 0,
  binder: 0,
  guard: 0,
  inactive: 0,
});
function charge(costs, p) {
  costs.nodes += nodes(p);
  costs.bytes += Buffer.byteLength(json(p));
}

// Count disjoint occurrences where one policy expression replaces another.
// Replacing a containing program wholesale would hide repeated edits.
function replacements(p, q, from, to) {
  if (same(p, q)) {
    return 0;
  }
  if (same(p, from) && same(q, to)) {
    return 1;
  }
  invariant.ok(p && q && typeof p === "object" && typeof q === "object");
  invariant.deepEqual(Object.keys(p), Object.keys(q));
  return Object.keys(p).reduce(
    (sum, k) => sum + replacements(p[k], q[k], from, to),
    0
  );
}

function boundary(p, result) {
  const {
    value,
    metrics: { steps },
  } = Effect.runSync(
    runWithMetrics(p, safeStdlib, { database: createDatabase() })
  );
  invariant.ok(same(result, value));
  const limited = (maxSteps) => evalLionSync(p, { limits: { maxSteps } });
  invariant.throws(
    () => limited(steps - 1),
    (e) =>
      e._tag === "ResourceLimitError" &&
      e.limit === "steps" &&
      e.limitValue === steps - 1
  );
  invariant.ok(same(limited(steps), value));
  return steps;
}

function host() {
  const { typescript } = createRequire(import.meta.url)("../match/census.mjs");
  const source = readFileSync(new URL(import.meta.url), "utf8");
  const declaration = (name) => {
    const token =
      name === "fields" ? "function fields(" : `export function ${name}(`;
    invariant.equal(source.split(`\n${token}`).length, 2);
    const start = source.indexOf(`\n${token}`) + 1;
    const end = source.indexOf("\n}", start) + 3;
    invariant.ok(end > start);
    return source.slice(start, end);
  };
  const cost = (...names) => {
    const text = names.map(declaration).join("\n");
    const measured = typescript({ "caller.mjs": text });
    return {
      nodes: measured.raw.nodes,
      sites: measured.total,
      bytes: Buffer.byteLength(text),
    };
  };
  return {
    factoredGenerator: cost("fields", "client"),
    stageGenerator: cost("fields", "stage"),
    wrapper: cost("execute"),
  };
}

export function native() {
  const costs = {
    original: newCosts(),
    factored: newCosts(),
    eager: newCosts(),
    staged: newCosts(),
  };
  const hash = createHash("sha256");
  const results = new Map();
  let mismatches = 0,
    first = null;
  const eager = { mismatches: 0, first: null, initial: null };
  const staging = {
    sourceMismatches: 0,
    mismatches: 0,
    first: null,
    limits: [],
    host: host(),
  };
  const receipts = createHash("sha256");
  const limits = [];
  for (const c of cases()) {
    const { id, program } = c;
    invariant.ok(!results.has(id));
    const factored = client(c),
      early = client(c, true);
    const staged = stage(c);
    const generated = execute(staged);
    const expected = evalLionSync(program),
      actual = evalLionSync(factored),
      wrong = evalLionSync(early);
    charge(costs.original, program);
    charge(costs.factored, factored);
    charge(costs.eager, early);
    charge(costs.staged, staged);
    receipts.update(json([id, generated.text, generated.value]));
    const changed = generated.text !== json(program),
      different = !same(generated.value, expected);
    staging.sourceMismatches += Number(changed);
    staging.mismatches += Number(different);
    if (changed || different) {
      staging.first ??= { id, generated, expected };
    }
    hash.update(json([id, expected, actual, wrong]));
    if (!same(expected, actual)) {
      mismatches++;
      first ??= { id, expected, actual };
    }
    if (!same(expected, wrong)) {
      eager.mismatches++;
      const example = { id, expected, actual: wrong };
      eager.first ??= example;
      if (id === "1/1/10") {
        eager.initial = example;
      }
    }
    if (
      id === "0/0/0" ||
      id === "0/0/2" ||
      id === "1/1/10" ||
      id === "15/15/31"
    ) {
      limits.push({
        id,
        original: boundary(program, expected),
        factored: boundary(factored, actual),
        eager: boundary(early, wrong),
      });
      const document = JSON.parse(generated.text);
      staging.limits.push({
        id,
        generate: boundary(staged, document),
        run: boundary(document, generated.value),
      });
    }
    results.set(id, { program, expected, factored, early, staged });
  }
  let rows = 0,
    values = 0,
    valid = 0;
  for (const [id, { program, factored, early, expected, staged }] of results) {
    const [l, r, f] = id.split("/");
    const current = expected.preview;
    for (const [flag, k] of [
      [1, "binder"],
      [2, "guard"],
      [16, "inactive"],
    ]) {
      const next = results.get([l, r, Number(f) ^ flag].join("/"));
      const old = program.at(-1).preview[2],
        future = next.program.at(-1).preview[2];
      const term = (x) =>
        flag === 1 ? x.truth : flag === 2 ? x.guard : x.valid[2][1];
      const count = (p, q) => replacements(p, q, term(old), term(future));
      costs.original[k] += count(program, next.program);
      costs.factored[k] += count(factored, next.factored);
      costs.eager[k] += count(early, next.early);
      costs.staged[k] += count(staged, next.staged);
      if (Number(f) & flag) {
        continue;
      }
      const other = next.expected.preview;
      if (flag === 1) {
        if (!same(current.rows, other.rows)) {
          rows++;
        }
        if (!same(current.values, other.values)) {
          values++;
        }
      }
      if (flag === 2 && current.valid !== other.valid) {
        valid++;
      }
    }
  }
  // Changing only one visible use of the goal still gives the same row set.
  const { program, expected } = results.get("1/1/0");
  const shared = results.get("1/1/1").expected;
  const local = structuredClone(program);
  local.at(-1).preview[2].rows = results
    .get("1/1/1")
    .program.at(-1).preview[2].rows;
  const partial = evalLionSync(local);
  const total = results.size;
  const sharing =
    total === 8192 &&
    staging.sourceMismatches === 0 &&
    staging.mismatches === 0 &&
    costs.staged.binder === total &&
    costs.staged.guard === total &&
    costs.staged.inactive === total &&
    mismatches === 0 &&
    costs.factored.binder === total &&
    costs.factored.guard === total &&
    costs.factored.inactive === total &&
    same(expected, partial) &&
    same(partial.preview.rows, shared.preview.rows) &&
    !same(partial.preview.values, shared.preview.values);
  return {
    metrics: { sharing },
    total,
    matched: total - mismatches,
    mismatches,
    first,
    costs,
    staging: { ...staging, sha256: receipts.digest("hex") },
    eager,
    limits,
    changes: { rows, values, valid },
    local: { id: "1/1/0", partial, shared },
    sha256: hash.digest("hex"),
  };
}

if (import.meta.main) {
  const id = process.argv[2];
  if (id) {
    const c = [...cases()].find((x) => x.id === id);
    invariant.ok(c, "Unknown GF.REQUEST case");
    console.log(json(process.argv[3] === "--stage" ? stage(c) : client(c)));
  } else {
    console.log(json(native()));
  }
}
