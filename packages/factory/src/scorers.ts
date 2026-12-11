/**
 * Live Open Factory Spec scorer loader, deterministic sampler, and evaluator.
 * Executes `factory/scorers/<slug>/scorer.md` rubrics on stage and task completion
 * and produces structured score records for WAL persistence and health telemetry.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { LiveFactoryTask, StageScoreRecord } from "./factory-types.ts";
import { openIntentDatabase } from "./intent-db.ts";
import { isSecretBearingText } from "./intent-kernel.ts";
import { isTreeShaVerificationFresh } from "./runtime-kernel.ts";
import { parseFrontmatterMarkdown } from "./yaml-frontmatter.ts";

export interface LoadedScorerLabel {
  readonly description: string;
  readonly score: number;
  readonly value: string;
}

export interface LoadedFactoryScorer {
  readonly description: string;
  readonly labels: readonly LoadedScorerLabel[];
  readonly name: string;
  readonly passingScore: number;
  readonly rubric: string;
  readonly samplingRate: number;
  readonly scopeMode?: string;
  readonly slug: string;
  readonly stages: readonly string[];
  readonly workers: readonly string[];
}

export type CustomScorerEvaluator = (
  scorer: LoadedFactoryScorer,
  ctx: ScorerEvaluationContext
) => Promise<{
  readonly label: string;
  readonly rationale: string;
  readonly score: number;
}>;

export interface ScorerEvaluationContext {
  readonly intentDbPath?: string;
  readonly stage: string;
  readonly task: LiveFactoryTask;
  readonly worker?: string;
}

/** Deterministic 0..99 sampling hash so scorer selection is reproducible across retries and tests. */
export const deterministicSampleBucket = (
  taskId: string,
  scorerSlug: string,
  stage: string
): number => {
  const key = `${taskId}:${scorerSlug}:${stage}`;
  let h = 2_166_136_261;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16_777_619);
  }
  return Math.abs(h) % 100;
};

/** Returns true iff a scorer should sample this `(taskId, stage)` under its `samplingRate` (0..100). */
export const shouldSampleScorer = (
  samplingRate: number,
  taskId: string,
  scorerSlug: string,
  stage: string
): boolean => {
  if (samplingRate <= 0) {
    return false;
  }
  if (samplingRate >= 100) {
    return true;
  }
  return deterministicSampleBucket(taskId, scorerSlug, stage) < samplingRate;
};

/** Loads all `factory/scorers/<slug>/scorer.md` definitions from an OFS factory tree. */
export const loadFactoryScorers = (
  factoryDir: string
): readonly LoadedFactoryScorer[] => {
  const root = join(resolve(factoryDir), "scorers");
  if (!existsSync(root)) {
    return [];
  }
  const out: LoadedFactoryScorer[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    const mdPath = join(root, entry.name, "scorer.md");
    if (!existsSync(mdPath)) {
      continue;
    }
    const doc = parseFrontmatterMarkdown(readFileSync(mdPath, "utf8"));
    const fm = doc.frontmatter;
    const rawLabels = Array.isArray(fm.labels)
      ? (fm.labels as readonly Record<string, unknown>[])
      : [];
    const labels: LoadedScorerLabel[] = rawLabels.map((l) => ({
      description: String(l.description ?? ""),
      score: Number(l.score ?? 0),
      value: String(l.value ?? ""),
    }));
    const stages = Array.isArray(fm.stages) ? fm.stages.map(String) : [];
    const workers = Array.isArray(fm.workers) ? fm.workers.map(String) : [];
    out.push({
      description: String(fm.description ?? ""),
      labels,
      name: String(fm.name ?? entry.name),
      passingScore: Number(fm.passingScore ?? 0.8),
      rubric: doc.body.trim(),
      samplingRate: Number(fm.samplingRate ?? 100),
      ...(typeof fm.scopeMode === "string" ? { scopeMode: fm.scopeMode } : {}),
      slug: entry.name,
      stages,
      workers,
    });
  }
  return out.sort((a, b) => a.slug.localeCompare(b.slug));
};

/** Returns true iff `scorer` targets this stage/worker/task completion event. */
export const scorerAppliesToEvent = (
  scorer: LoadedFactoryScorer,
  event: {
    readonly isTaskComplete: boolean;
    readonly stage: string;
    readonly worker?: string;
  }
): boolean => {
  if (scorer.scopeMode === "task") {
    return event.isTaskComplete;
  }
  if (scorer.stages.length > 0) {
    return scorer.stages.includes(event.stage);
  }
  if (scorer.workers.length > 0 && event.worker !== undefined) {
    return scorer.workers.includes(event.worker);
  }
  return false;
};

const evaluateBuiltinScorer = async (
  scorer: LoadedFactoryScorer,
  ctx: ScorerEvaluationContext
): Promise<{
  readonly label: string;
  readonly rationale: string;
  readonly score: number;
}> => {
  if (scorer.slug === "intent-alignment") {
    if (ctx.intentDbPath === undefined || !existsSync(ctx.intentDbPath)) {
      return {
        label: "drift",
        rationale:
          "Fail-closed intent alignment: intent database path is missing or unreadable.",
        score: 0,
      };
    }
    const handle = await openIntentDatabase(ctx.intentDbPath);
    const report = await handle.verify();
    const diffHasSecret = isSecretBearingText(ctx.task.gitDiff);
    const outputHasSecret = ctx.task.stageRuns.some((r) =>
      isSecretBearingText(r.output)
    );
    const ok =
      report.ok &&
      report.conflicts.length === 0 &&
      report.uncovered.length === 0 &&
      report.missingEvidence.length === 0 &&
      !diffHasSecret &&
      !outputHasSecret;
    return ok
      ? {
          label: "aligned",
          rationale:
            "Intent DB verified (0 conflicts, 0 uncovered, 0 missing evidence) and zero secret leaks in diff/stage outputs.",
          score: 1,
        }
      : {
          label: "drift",
          rationale: `Intent alignment violations: conflicts=${report.conflicts.length}, uncovered=${report.uncovered.length}, missingEvidence=${report.missingEvidence.length}, diffSecret=${String(diffHasSecret)}, outputSecret=${String(outputHasSecret)}.`,
          score: 0,
        };
  }

  if (scorer.slug === "non-vacuous-proof-quality") {
    const stageRun = [...ctx.task.stageRuns]
      .reverse()
      .find((r) => r.stage === ctx.stage);
    const stageOk = stageRun?.ok === true;
    const traceOk =
      ctx.stage === "verify"
        ? ctx.task.traceReport?.proved === true &&
          ctx.task.traceReport.kernelValid
        : ctx.task.traceReport === null
          ? true
          : ctx.task.traceReport.proved && ctx.task.traceReport.kernelValid;
    if (!stageOk) {
      return {
        label: "rejected",
        rationale: `Stage "${ctx.stage}" did not succeed.`,
        score: 0,
      };
    }
    if (!traceOk) {
      return {
        label: "rejected",
        rationale:
          "Live proof/trace conformance is missing, unproved, or kernel-invalid.",
        score: 0,
      };
    }
    const reviewOk = ctx.task.stageRuns.some((r) => {
      if (r.stage !== "review" || r.reviewVerdict !== "approved") {
        return false;
      }
      return ctx.task.treeSha !== undefined &&
        ctx.task.treeSha.length > 0 &&
        r.treeSha !== undefined &&
        r.treeSha.length > 0
        ? isTreeShaVerificationFresh(r.treeSha, ctx.task.treeSha)
        : r.headSha === ctx.task.headSha;
    });
    if (ctx.stage === "verify" && !reviewOk) {
      return {
        label: "partial",
        rationale:
          "Stage succeeded, but fresh SHA/tree-pinned clean-context adversarial review approval is not recorded.",
        score: 0.5,
      };
    }
    return {
      label: "verified",
      rationale: `Stage "${ctx.stage}" passed with kernel-valid trace conformance.`,
      score: 1,
    };
  }

  const ok = ctx.task.status !== "failed";
  const sorted = [...scorer.labels].sort((a, b) => b.score - a.score);
  const top = sorted[0];
  const bottom = sorted.at(-1);
  return ok
    ? {
        label: top?.value ?? "pass",
        rationale: "Completed without failure.",
        score: top?.score ?? 1,
      }
    : {
        label: bottom?.value ?? "fail",
        rationale: "Task failed.",
        score: bottom?.score ?? 0,
      };
};

/** Evaluates all applicable, sampled scorers for a stage or task completion event. */
export const evaluateApplicableScorers = async (params: {
  readonly customEvaluator?: CustomScorerEvaluator;
  readonly factoryDir: string;
  readonly intentDbPath?: string;
  readonly isTaskComplete: boolean;
  readonly stage: string;
  readonly task: LiveFactoryTask;
  readonly worker?: string;
}): Promise<readonly StageScoreRecord[]> => {
  const scorers = loadFactoryScorers(params.factoryDir);
  const results: StageScoreRecord[] = [];
  for (const scorer of scorers) {
    if (
      !scorerAppliesToEvent(scorer, {
        isTaskComplete: params.isTaskComplete,
        stage: params.stage,
        ...(params.worker === undefined ? {} : { worker: params.worker }),
      })
    ) {
      continue;
    }
    if (
      !shouldSampleScorer(
        scorer.samplingRate,
        params.task.id,
        scorer.slug,
        params.stage
      )
    ) {
      continue;
    }
    const ctx: ScorerEvaluationContext = {
      ...(params.intentDbPath === undefined
        ? {}
        : { intentDbPath: params.intentDbPath }),
      stage: params.stage,
      task: params.task,
      ...(params.worker === undefined ? {} : { worker: params.worker }),
    };
    const outcome =
      params.customEvaluator === undefined
        ? await evaluateBuiltinScorer(scorer, ctx)
        : await params.customEvaluator(scorer, ctx);
    results.push({
      label: outcome.label,
      name: scorer.name,
      passed: outcome.score >= scorer.passingScore,
      passingScore: scorer.passingScore,
      rationale: outcome.rationale,
      score: outcome.score,
      scoredAt: new Date().toISOString(),
      slug: scorer.slug,
      stage: params.isTaskComplete ? "task" : params.stage,
    });
  }
  return results;
};

/** Evaluates applicable scorers, persists each score into the runtime WAL, and updates `task.scores`. */
export const recordApplicableTaskScores = async (params: {
  readonly attempt?: number;
  readonly factoryDir: string;
  readonly intentDbPath?: string;
  readonly isTaskComplete: boolean;
  readonly recordScore: (input: {
    readonly attempt?: number;
    readonly label: string;
    readonly passed: boolean;
    readonly score: number;
    readonly scoredAt: string;
    readonly slug: string;
    readonly stage: string;
    readonly taskId: string;
  }) => Promise<number>;
  readonly stage: string;
  readonly task: LiveFactoryTask;
}): Promise<void> => {
  const scored = await evaluateApplicableScorers({
    factoryDir: params.factoryDir,
    ...(params.intentDbPath === undefined
      ? {}
      : { intentDbPath: params.intentDbPath }),
    isTaskComplete: params.isTaskComplete,
    stage: params.stage,
    task: params.task,
  });
  if (scored.length === 0) {
    return;
  }
  const existing = params.task.scores ?? [];
  const attempt = params.attempt ?? params.task.stageRuns.length;
  for (const sc of scored) {
    if (
      existing.some(
        (e) =>
          e.slug === sc.slug && e.stage === sc.stage && e.attempt === attempt
      )
    ) {
      continue;
    }
    await params.recordScore({
      attempt,
      label: sc.label,
      passed: sc.passed,
      score: sc.score,
      scoredAt: sc.scoredAt,
      slug: sc.slug,
      stage: sc.stage,
      taskId: params.task.id,
    });
    existing.push({ ...sc, attempt });
  }
  params.task.scores = existing;
};
