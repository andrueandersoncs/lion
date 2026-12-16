// GF.PRESENCE. Extract the operations from both trees independently. Substitute
// instrumented producers and continuations for their operands. These executions
// concern local JavaScript semantics. The package check covers the full bodies.
import invariant from "node:assert/strict";
import { runInThisContext } from "node:vm";
import ts from "typescript";

function context(n) {
  const p = n.parent;
  if (ts.isIfStatement(p)) {
    return "if";
  }
  if (ts.isConditionalExpression(p) && p.condition === n) {
    return "?";
  }
  if (ts.isBinaryExpression(p)) {
    const op = p.operatorToken.getText();
    if (op === "&&" || op === "||") {
      return { op, first: p.left === n };
    }
  }
  return "value";
}

function access(n) {
  const op = n.questionDotToken.getText();
  invariant.equal(op, "?.");
  if (ts.isCallExpression(n)) {
    const callee = n.expression;
    const field = ts.isPropertyAccessExpression(callee)
      ? ".field"
      : ts.isElementAccessExpression(callee)
        ? "[key()]"
        : "";
    return { kind: "call", op, field, optionalBase: !!callee.questionDotToken };
  }
  const p = n.parent;
  const tail =
    ts.isCallExpression(p) && p.expression === n
      ? `${p.questionDotToken?.getText() ?? ""}(arg())`
      : "";
  return {
    kind: ts.isElementAccessExpression(n) ? "element" : "member",
    op,
    tail,
  };
}

function sites(file, text) {
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  invariant.equal(tree.parseDiagnostics.length, 0, file);
  const found = [];
  function walk(n) {
    if (n.questionDotToken) {
      found.push([n.getStart(), n.getText(), access(n)]);
    } else if (ts.isBinaryExpression(n)) {
      const op = n.operatorToken.getText(),
        target = n.right.getText();
      if (
        (op === "===" || op === "!==") &&
        (target === "null" || target === "undefined")
      ) {
        found.push([
          n.getStart(),
          n.getText(),
          { kind: "test", op, target, use: context(n) },
        ]);
      }
    }
    ts.forEachChild(n, walk);
  }
  walk(tree);
  return found;
}

// Only the allowlisted operators above enter the executable templates.
function program(s, fault) {
  const read = fault === "repeat" ? "(read(),read())" : "read()";
  let body;
  if (s.kind === "test") {
    const op = fault === "invert" ? (s.op === "===" ? "!==" : "===") : s.op;
    const target =
      fault === "absence"
        ? s.target === "null"
          ? "undefined"
          : "null"
        : s.target;
    const test =
      fault === "truthiness"
        ? (op === "===" ? "!" : "!!") + read
        : `${read} ${op} ${target}`;
    const use = s.use;
    if (use === "if") {
      body = `if (${test}) return yes(); return no();`;
    } else if (use === "?") {
      body = `return ${test} ? yes() : no();`;
    } else if (use === "value") {
      body = `return ${test};`;
    } else {
      body = `return ${(use.first ? [test, "other()"] : ["other()", test]).join(use.op)};`;
    }
  } else {
    const op = fault === "require" ? (s.kind === "member" ? "." : "") : s.op;
    if (s.kind === "call") {
      const base = read + (s.optionalBase ? "?" : "") + s.field;
      const fn = fault === "detach" ? `(0,${base})` : base;
      body = `return ${fn}${op}(arg());`;
    } else {
      body = `return ${read}${op}${s.kind === "member" ? "field" : "[key()]"}${s.tail};`;
    }
  }
  return runInThisContext(`({read,yes,no,other,key,arg})=>{${body}}`);
}

const missing = (x) => x === undefined || x === null;
// Independent demand model. In particular, a present non-callable consumes
// the argument before throwing. Only null and undefined skip that evaluation.
function model(s, { read, other, yes, no, key, arg }) {
  if (s.kind === "test") {
    const test = () =>
      Object.is(read(), s.target === "null" ? null : undefined) ===
      (s.op === "===");
    if (s.use === "value") {
      return test();
    }
    if (typeof s.use === "string") {
      return test() ? yes() : no();
    }
    const left = s.use.first ? test() : other();
    if (Boolean(left) === (s.use.op === "||")) {
      return left;
    }
    return s.use.first ? other() : test();
  }
  const base = read();
  if (s.kind === "call") {
    if (s.optionalBase && missing(base)) {
      return undefined;
    }
    const fn = s.field ? base[s.field === ".field" ? "field" : key()] : base;
    if (missing(fn)) {
      return undefined;
    }
    return Reflect.apply(fn, s.field ? base : undefined, [arg()]);
  }
  if (missing(base)) {
    return undefined;
  }
  const value = base[s.kind === "element" ? key() : "field"];
  if (!s.tail) {
    return value;
  }
  if (s.tail.startsWith("?.") && missing(value)) {
    return undefined;
  }
  return Reflect.apply(value, base, [arg()]);
}

const record = Symbol("record"),
  callable = Symbol("callable");
const a = Object.freeze({}),
  b = Object.freeze(Object.create(null));
const replies = [
  false,
  0,
  undefined,
  null,
  -0,
  Number.NaN,
  "",
  true,
  1,
  a,
  b,
  record,
  callable,
];

// Each repeated trial uses the very same objects, callback and exception.
function fixture(s, value, slot, prior, absentBase = false) {
  let events, fail;
  const failure = new Error("callback");
  function event(name, result) {
    events.push(name);
    if (fail === name) {
      throw failure;
    }
    return result;
  }
  function method(argument) {
    const who =
      this === owner
        ? "owner"
        : this === receiver
          ? "receiver"
          : this === undefined
            ? "bare"
            : "wrong";
    return event(who, argument === a ? b : a);
  }
  const receiver = {
    get field() {
      return event("get", slot === callable ? method : slot);
    },
  };
  const reply =
    value === record ? receiver : value === callable ? method : value;
  const owner = {
    get field() {
      return event("get", reply);
    },
  };
  const callbacks = {
    read: () => event("read", absentBase ? null : s.field ? owner : reply),
    yes: () => event("yes", a),
    no: () => event("no", b),
    other: () => event("other", prior),
    arg: () => event("arg", a),
    key: () => event("key", "field"),
  };
  return (action, stop) => {
    events = [];
    fail = stop;
    try {
      return {
        events,
        result: event("after", action(callbacks)),
        threw: false,
      };
    } catch (error) {
      if (error !== failure && !(error instanceof TypeError)) {
        throw error;
      }
      return {
        events,
        result: error === failure ? failure : TypeError,
        threw: true,
      };
    }
  };
}
function same(x, y) {
  return (
    x.threw === y.threw &&
    Object.is(x.result, y.result) &&
    x.events.join("/") === y.events.join("/")
  );
}

// Exhaust one finite matrix per distinct local shape. Interrupt at every
// observed event to check error identity and the exact stopping prefix.
function exercise(s, t, counts) {
  const reference = program(s),
    rebuilt = program(t);
  const faults =
    s.kind === "test" ? ["invert", "absence", "truthiness"] : ["require"];
  faults.push("repeat");
  if (s.field) {
    faults.push("detach");
  }
  const mutants = new Map(faults.map((k) => [k, program(t, k)]));
  function compare(run) {
    const expected = (q) => model(s, q);
    const baseline = run(expected);
    for (const stop of [undefined, ...baseline.events]) {
      const wanted = stop === undefined ? baseline : run(expected, stop);
      invariant(same(wanted, run(reference, stop)), "reference demand");
      invariant(same(wanted, run(rebuilt, stop)), "rebuilt demand");
      counts.executions += 2;
    }
    for (const [name, mutant] of mutants) {
      if (!same(baseline, run(mutant))) {
        mutants.delete(name);
        counts.mutations++;
      }
    }
  }
  for (const value of replies) {
    for (const prior of [false, a]) {
      compare(fixture(s, value, callable, prior));
    }
  }
  if (s.optionalBase) {
    compare(fixture(s, callable, b, true, true));
  }
  if (s.kind === "member" || s.kind === "element") {
    for (const slot of replies) {
      compare(fixture(s, record, slot, true));
    }
  }
  invariant.deepEqual([...mutants.keys()], [], JSON.stringify(s));
}

export function probe({ original, output }) {
  const files = Object.keys(original).sort();
  invariant.deepEqual(Object.keys(output).sort(), files);
  invariant.equal(files.length, 172);
  const counts = {
    files: files.length,
    optional: 0,
    comparisons: 0,
    shapes: 0,
    executions: 0,
    mutations: 0,
  };
  const seen = new Set();
  for (const file of files) {
    const before = sites(file, original[file]),
      after = sites(file, output[file]);
    invariant.equal(after.length, before.length, file);
    for (const [i, [start, text, s]] of before.entries()) {
      const [pos, code, t] = after[i];
      if (s.kind === "test") {
        counts.comparisons++;
      } else {
        counts.optional++;
      }
      const id = JSON.stringify([s, t]);
      if (!seen.has(id)) {
        exercise(s, t, counts);
        seen.add(id);
      }
      invariant.equal(pos, start, file);
      invariant.equal(code, text, file);
      invariant.deepEqual(t, s, file);
    }
  }
  invariant.deepEqual([counts.optional, counts.comparisons], [586, 2569]);
  counts.shapes = seen.size;
  return counts;
}
