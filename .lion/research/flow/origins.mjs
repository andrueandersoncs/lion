import invariant from "node:assert/strict";
import ts from "typescript";
import { syntax } from "../parity/cost.mjs";
import { generate } from "./generate.mjs";

const parse = (name, text) =>
  ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
export const load = (source) =>
  import(
    `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`
  );

// Replace each emitted character in a source literal by a distinct private
// code point. The result is used only to identify static source positions.
// Every decoded character must equal the uninstrumented output.
async function annotate(source) {
  invariant.ok(source.length < 6400);
  const input = source.split("");
  const file = parse("generate.mjs", source);
  invariant.equal(file.parseDiagnostics.length, 0);
  function visit(n) {
    if (ts.isStringLiteral(n) || ts.isTemplateLiteralToken(n)) {
      const start = n.getStart() + 1;
      const end =
        n.end - (ts.isTemplateHead(n) || ts.isTemplateMiddle(n) ? 2 : 1);
      if (!source.slice(start, end).includes("\\")) {
        for (let i = start; i < end; i++) {
          if (!/\s/.test(source[i])) {
            input[i] = String.fromCharCode(0xe0_00 + i);
          }
        }
      }
    }
    ts.forEachChild(n, visit);
  }
  for (const part of file.statements) {
    if (ts.isFunctionDeclaration(part)) {
      visit(part);
    }
  }
  return (await load(input.join(""))).generate;
}

const chain = new Set(["??", "||", "&&"]);
function decision(n) {
  if (ts.isBinaryExpression(n)) {
    const op = n.operatorToken.getText();
    if (chain.has(op)) {
      return n.parent.operatorToken?.getText() === op ? null : n.operatorToken;
    }
    return ["===", "!==", ">=", "instanceof", ">", "<=", "<", "in"].includes(op)
      ? n.operatorToken
      : null;
  }
  if (
    ts.isPrefixUnaryExpression(n) &&
    n.operator === ts.SyntaxKind.ExclamationToken
  ) {
    return n;
  }
  if (ts.isConditionalExpression(n)) {
    return n.questionToken;
  }
  return syntax.has(n.kind) && !chain.has(ts.tokenToString(n.kind)) ? n : null;
}
export async function origins(source, regions) {
  const tagged = await annotate(source),
    nodes = new Map(),
    sites = new Map();
  let total = 0,
    count = 0;
  for (const [file, text] of Object.entries(regions)) {
    const call = `  $push("${file.slice(0, -3)}");`;
    const marked = tagged(call).replace(/^ {2}/gm, "");
    const code = generate(call).replace(/^ {2}/gm, "");
    invariant.equal(code, text);
    invariant.equal(
      marked.replace(
        /[\ue000-\uf8ff]/g,
        (c) => source[c.charCodeAt(0) - 0xe0_00]
      ),
      code
    );
    const tree = parse(file, code);
    function record(map, n) {
      const at = marked.charCodeAt(n.getStart()) - 0xe0_00;
      invariant.ok(at >= 0 && at < source.length, n.getText());
      const id = `${at}_${n.kind}`;
      map.set(id, (map.get(id) ?? 0) + 1);
    }
    function visit(n) {
      if (ts.isSourceFile(n)) {
        ts.forEachChild(n, visit);
        return;
      }
      if (n.kind === ts.SyntaxKind.EndOfFileToken) {
        return;
      }
      record(nodes, n);
      total++;
      const token = decision(n);
      if (token) {
        record(sites, token);
        count++;
      }
      ts.forEachChild(n, visit);
    }
    visit(tree);
  }
  function distribution(table) {
    return Object.fromEntries(
      Array.from(new Set(table.values()))
        .sort()
        .map((n) => [
          n,
          Array.from(table.values()).filter((x) => x === n).length,
        ])
    );
  }
  return {
    count,
    total,
    sites: sites.size,
    nodes: nodes.size,
    hits: distribution(sites),
    copies: distribution(nodes),
  };
}
