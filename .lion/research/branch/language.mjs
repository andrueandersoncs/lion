import ts from "typescript";
import { direct, mixed } from "../sharing/direct.mjs";

function parse(text) {
  const root = ts.createSourceFile(
    "scope.ts",
    text,
    ts.ScriptTarget.Latest,
    true
  );
  if (root.parseDiagnostics.length) {
    throw new Error("Bad syntax");
  }
  return root;
}

// Parse a named conditional as a statement at the original offset. The
// compiler copies every span from the original source, including literals.
export function branchTree(source) {
  const names = new Map();
  const prefix = /\$when[A-Za-z0-9]+(?=\()/g;
  const neutral = source.replace(prefix, (name, index) => {
    names.set(index, name);
    return "if".padEnd(name.length);
  });
  return { root: parse(neutral), names };
}
function operands(n) {
  const list = [];
  let p = n;
  while (
    ts.isBinaryExpression(p) &&
    p.operatorToken.kind === ts.SyntaxKind.CommaToken
  ) {
    list.push(p.right);
    p = p.left;
  }
  list.push(p);
  return list.reverse();
}
export function compiler(definitions) {
  const library = new Map();
  for (const [key, body] of Object.entries(definitions)) {
    operation(key, body);
    const holes = Array.from(body.matchAll(/\$(\d+)/g), (m) => Number(m[1]));
    library.set(key, { body, arity: 1 + Math.max(...holes) });
  }
  return (source) => {
    const { root, names } = branchTree(source);
    const check = new Set();
    let at = 0,
      out = "";
    const mark = (begin) => check.add(`${begin}:${out.length}`);
    function apply(name, args) {
      const rule = library.get(name);
      if (
        !rule ||
        rule.arity !== args.length ||
        args.some(ts.isSpreadElement)
      ) {
        throw new Error("Bad application");
      }
      let p = 0;
      const begin = out.length;
      for (const m of rule.body.matchAll(/\$(\d+)/g)) {
        out += rule.body.slice(p, m.index);
        const arg = args[Number(m[1])],
          start = out.length;
        out += source.slice(arg.getStart(), arg.end);
        mark(start);
        p = m.index + m[0].length;
      }
      out += rule.body.slice(p);
      mark(begin);
    }
    function visit(n) {
      if (ts.isIfStatement(n) && names.has(n.getStart())) {
        out += `${source.slice(at, n.getStart())}if (`;
        apply(names.get(n.getStart()), operands(n.expression));
        at = n.expression.end;
        visit(n.thenStatement);
        if (n.elseStatement) {
          visit(n.elseStatement);
        }
      } else if (
        ts.isCallExpression(n) &&
        ts.isIdentifier(n.expression) &&
        n.expression.text.startsWith("$ask")
      ) {
        if (
          n.typeArguments ||
          n.questionDotToken ||
          n.arguments.hasTrailingComma
        ) {
          throw new Error("Bad arguments");
        }
        out += source.slice(at, n.getStart());
        apply(n.expression.text, n.arguments);
        at = n.end;
      } else {
        ts.forEachChild(n, visit);
      }
    }
    visit(root);
    out += source.slice(at);
    function validate(n) {
      if (ts.isBinaryExpression(n) && ts.isBinaryExpression(n.parent)) {
        const inner = n.operatorToken.getText(),
          outer = n.parent.operatorToken.getText();
        if (mixed(inner, outer) || mixed(outer, inner)) {
          throw new Error("Mixed nullish and logical operations");
        }
      }
      if (ts.isIdentifier(n) && /^\$(?:ask|when)/.test(n.text)) {
        throw new Error("Unexpanded call");
      }
      if (ts.isExpression(n)) {
        check.delete(`${n.getStart()}:${n.end}`);
      }
      ts.forEachChild(n, validate);
    }
    validate(parse(out));
    if (check.size) {
      throw new Error("Changed scope");
    }
    return out;
  };
}

// A completion may carry a nonlocal exit. The selected arm owns it.
export function operation(name, body) {
  if (!/^\$(ask|when)[A-Za-z0-9]+$/.test(name)) {
    throw new Error("Invalid operation");
  }
  const test = direct(body);
  if (name.startsWith("$ask")) {
    return test;
  }
  return (read, success, otherwise) => (test(read) ? success() : otherwise());
}
