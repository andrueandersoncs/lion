// GF.MATCH. Count authored control and predicate *sites*. Distinct sites
// need not be independent decisions, and the two grammars have different
// implicit operations. Keep the latter visible outside the primary measure.
import invariant from "node:assert/strict";
import ts from "typescript";
import { SUPPORTED_SPEC_OPERATORS } from "../../../packages/metrics/src/extract-ts-core.ts";
import { validateSpecAst } from "../../../packages/metrics/src/spec-grammar-rules.ts";
import { inventory, measureGroups } from "../implicit/inventory.mjs";
import { sum, syntax } from "../parity/cost.mjs";

const blank = () => ({
  bodies: 0,
  groups: 0,
  edges: 0,
  control: {},
  relation: {},
  omitted: {},
});
const add = (counts, name, n = 1) => {
  counts[name] = (counts[name] ?? 0) + n;
};
const total = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);
function finish(row) {
  const controls = total(row.control);
  const relations = total(row.relation);
  return {
    ...row,
    controls,
    relations,
    total: controls + relations,
    ungrouped: controls + relations + row.edges - row.groups,
  };
}
function combine(...rows) {
  const result = blank();
  for (const row of rows) {
    for (const k of ["bodies", "groups", "edges"]) {
      result[k] += row[k];
    }
    for (const k of ["control", "relation", "omitted"]) {
      for (const [name, n] of Object.entries(row[k])) {
        add(result[k], name, n);
      }
    }
  }
  return finish(result);
}

const binary = new Set([
  "===",
  "!==",
  ">",
  "<",
  ">=",
  "<=",
  "instanceof",
  "in",
]);
const chain = new Set(["&&", "||", "??"]);
const assignments = new Set(["&&=", "||=", "??=", "==", "!="]);
const methods = new Set([
  "some",
  "every",
  "filter",
  "find",
  "findIndex",
  "sort",
  "includes",
  "has",
  "hasOwn",
  "isArray",
]);
export function typescript(files) {
  const row = blank();
  const expected = measureGroups(files);
  function walk(n, parent) {
    if (ts.isBinaryExpression(n)) {
      const op = ts.tokenToString(n.operatorToken.kind);
      if (binary.has(op)) {
        add(row.relation, op);
      }
      if (assignments.has(op)) {
        add(row.omitted, op);
      }
      if (chain.has(op)) {
        row.edges++;
        if (
          !ts.isBinaryExpression(parent) ||
          parent.operatorToken.kind !== n.operatorToken.kind
        ) {
          row.groups++;
          add(row.control, op);
        }
      }
    } else if (syntax.has(n.kind) && !chain.has(ts.tokenToString(n.kind))) {
      add(row.control, ts.SyntaxKind[n.kind]);
    } else if (
      ts.isPrefixUnaryExpression(n) &&
      n.operator === ts.SyntaxKind.ExclamationToken
    ) {
      add(row.relation, "!");
    } else if ((ts.isParameter(n) || ts.isBindingElement(n)) && n.initializer) {
      add(row.omitted, "default initializer");
    } else if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      methods.has(n.expression.name.text)
    ) {
      // Spelling only. No receiver type inference or builtin assumption.
      add(row.omitted, `.${n.expression.name.text}()`);
    }
    ts.forEachChild(n, (child) => walk(child, n));
  }
  for (const [name, text] of Object.entries(files)) {
    const parsed = ts.createSourceFile(name, text, ts.ScriptTarget.Latest);
    invariant.equal(parsed.parseDiagnostics.length, 0, name);
    walk(parsed);
  }
  const { raw, groups, edges } = expected;
  const result = finish(row);
  invariant.deepEqual(
    [result.controls, row.groups, row.edges],
    [raw.branches - edges + groups, groups, edges]
  );
  return { ...result, raw };
}

// Source calls corresponding to explicit binary comparisons and prefix !.
// Retain not even when the extractor can fuse it into a comparison.
const relations = new Set([
  "=",
  "!=",
  "value/equals?",
  "number/equals?",
  "string/equals?",
  "boolean/equals?",
  "boolean/xor",
  "not",
  "boolean/not",
  "in-op",
  "instanceof",
  ...["number", "string"].flatMap((t) =>
    [
      "lessThan",
      "greaterThan",
      "lessThanOrEqualTo",
      "greaterThanOrEqualTo",
    ].map((op) => `${t}/${op}`)
  ),
]);
const fallbacks = new Set(["array/find", "array/at", "object/get"]);
const logic = new Set(["and", "or", "boolean/and", "boolean/or"]);
const predicates = new Set([
  "in",
  "string/includes",
  "string/startsWith",
  "string/endsWith",
  "array/filter",
  "array/find",
  "array/sort",
]);
function visit(row, x, check) {
  if (!x || typeof x !== "object") {
    return;
  }
  if (!Array.isArray(x)) {
    for (const v of Object.values(x)) {
      visit(row, v, check);
    }
    return;
  }
  if (!x.length) {
    return;
  }
  const [head, ...args] = x;
  invariant.equal(typeof head, "string");
  if (head === "quote") {
    invariant.equal(args.length, 1);
    return;
  }
  if (head === "cond") {
    invariant.equal(args.at(-1)?.[0], "else");
    for (const [i, clause] of args.entries()) {
      invariant.ok(Array.isArray(clause) && clause.length === 2);
      invariant.equal(clause[0] === "else", i === args.length - 1);
      visit(row, clause[0], check);
      visit(row, clause[1], check);
    }
    add(row.control, "cond cases", args.length - 1);
    return;
  }
  if (head === "lambda" || head === "exists" || head === "forall") {
    invariant.equal(args.length, 2);
    invariant.ok(Array.isArray(args[0]));
    if (head !== "lambda") {
      add(row.control, head);
    }
    visit(row, args[1], check);
    return;
  }
  check?.(head);
  if (logic.has(head)) {
    invariant.ok(args.length >= 2);
    row.groups++;
    row.edges += args.length - 1;
    add(row.control, head);
  } else if (head === "if" || head === "implies") {
    invariant.equal(args.length, head === "if" ? 3 : 2);
    add(row.control, head);
  } else if (fallbacks.has(head)) {
    invariant.ok(args.length === 2 || args.length === 3);
    if (args.length === 3) {
      add(row.control, `${head} fallback`);
    }
  }
  if (relations.has(head)) {
    invariant.equal(
      args.length,
      head === "not" || head === "boolean/not" ? 1 : 2
    );
    add(row.relation, head);
  } else if (predicates.has(head) || head.endsWith("?")) {
    add(row.omitted, head);
  }
  for (const arg of args) {
    visit(row, arg, check);
  }
}

export function lion(expr) {
  const row = blank();
  row.bodies++;
  visit(row, expr);
  return finish(row);
}

// Fence the reference by exact membership and source, then independently
// check each module with the production grammar and local callable arities.
// The proof terms are counted structurally. This does not check their truth.
export function specification(files, expected = inventory().specs) {
  invariant.deepEqual(Object.keys(files).sort(), Object.keys(expected).sort());
  const functions = blank();
  const constants = blank();
  const theorems = blank();
  const objectGet = { eager: 0, lazy: 0 };
  for (const [path, text] of Object.entries(files)) {
    invariant.ok(text === expected[path], path);
    const s = JSON.parse(text);
    const arities = new Map(
      s.functions.map((f) => [f.name, [f.params.length, f.params.length]])
    );
    invariant.deepEqual(validateSpecAst(s, arities), [], path);
    // validateSpecAst alone admits unknown ordinary identifiers as calls.
    // The current inventory only needs module functions, imports and
    // parameters as additional callees. Fail closed outside this fragment.
    const calls = new Set([
      ...SUPPORTED_SPEC_OPERATORS,
      ...arities.keys(),
      ...(s.imports ?? []).flatMap((m) => m.names ?? []),
      "begin",
      "define",
      ...logic,
      ...relations,
    ]);
    const aliases = Object.assign(
      {},
      ...(s.imports ?? []).map((m) => m.lionAliases)
    );
    for (const [row, items, key] of [
      [functions, s.functions, "body"],
      [constants, s.constants ?? [], "value"],
      [theorems, s.theorems, "goal"],
    ]) {
      const previous = row.control["object/get fallback"] ?? 0;
      for (const item of items) {
        const field =
          key === "goal" && Object.hasOwn(item, "spec") ? "spec" : key;
        invariant.ok(Object.hasOwn(item, field));
        invariant.ok(field !== "spec" || !Object.hasOwn(item, "goal"));
        row.bodies++;
        const check = (head) => {
          invariant.ok(
            calls.has(head) || item.params?.some(([name]) => name === head),
            `${path}: unknown call ${head}`
          );
          if (Object.hasOwn(aliases, head)) {
            add(row.omitted, `import as ${aliases[head]}`);
          }
        };
        visit(row, item[field], row === theorems ? undefined : check);
      }
      // extract-ts-core.ts compileObjectGet: dynamicTypes uses an eager
      // helper argument. The fallback policy remains authored at the call.
      if (row !== theorems) {
        objectGet[s.dynamicTypes === true ? "eager" : "lazy"] +=
          (row.control["object/get fallback"] ?? 0) - previous;
      }
    }
  }
  return {
    functions: finish(functions),
    constants: finish(constants),
    theorems: finish(theorems),
    specs: combine(functions, constants),
    objectGet,
  };
}

export function census() {
  const files = inventory();
  const core = typescript(files.core);
  const tool = typescript(files.tool);
  const ts = combine(core, tool);
  const bodies = specification(files.specs);
  const { functions, constants, theorems, specs } = bodies;
  const implementation = combine(ts, specs);
  const withProof = combine(implementation, theorems);
  const specRaw = measureGroups(files.specs).raw;
  const other = measureGroups(files.other).raw;
  const raw = sum(core.raw, tool.raw, specRaw, other);
  invariant.deepEqual(
    [raw.files, raw.nodes, raw.branches, ts.controls],
    [255, 580_803, 16_011, 14_919]
  );
  invariant.deepEqual(
    [functions.bodies, constants.bodies, theorems.bodies],
    [488, 42, 328]
  );
  const legacy = specs.controls - (specs.control["array/find fallback"] ?? 0);
  return {
    core,
    tool,
    ...bodies,
    ts,
    implementation,
    withProof,
    raw,
    specRaw,
    other,
    legacy,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(census(), null, 2));
}
