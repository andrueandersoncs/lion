/**
 * Real Open Factory Spec prompt assembly for Antigravity ACP workers.
 * Reads factory/workers/<worker>/worker.md, factory/stages/<stage>.md, resolved OFS §4
 * skills (including worker-scoped shadows such as reviewer/adversarial-review), and
 * active mandatory intents from factory/intent/intent-db.json.
 * Enforces clean-context isolation on the adversarial review stage.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  engineeringPlan,
  engineeringPrompt,
  practiceIntents,
} from "./engineering.ts";
import type { LiveFactoryTask } from "./factory-types.ts";
import { buildInitialFactoryTask } from "./factory-types.ts";
import { openIntentDatabase } from "./intent-db.ts";
import type { JudgmentContext } from "./judgment.ts";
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
  readonly intentDbPath?: string;
  readonly priorOutputs: readonly {
    readonly output: string;
    readonly stage: string;
    readonly worker: string;
  }[];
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
          body: readBodyIfExists(skillFile).slice(0, 1200),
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
          body: readBodyIfExists(skillFile).slice(0, 1600),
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

const MAX_MANDATORY_INTENTS_IN_PROMPT = 32;
const MAX_REVIEW_DIFF_CHARS = 16_000;
const PRIOR_OUTPUT_TAIL_CHARS = 2000;

const loadMandatoryIntentsText = async (
  intentDbPath: string | undefined
): Promise<string> => {
  if (intentDbPath === undefined || !existsSync(intentDbPath)) {
    return "";
  }
  const handle = await openIntentDatabase(intentDbPath);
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
  const mandatory = rows.filter(
    (r) => r.pol === "must" || r.pol === "must_not"
  );
  const lines = mandatory
    .slice(0, MAX_MANDATORY_INTENTS_IN_PROMPT)
    .map((r) => `- [${r.pol.toUpperCase()} | ${r.scope}] ${r.id} ${r.stmt}`);
  if (mandatory.length > MAX_MANDATORY_INTENTS_IN_PROMPT) {
    lines.push(
      `- [WARNING] ${mandatory.length - MAX_MANDATORY_INTENTS_IN_PROMPT} additional mandatory intents exist in factory/intent/intent-db.json; consolidate or supersede obsolete intents.`
    );
  }
  return lines.join("\n");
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
  const judgment = engineeringPlan(ctx.stage, subject, ctx.intentDbPath, {
    ...context,
    directives: await practiceIntents(ctx.intentDbPath),
    pressure: ctx.budgetWarning !== undefined,
  });
  const evidence = engineeringPrompt(
    ctx.stage,
    subject,
    ctx.intentDbPath,
    judgment
  );
  const skillsText = loadEffectiveSkillsText(ctx.factoryDir, ctx.worker);
  const intentsText = await loadMandatoryIntentsText(ctx.intentDbPath);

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
  if (intentsText.length > 0) {
    sections.push(
      `## Active Mandatory User Intents (factory/intent/intent-db.json)\n${intentsText}`
    );
  }
  if (ctx.gateFeedback !== undefined && ctx.gateFeedback.trim().length > 0) {
    sections.push(`## Human Gate Feedback\n${ctx.gateFeedback.trim()}`);
  }
  if (ctx.budgetWarning !== undefined && ctx.budgetWarning.trim().length > 0) {
    sections.push(`## Compute Budget Warning\n${ctx.budgetWarning.trim()}`);
  }

  // Clean-context adversarial review: strip author spec/implement rationale, supply ONLY git diff + goal.
  if (ctx.stage === "review") {
    const trimmedDiff = ctx.gitDiff.trim();
    const diffWasTruncated = trimmedDiff.length > MAX_REVIEW_DIFF_CHARS;
    const diffSnippet =
      trimmedDiff.length > 0
        ? `${trimmedDiff.slice(0, MAX_REVIEW_DIFF_CHARS)}${
            diffWasTruncated
              ? `\n\n[TRUNCATED: ${trimmedDiff.length - MAX_REVIEW_DIFF_CHARS} additional chars omitted — run \`git diff ${ctx.baseSha}..HEAD\` to inspect remaining changes]`
              : ""
          }`
        : "(No uncommitted or committed diff yet — audit current branch state and state VERDICT: APPROVED or VERDICT: CHANGES_REQUESTED.)";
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
        .slice(-3)
        .map((p) => {
          const tail =
            p.output.length > PRIOR_OUTPUT_TAIL_CHARS
              ? `[...earlier output omitted...]\n${p.output.slice(-PRIOR_OUTPUT_TAIL_CHARS)}`
              : p.output;
          return `### Prior Stage: ${p.stage} (${p.worker})\n${tail}`;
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
