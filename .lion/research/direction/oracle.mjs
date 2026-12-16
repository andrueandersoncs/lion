import invariant from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { evalLionSync } from "@lionlang/core";
import { Effect } from "effect";
import ts from "typescript";

// Only append exports, before any source module loads. Keep the installed
// bundle as an independent check for the public calls used below.
async function mount() {
  let hits = 0;
  Bun.plugin({
    name: "observe-goal-compiler",
    setup(build) {
      build.onLoad(
        { filter: /\/core\/src\/logic\/compile\.ts$/ },
        ({ path }) => {
          hits++;
          return {
            loader: "ts",
            contents:
              readFileSync(path, "utf8") +
              "\nexport { bindingPairs, binders, formReady, isBinder, isReady };\n",
          };
        }
      );
    },
  });
  const core = await import("../../../packages/core/src/index.ts");
  const terms = await import("../../../packages/core/src/logic/terms.ts");
  const compile = await import("../../../packages/core/src/logic/compile.ts");
  const { inventory } = await import("../requests/inventory.mjs");
  invariant.equal(hits, 1);
  return { core, terms, compile, inventory: inventory() };
}

function labels() {
  const path = new URL(
    "../../../packages/core/src/logic/terms.ts",
    import.meta.url
  );
  const tree = ts.createSourceFile(
    path.pathname,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true
  );
  invariant.equal(tree.parseDiagnostics.length, 0);
  const aliases = tree.statements.filter(
    (x) => ts.isTypeAliasDeclaration(x) && x.name.text === "FormName"
  );
  invariant.equal(aliases.length, 1);
  return aliases[0].type.types
    .map((x) => {
      invariant(ts.isLiteralTypeNode(x) && ts.isStringLiteral(x.literal));
      return x.literal.text;
    })
    .sort();
}

// Probe labels, not user programs. Some registry spellings are not legal
// LogicForm constructors. The independently declared FormName set is exact
// for that TypeScript union, including names outside the surface registry.
function survey({ inventory, compile, terms }, x, y) {
  const { installed, symbolic, counts, errors } = inventory;
  invariant.deepEqual(errors, []);
  const declared = labels();
  const names = [
    ...new Set([
      ...Object.values(installed).flat(),
      ...Object.values(symbolic).flat(),
      ...declared,
    ]),
  ].sort();
  const forms = [],
    pairs = {};
  for (const name of names) {
    const goal = new terms.LogicForm(name, [x, y]);
    const list = compile.bindingPairs(goal);
    invariant.equal(compile.isBinder(goal), list.length > 0, name);
    if (!list.length) {
      continue;
    }
    forms.push(name);
    pairs[name] = list.map(([target, source, asSchema]) => {
      const to = goal.parts.indexOf(target),
        from = goal.parts.indexOf(source);
      invariant(
        to >= 0 && from >= 0 && to !== from && typeof asSchema === "boolean"
      );
      return [to, from, asSchema];
    });
  }
  const registry = Object.fromEntries(
    forms.map((name) => [
      name,
      {
        declared: declared.includes(name),
        special: installed.forms.includes(name),
        callable: installed.functions.includes(name),
        symbolic: Object.keys(symbolic).filter((k) =>
          symbolic[k].includes(name)
        ),
      },
    ])
  );
  return {
    forms,
    pairs,
    routes: { checked: names.length, counts, declared, registry, errors },
  };
}

const flags = (mask) => [Boolean(mask & 1), Boolean(mask & 2)];
function traceRow({ terms, compile }, form, parts, known, free, allow) {
  const trace = [];
  const read =
    (name, values) =>
    (x, asSchema = false) => {
      const i = parts.indexOf(x);
      invariant(i >= 0, "read outside binary operands");
      trace.push(name + i + (asSchema ? ":pattern" : ""));
      return values[i];
    };
  const ready = compile.formReady(
    new terms.LogicForm(form, parts),
    read("known", known),
    read("free", free)
  );
  return { form, known, free, allow, ready, trace };
}

// The callbacks are independent Boolean inputs, including combinations that
// the real environment cannot produce. Actual calls to isReady are separate.
function observations(ctx, forms, x, y) {
  const { core, terms, compile } = ctx;
  const rows = [];
  const integer = core.safeStdlib["value/integer?"];
  invariant.equal(typeof integer, "function");
  for (const form of forms) {
    const schema = form === "schema/fits?";
    for (const allow of schema ? [true, false] : [true]) {
      const second = schema ? (allow ? 1 : integer) : y;
      for (let i = 0; i < 16; i++) {
        rows.push(
          traceRow(ctx, form, [x, second], flags(i), flags(i >> 2), allow)
        );
      }
    }
  }
  const closed = new terms.LogicForm("not", [true]);
  const record = new terms.DeferredCall(terms.recordMaker(["key"]), "record", [
    x,
  ]);
  const examples = {
    literal: [x, 1],
    integer: [x, integer],
    open: [x, y],
    closed: [x, closed],
    pattern: [record, closed],
  };
  const schemas = {};
  for (const [name, parts] of Object.entries(examples)) {
    const form = "schema/fits?";
    const goal = new terms.LogicForm(form, parts);
    const { ready, trace } = traceRow(
      ctx,
      form,
      parts,
      [false, true],
      [true, false],
      undefined
    );
    const scope = compile.scopeOf([goal]);
    schemas[name] = {
      ready,
      trace,
      actual: compile.isReady(goal, new Set(["y"]), scope),
    };
  }
  return { rows, schemas };
}

function scopeCases({ core, compile, terms }, x, y) {
  const form = (op, ...args) => new terms.LogicForm(op, args);
  const member = form("in", x, y);
  const database = core.createDatabase();
  core.evalLionSync(["relation", "r", ["item"]], { database });
  const cases = {
    equality: form("=", x, y),
    member,
    schema: form("schema/fits?", x, y),
    was: form("was", member),
    nestedWas: form("was", form("was", member)),
    hideSource: form("exists", ["y"], member),
    hideTarget: form("exists", ["x"], form("was", member)),
    negative: form("not", member),
    shadow: form("and", form("exists", ["x"], member), form("=", x, 1)),
    repeated: form("in", x, x),
    relation: new terms.Atom(database.relations.get("r"), [x]),
  };
  const observations = {};
  for (const [name, goal] of Object.entries(cases)) {
    const scope = [...compile.scopeOf([goal])];
    function bind(start, data) {
      const bound = new Set(start);
      compile.bindVariables(goal, bound, data);
      return [...bound];
    }
    observations[name] = {
      binder: compile.isBinder(goal),
      binders: compile.binders(goal),
      scope,
      targets: bind([], false),
      fromEmpty: bind([], true),
      fromSource: bind(["y"], true),
      ready: [[], ["x"], ["y"], ["x", "y"]].map((bound) =>
        compile.isReady(goal, new Set(bound), compile.scopeOf([goal], bound))
      ),
    };
  }
  const { scope, targets } = observations.member;
  const sourceOnly = scope.filter((name) => !targets.includes(name));
  return { overstates: sourceOnly.length > 0, sourceOnly, cases: observations };
}

function publicCases({ core, compile, terms }, forms, x, y) {
  function call(program) {
    const run = (fn) => {
      try {
        return { value: fn(program) };
      } catch (error) {
        return { error: error._tag, message: error.message };
      }
    };
    const original = run(evalLionSync);
    invariant.deepEqual(run(core.evalLionSync), original);
    return original;
  }
  const examples = {};
  for (const form of forms) {
    const goal = [form, "?x", ["find", "?y", ["in", "?y", ["quote", [1, 2]]]]];
    const answer = call(["query", goal]);
    const explain = call(["query", goal, { explain: true }]);
    const plan = explain.value;
    invariant(Array.isArray(answer.value) && answer.value.length > 0);
    invariant.equal(plan.branches.length, 1);
    const [step] = plan.branches[0].steps;
    invariant.equal(step.operator, "binding");
    // Check the literal in its actual compiled body as well as the
    // outer projection. Inner y occurs twice but never leaves the find.
    const inner = new terms.LogicForm("in", [y, [1, 2]]);
    const find = new terms.LogicForm("find", [y, inner]);
    const compiled = Effect.runSync(
      compile.compileQuery(new terms.LogicForm(form, [x, find]))
    );
    invariant.deepEqual(compiled.outputs, plan.outputs);
    invariant.equal(compiled.bodies.length, 1);
    invariant.equal(compiled.bodies[0].length, 1);
    const literal = compiled.bodies[0][0];
    const targets = new Set();
    compile.bindVariables(literal, targets);
    invariant.deepEqual(terms.termVariables(literal), step.outputVars);
    const keys = [...new Set(answer.value.flatMap(Object.keys))];
    const extra = step.outputVars.filter(
      (name) =>
        !(
          keys.includes(name) ||
          plan.outputs.includes(name) ||
          targets.has(name)
        )
    );
    examples[form] = {
      goal,
      rows: answer.value,
      outputs: plan.outputs,
      outputVars: step.outputVars,
      targets: [...targets],
      extra,
    };
  }
  const member = ["in", "?x", "?ys"];
  const given = ["=", "?ys", ["quote", [1, 2]]];
  const schema = ["schema/fits?", "?x", "value/integer?"];
  return {
    overstates: Object.values(examples).some((v) => v.extra.length > 0),
    examples,
    refused: call(["query", member]),
    supplied: call(["query", ["and", member, given]]),
    unbounded: call(["query", schema]),
    bounded: call([
      "query",
      [
        "and",
        schema,
        ["number/greaterThanOrEqualTo", "?x", 0],
        ["number/lessThanOrEqualTo", "?x", 2],
      ],
    ]),
  };
}

async function inspect() {
  const ctx = await mount();
  const x = new ctx.terms.LogicVariable("x"),
    y = new ctx.terms.LogicVariable("y");
  const inventory = survey(ctx, x, y);
  const data = observations(ctx, inventory.forms, x, y);
  return {
    ...inventory,
    ...data,
    scope: scopeCases(ctx, x, y),
    explanation: publicCases(ctx, inventory.forms, x, y),
  };
}

export async function oracle() {
  const { stdout } = await promisify(execFile)("bun", [
    fileURLToPath(import.meta.url),
    "--child",
  ]);
  return JSON.parse(stdout);
}
if (import.meta.main) {
  console.log(
    JSON.stringify(
      process.argv[2] === "--child" ? await inspect() : await oracle()
    )
  );
}
