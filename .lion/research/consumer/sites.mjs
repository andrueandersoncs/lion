import ts from "typescript";

const kinds = ts.SyntaxKind;
export function declarations(files) {
  const groups = [];
  for (const file of files) {
    for (const stmt of file.statements) {
      function probe(kind, site, invert) {
        const start = stmt.getStart(),
          end = stmt.end;
        const source = file.text.slice(start, end);
        const changed = [
          file.text.slice(start, site.getStart()),
          invert,
          file.text.slice(site.end, end),
        ].join("");
        groups.push({
          kind,
          path: file.fileName,
          start,
          end,
          offset: site.getStart(),
          variants: [source, changed],
        });
      }
      function walk(n) {
        if (ts.isIfStatement(n) || ts.isConditionalExpression(n)) {
          const condition = ts.isIfStatement(n) ? n.expression : n.condition;
          probe(
            ts.isIfStatement(n) ? "statement" : "expression",
            condition,
            `!(${condition.getText()})`
          );
        } else if (n.kind === kinds.QuestionDotToken) {
          if (ts.isPropertyAccessExpression(n.parent)) {
            probe("member", n, ".");
          } else if (ts.isElementAccessExpression(n.parent)) {
            probe("element", n, "");
          } else if (ts.isCallExpression(n.parent)) {
            probe("call", n, "");
          } else {
            throw new Error(n.getText());
          }
        }
        ts.forEachChild(n, walk);
      }
      walk(stmt);
    }
  }
  return groups;
}

export function erase(input) {
  const tree = ts.createSourceFile(
    "source.ts",
    input,
    ts.ScriptTarget.Latest,
    true
  );
  const places = [];
  function visit(n) {
    if (n.kind === ts.SyntaxKind.QuestionDotToken) {
      places.push([
        n.getStart(),
        ts.isPropertyAccessExpression(n.parent) ? "?" : "?.",
      ]);
    }
    ts.forEachChild(n, visit);
  }
  visit(tree);
  const actual = new Map();
  let text = "",
    start = 0;
  for (const [pos, op] of places) {
    text += input.slice(start, pos);
    actual.set(text.length, op);
    start = pos + op.length;
  }
  return { text: text + input.slice(start), actual };
}
