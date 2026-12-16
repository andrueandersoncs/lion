import ts from "typescript";
import { combine } from "./law.mjs";

// These rows are public contracts. No compiler code reads the reference.
export const questions = {
  and: true,
  or: false,
  "array/some?": false,
  "array/every?": true,
  "array/find": false,
};

// The carrier in a product is Boolean. The interpretation of a symbolic
// product must already provide the two operations and their constants.
export function algebra(u) {
  if (typeof u !== "boolean") {
    throw new Error("Missing question");
  }
  const decide = !u;
  const op = combine(u, false, true) ? "or" : "and";
  return {
    u,
    decide,
    op,
    init: String(u).toUpperCase(),
    shortResult: String(decide).toUpperCase(),
  };
}

const enclosing = (n, kind) => {
  let child = n;
  while (child.parent && !kind(child.parent)) {
    child = child.parent;
  }
  if (!child.parent) {
    throw new Error("Missing consumer");
  }
  return [child.parent, child];
};
const owner = (n) => enclosing(n, ts.isPropertyAssignment)[0].name.text;

function resolve(n, units) {
  const consumer = n.parent;
  if (
    ts.isBinaryExpression(consumer) &&
    consumer.right === n &&
    consumer.operatorToken.getText() === "==="
  ) {
    const choices = ["and", "or"].filter((id) => algebra(units[id]).decide);
    if (choices.length !== 1) {
      throw new Error("Two different units required");
    }
    return JSON.stringify(choices[0]);
  }
  if (ts.isPropertyAssignment(consumer)) {
    const [choice, arm] = enclosing(consumer, ts.isConditionalExpression);
    if (choice.condition.getText() !== "isAnd") {
      throw new Error("Expected a Boolean mode");
    }
    const product = algebra(arm === choice.whenTrue);
    return {
      init: product.init,
      combine: product.op,
      shortResult: product.shortResult,
    }[consumer.name.text];
  }
  if (!ts.isCallExpression(consumer)) {
    throw new Error("Expected a handler");
  }
  const args = consumer.arguments;
  const name = consumer.expression.getText();
  switch (name) {
    case "asking":
    case "findMatching":
      return String(algebra(units[args[0].text]).decide);
    case "shortCircuitBool":
    case "quantified": {
      const p = algebra(units[owner(consumer)]);
      return String(name === "quantified" ? p.decide : p.u);
    }
    case "holds.reduce":
    case "fs.reduce": {
      const [frame, arm] = enclosing(
        consumer,
        (x) => ts.isCaseClause(x) || ts.isConditionalExpression(x)
      );
      let u;
      if (ts.isCaseClause(frame)) {
        u = units[frame.expression.text];
      } else {
        if (frame.condition.getText() !== "some") {
          throw new Error("Expected array mode");
        }
        u = arm !== frame.whenTrue;
      }
      const p = algebra(u);
      return n === args[0] ? p.op : p.init;
    }
    default:
      throw new Error("Unknown handler");
  }
}

export function derive(text, units = questions) {
  const root = ts.createSourceFile(
    "product.ts",
    text,
    ts.ScriptTarget.Latest,
    true
  );
  if (root.parseDiagnostics.length) {
    throw new Error("Invalid input");
  }
  let at = 0,
    out = "";
  const slots = [];
  function visit(n) {
    if (ts.isIdentifier(n) && n.text === "$law") {
      const value = resolve(n, units);
      if (value === undefined) {
        throw new Error("Unknown role");
      }
      out += text.slice(at, n.getStart());
      slots.push({ index: out.length, value });
      out += value;
      at = n.end;
    } else {
      ts.forEachChild(n, visit);
    }
  }
  visit(root);
  return { code: out + text.slice(at), slots };
}
