import invariant from "node:assert/strict";
import { createRequire } from "node:module";
import ts from "typescript";
import { digest, identity } from "../forced/diagnostics.mjs";

export function candidates(file, text, rows) {
  const path = file.slice("packages/core/".length);
  const root = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  invariant.deepEqual(root.parseDiagnostics, []);
  const eligible = new Set(
    rows
      .filter(
        ([kind, f, op, , , status]) =>
          f === file &&
          (kind === "statement" || kind === "expression") &&
          ["===", "!=="].includes(op) &&
          status === "rejected"
      )
      .map(([kind, , , , offset]) => identity([kind, path, offset]))
  );
  const groups = [];
  for (const stmt of root.statements) {
    function visit(n) {
      if (ts.isIfStatement(n) || ts.isConditionalExpression(n)) {
        const kind = ts.isIfStatement(n) ? "statement" : "expression";
        const raw = kind === "statement" ? n.expression : n.condition;
        const offset = raw.getStart();
        if (eligible.has(identity([kind, path, offset]))) {
          let test = raw;
          while (ts.isParenthesizedExpression(test)) {
            test = test.expression;
          }
          invariant.ok(
            ts.isBinaryExpression(test) &&
              ["===", "!=="].includes(test.operatorToken.getText())
          );
          const rhs = test.right.getText();
          if (rhs === "null" || rhs === "undefined") {
            const start = stmt.getStart(),
              end = stmt.end;
            const edit = (guard) =>
              text.slice(start, offset) + guard + text.slice(raw.end, end);
            const x = test.left.getText();
            const variants = [
              text.slice(start, end),
              edit(`!(${raw.getText()})`),
              edit(`(${x})`),
              edit(`!(${x})`),
            ];
            invariant.equal(new Set(variants).size, 4);
            groups.push({
              path,
              start,
              end,
              kind,
              offset,
              rhs,
              op: test.operatorToken.getText(),
              variants,
            });
          }
        }
      }
      ts.forEachChild(n, visit);
    }
    visit(stmt);
  }
  return groups;
}
export function expand(core, entries) {
  const { typeCheck, retry } = createRequire(import.meta.url)(
    "../parity/contract.mjs"
  );
  const groups = Object.keys(core)
    .sort()
    .flatMap((f) => candidates(f, core[f], entries));
  const keys = groups.map((g) => identity([g.kind, g.path, g.offset]));
  invariant.equal(new Set(keys).size, groups.length);
  const { serial, parsed } = typeCheck(groups);
  const unstable = groups.filter(
    (g) => g.tests[0].errors.length || !g.tests[1].errors.length
  );
  const retried = retry(parsed, unstable);
  const counts = {},
    byKind = {};
  const rows = [];
  for (const g of groups) {
    const errors = g.tests.map((t) =>
      [...new Set(t.errors)].sort((a, b) => a - b)
    );
    const [before, after, truth, falsity] = errors;
    const which =
      before.length || !after.length
        ? "unknown"
        : truth.length
          ? falsity.length
            ? "neither"
            : "falsity"
          : falsity.length
            ? "truth"
            : "both";
    const key = `${g.op} ${g.rhs}`;
    counts[key] ??= {};
    counts[key][which] = (counts[key][which] ?? 0) + 1;
    byKind[which] = (byKind[which] ?? 0) + 1;
    rows.push([g.kind, g.path, g.offset, which, errors]);
  }
  const accepted = rows.filter((r) =>
    ["truth", "falsity", "both"].includes(r[3])
  ).length;
  invariant.equal(
    accepted + (byKind.unknown ?? 0) + (byKind.neither ?? 0),
    groups.length
  );
  return {
    serial,
    retried,
    counts,
    byKind,
    accepted,
    tested: rows.length,
    hash: digest(rows),
    rows,
  };
}
