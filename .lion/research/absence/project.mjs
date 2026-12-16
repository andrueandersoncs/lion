import ts from "typescript";
import { parse } from "../commit/compile.mjs";
import { direction, reduction } from "./search.mjs";

function bad() {
  throw new SyntaxError("Invalid search projection");
}

function apply(positive, name, args, indent) {
  const [child, arg, third] = args;
  switch (name) {
    case "truth":
    case "bound":
      if (args.length !== 1) {
        return bad();
      }
      return positive ? child : `!${child}`;
    case "count":
      if (args.length !== 1) {
        return bad();
      }
      return `${child} ${positive ? "!==" : "==="} 0`;
    case "family": {
      if (args.length !== 3) {
        return bad();
      }
      const { op, seed } = reduction();
      const [binding, body] = third;
      const fold = `${arg}.reduce((answer, ${binding}) => ${child}.${op}(answer, ${body}), ${seed})`;
      return positive ? fold : `${child}.not(\n${indent}  ${fold}\n${indent})`;
    }
    case "reason":
      if (args.length !== 3) {
        return bad();
      }
      return `${positive ? "held" : "missing"}(${child}, ${arg}, ${third})`;
    case "deny": {
      if (args.length !== 4) {
        return bad();
      }
      const [who, goal, inner, vars] = args;
      // A refutation needs definite evidence of the opposite. Universal
      // counterexamples still require a match even in the intervention.
      const test = (matched) => {
        const what = apply(matched, "reason", [who, inner, vars], indent);
        const found = `(yield* holds(${who}.model, ${inner} as never, ${vars}${matched ? "" : ", true"}))`;
        return `${matched ? "" : "!"}${found}\n${indent}  ? yield* ${what}\n${indent}  : { undecided: asAsked(${inner}, ${vars}) }`;
      };
      return positive
        ? `isForm(${goal}, "not") ? (${test(false)}) : (${test(true)})`
        : test(true);
    }
    case "dependency":
      if (args.length !== 1) {
        return bad();
      }
      return positive ? child : "true";
    default:
      return bad();
  }
}

// Operands in the source are identifiers, property accesses and calls, so
// negation cannot capture a neighbouring operand. Keep each delayed call.
export function project(text, request) {
  const positive = direction(request);
  if (!text.includes("$seek")) {
    return text;
  }
  let out = "",
    at = 0;
  function visit(n) {
    if (ts.isIdentifier(n) && n.text.startsWith("$seek")) {
      const p = n.parent,
        c = p.parent;
      if (
        !(
          n.text === "$seek" &&
          ts.isPropertyAccessExpression(p) &&
          p.expression === n &&
          !p.questionDotToken &&
          ts.isCallExpression(c) &&
          c.expression === p &&
          !c.questionDotToken &&
          !c.typeArguments &&
          !c.arguments.hasTrailingComma
        )
      ) {
        return bad();
      }
      const parent = c.parent;
      // Only complete operands. For example !count(x) cannot become !x === 0.
      if (
        !(
          ts.isReturnStatement(parent) ||
          ts.isIfStatement(parent) ||
          ts.isParenthesizedExpression(parent) ||
          ts.isArrayLiteralExpression(parent) ||
          ts.isArrowFunction(parent) ||
          ts.isExpressionStatement(parent) ||
          ts.isYieldExpression(parent) ||
          (ts.isCallExpression(parent) && parent.arguments.includes(c))
        )
      ) {
        return bad();
      }
      const role = p.name.text;
      const args = c.arguments.map((a, i) => {
        if (role === "family" && i === 2) {
          if (
            !(
              ts.isArrowFunction(a) &&
              a.parameters.length === 1 &&
              !a.modifiers &&
              !a.typeParameters &&
              !a.type &&
              ts.isIdentifier(a.parameters[0].name) &&
              a.parameters[0].getText() === a.parameters[0].name.text &&
              a.parameters[0].name.text !== "answer" &&
              a.parameters[0].name.text !== c.arguments[0].getText() &&
              (ts.isIdentifier(a.body) || ts.isCallExpression(a.body)) &&
              !/answer|\\u|\$seek/.test(a.body.getText())
            )
          ) {
            return bad();
          }
          return [a.parameters[0].name.text, a.body.getText()];
        }
        // A compile-time-only argument must be a stable binding. Never
        // erase a call or a property read that could run user code.
        if (
          (role === "dependency" || role === "family" || role === "deny") &&
          !ts.isIdentifier(a)
        ) {
          return bad();
        }
        if (
          !(
            ts.isIdentifier(a) ||
            ts.isCallExpression(a) ||
            ts.isElementAccessExpression(a) ||
            ts.isPropertyAccessExpression(a)
          ) ||
          a.getText().includes("$seek")
        ) {
          return bad();
        }
        return a.getText();
      });
      const start = c.getStart();
      const indent = text
        .slice(text.lastIndexOf("\n", start - 1) + 1, start)
        .match(/^ */)[0];
      const result = apply(positive, p.name.text, args, indent);
      out += text.slice(at, start) + result;
      at = c.end;
      return;
    }
    ts.forEachChild(n, visit);
  }
  visit(parse(text));
  out += text.slice(at);
  if (out.includes("$seek")) {
    return bad();
  }
  parse(out);
  return out;
}
