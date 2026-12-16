import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compiler } from "../branch/language.mjs";
import { expand } from "../commit/compile.mjs";
import { project } from "./project.mjs";
import request from "./request.json" with { type: "json" };

const rewrites = {
  "logic/model.ts": [
    [
      "holds(model, goal.parts[0] as Goal, vars, !optimistic),\n      (held) => !held",
      "holds(model, goal.parts[0] as Goal, vars, $seek.bound(optimistic)),\n      (held) => $seek.truth(held)",
    ],
  ],
  "logic/fast-operators.ts": [
    [
      "compiled.count(pos, vals) === 0",
      "$seek.count(compiled.count(pos, vals))",
    ],
  ],
  "logic/explain.ts": [
    [
      "return yield* missing(telling, goal.parts[0], vars);",
      "return yield* $seek.reason(telling, goal.parts[0], vars);",
    ],
    [
      "return (yield* holds(telling.model, inner as never, vars))\n        ? yield* held(telling, inner, vars)\n        : { undecided: asAsked(inner, vars) };",
      "return $seek.deny(telling, goal, inner, vars);",
    ],
  ],
  "modules/planning/world.ts": [
    [
      "!ask(s, goal[1] as unknown[])",
      "$seek.truth(ask(s, goal[1] as unknown[]))",
    ],
  ],
  "modules/planning/lineage.ts": [
    [
      "inspect(parts[0], true)",
      "inspect(parts[0], $seek.dependency(negative))",
    ],
    [
      "d.not(\n        plans.reduce((answer, plan) => d.or(answer, truth(plan.body, env)), 0)\n      )",
      "$seek.family(d, plans, plan => truth(plan.body, env))",
    ],
  ],
};

export function migrate({ programs, library, definitions }) {
  const changed = { ...programs },
    before = {},
    after = {};
  const baseline = {},
    flipped = {},
    compile = compiler(library);
  for (const [path, pairs] of Object.entries(rewrites)) {
    const file = `packages/core/src/${path}`,
      key = `src/${path}`;
    const original = programs[file];
    invariant.ok(!original.includes("$seek"));
    let text = original;
    for (const [a, b] of pairs) {
      invariant.equal(text.split(a).length, 2, a);
      text = text.replace(a, () => b);
    }
    before[file] = original;
    after[file] = text;
    changed[file] = text;
    const back = project(text, request);
    invariant.equal(back === original, true, path);
    const emit = (source) => compile(expand(source, definitions));
    baseline[key] = emit(back);
    invariant.equal(baseline[key] === readFileSync(file, "utf8"), true, file);
    flipped[key] = emit(project(text, "matched"));
    invariant.notEqual(baseline[key] === flipped[key], true, file);
  }
  const explain = "src/logic/explain.ts",
    lineage = "src/modules/planning/lineage.ts";
  return {
    programs: changed,
    before,
    after,
    variants: {
      baseline,
      flipped,
      stale: { ...flipped, [explain]: baseline[explain] },
      local: { ...baseline, [lineage]: flipped[lineage] },
    },
  };
}
