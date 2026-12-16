import ts from "typescript";
import { parse } from "../commit/compile.mjs";
import { plan } from "./role.mjs";

export { plan } from "./role.mjs";

function bad() {
  throw new SyntaxError("Invalid scope projection");
}

// Each scope supplies the operands that remain in the program. A consumer
// has a logic input, the enclosing syntax and an effectful continuation.
// A constructor has the evaluated operands and an optional builder. The
// bare wait operation is also needed at an already installed handler.
function lower(node, role) {
  const { reopen, ask } = plan(role);
  const args = node.arguments;
  const raw = (a) => a.getText();
  const source = args[args.length === 3 ? 1 : 0];
  if (
    !(
      source &&
      (ts.isIdentifier(source) || ts.isArrayLiteralExpression(source))
    )
  ) {
    return bad();
  }
  const syntax = raw(source);
  if (reopen && !ts.isIdentifier(source)) {
    return bad();
  }
  const wait = reopen
    ? `suspend(${syntax}, environment, self, scope)`
    : `suspendArguments(${syntax})`;
  if (args.length === 1) {
    if (!(reopen || ts.isArrayLiteralExpression(source))) {
      return bad();
    }
    return wait;
  }
  if (args.length !== (reopen ? 3 : 2)) {
    return bad();
  }
  const reply = args.at(-1);
  if (
    !(
      ts.isArrowFunction(reply) &&
      !reply.modifiers &&
      !reply.typeParameters &&
      reply.parameters.length <= 1 &&
      reply.parameters.every(
        (p) => ts.isIdentifier(p.name) && p.getText() === p.name.text
      )
    )
  ) {
    return bad();
  }
  // Keep every operand and all whitespace. No recursive lowering of holes.
  const slice = (a, b) => node.getSourceFile().text.slice(a, b);
  const frame = (op, mid, cont) =>
    op +
    slice(node.expression.end, source.getStart()) +
    mid +
    slice(source.end, reply.getStart()) +
    cont +
    slice(reply.end, node.end);
  const body = raw(reply);
  if (!reopen) {
    if (reply.parameters.length !== 1) {
      return bad();
    }
    return frame("Effect.map", wait, body);
  }
  if (!ts.isIdentifier(args[0])) {
    return bad();
  }
  let run = body;
  if (reply.parameters.length) {
    // A discarded input cannot supply a value to an observing continuation.
    // With this role change the consumer receives undefined instead.
    if (/\bq\b|\\u/.test(body)) {
      return bad();
    }
    const give = ask ? "answer(q)" : "Effect.succeed(undefined)";
    const pad = body.includes("\n")
      ? `\n${slice(source.end, reply.getStart()).split("\n").at(-1)}  `
      : "";
    run = `(${ask ? "q" : ""}) =>${pad || " "}Effect.flatMap(${give}, ${body}${pad})`;
  } else if (ask) {
    return bad();
  }
  return frame("resolveLogic", `() => ${wait}`, run);
}

export function project(text, roles) {
  if (!text.includes("$scope")) {
    return text;
  }
  let out = "",
    at = 0;
  function visit(n) {
    if (ts.isIdentifier(n) && n.text.startsWith("$scope")) {
      const p = n.parent,
        c = p.parent;
      if (
        !(
          n.getText() === "$scope" &&
          ts.isPropertyAccessExpression(p) &&
          p.expression === n &&
          !p.questionDotToken &&
          ts.isCallExpression(c) &&
          c.expression === p &&
          !c.questionDotToken &&
          !c.typeArguments &&
          !c.arguments.hasTrailingComma &&
          Object.hasOwn(roles, p.name.text) &&
          c.getText().startsWith(`$scope.${p.name.text}(`)
        )
      ) {
        return bad();
      }
      out += text.slice(at, c.getStart()) + lower(c, roles[p.name.text]);
      at = c.end;
      return;
    }
    ts.forEachChild(n, visit);
  }
  visit(parse(text));
  out += text.slice(at);
  if (out.includes("$scope")) {
    return bad();
  }
  parse(out);
  return out;
}
