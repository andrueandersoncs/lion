import type { Mutation } from "./mutation.ts";

/** Run this subset with bun run packages/metrics/mutate.ts factory-acceptance. */
export const ACCEPTANCE_MUTATIONS: readonly Mutation[] = [
  {
    name: "factory-acceptance accepts an unproved obligation",
    file: "packages/factory/src/evidence.ts",
    package: "factory",
    find: "return validObligation(applicable, row.proved, row.valid, row.vacuous);",
    replace: "return true;",
    tests: ["src/tests/evidence.test.ts"],
  },
  {
    name: "factory-acceptance ignores failed independent evidence",
    file: "packages/factory/src/runtime-kernel.ts",
    package: "factory",
    find: "(world === true)",
    replace: "true",
    tests: ["src/tests/evidence.test.ts"],
  },
  {
    name: "factory-acceptance ignores failed scorer",
    file: "packages/factory/src/runtime-kernel.ts",
    package: "factory",
    find: "(scores === true)",
    replace: "true",
    tests: ["src/tests/evidence.test.ts"],
  },
  {
    name: "factory-acceptance credits an incomplete mutation report",
    file: "packages/metrics/src/mutation-runner.ts",
    package: "metrics",
    find: "passed + failed !== report.numTotalTests",
    replace: "false",
    tests: ["src/tests/integrity.test.ts"],
  },
  {
    name: "factory-acceptance ignores an ambiguous classification",
    file: "packages/metrics/integrity.ts",
    package: "metrics",
    find: "result.proved &&",
    replace: "true || result.proved &&",
    tests: ["src/tests/integrity.test.ts"],
  },
  {
    name: "factory-acceptance suppresses the required gate violation",
    file: "packages/factory/src/lion/ofs-rules.json",
    package: "factory",
    find: '["not", ["stage_dominator", "?guard", "?target"]]',
    replace: '["not", ["x_lion_gate_required", "?target", "?guard"]]',
    tests: ["src/tests/ofs-verifier.test.ts"],
  },
];
