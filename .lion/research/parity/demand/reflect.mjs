// GF.LINK. Pin one potentially effectful classification and translate pure TS guards.
// The surrounding control is pinned independently and must be reviewed if it changes.
import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { implementation } from "./generate.mjs";

const dir = ".lion/proofs/parity";
const slots = [
  "decides",
  "variadic",
  "reject",
  "flip",
  "symbolic",
  "stop",
  "drop",
  "next",
];
const ops = new Map([
  ["and", "conj"],
  ["or", "disj"],
  ["implies", "implies"],
  ["not", "neg"],
  ["was", "was"],
]);
const bools = new Map([
  ["open", "pending"],
  ["flip", "flip"],
  ["decides", "decides"],
  ["symbolic", "symbolic"],
  ["variadic", "variadic"],
  ["true", "true"],
  ["false", "false"],
]);
const kind = ts.SyntaxKind;
function unparen(n) {
  return ts.isParenthesizedExpression(n) ? unparen(n.expression) : n;
}
function strict(a, b) {
  if (a.getText() === "op" && ts.isStringLiteral(b) && ops.has(b.text)) {
    return `(decide (op = .${ops.get(b.text)}))`;
  }
  if (a.getText() === "at" && b.getText() === "0") {
    return "first";
  }
  if (a.getText() === "typeof value" && b.getText() === '"boolean"') {
    return "(isBool t)";
  }
  if (a.getText() === "value") {
    return `(equalsBool t ${predicate(b)})`;
  }
  if (ts.isConditionalExpression(a)) {
    return `(if ${predicate(a.condition)} then ${strict(unparen(a.whenTrue), b)} else ${strict(unparen(a.whenFalse), b)})`;
  }
  return `(${predicate(a)} == ${predicate(b)})`;
}
function predicate(expr) {
  const n = unparen(expr);
  const source = n.getText();
  if (bools.has(source)) {
    return bools.get(source);
  }
  // Symbolic goals are objects. Invalid values are rejected before this test.
  if (source === "!value") {
    return "(t == .no)";
  }
  if (ts.isPrefixUnaryExpression(n) && n.operator === kind.ExclamationToken) {
    return `(!${predicate(n.operand)})`;
  }
  if (ts.isBinaryExpression(n)) {
    const tok = n.operatorToken.getText();
    if (tok === "&&" || tok === "||") {
      return `(${predicate(n.left)} ${tok} ${predicate(n.right)})`;
    }
    if (tok === "===" || tok === "!==") {
      const result = strict(unparen(n.left), unparen(n.right));
      return tok === "!==" ? `(!${result})` : result;
    }
  }
  throw new Error(`Unmodeled guard ${source}`);
}

function extract(source) {
  const file = ts.createSourceFile(
    "goal.ts",
    source,
    ts.ScriptTarget.Latest,
    true
  );
  invariant.equal(file.parseDiagnostics.length, 0);
  const found = [];
  const field = (name, n) => found.push({ name, n });
  function visit(n) {
    if (ts.isVariableDeclaration(n)) {
      const id = n.name.getText();
      if (["decides", "variadic", "flip", "symbolic"].includes(id)) {
        field(id, n.initializer);
      }
      if (id === "tail") {
        field("drop", n.initializer.condition);
      }
    }
    if (
      ts.isIfStatement(n) &&
      n.thenStatement.getText().includes("return notGoal(")
    ) {
      field("reject", n.expression);
    }
    if (
      ts.isIfStatement(n) &&
      n.thenStatement.getText().includes("return decides;")
    ) {
      field("stop", n.expression);
    }
    if (
      ts.isCallExpression(n) &&
      n.expression.getText() === "scan" &&
      n.arguments.length === 4
    ) {
      field("next", n.arguments[2]);
    }
    ts.forEachChild(n, visit);
  }
  visit(file);
  invariant.deepEqual(
    found.map((f) => f.name),
    slots,
    "expected eight control sites"
  );
  let frame = source;
  for (const { name, n } of found.toReversed()) {
    frame = `${frame.slice(0, n.getStart())}{${name}}${frame.slice(n.end)}`;
  }
  const sha = createHash("sha256").update(frame).digest("hex");
  invariant.equal(
    sha,
    "6ab6fafe8fcfe03c0680b901a26d965ad27b8e55863a0ac7abcfc74592c37c68",
    "unreviewed control outside a guard"
  );
  return found;
}

function translate({ name, n }, scope) {
  if (name === "reject") {
    // instanceof may invoke a proxy trap. A Boolean truth table cannot prove
    // that this call runs exactly once, before any coercion of an invalid value.
    invariant.equal(
      unparen(n).getText(),
      "!isGoal(value)",
      "expected one !isGoal(value)"
    );
    for (const id of ["at", "open", "value"]) {
      scope.add(id);
    }
    return "(!(isGoal t))";
  }
  function checkRead(node) {
    if (ts.isIdentifier(node)) {
      invariant.ok(scope.has(node.text), `unavailable ${node.text} in ${name}`);
    }
    ts.forEachChild(node, checkRead);
  }
  checkRead(n);
  const result = predicate(n);
  // The frame pins each declaration in order. Its own initializer must not
  // refer to the new binding, even if a short-circuit hides the read.
  if (bools.has(name)) {
    scope.add(name);
  }
  return result;
}

export function reflect(source) {
  const scope = new Set(["op"]);
  const b = {};
  for (const site of extract(source)) {
    b[site.name] = translate(site, scope);
  }
  return `def emitted : Control := fun op first pending t =>
  let decides := ${b.decides}
  let variadic := ${b.variadic}
  (decides, if ${b.reject} then .reject else
    let flip := ${b.flip}
    let symbolic := ${b.symbolic}
    if ${b.stop} then .stop else .step ${b.drop} ${b.next})`;
}
function validate(env, source, mutant = false) {
  const template = readFileSync(join(dir, "Reflect.lean.in"), "utf8");
  const input = template.replace("-- {{emitted}}", reflect(source));
  const run = spawnSync("lean", ["--stdin"], { env, input, encoding: "utf8" });
  if (mutant) {
    invariant.equal(run.status, 1, run.stdout);
    invariant.match(run.stdout, /rfl.*failed|tactic 'rfl' failed/i);
    return;
  }
  invariant.equal(run.status, 0, run.stdout);
  invariant.doesNotMatch(run.stdout, /sorryAx|warning:|error:/);
  invariant.match(run.stdout, /'Lion.Demand.Reflected.preserves'/);
  return run.stdout.trim().split("\n");
}

// Probe every control site. A neutral Boolean term can still read an unbound
// identifier or run a second classifier. Require the specific boundary failure.
function checkReads() {
  const callback = ["at === 0", "open", "!value", "flip", "symbolic"];
  const late = {
    decides: ["decides", "variadic", ...callback],
    variadic: ["variadic", ...callback],
    flip: ["flip", "symbolic"],
    symbolic: ["symbolic"],
  };
  let refused = 0;
  for (const { name, n } of extract(implementation)) {
    const mustReject = (expr, reason) => {
      const source =
        implementation.slice(0, n.getStart()) +
        expr +
        implementation.slice(n.end);
      invariant.notEqual(source, implementation);
      invariant.throws(() => reflect(source), reason);
      refused++;
    };
    const original = n.getText();
    if (name === "reject") {
      for (const expr of [
        "false",
        `${original} || ${original}`,
        `${original} && ${original}`,
        `(!value && false) || ${original}`,
        `(symbolic && false) || ${original}`,
      ]) {
        mustReject(expr, /expected one !isGoal\(value\)/);
      }
      continue;
    }
    for (const read of ["isGoal(value)", ...(late[name] ?? [])]) {
      mustReject(`(${read} && false) || (${original})`, /unavailable /);
    }
  }
  invariant.equal(refused, 28);
  return refused;
}

export function check() {
  const unsafeReadsRejected = checkReads();
  const tmp = mkdtempSync(join(tmpdir(), "lion-guards-"));
  try {
    const env = { ...process.env, LEAN_PATH: tmp };
    const proof = execFileSync(
      "lean",
      ["-R", dir, "-o", join(tmp, "Demand.olean"), join(dir, "Demand.lean")],
      { env, encoding: "utf8" }
    );
    invariant.doesNotMatch(proof, /sorryAx|warning:|error:/);
    const axioms = validate(env, implementation);
    validate(
      env,
      implementation.replace("!(open || symbolic)", "!symbolic"),
      true
    );
    validate(
      env,
      implementation.replace(
        "variadic && value === !decides",
        "variadic && value === decides"
      ),
      true
    );
    const control = implementation.replace("at + 1, next", "at + 1, now");
    invariant.throws(() => reflect(control), /unreviewed control/);
    invariant.throws(
      () => reflect(implementation.replace("const flip", "const altered")),
      /eight control sites/
    );
    invariant.deepEqual(
      validate(
        env,
        implementation.replace("!(open || symbolic)", "!(symbolic || open)")
      ),
      axioms
    );
    return {
      checked: slots.length,
      unsafeReadsRejected,
      proof: proof.trim().split("\n"),
      axioms,
      wrongGuardRejected: true,
      wrongDepthRejected: true,
      equivalentAccepted: true,
      missingRejected: true,
    };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(check()));
}
