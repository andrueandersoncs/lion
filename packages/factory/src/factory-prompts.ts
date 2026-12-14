/**
 * Real Open Factory Spec prompt assembly for ACP workers.
 * Reads factory/workers/<worker>/worker.md, factory/stages/<stage>.md, resolved OFS §4
 * skills (including worker-scoped shadows such as reviewer/adversarial-review), and
 * project instructions selected for this task, worker, stage, risk and paths.
 * Enforces clean-context isolation on the adversarial review stage.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { evalLionSync, loadDatabase, query } from "@lionlang/core";
import { intentTopic } from "./discover-intent.ts";
import {
  engineeringPlan,
  engineeringPrompt,
  practiceIntents,
} from "./engineering.ts";
import type { LiveFactoryTask } from "./factory-types.ts";
import { buildInitialFactoryTask } from "./factory-types.ts";
import { openIntentDatabase } from "./intent-db.ts";
import type { JudgmentContext } from "./judgment.ts";
import { quoteFactTuple } from "./ofs-loader.ts";
import { requireCondition } from "./plan-world.ts";
import { promptProjection } from "./project.ts";
import { parseFrontmatterMarkdown } from "./yaml-frontmatter.ts";

export interface StagePromptContext {
  readonly baseSha: string;
  readonly budgetWarning?: string;
  readonly diffStat?: string;
  readonly factoryDir: string;
  readonly gateFeedback?: string;
  readonly gitDiff: string;
  readonly goal: string;
  readonly headSha: string;
  readonly priorOutputs: readonly {
    readonly output: string;
    readonly stage: string;
    readonly worker: string;
  }[];
  readonly projectDbPath?: string;
  readonly stage: string;
  readonly task?: LiveFactoryTask;
  readonly taskId: string;
  readonly title: string;
  readonly worker: string;
}

const readBodyIfExists = (filePath: string): string => {
  if (!existsSync(filePath)) {
    return "";
  }
  const raw = readFileSync(filePath, "utf8");
  return raw.startsWith("---")
    ? parseFrontmatterMarkdown(raw).body.trim()
    : raw.trim();
};

const loadEffectiveSkillsText = (
  factoryDir: string,
  worker: string
): string => {
  const skills = new Map<
    string,
    { readonly body: string; readonly origin: string }
  >();
  const sharedDir = join(factoryDir, "skills");
  if (existsSync(sharedDir)) {
    for (const slug of readdirSync(sharedDir).sort()) {
      const skillFile = join(sharedDir, slug, "SKILL.md");
      if (existsSync(skillFile)) {
        skills.set(slug, {
          body: readBodyIfExists(skillFile),
          origin: "factory",
        });
      }
    }
  }
  const workerDir = join(factoryDir, "workers", worker, "skills");
  if (existsSync(workerDir)) {
    for (const slug of readdirSync(workerDir).sort()) {
      const skillFile = join(workerDir, slug, "SKILL.md");
      if (existsSync(skillFile)) {
        skills.set(slug, {
          body: readBodyIfExists(skillFile),
          origin: `worker:${worker}`,
        });
      }
    }
  }
  if (skills.size === 0) {
    return "";
  }
  return [...skills.entries()]
    .map(([slug, info]) => `### Skill: ${slug} (${info.origin})\n${info.body}`)
    .join("\n\n");
};

const loadMandatoryIntentsText = async (
  projectDbPath: string | undefined,
  gate: LiveFactoryTask["gate"]
): Promise<string> => {
  const policy = gate?.decision === "approved" ? gate.intent : undefined;
  const pinned =
    policy && policy !== "invalid" && policy.selected
      ? intentTopic(`policy/${policy.brief.domain}`, [
          "policy_choice",
          policy.selected,
        ])
      : undefined;
  if (projectDbPath === undefined || !existsSync(projectDbPath)) {
    requireCondition(!pinned, "Missing policy database");
    return "";
  }
  const handle = await openIntentDatabase(projectDbPath);
  const rows = (await handle.queryIntents([
    "active_intent",
    "?id",
    "?topic",
    "?scope",
    "?pol",
    "?stmt",
    "?conf",
  ])) as readonly {
    readonly id: string;
    readonly pol: string;
    readonly scope: string;
    readonly stmt: string;
    readonly topic: string;
  }[];
  if (!pinned) {
    return "";
  }
  const row = rows.find((r) => r.topic === pinned && r.pol === "must");
  requireCondition(row, "The approved policy is no longer active");
  return `- [MUST | ${row.scope}] ${row.id} ${row.stmt}`;
};

const workerInstructions = async (ctx: StagePromptContext) => {
  if (ctx.projectDbPath === undefined) {
    return "";
  }
  const revision = readFileSync(ctx.projectDbPath, "utf8");
  const database = await loadDatabase(promptProjection(revision));
  if (!database.relations.has("agent_prompt")) {
    // A standalone intent file has no project rules or reviewed scopes.
    const rows = await query(database, [
      "and",
      ["mandatory_intent", "?id", "?_", "?body"],
      ["active_intent", "?id", "?_", "?_", "?pol", "?_", "?_"],
    ]);
    return rows.map((r) => `- ${r.id} [${r.pol}] ${r.body}`).join("\n");
  }
  const paths = [
    ...new Set([
      ...(ctx.task?.targetPaths ?? []),
      ...(ctx.task?.changedFiles ?? []),
    ]),
  ];
  // Ambiguous paths cannot justify removing a mandatory instruction.
  const known = paths.every(
    (path) =>
      path.trim() &&
      path === path.trim() &&
      !path.includes("//") &&
      !/^[A-Za-z]:/u.test(path) &&
      !path.startsWith("/") &&
      !path.includes("\\") &&
      !path.split("/").some((part) => part === ".." || part === ".") &&
      !/[?*[\]{}]/u.test(path)
  );
  const facts = [
    [
      "agent_request",
      ctx.taskId,
      ctx.stage,
      ctx.worker,
      ctx.task?.riskTier ?? "high",
    ],
    ...(known ? paths.map((path) => ["agent_path", ctx.taskId, path]) : []),
  ];
  // Each invocation has a private in-memory projection. A single insert checks
  // the complete request against Lion's omission invariant before rendering.
  evalLionSync(["fact", ...facts.map(quoteFactTuple)], { database });
  const rows = await query(
    database,
    ["agent_prompt", ["quote", ctx.taskId], "?id", "?instruction"],
    { order: "id" }
  );
  return rows.map((r) => `- ${r.id} ${r.instruction}`).join("\n");
};

/** Builds the real OFS-grounded prompt for a worker stage, enforcing clean-context isolation on review. */
export const prepareStagePrompt = async (
  ctx: StagePromptContext,
  context: JudgmentContext
) => {
  const workerBody = readBodyIfExists(
    join(ctx.factoryDir, "workers", ctx.worker, "worker.md")
  );
  const stageBody = readBodyIfExists(
    join(ctx.factoryDir, "stages", `${ctx.stage}.md`)
  );
  const subject = ctx.task ?? {
    ...buildInitialFactoryTask({
      id: ctx.taskId,
      baseSha: ctx.baseSha,
      input: { goal: ctx.goal, title: ctx.title },
      branch: null,
      worktreePath: null,
    }),
    headSha: ctx.headSha,
    gitDiff: ctx.gitDiff,
  };
  const judgment = engineeringPlan(ctx.stage, subject, ctx.projectDbPath, {
    ...context,
    directives: await practiceIntents(ctx.projectDbPath),
    pressure: ctx.budgetWarning !== undefined,
  });
  const evidence = engineeringPrompt(
    ctx.stage,
    subject,
    ctx.projectDbPath,
    judgment
  );
  const skillsText = loadEffectiveSkillsText(ctx.factoryDir, ctx.worker);
  const answer = ctx.task?.gate?.intent
    ? await loadMandatoryIntentsText(ctx.projectDbPath, ctx.task.gate)
    : "";
  const instructions = await workerInstructions(ctx);

  const sections: string[] = [
    `# Lion Software Factory — Stage: ${ctx.stage} (Worker: ${ctx.worker})`,
    `Task ID: ${ctx.taskId}`,
    `Title: ${ctx.title}`,
    `Base SHA: ${ctx.baseSha} | Current HEAD SHA: ${ctx.headSha}`,
    `## Task Goal\n${ctx.goal}`,
  ];

  if (workerBody.length > 0) {
    sections.push(
      `## Worker Persona (workers/${ctx.worker}/worker.md)\n${workerBody}`
    );
  }
  if (stageBody.length > 0) {
    sections.push(`## Stage Contract (stages/${ctx.stage}.md)\n${stageBody}`);
  }
  if (evidence) {
    sections.push(evidence);
  }
  if (skillsText.length > 0) {
    sections.push(`## Resolved OFS §4 Skills\n${skillsText}`);
  }
  if (answer) {
    sections.push(`## Active Mandatory User Intents\n${answer}`);
  }
  if (instructions.length > 0) {
    sections.push(`## Applicable project instructions\n${instructions}`);
  }
  if (ctx.gateFeedback !== undefined && ctx.gateFeedback.trim().length > 0) {
    sections.push(`## Human Gate Feedback\n${ctx.gateFeedback.trim()}`);
  }
  if (ctx.budgetWarning !== undefined && ctx.budgetWarning.trim().length > 0) {
    sections.push(`## Compute Budget Warning\n${ctx.budgetWarning.trim()}`);
  }

  // Clean-context adversarial review: strip author spec/implement rationale, supply ONLY git diff + goal.
  if (ctx.stage === "review") {
    const diffSnippet = ctx.gitDiff || "(No changes in the Git patch.)";
    const statBlock =
      ctx.diffStat !== undefined && ctx.diffStat.trim().length > 0
        ? `### Changed Files Manifest (\`git diff --stat\`)\n${ctx.diffStat.trim()}\n\n`
        : "";
    sections.push(
      `## Clean-Context Review Diff (${ctx.baseSha.slice(0, 10)}..HEAD)\n${statBlock}${diffSnippet}`
    );
    sections.push(
      "End your review with an explicit line: `VERDICT: APPROVED` or `VERDICT: CHANGES_REQUESTED`. Every `CHANGES_REQUESTED` blocker must cite a concrete falsification witness (file:line, failing command, or surviving mutant)."
    );
  } else {
    if (ctx.stage === "implement") {
      sections.push(
        "## Worktree Commit Requirement\nYou are running inside an isolated git worktree branch for this task. After implementing and verifying your changes, stage and commit them on this branch so downstream clean-context review and trace proofs can inspect the exact commit SHA."
      );
    }
    if (ctx.priorOutputs.length > 0) {
      const prior = ctx.priorOutputs
        .map((p) => {
          return `### Prior Stage: ${p.stage} (${p.worker})\n${p.output}`;
        })
        .join("\n\n");
      sections.push(`## Prior Stage Outputs\n${prior}`);
    }
  }

  return { prompt: sections.join("\n\n"), judgment };
};

export const assembleStagePrompt = async (
  ctx: StagePromptContext
): Promise<string> => (await prepareStagePrompt(ctx, {})).prompt;
