/**
 * Real Open Factory Spec prompt assembly and deterministic local shell command builder.
 * Reads factory/workers/<worker>/worker.md, factory/stages/<stage>.md, resolved OFS §4
 * skills (including worker-scoped shadows such as reviewer/adversarial-review), and
 * active mandatory intents from factory/intent/intent-db.json.
 * Enforces clean-context isolation on the adversarial review stage.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openIntentDatabase } from "./intent-db.ts";
import { parseFrontmatterMarkdown } from "./yaml-frontmatter.ts";

export interface StagePromptContext {
  readonly baseSha: string;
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
  readonly shellCommand?: string;
  readonly stage: string;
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
    readonly pol: string;
    readonly scope: string;
    readonly stmt: string;
    readonly topic: string;
  }[];
  const mandatory = rows.filter(
    (r) => r.pol === "must" || r.pol === "must_not"
  );
  return mandatory
    .slice(0, 12)
    .map((r) => `- [${r.pol.toUpperCase()} | ${r.scope}] ${r.stmt}`)
    .join("\n");
};

/** Builds the real OFS-grounded prompt for a worker stage, enforcing clean-context isolation on review. */
export const assembleStagePrompt = async (
  ctx: StagePromptContext
): Promise<string> => {
  const workerBody = readBodyIfExists(
    join(ctx.factoryDir, "workers", ctx.worker, "worker.md")
  );
  const stageBody = readBodyIfExists(
    join(ctx.factoryDir, "stages", `${ctx.stage}.md`)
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

  // Clean-context adversarial review: strip author spec/implement rationale, supply ONLY git diff + goal.
  if (ctx.stage === "review") {
    sections.push(
      `## Clean-Context Review Diff (${ctx.baseSha.slice(0, 10)}..HEAD)\n${ctx.gitDiff.trim().length > 0 ? ctx.gitDiff.slice(0, 8000) : "(No uncommitted or committed diff yet — audit current branch state and state VERDICT: APPROVED or VERDICT: CHANGES_REQUESTED.)"}`
    );
    sections.push(
      "End your review with an explicit line: `VERDICT: APPROVED` or `VERDICT: CHANGES_REQUESTED`."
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
        .map(
          (p) =>
            `### Prior Stage: ${p.stage} (${p.worker})\n${p.output.slice(0, 2000)}`
        )
        .join("\n\n");
      sections.push(`## Prior Stage Outputs\n${prior}`);
    }
  }

  return sections.join("\n\n");
};
