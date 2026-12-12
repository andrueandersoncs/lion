/** Compare the existing tier floor with actual prompt routing at fixed risk.
 * These are review labels on repository history, never training or blind human outcomes.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { evalLionSync } from "@lionlang/core";
import {
  engineeringPlan,
  engineeringPrompt,
} from "../../../packages/factory/src/engineering.ts";
import { buildInitialFactoryTask } from "../../../packages/factory/src/factory-types.ts";
import { buildSanitizedGitEnv } from "../../../packages/factory/src/harness.ts";

const cases = [
  ["6c8ad5a7f", "triage", "diagnosis", true],
  ["3d4a91d4b", "triage", "diagnosis", true],
  ["f8e79e07d", "implement", "structure", true],
  ["7c985cfb1", "spec", "limitations", true],
  ["cae0a7520", "review", "proof-integrity", true],
  ["3fc3928bb", "spec", "alternatives", true],
  ["a9abcbf85", "review", "proof-integrity", true],
  ["d96d2c70b", "review", "consistency", true],
  ["16fbfdebb", "implement", "structure", false],
  ["e4c4d5593", "triage", "diagnosis", false],
  ["e4d1f750c", "spec", "limitations", false],
  ["b42652311", "implement", "structure", false],
] as const;
const rules = JSON.parse(
  readFileSync("packages/factory/src/lion/engineering.json", "utf8")
);
const git = (...args: string[]) =>
  execFileSync("git", args, {
    encoding: "utf8",
    env: buildSanitizedGitEnv(),
  }).trim();
const make = (goal: string) =>
  buildInitialFactoryTask({
    input: { goal, title: "review" },
    id: "history",
    branch: null,
    worktreePath: null,
    baseSha: "pinned",
  });
const scores = cases.map(([pin, stage, practice, expected]) => {
  const goal = git("show", "-s", "--format=%s", pin);
  const task = { ...make(goal), riskTier: "low" as const };
  const floor = evalLionSync([
    ...rules,
    [
      "fact",
      ["task_snapshot", "history", "pinned", "pinned", "stable", "low", true],
    ],
    ["find", "?id", ["applies", "history", "?id", stage]],
  ]) as string[];
  const t0 = performance.now();
  const plan = engineeringPlan(stage, task);
  const elapsedMs = Math.round(performance.now() - t0);
  const prompt = engineeringPrompt(stage, task, undefined, plan);
  const selected = (id: string) => prompt.includes(`- ${id} —`);
  if (!(plan.valid && floor.every(selected))) {
    throw new Error("Missing obligation");
  }
  const observed = selected(practice);
  return {
    pin,
    practice,
    expected,
    observed,
    baseline: floor.includes(practice) === expected,
    matched: observed === expected,
    elapsedMs,
    bytes: Buffer.byteLength(prompt),
  };
});
for (const row of scores) {
  console.log(JSON.stringify(row));
}
const current = {
  ...make(
    "Judge technique selection, costs and outcomes, including the selection procedure itself"
  ),
  targetPaths: [
    "packages/factory/src/lion/judgment.json",
    "packages/factory/src/judgment.ts",
  ],
};
const self = ["triage", "spec", "implement", "review", "verify"].map(
  (stage) => {
    const plan = engineeringPlan(stage, current);
    if (
      !(plan.valid && plan.signals.some((s) => s.feature === "judgment-system"))
    ) {
      throw new Error("Unrecognized self-change");
    }
    return {
      stage,
      extra: plan.best.ids,
      cost: plan.best.cost,
      budget: plan.budget,
    };
  }
);
console.log(
  JSON.stringify({
    cases: scores.length,
    baseline: scores.filter((r) => r.baseline).length,
    adaptive: scores.filter((r) => r.matched).length,
    falsePositives: scores.filter((r) => !r.expected && r.observed).length,
    misses: scores.filter((r) => r.expected && !r.observed).length,
    self,
  })
);
