// GF.SHARE. Every maximal connected expression costs at least one use.
// Give every tree its own definition, parameters and implementation for
// free. This is a ceiling for this grammar, not a claim about all sharing.
import invariant from "node:assert/strict";
import ts from "typescript";
import { inventory } from "../implicit/inventory.mjs";
import { census } from "../match/census.mjs";

const k = ts.SyntaxKind;
const policies = new Set([
  k.AmpersandAmpersandToken,
  k.BarBarToken,
  k.QuestionQuestionToken,
]);
const comparisons = new Set([
  k.EqualsEqualsEqualsToken,
  k.ExclamationEqualsEqualsToken,
  k.LessThanToken,
  k.LessThanEqualsToken,
  k.GreaterThanToken,
  k.GreaterThanEqualsToken,
  k.InstanceOfKeyword,
  k.InKeyword,
]);
const guards = new Set([
  k.WhileStatement,
  k.DoStatement,
  k.ForStatement,
  k.CaseClause,
]);
const other = new Set([
  k.IfStatement,
  ...guards,
  k.ForOfStatement,
  k.ForInStatement,
  k.CatchClause,
  k.QuestionDotToken,
]);
const bump = (o, key, n = 1) => {
  o[key] = (o[key] ?? 0) + n;
};
const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
function selected(n) {
  if (ts.isBinaryExpression(n)) {
    const op = n.operatorToken.kind;
    if (comparisons.has(op) || policies.has(op)) {
      return ts.tokenToString(op);
    }
  }
  if (ts.isConditionalExpression(n)) {
    return "ConditionalExpression";
  }
  if (ts.isPrefixUnaryExpression(n) && n.operator === k.ExclamationToken) {
    return "!";
  }
}
function testRoot(n) {
  let test = ts.isForStatement(n) ? n.condition : n.expression;
  while (test && ts.isParenthesizedExpression(test)) {
    test = test.expression;
  }
  return Number(Boolean(test && selected(test)));
}
function measure(covered, roots) {
  invariant.ok(roots <= covered && (roots > 0 || covered === 0));
  return { covered, roots, maximum: covered - roots };
}

export function inspect(files) {
  const sites = {},
    excluded = {},
    terms = [],
    links = { test: 0, arms: 0, adjacent: 0, other: 0 };
  let repeated = 0;
  let connected = 0;
  function walk(n, term) {
    if (ts.isParenthesizedExpression(n)) {
      walk(n.expression, term);
      return;
    }
    const op = selected(n);
    let index;
    if (op) {
      index = term ?? terms.push(0) - 1;
      // Count edges from the opposite direction before contracting groups.
      let parent = n.parent;
      while (ts.isParenthesizedExpression(parent)) {
        parent = parent.parent;
      }
      connected += Number(Boolean(selected(parent)));
      // Group normalization uses the immediate syntactic parent. An
      // intervening pair of parentheses preserves a distinct group.
      if (
        ts.isBinaryExpression(n) &&
        policies.has(n.operatorToken.kind) &&
        ts.isBinaryExpression(n.parent) &&
        n.parent.operatorToken.kind === n.operatorToken.kind
      ) {
        repeated++;
      } else {
        bump(sites, op);
        terms[index]++;
      }
    } else if (other.has(n.kind)) {
      bump(excluded, k[n.kind]);
      if (ts.isIfStatement(n)) {
        links.test += testRoot(n);
        links.arms +=
          Number(ts.isIfStatement(n.thenStatement)) +
          Number(Boolean(n.elseStatement && ts.isIfStatement(n.elseStatement)));
      } else if (guards.has(n.kind)) {
        links.other += testRoot(n);
      }
    }
    // In the broad sensitivity only, successive ifs in a single statement
    // list can share one application. These edges cannot be if-arm edges.
    if (n.statements) {
      let prev = false;
      for (const s of n.statements) {
        links.adjacent += Number(prev && ts.isIfStatement(s));
        prev = ts.isIfStatement(s);
      }
    }
    ts.forEachChild(n, (child) => walk(child, index));
  }
  for (const [name, text] of Object.entries(files)) {
    const source = ts.createSourceFile(
      name,
      text,
      ts.ScriptTarget.Latest,
      true
    );
    invariant.equal(source.parseDiagnostics.length, 0, name);
    walk(source);
  }
  const histogram = {};
  for (const size of terms) {
    invariant.ok(size > 0);
    bump(histogram, size);
  }
  const covered = sum(sites);
  invariant.equal(
    covered,
    terms.reduce((a, b) => a + b, 0)
  );
  const tests = excluded.IfStatement ?? 0;
  const testRoots = terms.length + tests - links.test;
  const sequential = testRoots - links.adjacent;
  const nested = sequential - links.arms;
  const others = [...guards].reduce((a, g) => a + (excluded[k[g]] ?? 0), 0);
  return {
    ...measure(covered, terms.length),
    sites,
    excluded,
    links,
    histogram,
    repeated,
    connected,
    files: Object.keys(files).length,
    sensitivity: {
      ifTest: measure(covered + tests, testRoots),
      sequential: measure(covered + tests, sequential),
      nested: measure(covered + tests, nested),
      guards: measure(covered + tests + others, nested + others - links.other),
    },
  };
}

// Compare operator counts and every omitted TS control class with the
// independent parent-operator traversal used by GF.MATCH.
export function reconcile(row, reference) {
  if (reference.raw) {
    invariant.equal(row.files, reference.raw.files);
  }
  const {
    "&&": and,
    "||": or,
    "??": coalesce,
    ConditionalExpression,
    ...outside
  } = reference.control;
  const expected = { ...reference.relation };
  for (const [key, count] of Object.entries({
    "&&": and,
    "||": or,
    "??": coalesce,
    ConditionalExpression,
  })) {
    if (count) {
      expected[key] = count;
    }
  }
  invariant.deepEqual(row.sites, expected);
  invariant.deepEqual(row.excluded, outside);
  invariant.equal(row.covered + sum(outside), reference.total);
  invariant.equal(row.repeated, reference.edges - reference.groups);
  invariant.equal(row.roots + row.connected, row.covered + row.repeated);
  invariant.equal(sum(row.histogram), row.roots);
  invariant.equal(
    Object.entries(row.histogram).reduce(
      (s, [n, count]) => s + Number(n) * count,
      0
    ),
    row.covered
  );
  invariant.equal(row.maximum, row.covered - row.roots);
}

// Some expression libraries reuse one parameter for equal opaque operands.
// Count every such opportunity in each maximal tree, even unique templates.
// Removing nested terms saves at most one *additional* use per nested tree
// plus all excluded controls in that argument. Nested duplicates can overlap,
// so summing over them favors the library. This assumes equal getText() in
// a single tree and does not cover sharing arbitrary larger subprograms.
export function opaque(files) {
  const terms = [];
  function walk(n, group) {
    if (ts.isParenthesizedExpression(n)) {
      return walk(n.expression, group);
    }
    const op = selected(n);
    const next = op ? (group ?? new Map()) : undefined;
    if (op && !group) {
      terms.push(next);
    }
    const repeated =
      ts.isBinaryExpression(n) &&
      policies.has(n.operatorToken.kind) &&
      ts.isBinaryExpression(n.parent) &&
      n.parent.operatorToken.kind === n.operatorToken.kind;
    let sites = op ? Number(!repeated) : Number(other.has(n.kind));
    let floor = op ? Number(!group) : sites;
    ts.forEachChild(n, (child) => {
      const part = walk(child, next);
      sites += part.sites;
      floor += part.floor;
    });
    if (group && !op && ts.isExpression(n)) {
      const text = n.getText();
      if (!group.has(text)) {
        group.set(text, []);
      }
      const source = n.getSourceFile();
      group.get(text).push({
        sites,
        floor,
        file: source.fileName,
        line: source.getLineAndCharacterOfPosition(n.getStart()).line + 1,
      });
    }
    return { sites, floor };
  }
  let sites = 0,
    floor = 0;
  for (const [name, text] of Object.entries(files)) {
    const source = ts.createSourceFile(
      name,
      text,
      ts.ScriptTarget.Latest,
      true
    );
    invariant.equal(source.parseDiagnostics.length, 0, name);
    const row = walk(source);
    sites += row.sites;
    floor += row.floor;
  }
  let duplicate = 0,
    hidden = 0,
    extra = 0,
    affected = 0;
  const examples = [];
  for (const term of terms) {
    for (const [arg, copies] of term) {
      if (copies.length < 2) {
        continue;
      }
      duplicate += copies.length - 1;
      const saving = (key) =>
        copies.reduce((a, b) => a + b[key], 0) -
        Math.min(...copies.map((x) => x[key]));
      hidden += saving("sites");
      const delta = saving("floor");
      if (delta) {
        affected++;
        extra += delta;
        if (examples.length < 5) {
          examples.push({
            arg: arg.slice(0, 100),
            file: copies[0].file,
            lines: copies.map((copy) => copy.line),
            delta,
          });
        }
      }
    }
  }
  return {
    sites,
    roots: terms.length,
    floor,
    duplicate,
    affected,
    hidden,
    extra,
    maximum: sites - floor + extra,
    examples,
  };
}

export function bound() {
  const { core, tool } = inventory();
  const reference = census();
  const files = { ...core, ...tool };
  const row = inspect(files);
  const argumentsReused = opaque(files);
  reconcile(row, reference.ts);
  const { specs, implementation, objectGet } = reference;
  const total = implementation.total;
  const outside = sum(row.excluded) + specs.total;
  invariant.deepEqual(
    [argumentsReused.sites, argumentsReused.roots, argumentsReused.floor],
    [reference.ts.total, row.roots, row.roots + sum(row.excluded)]
  );
  invariant.deepEqual(
    [row.files, total, reference.ts.controls, specs.controls],
    [199, 29_310, 14_919, 1978]
  );
  invariant.equal(row.covered + outside, total);
  invariant.equal(
    specs.control["object/get fallback"],
    objectGet.eager + objectGet.lazy
  );
  return {
    total,
    argumentsReused,
    ...row,
    outside,
    remaining: outside + row.roots,
    quarter: Math.ceil(total / 4),
    specs: {
      controls: specs.controls,
      relations: specs.relations,
      total: specs.total,
      control: specs.control,
      objectGet,
    },
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(bound(), null, 2));
}
