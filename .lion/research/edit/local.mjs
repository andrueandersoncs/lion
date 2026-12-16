import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import ts from "typescript";
import { audit } from "../branch/charge.mjs";
import { compiler } from "../branch/language.mjs";
import { mine } from "../branch/mine.mjs";
import { inventory } from "../implicit/inventory.mjs";

// Every application body has been checked by the independent AST matcher.
// Compare the complementary substrings as well. A token need not be a child.
export function unchanged({ text, applications }, output) {
  let i = 0,
    j = 0;
  for (const {
    input: [a, b],
    output: [c, d],
  } of applications) {
    invariant.ok(i <= a && a < b && j <= c && c < d);
    invariant.equal(text.slice(i, a), output.slice(j, c));
    i = b;
    j = d;
  }
  invariant.equal(text.slice(i), output.slice(j));
}
export function controls() {
  const faults = [
    ["++x;", "--x;"],
    ["x++;", "x--;"],
    ["!x;", "~x;"],
    ["!x;", "!y;"],
    ["(++x);", "(--x);"],
    ["/*A*/ x;", "/*B*/ x;"],
    ["$whenSame(x,y) ++x;", "if (x === y) --x;"],
  ];
  const defs = { $whenSame: "$0 === $1" };
  return faults.map(([a, b]) => {
    const valid = compiler(defs)(a);
    unchanged(audit(a, defs, valid), valid);
    let old = true;
    try {
      audit(a, defs, b);
    } catch {
      old = false;
    }
    invariant.throws(() => unchanged(audit(a, defs, b), b));
    return { a, b, old };
  });
}

const flip = {
  "===": "!==",
  "!==": "===",
  "<=": "<",
  ">=": ">",
  "<": "<=",
  ">": ">=",
};
const mode = (name) => (name.startsWith("$when") ? "$when" : "$ask");
const normalize = (s) => s.replaceAll(/\s+/g, " ").trim();
export function changes(defs) {
  const lookup = new Map(),
    loose = new Set();
  for (const [name, body] of Object.entries(defs)) {
    const key = mode(name) + body;
    invariant.ok(!lookup.has(key));
    lookup.set(key, name);
    loose.add(mode(name) + normalize(body));
  }
  const changes = {};
  for (const [name, body] of Object.entries(defs)) {
    changes[name] = [];
    const tree = ts.createSourceFile(
      "template.ts",
      body,
      ts.ScriptTarget.Latest,
      true
    );
    function visit(n) {
      if (ts.isBinaryExpression(n)) {
        const token = n.operatorToken,
          op = token.getText();
        if (Object.hasOwn(flip, op)) {
          const after =
            body.slice(0, token.getStart()) + flip[op] + body.slice(token.end);
          const key = mode(name) + after;
          changes[name].push({
            op,
            at: token.getStart(),
            after,
            next: lookup.get(key),
            relaxed: loose.has(mode(name) + normalize(after)),
          });
        }
      }
      ts.forEachChild(n, visit);
    }
    visit(tree);
  }
  return changes;
}
export function local() {
  const inv = inventory(),
    raw = { ...inv.core, ...inv.tool };
  const { programs, library } = mine(raw);
  const compile = compiler(library);
  const edits = changes(library);
  const sha = createHash("sha256"),
    missing = new Set();
  let total = 0,
    direct = 0,
    relaxed = 0,
    uses = 0,
    examples = [];
  for (const [path, program] of Object.entries(programs)) {
    const output = compile(program);
    invariant.ok(output === raw[path]);
    const record = audit(program, library, output);
    unchanged(record, output);
    for (const { input, output: span, name } of record.applications) {
      uses++;
      const call = record.text.slice(...input);
      const original = output.slice(...span);
      const statement = mode(name) === "$when";
      const pack = (s) => (statement ? `${s} {}` : `(${s});`);
      const emit = (s) => (statement ? `if (${s}) {}` : pack(s));
      const probe = pack(call);
      const normal = emit(original);
      invariant.equal(compile(probe), normal);
      for (const { op, at, after, next, relaxed: loose } of edits[name]) {
        total++;
        const alternative =
          library[name].slice(0, at) +
          flip[op] +
          library[name].slice(at + op.length);
        invariant.equal(after, alternative);
        const one = compiler({ [name]: after })(probe);
        const i = one.split("").findIndex((c, k) => c !== normal[k]);
        invariant.ok(i >= 0);
        const start = op.length === 3 ? i : i - 1;
        invariant.equal(normal.slice(start, start + op.length), op);
        invariant.equal(
          one,
          normal.slice(0, start) + flip[op] + normal.slice(start + op.length)
        );
        if (next) {
          invariant.equal(compile(pack(next + call.slice(name.length))), one);
          direct++;
        } else if (examples.length < 3) {
          examples.push({ path, call, normal, one });
        }
        if (loose) {
          relaxed++;
        } else {
          missing.add(mode(name) + normalize(after));
        }
        sha.update(JSON.stringify([path, input, name, at, one, next ?? null]));
      }
    }
  }
  return {
    files: Object.keys(raw).length,
    uses,
    total,
    direct,
    relaxed,
    missing: missing.size,
    examples,
    sha256: sha.digest("hex"),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify({ controls: controls(), local: local() }));
}
