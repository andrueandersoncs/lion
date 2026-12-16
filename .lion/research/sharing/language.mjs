// Only parameter-free operators and numbered holes can enter a definition.
// A named call expands in place with its operand syntax in the caller's
// lexical context. Refuse if parsing would change a supplied operand.
import ts from "typescript";
import { direct, mixed } from "./direct.mjs";

function parse(name, source) {
  const tree = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true);
  if (tree.parseDiagnostics.length) {
    throw new Error("Bad syntax");
  }
  return tree;
}
export function compiler(definitions) {
  const library = { ...definitions };
  const arity = new Map();
  for (const [key, source] of Object.entries(library)) {
    if (!/^\$ask[A-Za-z0-9]+$/.test(key)) {
      throw new Error("Invalid operation");
    }
    direct(source);
    arity.set(
      key,
      1 +
        Math.max(
          ...Array.from(source.matchAll(/\$(\d+)/g), (x) => Number(x[1]))
        )
    );
  }
  return (source) => {
    const tree = parse("input.ts", source);
    const need = new Set();
    const expect = (begin, end) => need.add(`${begin}:${end}`);
    let out = "",
      at = 0;
    function visit(n) {
      if (
        ts.isCallExpression(n) &&
        ts.isIdentifier(n.expression) &&
        n.expression.text.startsWith("$ask")
      ) {
        const name = n.expression.text;
        if (
          n.arguments.length !== arity.get(name) ||
          n.typeArguments ||
          n.questionDotToken ||
          n.arguments.hasTrailingComma
        ) {
          throw new Error("Bad application");
        }
        const args = n.arguments.map((x) => x.getText());
        if (n.arguments.some(ts.isSpreadElement)) {
          throw new Error("No spread");
        }
        out += source.slice(at, n.getStart());
        const start = out.length;
        let cursor = 0;
        const body = library[name];
        for (const hole of body.matchAll(/\$(\d+)/g)) {
          out += body.slice(cursor, hole.index);
          const begin = out.length;
          out += args[Number(hole[1])];
          expect(begin, out.length);
          cursor = hole.index + hole[0].length;
        }
        out += body.slice(cursor);
        expect(start, out.length);
        at = n.end;
      } else {
        ts.forEachChild(n, visit);
      }
    }
    visit(tree);
    out += source.slice(at);
    function scope(n) {
      if (ts.isBinaryExpression(n) && ts.isBinaryExpression(n.parent)) {
        const inner = n.operatorToken.getText(),
          outer = n.parent.operatorToken.getText();
        if (mixed(inner, outer) || mixed(outer, inner)) {
          throw new Error("Mixed nullish and logical operations");
        }
      }
      if (ts.isIdentifier(n) && n.text.startsWith("$ask")) {
        throw new Error("Unexpanded call");
      }
      if (ts.isExpression(n)) {
        need.delete(`${n.getStart()}:${n.end}`);
      }
      ts.forEachChild(n, scope);
    }
    scope(parse("output.ts", out));
    if (need.size) {
      throw new Error(`Changed scope ${[...need].slice(0, 4).join(" ")}`);
    }
    return out;
  };
}
