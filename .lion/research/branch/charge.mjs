// Independent audit of GF.BRANCH. Recover the named calls with TS parser
// error recovery, then require a clean parse of if ($whenName(args)).
// No compiler AST, candidate selection, or reported use counts are reused.
import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import ts from "typescript";
import { inventory } from "../implicit/inventory.mjs";
import { census, typescript } from "../match/census.mjs";
import { compiler } from "./language.mjs";

const branch = /^\$when[A-Za-z0-9]+$/;
const question = /^\$ask[A-Za-z0-9]+$/;
const call = (n) =>
  ts.isCallExpression(n) && ts.isIdentifier(n.expression)
    ? n.expression.text
    : "";
const parse = (text) =>
  ts.createSourceFile("input.ts", text, ts.ScriptTarget.Latest, true);
function expose(source) {
  const edits = [];
  function locate(n) {
    if (branch.test(call(n))) {
      invariant.equal(source[n.expression.end], "(");
      edits.push([n.getStart(), n.end]);
    }
    ts.forEachChild(n, locate);
  }
  if (!source.includes("$when")) {
    return source;
  }
  locate(parse(source));
  let text = "",
    at = 0;
  for (const [begin, end] of edits) {
    invariant.ok(at <= begin);
    text += `${source.slice(at, begin)}if (${source.slice(begin, end)})`;
    at = end;
  }
  return text + source.slice(at);
}
const children = (n) => {
  const list = [];
  ts.forEachChild(n, (child) => {
    list.push(child);
  });
  return list;
};
function span(n) {
  return n ? [n.getStart(), n.end] : null;
}
function positions(n) {
  return [
    span(n),
    span(n.expression),
    span(n.thenStatement),
    span(n.elseStatement),
  ];
}

// Input offsets refer to the adapter text returned below. Output offsets
// identify the original TypeScript file once charge checks byte equality.
// An if must preserve both continuation positions including absent else.
export function audit(source, library, output = compiler(library)(source)) {
  const text = expose(source);
  const before = parse(text),
    after = parse(output);
  invariant.equal(before.parseDiagnostics.length, 0, "Invalid adapted source");
  invariant.equal(after.parseDiagnostics.length, 0, "Invalid expansion");
  const applications = [],
    guards = [];
  function pair(a, b, depth) {
    const name = call(a);
    if (branch.test(name) || question.test(name)) {
      invariant.ok(Object.hasOwn(library, name), name);
      if (branch.test(name)) {
        invariant.ok(ts.isIfStatement(a.parent) && a.parent.expression === a);
        invariant.ok(ts.isIfStatement(b.parent) && b.parent.expression === b);
      }
      const holes = new Map();
      const seen = new Set();
      let hidden = 0;
      let shift = b.getStart();
      const expected = library[name].replace(/\$(\d+)/g, (token, i, index) => {
        const argument = a.arguments[Number(i)];
        const inserted = argument.getText();
        if (seen.has(i)) {
          hidden += typescript({ "operand.ts": `(${inserted})` }).total;
        }
        seen.add(i);
        holes.set(
          `${index + shift}:${index + shift + inserted.length}`,
          argument
        );
        shift += inserted.length - token.length;
        return inserted;
      });
      invariant.equal(seen.size, a.arguments.length);
      invariant.equal(b.getText(), expected, name);
      applications.push({
        name,
        depth,
        input: span(a),
        output: span(b),
        arity: a.arguments.length,
        hidden,
      });
      // An operand can contain a function with its own control flow.
      // Verify the supplied subtree at every use, not just its spelling.
      function match(node) {
        const key = `${node.getStart()}:${node.end}`;
        if (holes.has(key) && ts.isExpression(node)) {
          pair(holes.get(key), node, depth);
          holes.delete(key);
        } else {
          ts.forEachChild(node, match);
        }
      }
      match(b);
      invariant.equal(holes.size, 0, name);
      return;
    }
    invariant.equal(a.kind, b.kind, `Changed structure at ${a.getStart()}`);
    if (ts.isIfStatement(a)) {
      const name = call(a.expression);
      invariant.equal(Boolean(a.elseStatement), Boolean(b.elseStatement));
      guards.push({
        name: branch.test(name) ? name : null,
        depth,
        input: positions(a),
        output: positions(b),
      });
    }
    const left = children(a),
      right = children(b);
    invariant.equal(left.length, right.length);
    if (!left.length) {
      invariant.equal(a.getText(), b.getText());
    }
    for (const [i, node] of left.entries()) {
      pair(
        node,
        right[i],
        depth + Number(ts.isIfStatement(a) && node !== a.expression)
      );
    }
  }
  pair(before, after, 0);
  return { text, applications, guards };
}

export function ledger({
  before,
  retained,
  uses,
  when,
  headers,
  templates,
  branchDefinitions,
  removed,
  hidden,
}) {
  const residual = before - retained - removed;
  invariant.equal(residual, hidden);
  const after =
    retained + uses + headers + templates + branchDefinitions + residual;
  invariant.equal(
    before - after,
    removed - uses - headers - templates - branchDefinitions
  );
  return {
    after,
    residual,
    net: before - after,
    extraPerWhen: after + when,
    extraPerUse: after + uses,
    withoutDefinitionBranch: after - branchDefinitions,
  };
}

export function charge(programs, library) {
  const input = inventory();
  const reference = { ...input.core, ...input.tool };
  invariant.deepEqual(
    Object.keys(programs).sort(),
    Object.keys(reference).sort()
  );
  const compile = compiler(library);
  const adapted = {},
    records = [],
    calls = {};
  const headers = Object.keys(library).length;
  const branchDefinitions = Object.keys(library).filter((n) =>
    branch.test(n)
  ).length;
  const templates = {};
  for (const [name, body] of Object.entries(library)) {
    const cost = typescript({ "rule.ts": body }).total;
    templates[name] = cost;
    calls[name] = 0;
  }
  let ask = 0,
    when = 0,
    hiddenSites = 0,
    removed = 0,
    argumentsSupplied = 0;
  const hash = createHash("sha256");
  for (const path of Object.keys(reference).sort()) {
    const source = programs[path];
    const output = compile(source);
    invariant.ok(output === reference[path], path);
    const { text, applications, guards } = audit(source, library, output);
    adapted[path] = text;
    records.push(...guards);
    hash.update(JSON.stringify([path, applications, guards]));
    for (const { name, arity, hidden } of applications) {
      hiddenSites += hidden;
      calls[name]++;
      if (branch.test(name)) {
        when++;
      } else {
        ask++;
      }
      removed += templates[name] + Number(branch.test(name));
      argumentsSupplied += arity;
    }
  }
  const measured = typescript(adapted);
  const baseline = census();
  const before = baseline.implementation.total;
  const converted = records.filter((r) => r.name);
  invariant.deepEqual(
    [before, records.length, converted.length],
    [29_310, baseline.ts.control.IfStatement, when]
  );
  invariant.equal(records.length, measured.control.IfStatement);
  const uses = ask + when;
  // Each adapter if already accounts for one invocation, including its
  // choice of continuation. Charge the call once and retain all other sites.
  const body = measured.total - when;
  const retained = body + baseline.specs.total;
  const templateSites = Object.values(templates).reduce((a, b) => a + b, 0);
  const cost = ledger({
    before,
    retained,
    uses,
    when,
    headers,
    templates: templateSites,
    branchDefinitions,
    removed,
    hidden: hiddenSites,
  });
  const bytes = Object.values(programs).reduce(
    (a, b) => a + Buffer.byteLength(b),
    0
  );
  invariant.equal(bytes, measured.raw.bytes - 5 * when);
  return {
    before,
    ...cost,
    uses,
    ask,
    when,
    headers,
    templates: templateSites,
    branchDefinitions,
    removed,
    retained,
    hiddenSites,
    body,
    argumentsSupplied,
    adaptedRaw: measured.raw,
    // A named conditional has its own identifier. Remove only the
    // adapter's synthetic CallExpression node.
    source: { bytes, nodes: measured.raw.nodes - when },
    guards: {
      total: records.length,
      converted: converted.length,
      nested: converted.filter((g) => g.depth > 0).length,
      depth: Math.max(...converted.map((g) => g.depth), 0),
      withElse: converted.filter((g) => g.output[3]).length,
      withoutElse: converted.filter((g) => !g.output[3]).length,
      offsets: hash.digest("hex"),
    },
    calls,
  };
}
