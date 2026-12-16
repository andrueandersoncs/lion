import ts from "typescript";
import { render } from "./law.mjs";

export function parse(text) {
  const root = ts.createSourceFile(
    "scope.ts",
    text,
    ts.ScriptTarget.Latest,
    true
  );
  if (root.parseDiagnostics.length) {
    throw new SyntaxError("Invalid program");
  }
  return root;
}

// Recover the role and the complete delayed operands. Rechecking the
// resulting tree prevents an argument from capturing a sibling operator.
export function row(n) {
  if (
    !(
      ts.isIfStatement(n) &&
      !n.elseStatement &&
      ts.isBlock(n.thenStatement) &&
      n.thenStatement.statements.length === 1
    )
  ) {
    return;
  }
  const [s] = n.thenStatement.statements;
  const q = n.expression;
  let test = "truth",
    args = [q.getText()];
  if (
    ts.isBinaryExpression(q) &&
    ["===", "!==", ">", "<", ">=", "<="].includes(q.operatorToken.getText())
  ) {
    test = q.operatorToken.getText();
    args = [q.left.getText(), q.right.getText()];
  } else if (
    ts.isPrefixUnaryExpression(q) &&
    q.operator === ts.SyntaxKind.ExclamationToken
  ) {
    test = "!";
    args = [q.operand.getText()];
  }
  let exit;
  if (ts.isReturnStatement(s)) {
    const value = s.expression?.getText();
    if (value === undefined) {
      exit = "void";
    } else if (["true", "false", "null", "undefined", "[]"].includes(value)) {
      exit = value;
    } else {
      exit = "return";
      args.push(value);
    }
  } else if (ts.isThrowStatement(s)) {
    exit = "throw";
    args.push(s.expression.getText());
  } else if (ts.isBreakStatement(s) && !s.label) {
    exit = "break";
  } else if (ts.isContinueStatement(s) && !s.label) {
    exit = "continue";
  } else {
    return;
  }
  return { test, exit, args };
}

// A local jump cannot cross a function or class static initializer.
function target(statement, exit) {
  if (exit === "throw") {
    return true;
  }
  const jump = exit === "break" || exit === "continue";
  for (let p = statement.parent; p; p = p.parent) {
    if (ts.isClassStaticBlockDeclaration(p) || ts.isModuleBlock(p)) {
      return false;
    }
    if (ts.isFunctionLike(p)) {
      return !jump;
    }
    if (
      jump &&
      (ts.isIterationStatement(p, false) ||
        (exit === "break" && ts.isSwitchStatement(p)))
    ) {
      return true;
    }
  }
  return false;
}

export function expand(text, library) {
  let at = 0,
    out = "";
  function visit(n) {
    // Undefined must denote the host value used by the direct interpreter.
    if (
      ts.isIdentifier(n) &&
      n.text === "undefined" &&
      ts.isDeclarationName(n)
    ) {
      throw new SyntaxError("Reserved undefined binding");
    }
    if (ts.isIdentifier(n) && n.text.startsWith("$end")) {
      const call = n.parent,
        s = call.parent;
      const fail = () => {
        throw new SyntaxError("Invalid exit application");
      };
      if (
        !(
          n.getStart() >= at &&
          Object.hasOwn(library, n.text) &&
          ts.isCallExpression(call) &&
          call.expression === n &&
          !call.questionDotToken &&
          !call.typeArguments &&
          ts.isExpressionStatement(s) &&
          ts.isBlock(s.parent) &&
          call.arguments.length > 0 &&
          !call.arguments.hasTrailingComma &&
          text.slice(n.getStart(), call.arguments.pos) === `${n.text}(` &&
          text.slice(call.end, s.end) === ";" &&
          !call.arguments.some(ts.isSpreadElement)
        )
      ) {
        fail();
      }
      const begin = s.getStart();
      const indent = text.slice(text.lastIndexOf("\n", begin - 1) + 1, begin);
      if (!/^ *$/.test(indent)) {
        fail();
      }
      const def = library[n.text],
        args = call.arguments.map((a) => a.getText());
      if (
        text.slice(n.getStart(), s.end) !== `${n.text}(${args.join(", ")});`
      ) {
        fail();
      }
      if (!target(s, def.exit)) {
        fail();
      }
      const code = render(def, args, indent);
      const recovered = [];
      for (const item of parse(code).statements) {
        const r = row(item);
        if (!r || r.test !== def.test || r.exit !== def.exit) {
          fail();
        }
        recovered.push(...r.args);
      }
      if (JSON.stringify(args) !== JSON.stringify(recovered)) {
        fail();
      }
      out += text.slice(at, begin) + code;
      at = s.end;
    }
    ts.forEachChild(n, visit);
  }
  visit(parse(text));
  const complete = out + text.slice(at);
  if (complete.includes("$end")) {
    throw new SyntaxError("Unexpanded exit");
  }
  return complete;
}
