import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compiler } from "../branch/language.mjs";
import { expand } from "../commit/compile.mjs";
import { project } from "./project.mjs";
import roles from "./roles.json" with { type: "json" };

// Erase only the original suspension and answer policy. Leave the exact
// consumer, syntax, ordered operands and builders with the respective sites.
const rules = {
  "special-forms/begin": [
    [
      "resolveLogic(\n          made,\n          () => suspend(form, environment, self, scope),",
      "$scope.begin(\n          made,\n          form,",
    ],
  ],
  "special-forms/cond": [
    [
      "resolveLogic(\n        holds,\n        () => suspend(expression, environment, self, scope),\n        (q) =>\n          Effect.flatMap(answer(q), ",
      "$scope.cond(\n        holds,\n        expression,\n        ",
    ],
    [
      "toEffect(decide(Boolean(answered), at, environment, 0))\n          )",
      "toEffect(decide(Boolean(answered), at, environment, 0))",
    ],
  ],
  "special-forms/match": [
    [
      "resolveLogic(\n          made,\n          () => suspend(expression, environment, self, scope),\n          (q) => Effect.flatMap(answer(q), (a) => against(a, environment))",
      "$scope.match(\n          made,\n          expression,\n          (a) => against(a, environment)",
    ],
    [
      "suspend(expression, environment, self, scope)",
      "$scope.match(expression)",
    ],
  ],
  "base-forms/record": [
    [
      "Effect.map(\n              suspendArguments(values),",
      "$scope.record(\n              values,",
    ],
  ],
  "special-forms/function": [
    [
      "Effect.map(suspendArguments([fn, ...args]),",
      "$scope.call([fn, ...args],",
    ],
    [
      "yield* suspendArguments([fn, ...args])",
      "yield* $scope.call([fn, ...args])",
    ],
  ],
};

export function migrate(base) {
  const programs = { ...base.programs },
    before = {},
    after = {};
  const emit = compiler(JSON.parse(base.all["library.json"]));
  const exits = JSON.parse(base.all["exits.json"]);
  const baseline = {},
    flipped = {},
    faults = {};
  for (const [path, pairs] of Object.entries(rules)) {
    const key = `src/evaluation/${path}.ts`,
      file = `packages/core/${key}`;
    const original = programs[file];
    let text = original;
    invariant.ok(!(text.includes("$scope") || text.includes("$seek")));
    for (const [from, to] of pairs) {
      invariant.equal(text.split(from).length, 2, from);
      text = text.replace(from, () => to);
    }
    const [label] = text.match(/\$scope\.(\w+)/).slice(1);
    const back = project(text, roles);
    invariant.equal(back, original);
    const compile = (body) => emit(expand(body, exits));
    baseline[key] = compile(back);
    invariant.equal(baseline[key], readFileSync(file, "utf8"));
    const other = roles[label] === "choose" ? "sequence" : "choose";
    const swap = () => project(text, { ...roles, [label]: other });
    if (other === "sequence") {
      flipped[key] = compile(swap());
      invariant.notEqual(flipped[key], baseline[key]);
      faults[label] = "changed";
    } else {
      invariant.throws(swap, SyntaxError);
      faults[label] = "refused";
    }
    before[file] = original;
    programs[file] = text;
    after[file] = text;
  }
  invariant.deepEqual(Object.keys(faults).sort(), Object.keys(roles).sort());
  return {
    programs,
    before,
    after,
    faults,
    variants: { baseline, flipped: { ...baseline, ...flipped } },
  };
}
