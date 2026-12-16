// A double equals is an ordered observation with no specified operation. Take no hints
// from installed implementations, original offsets or external hints.
import ts from "typescript";

const isRelation = /^(?:===|!==|[<>]=?|in|instanceof)$/;
const isLink = /^(?:&&|\|\||\?\?|==)$/;
const stop = ts.SyntaxKind;
const blank = (x) =>
  x.kind === stop.NullKeyword || (ts.isIdentifier(x) && x.text === "undefined");
const negative = (x) =>
  ts.isPrefixUnaryExpression(x) && x.operator === stop.ExclamationToken;
function value(x) {
  return (
    ts.isLiteralExpression(x) ||
    blank(x) ||
    x.kind === stop.TrueKeyword ||
    x.kind === stop.FalseKeyword
  );
}
function inspect(source) {
  const file = ts.createSourceFile(
    "input.ts",
    source,
    ts.ScriptTarget.Latest,
    true
  );
  if (file.parseDiagnostics.length) {
    throw new Error("Unparsable question");
  }
  const sites = [];
  function visit(n) {
    if (ts.isBinaryExpression(n)) {
      visit(n.left);
      const token = n.operatorToken;
      const actual = token.getText();
      if (isRelation.test(actual) || isLink.test(actual)) {
        sites.push({ token, actual });
      }
      visit(n.right);
    } else {
      ts.forEachChild(n, visit);
    }
  }
  visit(file);
  return sites;
}
function rewrite(source, sites, op) {
  let result = "",
    at = 0;
  for (const [i, { token }] of sites.entries()) {
    result += source.slice(at, token.getStart()) + op(i);
    at = token.end;
  }
  return result + source.slice(at);
}

// Infer whether two consecutive terms form a test, then use the
// resulting tests to choose how long to continue. Retained tests can
// inform a group. No omitted annotation may depend on its prior spelling.
function proposals(sites, original) {
  const plan = new Map();
  const bar = (n) =>
    ts.isBinaryExpression(n) && n.operatorToken.kind === stop.EqualsEqualsToken;
  const actual = new Map(
    sites.map(({ token }, i) => [token, original[i].actual])
  );
  for (const { token } of sites) {
    const root = token.parent;
    if (bar(root.parent)) {
      continue;
    }
    const parts = [],
      links = [];
    function split(n) {
      if (bar(n)) {
        split(n.left);
        links.push(n.operatorToken);
        split(n.right);
      } else {
        parts.push(n);
      }
    }
    split(root);
    let use = root;
    while (ts.isParenthesizedExpression(use.parent)) {
      use = use.parent;
    }
    const outer = use.parent;
    const ifTest = ts.isIfStatement(outer),
      condition = ts.isConditionalExpression(outer) && outer.condition === use;
    const guard =
      ifTest || ts.isWhileStatement(outer) || negative(outer) || condition;
    const loop = ts.isForStatement(outer) && outer.condition === use;
    const likelyPredicate = guard || ts.isArrowFunction(outer);
    const result = ts.isReturnStatement(outer);
    const tests = new Map();
    for (let i = 0; i < links.length; i++) {
      const a = parts[i],
        b = parts[i + 1];
      const match =
        loop ||
        ts.isTypeOfExpression(a) ||
        blank(b) ||
        ((likelyPredicate || links.length > 1) && (value(b) || value(a))) ||
        (links.length === 1 &&
          likelyPredicate &&
          !ts.isCallExpression(a) &&
          !ts.isCallExpression(b) &&
          !negative(a) &&
          !negative(b));
      let relation;
      if (match && !tests.has(i - 1)) {
        relation = "===";
        if (loop) {
          relation = "<";
        } else if (
          blank(b) &&
          !condition &&
          (result ||
            ts.isArrowFunction(outer) ||
            (links.length > 1 && !blank(parts.at(-1))))
        ) {
          relation = "!==";
        } else if (ts.isStringLiteral(a) && !value(b)) {
          relation = "in";
        } else if (
          ts.isNumericLiteral(b) &&
          b.text === "0" &&
          ts.isWhileStatement(outer)
        ) {
          relation = ">";
        }
        plan.set(links[i], relation);
      }
      const name = actual.get(links[i]);
      const op = name === "==" ? relation : name;
      if (isRelation.test(op)) {
        tests.set(i, {
          left: a.getText(),
          op,
          empty: blank(b) || b.kind === stop.FalseKeyword,
        });
      }
    }
    let previous;
    for (let i = 0; i < links.length; i++) {
      const link = links[i];
      if (plan.has(link)) {
        if (isLink.test(actual.get(link)) && actual.get(link) !== "==") {
          previous = actual.get(link);
        }
        continue;
      }
      const a = parts[i],
        b = parts[i + 1];
      const left = tests.get(i - 1),
        right = tests.get(i + 1);
      let group;
      if (previous) {
        group = previous;
      } else if (
        left &&
        right &&
        left.left === right.left &&
        left.op === right.op
      ) {
        group = left.op === "===" ? "||" : "&&";
      } else if (left) {
        group = (
          left.op === "!=="
            ? !left.empty
            : left.op === "==="
              ? left.empty
              : left.op.startsWith("<")
        )
          ? "||"
          : "&&";
      } else if (negative(a)) {
        group = "||";
      } else if (
        guard ||
        right ||
        negative(b) ||
        (ts.isArrowFunction(outer) &&
          ts.isCallExpression(a) &&
          ts.isCallExpression(b))
      ) {
        group = "&&";
      } else {
        group = "??";
      }
      plan.set(link, group);
      const op = actual.get(link);
      if (!isRelation.test(op)) {
        previous = op === "==" ? group : op;
      }
    }
  }
  return sites.map(({ token }) => {
    if (!plan.has(token)) {
      throw new Error("No plan");
    }
    return plan.get(token);
  });
}
function analyze(source) {
  const sites = inspect(source);
  const skeleton = rewrite(source, sites, () => "==");
  const neutral = inspect(skeleton);
  if (
    sites.length !== neutral.length ||
    neutral.some((s) => s.actual !== "==")
  ) {
    throw new Error("Unstable question");
  }
  const guesses = proposals(neutral, sites);
  return { sites, guesses };
}
export function read(source) {
  const { sites, guesses } = analyze(source);
  if (sites.some((s) => s.actual === "==")) {
    throw new Error("Reserved operator");
  }
  return rewrite(source, sites, (i) =>
    sites[i].actual === guesses[i] ? "==" : sites[i].actual
  );
}
export function compile(source, record = () => {}) {
  const { sites, guesses } = analyze(source);
  const operators = sites.map(({ actual }, i) =>
    actual === "==" ? guesses[i] : actual
  );
  const code = rewrite(source, sites, (i) => operators[i]);
  const parsed = inspect(code);
  if (
    operators.length !== parsed.length ||
    parsed.some(({ actual }, i) => actual !== operators[i])
  ) {
    throw new Error("Unstable operation");
  }
  for (const [i, { token, actual }] of parsed.entries()) {
    record(token, actual, guesses[i]);
  }
  return code;
}
