// Link every specialized token to an independent parse of the production
// source. Never execute an opaque operand. Tests concern the surrounding
// decision after replacing each operand occurrence by an effectful read.
import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { runInThisContext } from "node:vm";
import ts from "typescript";
import { inventory } from "../implicit/inventory.mjs";
import { direct, special } from "./execute.mjs";
import { compile } from "./language.mjs";

const chains = new Set(["&&", "||", "??"]);
const supported = new Set([
  ...chains,
  "===",
  "!==",
  "<",
  ">",
  "<=",
  ">=",
  "in",
  "instanceof",
]);
function parent(node) {
  let p = node.parent;
  while (ts.isParenthesizedExpression(p)) {
    p = p.parent;
  }
  return p;
}
function index(file, raw) {
  const tree = ts.createSourceFile(file, raw, ts.ScriptTarget.Latest, true);
  invariant.equal(tree.parseDiagnostics.length, 0);
  const sites = new Map();
  function visit(node) {
    if (
      ts.isBinaryExpression(node) &&
      supported.has(ts.tokenToString(node.operatorToken.kind))
    ) {
      sites.set(node.operatorToken.getStart(), node);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return sites;
}

// Copy the raw slice including original parentheses and comments. A decision
// inside a call or other opaque expression is a separate maximal term.
function skeleton(root, raw, sites) {
  let at = root.getStart(),
    text = "",
    leaves = 0;
  function walk(node) {
    if (ts.isParenthesizedExpression(node)) {
      walk(node.expression);
    } else if (
      ts.isBinaryExpression(node) &&
      sites.has(node.operatorToken.getStart())
    ) {
      walk(node.left);
      walk(node.right);
    } else {
      text += `${raw.slice(at, node.getStart())}read(${leaves++})`;
      at = node.end;
    }
  }
  walk(root);
  return { leaves, text: text + raw.slice(at, root.end) };
}

// Use the actual compiler tree here, independently of the raw skeleton.
function extract(root, operators, remaining, counts) {
  let id = 0;
  function walk(node) {
    if (ts.isParenthesizedExpression(node)) {
      return walk(node.expression);
    }
    if (!operators.has(node)) {
      return id++;
    }
    invariant.ok(
      remaining.delete(node.operatorToken.getStart()),
      "operator counted twice"
    );
    const op = operators.get(node);
    const left = walk(node.left);
    const right = walk(node.right);
    if (chains.has(op)) {
      counts.edges++;
      if (operators.get(node.left) === op) {
        return [...left, right];
      }
      counts.groups++;
    } else {
      counts.relations++;
    }
    return [op, left, right];
  }
  return { term: walk(root), arity: id };
}

const fault = new Error("abrupt read");
const shared = Object.freeze({});
const varied = [undefined, null, 0, -0, Number.NaN, false, true, "key", shared];
// Fresh logs on all three executions. A proxy can be compared, used as
// a property key, tested for membership and queried as a constructor.
function observe(run, vector) {
  const events = [];
  const proxy = new Proxy(
    {},
    {
      has(_, key) {
        events.push(`has:${String(key)}`);
        return true;
      },
      get(_, key) {
        if (key === Symbol.hasInstance) {
          return (x) => {
            events.push("instance");
            return x === proxy;
          };
        }
        if (key === Symbol.toPrimitive) {
          return (hint) => {
            events.push(hint);
            return "key";
          };
        }
      },
    }
  );
  function read(i) {
    events.push(i);
    if (vector === "error" || (vector === "late" && i > 0)) {
      throw fault;
    }
    if (vector === "proxy") {
      return proxy;
    }
    if (typeof vector === "number") {
      return varied[(i + vector) % varied.length];
    }
    return vector;
  }
  try {
    const answer = run(read);
    const identity =
      answer === proxy ? "proxy" : answer === shared ? "shared" : undefined;
    return identity ? { events, identity } : { events, value: answer };
  } catch (error) {
    if (error === fault) {
      return { events, threw: "read" };
    }
    invariant.equal(error.name, "TypeError");
    return { events, threw: "TypeError" };
  }
}
const vectors = [
  true,
  false,
  null,
  undefined,
  shared,
  0,
  2,
  4,
  6,
  8,
  "proxy",
  "error",
  "late",
];
export function link(programs) {
  const { core, tool } = inventory();
  const files = { ...core, ...tool };
  invariant.deepEqual(Object.keys(programs).sort(), Object.keys(files).sort());
  const counts = {
    files: Object.keys(files).length,
    sites: 0,
    edges: 0,
    groups: 0,
    relations: 0,
    terms: 0,
    leaves: 0,
    vectors: vectors.length,
    comparisons: 0,
    returns: 0,
    errors: 0,
    typeErrors: 0,
  };
  const hash = createHash("sha256");
  for (const [file, raw] of Object.entries(files)) {
    const sites = index(file, raw);
    const operators = new Map();
    const code = compile(programs[file], (token, actual) => {
      const original = sites.get(token.getStart());
      invariant.ok(original && !operators.has(token.parent), file);
      invariant.equal(token.getSourceFile().text, raw, file);
      invariant.equal(original.operatorToken.getText(), actual, file);
      invariant.equal(token.getText(), actual, file);
      invariant.equal(token.parent.getStart(), original.getStart(), file);
      invariant.equal(token.parent.end, original.end, file);
      operators.set(token.parent, actual);
    });
    invariant.equal(code, raw, file);
    invariant.equal(operators.size, sites.size, file);
    counts.sites += sites.size;
    const remaining = new Set(sites.keys());
    for (const root of operators.keys()) {
      if (operators.has(parent(root))) {
        continue;
      }
      const position = root.operatorToken.getStart();
      const original = sites.get(position);
      invariant.ok(!sites.has(parent(original).operatorToken?.getStart()));
      const { leaves, text } = skeleton(original, raw, sites);
      const { term, arity } = extract(root, operators, remaining, counts);
      invariant.equal(arity, leaves);
      counts.terms++;
      counts.leaves += leaves;
      hash.update(JSON.stringify([file, position, text, term]));
      const source = runInThisContext(`(read)=>(${text})`);
      const specialized = special(term);
      const interpreted = (read) => direct(term, read);
      for (const vector of vectors) {
        const expected = observe(source, vector);
        invariant.deepEqual(observe(interpreted, vector), expected, file);
        invariant.deepEqual(observe(specialized, vector), expected, file);
        // Hash the observed distinction even where JSON loses NaN, -0,
        // undefined or the identity of an object.
        const { events, threw, identity, value } = expected;
        hash.update(
          JSON.stringify([
            events,
            threw,
            identity,
            typeof value,
            Object.is(value, -0) ? "-0" : String(value),
          ])
        );
        counts.comparisons += 2;
        if (expected.threw === "TypeError") {
          counts.typeErrors++;
        } else if (expected.threw) {
          counts.errors++;
        } else {
          counts.returns++;
        }
      }
    }
    invariant.equal(remaining.size, 0, file);
  }
  invariant.equal(counts.sites, 14_289);
  invariant.equal(counts.edges + counts.relations, counts.sites);
  invariant.equal(counts.groups, 3905);
  invariant.equal(counts.leaves, counts.terms + counts.sites);
  return { ...counts, digest: hash.digest("hex") };
}
