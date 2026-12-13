/** Compare the deployed concurrency cue with a narrower rule. Async syntax
 * in added lines is a proxy. A worker limit can matter without an await.
 */
import { execFileSync } from "node:child_process";
import { evalLionSync } from "@lionlang/core";
import ts from "typescript";
import { engineeringPlan } from "../../../packages/factory/src/engineering.ts";
import { buildInitialFactoryTask } from "../../../packages/factory/src/factory-types.ts";
import { buildSanitizedGitEnv } from "../../../packages/factory/src/harness.ts";

const git = (...args: string[]) =>
  execFileSync("git", args, {
    encoding: "utf8",
    env: buildSanitizedGitEnv(),
    maxBuffer: 128 * 1024 * 1024,
  });

const syntax = (node: ts.Node): boolean =>
  ts.isAwaitExpression(node) ||
  (ts.isFunctionLike(node) &&
    ts.canHaveModifiers(node) &&
    Boolean(
      ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)
    )) ||
  (ts.isCallExpression(node) &&
    ["Promise.all", "Promise.race", "Promise.allSettled"].includes(
      node.expression.getText()
    )) ||
  Boolean(ts.forEachChild(node, (child) => syntax(child) || undefined));

const narrower = (source: string) =>
  evalLionSync([
    "string/matches?",
    ["quote", source],
    "\\b(?:await\\s*(?:\\(|\\s)|async\\s*(?:function\\b|\\(|(?:[\\w$]+)\\s*(?:\\(|=>|<))|Promise\\.(?:all|any|race|allSettled)\\s*\\(|Atomics\\.\\w+\\s*\\(|new\\s+Worker\\s*\\(|(?:mutex|lock)\\.(?:acquire|release|lock|unlock)\\s*\\()",
  ]);

const sample = (skip: number) => {
  const ids = git(
    "rev-list",
    "--first-parent",
    "--no-merges",
    `--skip=${skip}`,
    "--max-count=150",
    "9b4e7a76b6a2b14a6201cdca51862182f8de7664"
  )
    .trim()
    .split("\n");
  const rows: {
    id: string;
    label: boolean;
    cue: boolean;
    narrow: boolean;
    diagnosis: boolean;
  }[] = [];
  for (const id of ids) {
    const gitDiff = git(
      "show",
      id,
      "--format=",
      "--unified=0",
      "--",
      "packages/**/*.ts",
      ":(exclude)**/tests/**",
      ":(exclude)**/*.test.ts"
    );
    const added = gitDiff
      .split("\n")
      .filter((s) => s.startsWith("+") && !s.startsWith("+++"))
      .map((s) => s.slice(1))
      .join("\n");
    if (!added.trim()) {
      continue;
    }
    const label = syntax(
      ts.createSourceFile(`${id}.ts`, added, ts.ScriptTarget.Latest, true)
    );
    if (rows.filter((r) => r.label === label).length >= 8) {
      continue;
    }
    const task = buildInitialFactoryTask({
      id,
      input: { goal: "Assess this patch.", title: "review" },
      baseSha: id,
      branch: null,
      worktreePath: null,
    });
    const plan = engineeringPlan("triage", {
      ...task,
      riskTier: "low",
      gitDiff,
    });
    const cue = plan.signals.some((s) => s.feature === "concurrency");
    const narrow = narrower(added);
    if (!(plan.valid && typeof narrow === "boolean")) {
      throw new Error(id);
    }
    rows.push({
      id,
      label,
      cue,
      narrow,
      diagnosis: plan.best.ids.includes("diagnosis"),
    });
    if (rows.length === 16) {
      break;
    }
  }
  if (rows.length !== 16) {
    throw new Error("Incomplete sample");
  }
  return rows;
};
for (const skip of [60, 220]) {
  const rows = sample(skip);
  console.log(JSON.stringify({ skip, rows }));
}
