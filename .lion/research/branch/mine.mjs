import invariant from "node:assert/strict";
import ts from "typescript";
import { inventory } from "../implicit/inventory.mjs";
import { pattern, select } from "../sharing/mine.mjs";

export function mine(files) {
  const records = [],
    counts = new Map();
  let possible = 0;
  for (const [file, text] of Object.entries(files)) {
    const root = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    invariant.equal(root.parseDiagnostics.length, 0);
    const options = [];
    function offer(term, branch) {
      const shape = pattern(term, text, branch ? 1 : 2);
      if (!shape) {
        return;
      }
      const { args, output } = shape;
      const label = branch ? shape.label.replace("$ask", "$when") : shape.label;
      const id = (branch ? "b" : "e") + output;
      if (!counts.has(id)) {
        counts.set(id, {
          output,
          cost: shape.cost + Number(branch),
          label,
          total: 0,
          arity: args.length,
        });
      }
      const row = counts.get(id);
      row.total++;
      options.push({
        row,
        args,
        begin: branch ? term.parent.getStart() : term.getStart(),
        end: term.end + Number(branch),
      });
      possible++;
    }
    function scan(n) {
      if (ts.isIdentifier(n) && /^\$(ask|when)/.test(n.text)) {
        throw new Error("Reserved helper");
      }
      if (
        ts.isIfStatement(n) &&
        text.slice(n.getStart(), n.expression.getStart()) === "if (" &&
        text[n.expression.end] === ")"
      ) {
        offer(n.expression, true);
      }
      if (
        ts.isConditionalExpression(n) ||
        ts.isPrefixUnaryExpression(n) ||
        ts.isBinaryExpression(n)
      ) {
        const op = n.operatorToken?.getText();
        if (
          !(
            ["&&", "||", "??"].includes(op) &&
            op === n.parent.operatorToken?.getText()
          )
        ) {
          offer(n, false);
        }
      }
      ts.forEachChild(n, scan);
    }
    scan(root);
    records.push({ file, text, options });
  }
  return select(records, counts, possible);
}
if (import.meta.main) {
  const d = inventory();
  const { programs, ...out } = mine({ ...d.core, ...d.tool });
  console.log(JSON.stringify(out));
}
