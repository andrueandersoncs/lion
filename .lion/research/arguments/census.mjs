// GF.ARGS. The unit is a source argument *position*, not its runtime arity,
// entropy, number of evaluations, or proof that this value is determined.
import invariant from "node:assert/strict";
import ts from "typescript";
import { SUPPORTED_SPEC_OPERATORS } from "../../../packages/metrics/src/extract-ts-core.ts";
import { inventory } from "../implicit/inventory.mjs";

function plus(...rows) {
  const sum = {};
  for (const row of rows) {
    for (const [key, n] of Object.entries(row)) {
      sum[key] = (sum[key] ?? 0) + n;
    }
  }
  return sum;
}

function parameter(node) {
  let binding = node;
  while (ts.isBindingElement(binding)) {
    binding = binding.parent.parent;
  }
  return ts.isParameter(binding) ? binding : undefined;
}

function names(node, out) {
  if (ts.isIdentifier(node)) {
    out.add(node.text);
  } else {
    for (const element of node.elements) {
      if (ts.isBindingElement(element)) {
        names(element.name, out);
      }
    }
  }
}

// No project module resolution, imports, emitted files or lib declarations
// are required for lexical identity. A .ts body is a distinct module.
// Source diagnostics are checked for syntax, not assignability or purity.
export function typescript(files) {
  const paths = Object.keys(files);
  const options = {
    target: ts.ScriptTarget.Latest,
    allowJs: true,
    noLib: true,
    noResolve: true,
    moduleDetection: ts.ModuleDetectionKind.Force,
  };
  const host = ts.createCompilerHost(options, true);
  host.getSourceFile = (path) =>
    Object.hasOwn(files, path)
      ? ts.createSourceFile(path, files[path], options.target, true)
      : undefined;
  const program = ts.createProgram(paths, options, host);
  invariant.deepEqual(
    program.getSyntacticDiagnostics().map((d) => [d.code, d.start]),
    []
  );
  invariant.equal(program.getSourceFiles().length, paths.length);
  const checker = program.getTypeChecker();
  const stats = {
    files: paths.length,
    calls: 0,
    news: 0,
    callArgs: 0,
    newArgs: 0,
    args: 0,
    identifiers: 0,
    forwarded: 0,
    captured: 0,
    destructured: 0,
    rest: 0,
    rebound: 0,
    shadowed: 0,
    unresolved: 0,
    wrapped: 0,
    spread: 0,
    spreadForwarded: 0,
    merged: 0,
  };
  const stack = [];
  function slot(arg) {
    stats.args++;
    const spread = ts.isSpreadElement(arg);
    stats.spread += Number(spread);
    let id = spread ? arg.expression : arg;
    while (
      ts.isParenthesizedExpression(id) ||
      ts.isAsExpression(id) ||
      ts.isTypeAssertionExpression(id) ||
      ts.isNonNullExpression(id) ||
      ts.isSatisfiesExpression(id)
    ) {
      id = id.expression;
    }
    if (!ts.isIdentifier(id)) {
      return;
    }
    const raw = id === arg;
    stats.identifiers += Number(raw);
    const symbol = checker.getSymbolAtLocation(id);
    const declarations = symbol?.declarations ?? [];
    const owner = declarations.map(parameter).find(Boolean);
    const at = owner ? stack.findIndex((s) => s.node === owner.parent) : -1;
    if (at < 0) {
      if (raw) {
        stats.unresolved += Number(symbol === undefined);
        stats.shadowed += Number(stack.some((s) => s.params.has(id.text)));
      }
      return;
    }
    invariant.ok(stack[at].params.has(id.text));
    if (spread) {
      stats.spreadForwarded++;
    } else if (raw) {
      stats.forwarded++;
      stats.captured += Number(at < stack.length - 1);
      stats.destructured += Number(!ts.isIdentifier(owner.name));
      stats.rest += Number(owner.dotDotDotToken !== undefined);
      stats.merged += Number(declarations.length > 1);
      stats.rebound += Number(
        stack.slice(0, at).some((s) => s.params.has(id.text))
      );
    } else {
      stats.wrapped++;
    }
  }
  function walk(n) {
    const fn = ts.isFunctionLike(n);
    if (fn) {
      const params = new Set();
      for (const p of n.parameters) {
        names(p.name, params);
      }
      stack.push({ node: n, params });
    }
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
      const args = n.arguments ?? [];
      if (ts.isNewExpression(n)) {
        stats.news++;
        stats.newArgs += args.length;
      } else {
        stats.calls++;
        stats.callArgs += args.length;
      }
      for (const arg of args) {
        slot(arg);
      }
    }
    ts.forEachChild(n, walk);
    if (fn) {
      stack.pop();
    }
  }
  for (const path of paths) {
    walk(program.getSourceFile(path));
  }
  invariant.equal(stats.args, stats.callArgs + stats.newArgs);
  invariant.ok(
    stats.forwarded <= stats.identifiers && stats.identifiers <= stats.args
  );
  return stats;
}

// Current Lion base forms (evaluation/base-forms/array.ts). Count only
// *ordinary* source applications in args. Count special-form operands in
// a separate sensitivity including binder/quote positions (one per clause
// for cond). Never interpret a clause, argument list or quoted datum as a
// call. Slash operators remain source applications even if lowered to TS
// operators or control. Expose their full cost separately.
const special = new Set([
  "cond",
  "lambda",
  "quote",
  "begin",
  "define",
  "and",
  "or",
  "not",
  "implies",
  "=",
  "!=",
  "in",
  "exists",
  "forall",
]);
const blank = () => ({
  bodies: 0,
  calls: 0,
  args: 0,
  local: 0,
  imported: 0,
  callback: 0,
  operator: 0,
  forms: 0,
  special: 0,
  clauses: 0,
});
function walkSpec(expr, ctx, row) {
  if (!expr || typeof expr !== "object") {
    return;
  }
  if (!Array.isArray(expr)) {
    for (const child of Object.values(expr)) {
      walkSpec(child, ctx, row);
    }
    return;
  }
  if (!expr.length) {
    return;
  }
  const [head, ...args] = expr;
  invariant.equal(typeof head, "string");
  if (special.has(head)) {
    row.forms++;
    row.special += args.length;
    if (head === "quote") {
      invariant.equal(args.length, 1);
      return;
    }
    if (head === "cond") {
      invariant.equal(args.at(-1)?.[0], "else");
      for (const [i, pair] of args.entries()) {
        invariant.ok(Array.isArray(pair) && pair.length === 2);
        invariant.equal(pair[0] === "else", i === args.length - 1);
        for (const part of pair) {
          walkSpec(part, ctx, row);
        }
      }
      row.clauses += args.length;
      return;
    }
    if (head === "lambda" || head === "exists" || head === "forall") {
      invariant.ok(args.length === 2 && Array.isArray(args[0]));
      for (const binding of args[0]) {
        invariant.ok(
          typeof binding === "string" ||
            (Array.isArray(binding) &&
              binding.length === 2 &&
              binding.every((x) => typeof x === "string"))
        );
      }
      walkSpec(args[1], ctx, row);
      return;
    }
    if (head === "define") {
      invariant.ok(args.length === 2 && typeof args[0] === "string");
    }
  } else {
    // Name categories describe syntax only. No alias resolution or claim
    // that arguments to operators are independent of a control charge.
    const kind = ctx.params.has(head)
      ? "callback"
      : ctx.names.has(head)
        ? "local"
        : ctx.imports.has(head)
          ? "imported"
          : "operator";
    if (kind === "operator") {
      invariant.ok(operators.has(head), `unclassified spec call ${head}`);
    }
    row.calls++;
    row.args += args.length;
    row[kind] += args.length;
  }
  for (const arg of args) {
    walkSpec(arg, ctx, row);
  }
}

const operators = new Set([...SUPPORTED_SPEC_OPERATORS, "schema/fits?"]);
export function specification(files) {
  const functions = blank(),
    constants = blank(),
    theorems = blank();
  for (const text of Object.values(files)) {
    const spec = JSON.parse(text);
    const names = new Set(spec.functions.map((f) => f.name));
    const imports = new Set((spec.imports ?? []).flatMap((m) => m.names ?? []));
    for (const [row, items, field] of [
      [functions, spec.functions, "body"],
      [constants, spec.constants ?? [], "value"],
      [theorems, spec.theorems, "goal"],
    ]) {
      for (const item of items) {
        const params = new Set((item.params ?? []).map(([name]) => name));
        row.bodies++;
        if (row === theorems && Object.hasOwn(item, "spec")) {
          invariant.ok(
            !Object.hasOwn(item, "goal") && item.kind === "invariant"
          );
          invariant.deepEqual(Object.keys(item.spec).sort(), [
            "init",
            "invariant",
            "next",
            "vars",
          ]);
          for (const key of ["init", "next", "invariant"]) {
            walkSpec(item.spec[key], { names, imports, params }, row);
          }
        } else {
          invariant.ok(Object.hasOwn(item, field));
          walkSpec(item[field], { names, imports, params }, row);
        }
      }
    }
  }
  for (const row of [functions, constants, theorems]) {
    invariant.equal(
      row.args,
      row.local + row.imported + row.callback + row.operator
    );
  }
  return { functions, constants, specs: plus(functions, constants), theorems };
}

export function census() {
  const input = inventory();
  const core = typescript(input.core),
    tool = typescript(input.tool),
    tsRow = plus(core, tool);
  const bodies = specification(input.specs);
  const { specs, theorems } = bodies;
  invariant.deepEqual(
    [
      tsRow.files,
      Object.keys(input.specs).length,
      bodies.functions.bodies,
      bodies.constants.bodies,
      theorems.bodies,
    ],
    [199, 52, 488, 42, 328]
  );
  // GF.MATCH normalized implementation controls+relations, no proof terms.
  const controls = 29_310,
    args = tsRow.args + specs.args,
    total = controls + args;
  const maximum = tsRow.forwarded;
  const generous = maximum + tsRow.wrapped + tsRow.spreadForwarded;
  const minimal = controls + tsRow.args;
  invariant.ok(maximum > 0 && maximum <= tsRow.args);
  return {
    core,
    tool,
    ts: tsRow,
    ...bodies,
    controls,
    args,
    total,
    maximum,
    quarter: Math.ceil(total / 4),
    bounded: 4 * maximum < total,
    sensitivity: {
      noSpecs: minimal,
      noOperators: total - specs.operator,
      includeSpecial: total + specs.special,
      flattenClauses: total + specs.special + specs.clauses,
      generous,
      boundedWithoutSpecs: 4 * generous < minimal,
    },
    assumption:
      "Free derivation and zero use charge for every raw TS identifier bound by an enclosing parameter, including captures and destructured bindings. Wrappers and spreads separate. No proof charges.",
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(census(), null, 2));
}
