// GF.REQUEST. Names select possible dispatch routes. A route makes no claim
// about all arities, successful evaluation, or agreement between interpreters.
import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { safeStdlib, stdlib } from "@lionlang/core";
import { UNSAFE_STDLIB_NAMES } from "@lionlang/core/modules";
import { SPECIAL_FORM_NAMES } from "@lionlang/core/schemas";
import ts from "typescript";
import { nameOf } from "../../../packages/core/src/logic/terms.ts";
import {
  UNSAFE_STDLIB_NAMES as sourceExcluded,
  stdlib as sourceFull,
  safeStdlib as sourceSafe,
} from "../../../packages/core/src/modules/index.ts";

const read = (url) => readFileSync(url, "utf8");
const unique = (xs) => [...new Set(xs)].sort();
const minus = (a, b) => a.filter((x) => !b.includes(x)).sort();
const both = (a, b) => a.filter((x) => b.includes(x)).sort();
const count = (sets) =>
  Object.fromEntries(Object.entries(sets).map(([k, v]) => [k, v.length]));
function checked(names) {
  invariant.equal(new Set(names).size, names.length, "duplicate registration");
  return names.toSorted();
}

// Traverse the installed entrypoint's static local dependency graph. Ignore
// other files in dist, which can contain stale chunks from a prior build.
function declarations(roots) {
  const pending = new Set(roots);
  const all = [];
  for (const href of pending) {
    const url = new URL(href);
    const tree = ts.createSourceFile(
      url.pathname,
      read(url),
      ts.ScriptTarget.Latest,
      true
    );
    invariant.equal(tree.parseDiagnostics.length, 0, url.pathname);
    for (const s of tree.statements) {
      if (ts.isVariableStatement(s)) {
        all.push(...s.declarationList.declarations);
      }
      if (
        url.pathname.endsWith(".mjs") &&
        (ts.isImportDeclaration(s) || ts.isExportDeclaration(s))
      ) {
        const spec = s.moduleSpecifier?.text;
        if (spec?.startsWith(".")) {
          pending.add(new URL(spec, url).href);
        }
      }
    }
  }
  return (name) => {
    const hits = all.filter((d) => d.name.text === name);
    invariant.equal(hits.length, 1, name);
    return hits[0].initializer;
  };
}

function table(x) {
  invariant.ok(ts.isObjectLiteralExpression(x));
  return checked(
    x.properties.map((p) => {
      invariant.ok(
        ts.isPropertyAssignment(p) &&
          (ts.isStringLiteral(p.name) || ts.isIdentifier(p.name)),
        "dynamic registration"
      );
      return p.name.text;
    })
  );
}

function routes(get) {
  // Keep constructor-specific paths separate from ordinary function calls.
  const labels = (fn, left) => {
    const names = [];
    function visit(n) {
      if (ts.isCaseClause(n) && n.parent.parent.expression.getText() === left) {
        invariant.ok(ts.isStringLiteral(n.expression));
        names.push(n.expression.text);
      }
      if (
        ts.isBinaryExpression(n) &&
        n.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
        n.left.getText() === left &&
        ts.isStringLiteral(n.right)
      ) {
        names.push(n.right.text);
      }
      ts.forEachChild(n, visit);
    }
    visit(get(fn));
    invariant.ok(names.length, fn);
    return checked(names);
  };
  for (const [fn, access] of [
    ["applyFunction", "BUILTINS[name]"],
    ["valuePredicate", "VALUE_PREDICATES_SYNC[name]"],
    ["valuePredicate", "OPAQUE_PREDICATES[name]"],
    ["expressionAt", "SPECIAL_EXPRESSIONS[head]"],
  ]) {
    const uses = (x) =>
      (ts.isElementAccessExpression(x) && x.getText() === access) ||
      ts.forEachChild(x, uses);
    invariant.ok(uses(get(fn)), access);
  }
  return {
    builtins: table(get("BUILTINS")),
    predicates: table(get("VALUE_PREDICATES_SYNC")),
    opaque: table(get("OPAQUE_PREDICATES")),
    direct: labels("applyFunction", "name"),
    partial: labels("applyFunction", "nameOf(built.by)"),
    schemaConstructors: checked([
      ...labels("fitsBuilt", "name"),
      ...labels("fitsExtraBuilt", "name"),
    ]),
    expressions: table(get("SPECIAL_EXPRESSIONS")),
    deferredGoals: labels("goal", "form.form"),
    inSequence: labels("sequenceExpr", "part[0]"),
    immediateLambda: labels("expressionAt", "head[0]"),
    forms: table(get("SPECIAL_FORMS")),
  };
}

function registry(full, safe, excluded) {
  const keys = (type) =>
    Object.keys(full)
      .filter((k) => typeof full[k] === type)
      .sort();
  const functions = keys("function");
  const symbols = keys("symbol");
  const unsafe = checked([...excluded]);
  const invalid = Object.keys(full).filter(
    (k) => !(functions.includes(k) || symbols.includes(k))
  );
  const mismatched = Object.keys(safe).filter((k) => safe[k] !== full[k]);
  invariant.deepEqual(invalid, []);
  invariant.deepEqual(mismatched, []);
  invariant.deepEqual(
    Object.keys(safe).sort(),
    minus(Object.keys(full), unsafe)
  );
  invariant.deepEqual(minus(unsafe, functions), []);
  return { functions, symbols, unsafe };
}

function differences(expected, actual) {
  const missing = {},
    extra = {};
  for (const k of unique([...Object.keys(expected), ...Object.keys(actual)])) {
    const a = checked(expected[k] ?? []),
      b = checked(actual[k] ?? []);
    missing[k] = minus(a, b);
    extra[k] = minus(b, a);
  }
  return { missing, extra };
}
const failed = (diff) =>
  Object.values(diff).some((x) => Object.values(x).some((v) => v.length));
function controls(history, live, parsed, built) {
  const [omitted, ...rest] = live.functions;
  const loss = differences(history, { ...live, functions: rest });
  invariant.deepEqual(loss.missing.functions, [omitted]);
  const change = differences(parsed, {
    ...built,
    builtins: [...built.builtins.slice(1), "missing/op"],
  });
  invariant.deepEqual(change.missing.builtins, [parsed.builtins[0]]);
  invariant.deepEqual(change.extra.builtins, ["missing/op"]);
  invariant.throws(() => checked([...live.forms, live.forms[0]]), /duplicate/);
  const unsafe = live.unsafe[0];
  invariant.throws(() =>
    registry(stdlib, { ...safeStdlib, [unsafe]: stdlib[unsafe] }, live.unsafe)
  );
  const alias = live.functions.find((n) => Object.hasOwn(safeStdlib, n));
  invariant.throws(() =>
    registry(stdlib, { ...safeStdlib, [alias]: () => true }, live.unsafe)
  );
  return [
    "omitted installed function",
    "same-size symbolic substitution",
    "duplicate form",
    "unsafe leak",
    "changed safe function identity",
  ];
}

export function inventory() {
  const raw = read(new URL("../../kernel-audit/rows.json", import.meta.url));
  const hash = createHash("sha256").update(raw).digest("hex");
  invariant.equal(
    hash,
    "18117e9ef9b2ac03b4dd4a3a45c11f24a974f3aa52d193428b7bd1de532399d5"
  );
  const rows = JSON.parse(raw);
  invariant.equal(rows.length, 1668);
  const names = (area, detail) =>
    checked(
      rows
        .filter((r) => r.area === area && (!detail || r.detail === detail))
        .map((r) => r.name)
    );
  const history = {
    functions: names("Library"),
    symbols: names("Symbols"),
    unsafe: names("Library", "Excluded from safeStdlib."),
    forms: names("Forms"),
  };
  const live = {
    ...registry(stdlib, safeStdlib, UNSAFE_STDLIB_NAMES),
    forms: checked(SPECIAL_FORM_NAMES),
  };
  const get = declarations(
    ["logic/symbolic", "logic/symbols", "evaluation/base-forms/array"].map(
      (p) => new URL(`../../../packages/core/src/${p}.ts`, import.meta.url).href
    )
  );
  const parsed = routes(get);
  const built = routes(
    declarations([import.meta.resolve("@lionlang/core/modules")])
  );
  const checks = {
    history: differences(history, live),
    source: differences(
      {
        ...registry(sourceFull, sourceSafe, sourceExcluded),
        forms: parsed.forms,
      },
      live
    ),
    bundle: differences(parsed, built),
  };
  const errors = Object.keys(checks).filter((k) => failed(checks[k]));
  const groups = new Map();
  for (const n of live.functions) {
    const fn = stdlib[n];
    if (!groups.has(fn)) {
      groups.set(fn, []);
    }
    groups.get(fn).push(n);
  }
  const aliases = {
    identity: [...groups.values()].filter((xs) => xs.length > 1),
    differingDispatch: live.functions.flatMap((n) => {
      const key = nameOf(sourceFull[n]);
      return n === key ? [] : [[n, key ?? null]];
    }),
    sharedHandlers: Object.fromEntries(
      Object.entries(
        Object.groupBy(
          get("BUILTINS").properties.filter((p) =>
            ts.isIdentifier(p.initializer)
          ),
          (p) => p.initializer.text
        )
      )
        .filter(([, v]) => v.length > 1)
        .map(([k, v]) => [k, v.map((p) => p.name.text)])
    ),
  };
  const callable = unique([
    ...parsed.builtins,
    ...parsed.predicates,
    ...parsed.opaque,
    ...parsed.direct,
  ]);
  const sets = {
    builtinOverlap: both(live.functions, parsed.builtins),
    safeBuiltinOverlap: both(
      minus(live.functions, live.unsafe),
      parsed.builtins
    ),
    unsafeBuiltinOverlap: both(live.unsafe, parsed.builtins),
    namedCallOverlap: both(live.functions, callable),
    noNamedCall: minus(live.functions, callable),
    uninstalledSymbolicCalls: minus(callable, live.functions),
    expressionOverlap: both(live.forms, parsed.expressions),
    noExpressionEntry: minus(live.forms, parsed.expressions),
    extraExpressionEntries: minus(parsed.expressions, live.forms),
    uninstalledSchemaConstructors: minus(
      parsed.schemaConstructors,
      live.functions
    ),
    deferredForms: both(live.forms, parsed.deferredGoals),
    deferredLibraryGoals: both(live.functions, parsed.deferredGoals),
    unregisteredDeferredGoals: minus(parsed.deferredGoals, [
      ...live.forms,
      ...live.functions,
    ]),
  };
  return {
    overlap: sets.builtinOverlap.length,
    counts: {
      ...count(parsed),
      ...count(live),
      safeFunctions: live.functions.length - live.unsafe.length,
      ...count(sets),
    },
    installed: live,
    symbolic: parsed,
    sets,
    aliases,
    historical: { rows: rows.length, hash, counts: count(history) },
    checks,
    errors,
    controls: errors.length ? [] : controls(history, live, parsed, built),
    scope: [
      "Overlap counts exact installed function names in BUILTINS. Symbols and forms are separate. Named calls additionally include predicates and array/make. Schema handling and deferred goals are separate contexts.",
      "Concrete arguments can call the function directly. Open terms can also inline lambdas, apply symbolic closures, reopen partial applications, build records, or use a caller-supplied uninterpreted function. Other calls and unsupported arities can be refused.",
      "Special expressions depend on lexical shadowing. Inline lambda calls and define inside begin have separate paths. A symbolic atom can be refused while a closed term uses ordinary evaluation.",
      "nameOf prefers relation or schema data, then a function's first bound name. A shared handler, alias or matching name does not establish equal behavior or independent meaning. The checks compare registration names and selected routing sites only.",
    ],
  };
}
if (import.meta.main) {
  const result = inventory();
  console.log(JSON.stringify(result, null, 2));
  if (result.errors.length) {
    process.exitCode = 1;
  }
}
