// Statement order and typing are recovered directly from target syntax.
// Scope: one exported function in an already loaded, valid generated module.
// The caller supplies ordinary safe integers (no -0) and booleans and pins
// the standard Math object. Neither imports nor sibling bodies are executed.
import ts from "typescript";

const K = ts.SyntaxKind;
const unsupported = Symbol("outside ordered target fragment");
function requireForm(ok) {
  if (!ok) {
    throw unsupported;
  }
}
const binary = new Map(
  Object.entries({
    "<": "lt",
    "<=": "le",
    ">": "gt",
    ">=": "ge",
    "===": "eq",
    "!==": "ne",
    "&&": "and",
    "||": "or",
  })
);

function scalar(node) {
  if (node?.kind === K.BooleanKeyword) {
    return "boolean";
  }
  requireForm(node?.kind === K.NumberKeyword);
  return "number";
}
function binding(node, file) {
  requireForm(
    node && ts.isIdentifier(node) && node.text === node.getText(file)
  );
  const name = node.text;
  requireForm(
    /^[a-zA-Z_$][\w$]*$/.test(name) &&
      ![
        "arguments",
        "eval",
        "await",
        "Math",
        "undefined",
        "Infinity",
        "NaN",
      ].includes(name) &&
      !(ts.stringToToken(name) <= K.LastFutureReservedWord)
  );
  return name;
}

// Limit module bindings to simple, unique names. In particular a variable,
// function or import named Math cannot stand in for the standard object.
function select(file, name) {
  let fn;
  const seen = new Set();
  function bind(node) {
    const key = binding(node, file);
    requireForm(!seen.has(key));
    seen.add(key);
    return key;
  }
  for (const s of file.statements) {
    if (ts.isTypeAliasDeclaration(s) || ts.isInterfaceDeclaration(s)) {
      continue;
    }
    if (ts.isImportDeclaration(s)) {
      const c = s.importClause;
      if (c?.name) {
        bind(c.name);
      }
      if (c?.namedBindings) {
        if (ts.isNamespaceImport(c.namedBindings)) {
          bind(c.namedBindings.name);
        } else {
          for (const item of c.namedBindings.elements) {
            bind(item.name);
          }
        }
      }
      continue;
    }
    const direct =
      s.modifiers?.length === 1 && s.modifiers[0].kind === K.ExportKeyword;
    if (ts.isFunctionDeclaration(s)) {
      if (bind(s.name) === name) {
        // A function declaration, unlike a const binding, could be rebound
        // elsewhere in the module. Admit it only as a standalone export.
        requireForm(direct && !s.asteriskToken && file.statements.length === 1);
        fn = s;
      }
      continue;
    }
    requireForm(
      ts.isVariableStatement(s) &&
        s.declarationList.getFirstToken(file)?.kind === K.ConstKeyword
    );
    for (const d of s.declarationList.declarations) {
      if (bind(d.name) !== name) {
        continue;
      }
      requireForm(
        direct &&
          !d.type &&
          !d.exclamationToken &&
          d.initializer &&
          ts.isArrowFunction(d.initializer) &&
          !d.initializer.modifiers
      );
      fn = d.initializer;
    }
  }
  requireForm(fn?.body && !fn.typeParameters);
  const params = fn.parameters.map((p) => {
    requireForm(
      !(p.initializer || p.dotDotDotToken || p.questionToken || p.modifiers)
    );
    return [bind(p.name), scalar(p.type)];
  });
  return { params, returns: scalar(fn.type), body: fn.body };
}

function lower(file, name) {
  const { params, returns, body } = select(file, name);
  function literal(x, sign = 1) {
    requireForm(ts.isNumericLiteral(x));
    const raw = x.getText(file);
    requireForm(/^(?:0|[1-9](?:_?\d)*)$/.test(raw));
    const value = sign * Number(raw.replaceAll("_", ""));
    requireForm(Number.isSafeInteger(value) && !Object.is(value, -0));
    return ["number", value];
  }
  function choose(test, a, b) {
    const [t, c] = visit(test);
    requireForm(t === "boolean" && a[0] === b[0]);
    return [a[0], ["if", c, a[1], b[1]]];
  }
  function visit(x) {
    if (ts.isParenthesizedExpression(x)) {
      return visit(x.expression);
    }
    if (ts.isAsExpression(x) || ts.isTypeAssertionExpression(x)) {
      const pair = visit(x.expression);
      requireForm(
        x.type.kind === K.UnknownKeyword || scalar(x.type) === pair[0]
      );
      return pair;
    }
    if (x.kind === K.TrueKeyword || x.kind === K.FalseKeyword) {
      return ["boolean", x.kind === K.TrueKeyword];
    }
    if (ts.isNumericLiteral(x)) {
      return literal(x);
    }
    if (ts.isIdentifier(x)) {
      const i = params.findIndex(([p]) => p === x.text);
      requireForm(i >= 0 && x.getText(file) === x.text);
      return [params[i][1], ["var", i]];
    }
    if (ts.isPrefixUnaryExpression(x)) {
      if (x.operator === K.MinusToken) {
        return literal(x.operand, -1);
      }
      const [t, a] = visit(x.operand);
      requireForm(x.operator === K.ExclamationToken && t === "boolean");
      return ["boolean", ["not", a]];
    }
    if (ts.isConditionalExpression(x)) {
      return choose(x.condition, visit(x.whenTrue), visit(x.whenFalse));
    }
    if (ts.isBinaryExpression(x)) {
      const op = binary.get(ts.tokenToString(x.operatorToken.kind));
      requireForm(op);
      const [a, u] = visit(x.left),
        [b, v] = visit(x.right);
      requireForm(a === b);
      if (op !== "eq" && op !== "ne") {
        requireForm(a === (op === "and" || op === "or" ? "boolean" : "number"));
      }
      return ["boolean", [op, u, v]];
    }
    requireForm(
      ts.isCallExpression(x) &&
        !x.questionDotToken &&
        !x.typeArguments &&
        x.arguments.length === 2
    );
    const f = x.expression;
    requireForm(
      ts.isPropertyAccessExpression(f) &&
        !f.questionDotToken &&
        ts.isIdentifier(f.expression) &&
        f.expression.getText(file) === "Math" &&
        ts.isIdentifier(f.name)
    );
    const op = f.name.getText(file);
    requireForm(op === "min" || op === "max");
    // In addition to pinning the host, permit only inert module setup for
    // extrema. An unrelated initializer must not install its own Math.max.
    requireForm(
      file.statements.every(
        (s) =>
          ts.isFunctionDeclaration(s) ||
          (ts.isVariableStatement(s) &&
            s.declarationList.declarations.every(
              (d) =>
                d.initializer &&
                (ts.isArrowFunction(d.initializer) ||
                  ts.isNumericLiteral(d.initializer))
            ))
      )
    );
    const [a, u] = visit(x.arguments[0]),
      [b, v] = visit(x.arguments[1]);
    requireForm(a === "number" && b === "number");
    return ["number", [op, u, v]];
  }
  // Accept a total decision tree. A final return consumes the suffix,
  // so no statement can hide an unsupported computation after a return.
  function block(node) {
    const statements = ts.isBlock(node) ? node.statements : [node];
    let result;
    for (const s of [...statements].reverse()) {
      if (ts.isReturnStatement(s)) {
        requireForm(!result && s.expression);
        result = visit(s.expression);
      } else {
        requireForm(ts.isIfStatement(s) && !!result !== !!s.elseStatement);
        result = choose(
          s.expression,
          block(s.thenStatement),
          s.elseStatement ? block(s.elseStatement) : result
        );
      }
    }
    requireForm(result);
    return result;
  }
  const [type, expr] = ts.isBlock(body) ? block(body) : visit(body);
  requireForm(type === returns);
  return { params, returns, expr };
}
export function target(text, name) {
  try {
    requireForm(typeof text === "string" && typeof name === "string");
    const file = ts.createSourceFile("target.ts", text, ts.ScriptTarget.Latest);
    requireForm(!file.parseDiagnostics.length);
    return lower(file, name);
  } catch (error) {
    if (error === unsupported) {
      return null;
    }
    throw error;
  }
}
