// GF.PARTIAL. Count control sites, not occurrences of "undefined". One guard
// can contain many comparisons and a comparison can control several sites.
import invariant from "node:assert/strict";
import { createRequire } from "node:module";
import { runInThisContext } from "node:vm";
import ts from "typescript";
import {
  constant,
  fixAll,
  valueAt,
  variable,
} from "../../../packages/core/src/logic/solver.ts";
import { ONE } from "../../../packages/core/src/numbers/exact.ts";
import { contents } from "./build.mjs";
import { costs, syntax, testFile } from "./cost.mjs";

const K = ts.SyntaxKind;
const equality = new Set([
  K.EqualsEqualsToken,
  K.EqualsEqualsEqualsToken,
  K.ExclamationEqualsToken,
  K.ExclamationEqualsEqualsToken,
]);
function bare(node) {
  return ts.isParenthesizedExpression(node) ? bare(node.expression) : node;
}
const absent = (x) =>
  x.kind === K.NullKeyword ||
  ts.isVoidExpression(x) ||
  (ts.isIdentifier(x) && x.text === "undefined");
const typeTest = (x, y) =>
  ts.isTypeOfExpression(x) && ts.isStringLiteral(y) && y.text === "undefined";

function comparison(node) {
  if (!(ts.isBinaryExpression(node) && equality.has(node.operatorToken.kind))) {
    return false;
  }
  const left = bare(node.left);
  const right = bare(node.right);
  return (
    absent(left) ||
    absent(right) ||
    typeTest(left, right) ||
    typeTest(right, left)
  );
}

function guard(site) {
  if (ts.isConditionalExpression(site) || ts.isForStatement(site)) {
    return site.condition;
  }
  if (
    ts.isIfStatement(site) ||
    ts.isWhileStatement(site) ||
    ts.isDoStatement(site) ||
    ts.isCaseClause(site)
  ) {
    return site.expression;
  }
  if (site.kind === K.AmpersandAmpersandToken || site.kind === K.BarBarToken) {
    return site.parent.left;
  }
  return undefined;
}

// Intentionally generous. Descendants include callback bodies, even when
// unevaluated. The left operand controls && and ||, not the right operand.
const containsComparison = (node) =>
  comparison(node) || ts.forEachChild(node, containsComparison);
function classify(site) {
  if (site.kind === K.QuestionQuestionToken) {
    return "coalesce";
  }
  if (site.kind === K.QuestionDotToken) {
    return "optional";
  }
  const test = guard(site);
  if (!test) {
    return "other";
  }
  if (comparison(bare(test)) || (ts.isCaseClause(site) && absent(bare(test)))) {
    return "direct";
  }
  return containsComparison(test) ? "containing" : "other";
}

function count(source, groups) {
  invariant.equal(source.parseDiagnostics.length, 0, source.fileName);
  function walk(node) {
    if (syntax.has(node.kind)) {
      groups[classify(node)]++;
    }
    ts.forEachChild(node, walk);
  }
  walk(source);
}

const parse = (file, text) =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
const empty = () => ({
  direct: 0,
  containing: 0,
  coalesce: 0,
  optional: 0,
  other: 0,
});
function inventory(files) {
  const check = empty();
  count(
    parse(
      "check.ts",
      "if (a !== undefined && b === null) f(a?.x ?? 0); if (ok) g();"
    ),
    check
  );
  invariant.deepEqual(check, {
    direct: 1,
    containing: 1,
    coalesce: 1,
    optional: 1,
    other: 1,
  });
  const groups = empty();
  for (const [name, data] of files) {
    if (name.endsWith(".ts") && !testFile.test(name)) {
      count(parse(name, data.toString()), groups);
    }
  }
  const narrow = groups.direct + groups.coalesce + groups.optional;
  const broad = narrow + groups.containing;
  const sites = broad + groups.other;
  invariant.equal(sites, costs().residual.branches);
  return { sites, groups, narrow, broad, threshold: Math.ceil(sites / 4) };
}

// Append a readout to the unedited TypeScript compiler output. The loop
// bodies and both private normalizers run together with their real imports.
function expose(source) {
  const { outputText, diagnostics } = ts.transpileModule(source.text, {
    fileName: source.fileName,
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.CommonJS,
    },
  });
  invariant.equal(diagnostics.length, 0);
  const local = createRequire(import.meta.url);
  const load = runInThisContext(`(function(exports, require) {
    ${outputText}
    return { ...exports, normalEquation, normalInequality, withoutEquations,
      tightestBySum, stripVar, mergeWitnessMaps };
  })`);
  return load({}, (name) => {
    invariant.ok(
      name === "@/errors/evaluation" || name === "@/numbers/exact",
      name
    );
    return local(`../../../packages/core/src/${name.slice(2)}.ts`);
  });
}

function signature(source, name) {
  const definitions = source.statements
    .filter(ts.isVariableStatement)
    .flatMap((s) => [...s.declarationList.declarations])
    .filter((d) => d.name.getText() === name);
  invariant.equal(definitions.length, 1, name);
  const fn = definitions[0].initializer;
  invariant.ok(ts.isArrowFunction(fn));
  return { input: fn.parameters[0].type.getText(), output: fn.type.getText() };
}

const whole = (constant, coefficient) => ({
  coefficients: new Map(coefficient ? [["x", coefficient]] : []),
  constant,
});
function normalization(source, api) {
  const type = signature(source, "normalEquation");
  invariant.deepEqual(type, signature(source, "normalInequality"));
  invariant.deepEqual(type, {
    input: "Whole",
    output: "Whole | undefined | false",
  });
  // Both forms see the same contradiction, tautology and 2*x - 4. A
  // surviving inequality x reveals substitution of the present equation.
  const x = whole(0n, 1n);
  const normalized = whole(-2n, 1n);
  const rows = [];
  for (const [input, expected, label] of [
    [whole(-1n), false, "false"],
    [whole(0n), undefined, "missing"],
    [whole(-4n, 2n), normalized, "present"],
  ]) {
    invariant.deepEqual(api.normalEquation(input), expected);
    invariant.deepEqual(api.normalInequality(input), expected);
    const eq = api.withoutEquations({ equations: [input], inequalities: [x] });
    const ge = api.tightestBySum([input]);
    if (expected === false) {
      invariant.equal(eq, false);
      invariant.equal(ge, false);
    } else {
      const present = expected !== undefined;
      invariant.deepEqual(eq, {
        equations: [],
        inequalities: [present ? whole(2n) : x],
      });
      invariant.deepEqual(
        ge,
        present ? new Map([["x:1", normalized]]) : new Map()
      );
    }
    rows.push({
      label,
      equation:
        eq === false
          ? "abort"
          : eq.inequalities[0] === x
            ? "omit"
            : "substitute",
      inequality: ge === false ? "abort" : ge.size === 0 ? "omit" : "keep",
    });
  }
  return { type, rows };
}

// Same annotated first input and result, after fixing the other parameter.
// No policy for missing Values follows from this unary signature alone.
function witness(source, api) {
  const type = signature(source, "stripVar");
  invariant.deepEqual(type, signature(source, "mergeWitnessMaps"));
  invariant.deepEqual(type, {
    input: "Values | undefined",
    output: "Values | undefined",
  });
  const values = new Map([["x", ONE]]);
  const strip = (a) => api.stripVar(a, "z");
  const merge = (a) => api.mergeWitnessMaps(a, values);
  invariant.deepEqual(strip(values), values);
  invariant.deepEqual(merge(values), values);
  const missing = strip(undefined);
  const fallback = merge(undefined);
  invariant.equal(missing, undefined);
  invariant.deepEqual(fallback, values);
  invariant.equal(api.mergeWitnessMaps(undefined, undefined), undefined);

  // Cross-check a second pair against the directly imported production code.
  // Both evaluate values.get(name) on the very same missing assignment.
  const linear = variable("x");
  const constraints = [{ linear, relation: "=" }];
  for (const runtime of [api, { valueAt, fixAll }]) {
    invariant.equal(runtime.valueAt(linear, new Map()), undefined);
    invariant.deepEqual(runtime.fixAll(constraints, new Map()), constraints);
    invariant.deepEqual(runtime.valueAt(linear, values), ONE);
    invariant.deepEqual(runtime.fixAll(constraints, values), [
      { linear: constant(ONE), relation: "=" },
    ]);
  }
  return {
    type,
    sameTypeDifferentExit: missing === undefined && fallback !== undefined,
    stripVar: "propagate missing",
    mergeWitnessMaps: "use other witness",
    valueAt: "propagate missing",
    fixAll: "retain unknown coefficient",
  };
}

// Change each consuming branch in memory, leaving producer types intact.
function checkControls(source) {
  const faults = [
    ["if (n === false)", "if (n === false || n === undefined)", normalization],
    [
      "if (a === undefined && b === undefined)",
      "if (a === undefined || b === undefined)",
      witness,
    ],
  ];
  for (const [before, after, check] of faults) {
    const changed = source.text.replaceAll(before, after);
    invariant.notEqual(changed, source.text);
    const bad = expose(parse(source.fileName, changed));
    invariant.throws(() => check(source, bad), { code: "ERR_ASSERTION" });
  }
  return faults.length;
}

export function partial() {
  const files = contents("packages/core/src");
  const counts = inventory(files);
  const name = "logic/solver.ts";
  const source = parse(name, files.get(name).toString());
  const api = expose(source);
  const heldout = normalization(source, api);
  const { sameTypeDifferentExit, ...different } = witness(source, api);
  return {
    counts,
    quarter: counts.broad >= counts.threshold,
    distinguishFalse:
      heldout.rows[0].equation !== heldout.rows[1].equation &&
      heldout.rows[0].inequality !== heldout.rows[1].inequality,
    sameTypeDifferentExit,
    mutantsRejected: checkControls(source),
    heldout,
    different,
    scope: [
      "Disjoint GF.REACH control sites. Narrow counts direct equality and inequality tests with undefined, null or void, typeof checks for undefined, absence case labels, nullish coalescing and optional chaining.",
      "Broad adds guards containing a comparison, including nested callbacks. Each site counts once. Truthiness, implicit defaults and indirect predicates are outside this screen.",
      "The two normalizers both omit tautologies. Different responses come from other consumers with matching types after fixing the other arguments. These probes cover selected inputs only.",
    ],
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(partial()));
}
