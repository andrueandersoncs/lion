import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { emitModuleRaw } from "../../../packages/metrics/src/lion-compiler.ts";
import { blind } from "../evolution/blind.mjs";
import { ask } from "./ask.mjs";

const path = "specs/aggregate-kernel.lion.json";
// Re-emit the unmodified module and the same module with only the tie
// comparison reversed. Neither version writes to the checked-out target.
function reverse(spec) {
  const changed = structuredClone(spec);
  const tie = changed.functions.find((f) => f.name === "prefersByKey")
    .body[2][2];
  invariant.deepEqual(tie, ["number/lessThan", "valueOrder", 0]);
  tie[0] = "number/greaterThan";
  const code = emitModuleRaw(changed, path, []);
  invariant.ok(
    code.replace("(valueOrder > 0)", "(valueOrder < 0)") ===
      emitModuleRaw(spec, path, [])
  );
  const { outputText } = ts.transpileModule(code, {
    compilerOptions: {
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
    },
  });
  return import(
    `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
  );
}

// Record attempts separately. ask reports completed calls, so an exception
// on a second input cannot count as a counterexample to a Boolean assertion.
function observe(spec, goal, name, functions) {
  const inputs = [];
  const { result, calls, missing } = ask(spec, goal, {
    ...functions,
    [name]: (...args) => {
      inputs.push(args);
      return functions[name](...args);
    },
  });
  invariant.deepEqual(missing, []);
  invariant.ok(calls.every((n) => n === name));
  return { result, inputs, completed: calls.length };
}
const reached = (o, result, n) =>
  o.result === result && o.inputs.length === n && o.completed === n;

export async function clients(receive = () => {}) {
  const exportsByOp = new Map();
  let spec;
  const boot = await blind((op, fn, s) => {
    if (spec) {
      invariant.deepEqual(s, spec);
    }
    spec = s;
    exportsByOp.set(op, fn);
  });
  invariant.ok(boot.blind && boot.fixed && boot.stale);
  const [{ goal }] = spec.theorems;
  const original = exportsByOp.get("/");
  const wrongAt16 = (cups) => (cups === 16 ? 5 : original(cups));
  const fail = (cups) => {
    if (cups === 20) {
      throw new Error("Missing order");
    }
    return original(cups);
  };
  const run = (cartons, question = goal) =>
    observe(spec, question, "cartons", { cartons });
  const ordinary = run(original);
  const multiplication = run(exportsByOp.get("*"));
  const spacing = run(exportsByOp.get(" / "));
  const refusal = run(fail);
  const missed = run(wrongAt16);
  const extra = ["=", ["cartons", 16], 4];
  const before = run(original, extra);
  const after = run(wrongAt16, extra);
  const source = ask(spec, goal).result;
  for (const o of [ordinary, spacing, missed, refusal]) {
    invariant.deepEqual(o.inputs, [[12], [20]]);
  }
  invariant.deepEqual(multiplication.inputs, [[12]]);
  const current = JSON.parse(readFileSync(path, "utf8"));
  const aggregate = await import(
    "../../../packages/core/src/logic/aggregate-kernel.ts"
  );
  // A literal true executes 63 aggregate classification calls while loading
  // constants. None are invocations made by the goal.
  const empty = ask(current, true, aggregate);
  invariant.equal(empty.result, "true");
  invariant.equal(empty.setup.length, 63);
  invariant.deepEqual(empty.calls, []);
  const changed = await reverse(current);
  const claim = current.theorems.find(
    (t) => t.name === "prefersByKey agrees with its boundary and decision cases"
  );
  invariant.equal(claim.kind, "prove");
  const direct = ask(current, claim.goal).result;
  const select = (fs) => observe(current, claim.goal, "prefersByKey", fs);
  const correct = select(aggregate);
  const reversed = select(changed);
  invariant.deepEqual(reversed.inputs, correct.inputs.slice(0, 4));
  invariant.deepEqual(reversed.inputs.at(-1), [false, 0, -1]);
  receive({ spec, original, wrongAt16, changed });
  return {
    cartons:
      source === "true" &&
      reached(ordinary, "true", 2) &&
      reached(multiplication, "false", 1) &&
      reached(spacing, "true", 2) &&
      refusal.result === "error" &&
      refusal.completed === 1,
    outside:
      reached(missed, "true", 2) &&
      ask(spec, extra).result === "true" &&
      reached(before, "true", 1) &&
      reached(after, "false", 1),
    actual:
      direct === "true" &&
      reached(correct, "true", 5) &&
      reached(reversed, "false", 4),
    replay: {
      source,
      ordinary,
      multiplication,
      spacing,
      refusal,
      missed,
      before,
      after,
    },
    selector: { source: direct, name: claim.name, correct, reversed },
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(await clients()));
}
