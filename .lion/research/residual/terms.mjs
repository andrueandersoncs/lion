// A stack request pushes an opaque value, applies an operator or selects the
// next instruction. In particular, a second textual use is a second request.
// An executable engine may throw or suspend at any request. Exits are visible.
import invariant from "node:assert/strict";
import ts from "typescript";
import { inventory } from "../implicit/inventory.mjs";
import { census } from "../match/census.mjs";
import { minimize } from "./machine.mjs";

const chain = new Set(["&&", "||", "??"]);
const names = {
  "===": "Same",
  "!==": "Different",
  "<": "Less",
  "<=": "AtMost",
  ">": "Greater",
  ">=": "AtLeast",
  in: "Member",
  instanceof: "Instance",
  "!": "Not",
  "?": "Choose",
  "&&": "All",
  "||": "Any",
  "??": "Present",
};
const syntax = (n) =>
  ts.isConditionalExpression(n)
    ? ["?", n.condition, n.whenTrue, n.whenFalse]
    : ts.isPrefixUnaryExpression(n) &&
        n.operator === ts.SyntaxKind.ExclamationToken
      ? ["!", n.operand]
      : ts.isBinaryExpression(n) &&
          Object.hasOwn(names, n.operatorToken.getText())
        ? [n.operatorToken.getText(), n.left, n.right]
        : null;

function offer(n, guard, scope, source) {
  const root = guard ? n.expression : n;
  const start = n.getStart();
  const end = root.end + Number(guard);
  let at = root.getStart(),
    text = "",
    hint = "",
    weight = Number(guard);
  const args = [];
  function term(node, parent) {
    if (ts.isParenthesizedExpression(node)) {
      return term(node.expression, null);
    }
    const shape = syntax(node);
    if (!shape) {
      const slot = args.length;
      args.push(node.getText());
      text += `${source.slice(at, node.getStart())}$${slot}`;
      at = node.end;
      return slot;
    }
    const [op, ...kids] = shape;
    if (!(parent === op && chain.has(op))) {
      weight++;
      hint += names[op];
    }
    return [op, ...kids.map((child) => term(child, op))];
  }
  const tree = term(root, null);
  text += source.slice(at, root.end);
  const exits = guard
    ? [n.elseStatement?.getText() ?? null, n.thenStatement.getText()]
    : [];
  const usable =
    (!guard ||
      (source.slice(start, root.getStart()) === "if (" &&
        source[root.end] === ")")) &&
    /^[\s$0-9!().<>?=:|&inestafoc]+$/.test(text) &&
    args.every((x) => !x.includes("//"));
  return {
    start,
    end,
    tree,
    scope,
    guard,
    exits,
    text,
    weight,
    args,
    hint,
    usable,
  };
}
export function collect(files) {
  const all = [];
  for (const [file, source] of Object.entries(files)) {
    const parsed = ts.createSourceFile(
      file,
      source,
      ts.ScriptTarget.Latest,
      true
    );
    invariant.equal(parsed.parseDiagnostics.length, 0);
    const options = [];
    function visit(n, scope) {
      const local =
        ts.isFunctionLike(n) ||
        ts.isBlock(n) ||
        ts.isClassLike(n) ||
        ts.isCatchClause(n) ||
        ts.isCaseBlock(n) ||
        ts.isForStatement(n) ||
        ts.isForOfStatement(n) ||
        ts.isForInStatement(n)
          ? `${file}@${n.pos}`
          : scope;
      if (ts.isIdentifier(n) && /^\$(ask|when)/.test(n.text)) {
        throw new Error("Reserved identifier");
      }
      const op = syntax(n)?.[0];
      const guard = ts.isIfStatement(n);
      if (guard || (op && !(chain.has(op) && syntax(n.parent)?.[0] === op))) {
        options.push(offer(n, guard, local, source));
      }
      ts.forEachChild(n, (x) => visit(x, local));
    }
    visit(parsed, file);
    all.push({ file, source, options });
  }
  return all;
}

export function requests(items, mode) {
  invariant.ok(["fixed", "text", "slots"].includes(mode));
  const rows = [["exception"], ["suspended"], ["value"]];
  const push = (label, ...targets) => rows.push([label, ...targets]) - 1;
  const ask = (label, ...success) => push(label, ...success, 0, 1);
  const entries = items.map(({ scope, tree, guard, args, exits }) => {
    function label(name, pos, arg) {
      return JSON.stringify([
        name,
        ...(mode === "fixed" ? [scope] : []),
        mode === "slots" ? pos : arg,
      ]);
    }
    function emit(t, k) {
      if (typeof t === "number") {
        return ask(label("read", t, args[t]), k);
      }
      const [op, a, b, c] = t;
      if (op === "!") {
        return emit(a, ask(op, k));
      }
      // Reply zero is false or absent. A short circuit keeps the value.
      if (op === "?") {
        return emit(a, ask("?", emit(c, k), emit(b, k)));
      }
      if (chain.has(op)) {
        const right = emit(b, k);
        return emit(a, op === "&&" ? ask(op, k, right) : ask(op, right, k));
      }
      return emit(a, emit(b, ask(op, k)));
    }
    return emit(
      tree,
      guard ? ask("if", ...exits.map((x, i) => push(label("exit", i, x)))) : 2
    );
  });
  return { rows, entries };
}

// Independently number the acyclic residuals in reverse evaluation order.
// This does not use refinement or its fingerprints.
export function compare(rows, { classes, states }) {
  const canonical = [],
    seen = new Map(),
    forward = new Map(),
    backward = new Map();
  const put = (map, key, value) => {
    if (map.has(key)) {
      invariant.equal(map.get(key), value);
    } else {
      map.set(key, value);
    }
  };
  for (const [i, [label, ...edges]] of rows.entries()) {
    invariant.ok(edges.every((x) => x < i));
    let branch = seen;
    for (const k of [label, ...edges.map((x) => canonical[x])]) {
      if (!branch.has(k)) {
        branch.set(k, new Map());
      }
      branch = branch.get(k);
    }
    if (!branch.has(null)) {
      branch.set(null, i);
    }
    const key = branch.get(null);
    canonical.push(key);
    put(forward, key, classes[i]);
    put(backward, classes[i], key);
    invariant.deepEqual(states[classes[i]], [
      label,
      ...edges.map((x) => classes[x]),
    ]);
  }
  invariant.equal(forward.size, states.length);
  invariant.equal(backward.size, states.length);
  return forward.size;
}

export function survey() {
  const input = inventory();
  const files = collect({ ...input.core, ...input.tool });
  const prior = census();
  const list = files.flatMap((x) => x.options);
  const total = prior.implementation.total;
  const categories = {};
  for (const [k, n] of Object.entries({
    ...prior.ts.control,
    ...prior.ts.relation,
  })) {
    if (
      k === "IfStatement" ||
      k === "ConditionalExpression" ||
      Object.hasOwn(names, k)
    ) {
      categories[k] = n;
    }
  }
  invariant.equal(
    list.length,
    Object.values(categories).reduce((a, b) => a + b, 0)
  );
  const counts = {};
  for (const mode of ["fixed", "text", "slots"]) {
    const { rows, entries } = requests(list, mode);
    const quotient = minimize(rows);
    const check = compare(rows, quotient);
    const roots = entries.map((i) => quotient.classes[i]);
    const distinct = new Set(roots).size;
    const free = list.length - distinct;
    counts[mode] = {
      rows: rows.length,
      states: check,
      distinct,
      free,
      rounds: quotient.rounds,
    };
    if (mode === "slots") {
      for (const [i, item] of list.entries()) {
        item.group = roots[i];
      }
    }
  }
  invariant.ok(
    counts.fixed.free <= counts.text.free &&
      counts.text.free <= counts.slots.free
  );
  return {
    files,
    input,
    prior,
    screen: {
      counts,
      categories,
      total,
      roots: list.length,
      retained: total - list.length,
      guards: list.filter((x) => x.guard).length,
    },
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(survey().screen));
}
