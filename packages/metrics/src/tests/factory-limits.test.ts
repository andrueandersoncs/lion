import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "@effect/vitest";
import {
  createKernel,
  encodeWire,
  type JsonExpr,
  type Val,
} from "@lionlang/core";
import { Schema } from "effect";
import { factoryLimitSites } from "../policy/factory-limits.ts";

const rules = JSON.parse(
  readFileSync(
    resolve(
      import.meta.dirname,
      "../../../../policy/invariants/factory-limits.json"
    ),
    "utf8"
  )
) as JsonExpr[];
const check = (
  file: string,
  code: string,
  anchors: string[] = []
): string[] => {
  const rows = factoryLimitSites(file, code);
  const kernel = createKernel();
  const outcome = kernel.eval([
    "begin",
    ["rel", "policy_violation", ["quote", ["str", "str", "str"]]],
    ["rel", "policy_hint", ["quote", ["str", "str"]]],
    ...rules.slice(1),
    ...rows.map((row) => ["fact", ...row] as JsonExpr),
    ...anchors.map(
      (expression) =>
        [
          "fact",
          "factory_limit_anchor",
          ["quote", file],
          ["quote", expression],
        ] as JsonExpr
    ),
    ["query", ["policy_violation", "?kind", "?_", "?_"]],
  ]);
  if (outcome.tag !== "ok") {
    throw new Error(outcome.tag === "err" ? outcome.error : outcome.tag);
  }
  const results = encodeWire(outcome.value as Val) as readonly Record<
    string,
    string
  >[];
  return results.map((row) => row["?kind"] ?? "");
};
it.prop(
  "an inherited worker deadline is forbidden even if an anchor blesses it",
  { n: Schema.Int },
  ({ n }) => {
    const ms = Math.abs(n) + 1;
    const file = "packages/factory/src/harness.ts";
    for (const source of [
      `const timeoutMs = request.timeoutMs ?? ${ms};`,
      "const t = params.timeoutMs || configured;",
      `const {idleTimeoutMs = ${ms}} = worker;`,
      `runAcpStage({timeoutMs: 1000 * ${ms}});`,
      `setTimeout(() => child.kill(),${ms});`,
      `AbortSignal.timeout(${ms});`,
    ]) {
      const sites = factoryLimitSites(file, source);
      const anchors = sites.map((row) => (row[2] as string[])[1] as string);
      expect(check(file, source, anchors)).toContain(
        "implicit-worker-deadline"
      );
    }
    expect(
      factoryLimitSites(
        file,
        `// setTimeout(stop,${ms})\nrunAcpStage({timeoutMs: request.timeoutMs});`
      )
    ).toEqual([]);
  },
  { arbitrary: { runs: 4 } }
);

it.prop(
  "requires a matching active expression at the point of decision, not a similar number or mutable counter",
  { n: Schema.Int },
  ({ n }) => {
    const file = "packages/factory/src/another-runner.ts";
    const limit = Math.abs(n) + 1;
    const expr = `opts.maxAttempts ?? ${limit}`;
    const code = `const retries = ${expr}; let remainingBudget = 0;`;
    expect(check(file, code, [expr])).toEqual([]);
    expect(check(file, code, [`${expr}0`])).toEqual(["unowned-factory-limit"]);
    expect(check(file, `spawnSync(cmd,[],{timeout:${limit}})`)).toEqual([
      "unowned-factory-limit",
    ]);
  },
  { arbitrary: { runs: 4 } }
);
