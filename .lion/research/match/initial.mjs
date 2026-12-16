// A double equals is an ordered observation with no specified operation. Take no hints
// from installed implementations, original offsets or local overrides.
import ts from "typescript";

const isRelation = /^(?:===|!==|[<>]=?|in|instanceof)$/;
const isLink = /^(?:&&|\|\||\?\?|==)$/;
const stop = ts.SyntaxKind;
const blank = (x) =>
  x.kind === stop.NullKeyword || (ts.isIdentifier(x) && x.text === "undefined");
const negative = (x) =>
  ts.isPrefixUnaryExpression(x) && x.operator === stop.ExclamationToken;
function _value(x) {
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

function proposals(sites) {
  const plan = new Map();
  const bar = (n) =>
    ts.isBinaryExpression(n) && n.operatorToken.kind === stop.EqualsEqualsToken;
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
    const guard =
      ts.isIfStatement(outer) ||
      ts.isWhileStatement(outer) ||
      negative(outer) ||
      (ts.isConditionalExpression(outer) && outer.condition === use);
    const pairs = [];
    for (let i = 0; i < links.length; i++) {
      const a = parts[i],
        b = parts[i + 1];
      const match =
        ts.isTypeOfExpression(a) ||
        ts.isStringLiteral(b) ||
        ts.isNumericLiteral(b) ||
        blank(b) ||
        (links.length === 1 &&
          !ts.isCallExpression(a) &&
          !ts.isCallExpression(b) &&
          !negative(a) &&
          !negative(b));
      if (match) {
        const relation =
          blank(b) &&
          ((guard && parts.length > 2) || ts.isReturnStatement(outer))
            ? "!=="
            : "===";
        plan.set(links[i], relation);
        pairs.push({ left: a.getText(), relation, empty: blank(b), i });
        i++;
      }
    }
    const [first, second] = pairs;
    let group;
    if (first && second && first.left === second.left) {
      group = first.relation === "===" ? "||" : "&&";
    } else if (first?.i === 0) {
      group = (first.relation === "===") === first.empty ? "||" : "&&";
    } else if (negative(parts[0])) {
      group = "||";
    } else if (guard || first || negative(parts[1])) {
      group = "&&";
    } else {
      group = "??";
    }
    for (const link of links) {
      if (!plan.has(link)) {
        plan.set(link, group);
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
  const guesses = proposals(neutral);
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
