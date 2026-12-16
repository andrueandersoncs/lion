// GF.PRESENCE. Count the actual inputs independently of the migration's site
// selection and diagnostics. The package proof checks regeneration separately.
import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { reference as archive, isolated } from "../parity/build.mjs";
import {
  demandCosts,
  measure,
  sum,
  syntax,
  testFile,
} from "../parity/cost.mjs";

const K = ts.SyntaxKind;
function missing(x) {
  if (ts.isParenthesizedExpression(x)) {
    return missing(x.expression);
  }
  if (x.kind === K.NullKeyword) {
    return "null";
  }
  return ts.isIdentifier(x) && x.text === "undefined" ? "undefined" : undefined;
}

function inspect(name, text, literals) {
  const tree = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
  invariant.equal(tree.parseDiagnostics.length, 0, name);
  const counts = {
    optional: 0,
    member: 0,
    element: 0,
    call: 0,
    comparisons: 0,
    "===undefined": 0,
    "!==undefined": 0,
    "===null": 0,
    "!==null": 0,
    numbers: 0,
  };
  const controls = [];
  function visit(node) {
    if (node.kind === K.QuestionDotToken) {
      counts.optional++;
      if (ts.isCallExpression(node.parent)) {
        counts.call++;
      } else if (ts.isPropertyAccessExpression(node.parent)) {
        counts.member++;
      } else {
        invariant.ok(ts.isElementAccessExpression(node.parent), name);
        counts.element++;
      }
    } else if (syntax.has(node.kind)) {
      controls.push(node.kind);
    }
    if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === K.EqualsEqualsEqualsToken ||
        node.operatorToken.kind === K.ExclamationEqualsEqualsToken)
    ) {
      const target = missing(node.right) ?? missing(node.left);
      if (target) {
        counts.comparisons++;
        counts[node.operatorToken.getText() + target]++;
      }
    }
    if (ts.isNumericLiteral(node) || ts.isBigIntLiteral(node)) {
      counts.numbers++;
    }
    if (
      literals &&
      (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node))
    ) {
      literals.push(node.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  const cost = measure(name, text);
  invariant.equal(cost.branches, controls.length + counts.optional, name);
  return { cost, counts, controls };
}

function exceptionsOf(programs, errors) {
  let corrections = 0;
  const requests = new Map();
  const restored = { optional: 0, comparisons: 0, suppressed: 0 };
  for (const [name, pairs] of Object.entries(errors)) {
    invariant.ok(Object.hasOwn(programs, name) && Array.isArray(pairs), name);
    const seen = new Set();
    for (const pair of pairs) {
      invariant.ok(Array.isArray(pair) && pair.length === 2, name);
      const [index, insertion] = pair;
      invariant.ok(
        Number.isSafeInteger(index) && index >= 0 && !seen.has(index),
        name
      );
      seen.add(index);
      invariant.equal(typeof insertion, "string", name);
      if (!insertion) {
        restored.suppressed++;
      } else if (insertion === "?" || insertion === "?.") {
        restored.optional++;
      } else {
        invariant.match(insertion, /^ (===|!==) (undefined|null)$/);
        restored.comparisons++;
      }
      requests.set(insertion, (requests.get(insertion) ?? 0) + 1);
      corrections++;
    }
  }
  return {
    corrections,
    restored,
    requests: Object.fromEntries(requests),
    exceptions: measure("correction.json", `${JSON.stringify(errors)}\n`),
  };
}

function inventory(inputs, erased, errors) {
  const before = [],
    after = [],
    data = [],
    rows = [];
  const files = [];
  for (const [name, bytes] of isolated(archive)) {
    if (!name.startsWith("src/") || testFile.test(name)) {
      continue;
    }
    const text = bytes.toString();
    if (name.endsWith(".json")) {
      data.push(measure(name, text));
    } else if (name.endsWith(".ts") && !text.startsWith("// Generated from ")) {
      files.push(name);
      invariant.equal(inputs[name], text, name);
    }
  }
  files.sort();
  invariant.deepEqual(Object.keys(inputs).sort(), files);
  invariant.deepEqual(Object.keys(erased).sort(), files);
  invariant.deepEqual([files.length, data.length], [172, 4]);
  for (const name of files) {
    const a = inspect(name, inputs[name]);
    const b = inspect(name, erased[name]);
    // All non-optional controls must remain, including a guard whose
    // predicate no longer spells out its comparison.
    invariant.deepEqual(a.controls, b.controls, name);
    invariant.equal(a.counts.numbers, b.counts.numbers, name);
    before.push(a);
    after.push(b);
    rows.push([
      name,
      a.counts.optional,
      b.counts.optional,
      a.counts.comparisons,
      b.counts.comparisons,
      a.counts.numbers,
      errors[name]?.length ?? 0,
    ]);
  }
  return { before, after, data, rows };
}

export function account(
  { original: inputs, programs: erased, errors },
  second = false
) {
  const { corrections, requests, exceptions, restored } = exceptionsOf(
    erased,
    errors
  );
  const { before, after, data, rows } = inventory(inputs, erased, errors);
  const original = sum(...before.map((m) => m.cost));
  const programs = sum(...after.map((m) => m.cost));
  const literals = [];
  const code = (name) =>
    inspect(
      name,
      readFileSync(new URL(`./${name}`, import.meta.url), "utf8"),
      literals
    );
  const sources = second
    ? [code("compile.mjs"), code("phase.mjs"), code("generate.mjs")]
    : [code("compile.mjs")];
  const compiler = sum(...sources.map((s) => s.cost));
  const counts = sum(...sources.map((s) => s.counts));
  const selectors = {
    original: sum(...before.map((m) => m.counts)),
    programs: sum(...after.map((m) => m.counts)),
    compiler: counts,
  };
  selectors.erased = Object.fromEntries(
    Object.entries(selectors.original).map(([key, total]) => [
      key,
      total - selectors.programs[key],
    ])
  );
  const inferred = {
    optional: selectors.erased.optional - restored.optional,
    comparisons: selectors.erased.comparisons - restored.comparisons,
  };
  invariant.ok(inferred.optional >= 0 && inferred.comparisons >= 0);
  const {
    written: { reference },
    specs,
    extractor,
  } = demandCosts();
  const common = sum(...data, specs, extractor);
  invariant.deepEqual(sum(common, original), reference);
  const candidate = sum(common, programs, compiler, exceptions);
  // Audited fragments of compile.mjs. The comparator templates and validation
  // allowlist are predicates. Only the two optional spellings add control.
  const fragments = literals.filter((x) =>
    /\?|===|!==|&&|\|\||\b(if|for|while|case|catch|do)\b/.test(x)
  );
  const hidden = fragments.filter((x) => x === "?" || x === "?.").length;
  const charged = candidate.branches + corrections + hidden;
  const net = reference.branches - charged;
  invariant.equal(
    net,
    selectors.erased.optional - compiler.branches - corrections - hidden
  );
  return {
    reference,
    original,
    programs,
    common,
    compiler,
    exceptions,
    candidate,
    selectors,
    fragments,
    hidden,
    requests,
    restored,
    inferred,
    corrections,
    charged,
    net,
    sensitivity: {
      rawNet: reference.branches - candidate.branches,
      netWithoutLiteralCharge: net + hidden,
      upperBound: selectors.erased.optional,
      needed: Math.ceil(reference.branches / 4),
    },
    quarterNet: 4 * net >= reference.branches,
    fields: [
      "file",
      "optionalBefore",
      "optionalAfter",
      "comparisonsBefore",
      "comparisonsAfter",
      "numbers",
      "corrections",
    ],
    rows,
    scope: [
      "Compare 172 handwritten TS files. Charge the same four JSON files, core specs and local extractor including the compiler spec on both sides. Exclude third-party tools, migration and verification.",
      "Comparisons include every strict equality or inequality with null or the identifier undefined on either side. Removing one from a guard leaves the guard charged. Numbers count numeric and bigint literals in each program.",
      "Each correction pair including an empty insertion is one additional choice. Its JSON syntax is charged once. Inferred counts assume independently checked exact regeneration.",
      "Charge the two optional operator spellings in compiler literals once each. The upper bound makes compiler and corrections free and counts all guards. These counts do not establish semantic necessity.",
    ],
  };
}
