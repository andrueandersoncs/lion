// Generated from specs/metrics/ops-autonomy-data.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/metrics/src/ops-autonomy-data.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { createReadStream, existsSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { type CoordAgentEventRecord, type CoordLockRecord, type CoordSessionCompletionRecord, type CoordSessionRecord, type LionRuntimeSession, readCoordAgentEvents, readCoordSessionCompletions, readCoordSnapshot } from "@lionlang/cli/runtime";
import { clampOpsPage, clampOpsPageSize, computeAlignedAutonomyIndexPct, computeOpsPageEnd, computeOpsPageStart, computeOpsTotalPages } from "./ops-autonomy-kernel.ts";
import { captureQaVideoForTask, resolveSharedQaMediaDir } from "./qa-video-capture.ts";
import { clampHttpByteRangeEnd, clampHttpByteRangeStart, isQaMediaFilenameAllowed } from "./qa-video-kernel.ts";
import { withSharedQueueRetry } from "./queue-cli.ts";
import { DEFAULT_AUTONOMY_GOALS, enqueueWorkTask, normalizeTaskOriginKind, queryTaskProvenance, queryWorkFeatureWiring, queryWorkGoalFeedback, queryWorkGoals, queryWorkMetricSamples, queryWorkQaArtifacts, recordWorkGoalFeedback, upsertWorkGoal, type WorkFeatureWiringRow, type WorkGoalDirection, type WorkGoalFeedbackAction, type WorkGoalFeedbackRow, type WorkGoalRow, type WorkMetricSampleRow, type WorkQaArtifactRow, type WorkTaskProvenanceRow } from "./work-queue.ts";
import { sanitizeBranchSegment } from "./worker-cli-helpers.ts";
import { type OpsIterationSpeedSummary, readIterationSpeedSummary, summarizeIterationSpeed } from "./iteration-speed-telemetry.ts";
import { type OpsConsolidationSummary, summarizeConsolidationStateCached } from "./consolidator.ts";
import { loadOpsAsyncVerifySummary, type OpsAsyncVerifySummary } from "./ops-async-verify.ts";
import { querySqliteTaskProvenance } from "./work-queue-sqlite.ts";
import { REPOSITORY } from "./sources.ts";

export interface OpsGoalViewRow {
  readonly currentValue: number | null;
  readonly direction: WorkGoalDirection;
  readonly feedbackCount: number;
  readonly goalId: string;
  readonly kind: string;
  readonly metricName: string;
  readonly status: string;
  readonly targetValue: number;
  readonly title: string;
  readonly updatedMs: number;
}

export interface OpsQaMediaSummary {
  readonly passed: boolean;
  readonly posterUrl?: string | undefined;
  readonly summary: string;
  readonly videoUrl?: string | undefined;
}

export interface OpsAutonomyDimensions {
  readonly activeAgents: number;
  readonly autonomyRatePct: number;
  readonly derivedClosureTasks: number;
  readonly firstPassQaPct: number;
  readonly intentAlignmentPct: number;
  readonly totalEvents: number;
  readonly totalTasks: number;
  readonly zeroPromptClosurePct: number;
}

export interface OpsAutonomySnapshotSlice {
  readonly agentEvents: readonly CoordAgentEventRecord[];
  readonly alignedAutonomyIndexPct: number;
  readonly asyncVerify?: OpsAsyncVerifySummary | undefined;
  readonly consolidation?: OpsConsolidationSummary | undefined;
  readonly dimensions: OpsAutonomyDimensions;
  readonly featureWiring: readonly WorkFeatureWiringRow[];
  readonly goalFeedback: readonly WorkGoalFeedbackRow[];
  readonly goals: readonly OpsGoalViewRow[];
  readonly iterationSpeed: OpsIterationSpeedSummary;
  readonly liveLocks: readonly CoordLockRecord[];
  readonly liveSessions: readonly CoordSessionRecord[];
  readonly metricSamples: readonly WorkMetricSampleRow[];
  readonly provenanceByTask: Readonly<Record<string, WorkTaskProvenanceRow>>;
  readonly provenanceRows: readonly WorkTaskProvenanceRow[];
  readonly qaArtifacts: readonly WorkQaArtifactRow[];
  readonly qaMediaByTask: Readonly<Record<string, OpsQaMediaSummary>>;
  readonly sessionCompletions?: readonly CoordSessionCompletionRecord[] | undefined;
}

export interface OpsAutonomyBaseStats {
  readonly agentFrictionCount: number;
  readonly autonomyRatePct?: number | null | undefined;
  readonly completedTasks: number;
  readonly firstPassQaPct: number | null;
  readonly intentAlignmentPct: number | null;
  readonly totalTasks: number;
}

export interface OpsPaginatedSlice <T> {
  readonly endIndex: number;
  readonly items: readonly T[];
  readonly page: number;
  readonly pageSize: number;
  readonly startIndex: number;
  readonly total: number;
  readonly totalPages: number;
}

export interface OpsAutonomyActionContext {
  readonly authToken?: string | undefined;
  readonly opsBaseUrl?: string | undefined;
  readonly repoRoot: string;
  readonly storePath?: string | undefined;
}

export interface OpsAutonomyActionResult {
  readonly handled: boolean;
  readonly message?: string | undefined;
  readonly nextPageSizes?: Readonly<Record<string, number>> | undefined;
  readonly nextPages?: Readonly<Record<string, number>> | undefined;
  readonly tone?: "error" | "ok" | "warn" | undefined;
}

export const sliceOpsPaginatedCollection = <T>(items: readonly T[], rawPage: number, rawPageSize: number): OpsPaginatedSlice<T> => {
  const total = items.length;
  const pageSize = clampOpsPageSize(rawPageSize);
  const totalPages = computeOpsTotalPages(total, pageSize);
  const page = clampOpsPage(rawPage, totalPages);
  const startIndex = computeOpsPageStart(page, pageSize, total);
  const endIndex = computeOpsPageEnd(page, pageSize, total);
  return { endIndex, "items": items.slice(startIndex, endIndex), page, pageSize, startIndex, total, totalPages };
};

const lookupLiveMetricValue = (metricName: string, alignedIdx: number, dims: OpsAutonomyDimensions, agentFrictionCount: number, latestSamples: ReadonlyMap<string, number>, iterationSpeed: OpsIterationSpeedSummary, consolidation: OpsConsolidationSummary | undefined = undefined, asyncVerify: OpsAsyncVerifySummary | undefined = undefined): number | null => {
  if (metricName === "aligned_autonomy_index_pct") {
    {
      return alignedIdx >= 0 ? alignedIdx : null;
    }
  }
  if (metricName === "intent_alignment_pct") {
    {
      return dims.intentAlignmentPct >= 0 ? dims.intentAlignmentPct : null;
    }
  }
  if (metricName === "first_pass_qa_pct") {
    {
      return dims.firstPassQaPct >= 0 ? dims.firstPassQaPct : null;
    }
  }
  if (metricName === "zero_prompt_closure_pct") {
    {
      return dims.zeroPromptClosurePct;
    }
  }
  if (metricName === "agent_friction_count") {
    {
      return agentFrictionCount;
    }
  }
  if (metricName === "iteration_speed_index_pct") {
    return iterationSpeed.speedIndexPct >= 0 ? iterationSpeed.speedIndexPct : null;
  }
  if (metricName === "iteration_trend_delta_pct") {
    return iterationSpeed.overallTrend !== "baseline" ? iterationSpeed.overallTrendDeltaPct : null;
  }
  if ((metricName === "iteration_merge_queue_p50_sec") || (metricName === "iteration_pre_commit_p50_sec") || (metricName === "iteration_worker_task_p50_sec")) {
    const wantLoop = metricName === "iteration_merge_queue_p50_sec" ? "merge_queue" : (metricName === "iteration_pre_commit_p50_sec" ? "pre_commit" : "worker_task");
    const found = iterationSpeed.loops.find(((lp) => lp.loopKind === wantLoop));
    if ((found !== undefined) && (found.p50Ms >= 0)) {
      return Math.round((found.p50Ms / 100)) / 10;
    }
    return null;
  }
  if (metricName === "power_density_score") {
    return consolidation !== undefined ? consolidation.powerDensityScore : null;
  }
  if (metricName === "dead_surface_count") {
    return consolidation !== undefined ? (consolidation.complexityVector.deadSurfaceCount + consolidation.complexityVector.uiDuplicationCount) : null;
  }
  if (metricName === "ui_duplication_count") {
    return consolidation !== undefined ? consolidation.complexityVector.uiDuplicationCount : null;
  }
  if (metricName === "command_surface_parsimony_pct") {
    return (consolidation !== undefined) && (consolidation.surfaceParsimony !== undefined) ? consolidation.surfaceParsimony.parsimonyPct : null;
  }
  if (metricName === "unjustified_package_scripts") {
    return (consolidation !== undefined) && (consolidation.surfaceParsimony !== undefined) ? (consolidation.surfaceParsimony.unjustifiedTotalCount + consolidation.surfaceParsimony.defectCount) : null;
  }
  if (metricName === "main_async_verify_health_pct") {
    return (asyncVerify !== undefined) && (asyncVerify.healthPct >= 0) ? asyncVerify.healthPct : null;
  }
  const s = latestSamples.get(metricName);
  return s !== undefined ? s : null;
};

export const collectOpsAutonomyData = async (session: LionRuntimeSession, storePath: string, stats: OpsAutonomyBaseStats, repoRoot: string = REPOSITORY): Promise<OpsAutonomySnapshotSlice> => {
  let provenanceRows: readonly WorkTaskProvenanceRow[] = [] as readonly WorkTaskProvenanceRow[];
  let rawGoals: readonly WorkGoalRow[] = [] as readonly WorkGoalRow[];
  let metricSamples: readonly WorkMetricSampleRow[] = [] as readonly WorkMetricSampleRow[];
  let goalFeedback: readonly WorkGoalFeedbackRow[] = [] as readonly WorkGoalFeedbackRow[];
  let qaArtifacts: readonly WorkQaArtifactRow[] = [] as readonly WorkQaArtifactRow[];
  let featureWiring: readonly WorkFeatureWiringRow[] = [] as readonly WorkFeatureWiringRow[];
  let iterationSpeed: OpsIterationSpeedSummary = summarizeIterationSpeed([]);
  try {
    iterationSpeed = readIterationSpeedSummary(storePath, 1000);
  } catch (_iterErr) {
    iterationSpeed = summarizeIterationSpeed([]);
  }
  let sessionCompletions: readonly CoordSessionCompletionRecord[] = [] as readonly CoordSessionCompletionRecord[];
  try {
    sessionCompletions = readCoordSessionCompletions(storePath, 25, false);
  } catch (_scReadErr) {
    sessionCompletions = [] as readonly CoordSessionCompletionRecord[];
  }
  try {
    {
      provenanceRows = await queryTaskProvenance(session);
    }
  } catch (_err) {
    {
      provenanceRows = [];
    }
  }
  try {
    {
      rawGoals = await queryWorkGoals(session);
    }
  } catch (_err) {
    {
      rawGoals = [];
    }
  }
  try {
    {
      metricSamples = await queryWorkMetricSamples(session);
    }
  } catch (_err) {
    {
      metricSamples = [];
    }
  }
  try {
    {
      goalFeedback = await queryWorkGoalFeedback(session);
    }
  } catch (_err) {
    {
      goalFeedback = [];
    }
  }
  try {
    {
      qaArtifacts = await queryWorkQaArtifacts(session);
    }
  } catch (_err) {
    {
      qaArtifacts = [];
    }
  }
  try {
    {
      featureWiring = await queryWorkFeatureWiring(session);
    }
  } catch (_err) {
    {
      featureWiring = [];
    }
  }
  let liveSessions: readonly CoordSessionRecord[] = [] as readonly CoordSessionRecord[];
  let liveLocks: readonly CoordLockRecord[] = [] as readonly CoordLockRecord[];
  let agentEvents: readonly CoordAgentEventRecord[] = [] as readonly CoordAgentEventRecord[];
  try {
    {
      const coord = readCoordSnapshot(storePath);
      liveSessions = coord.sessions;
      liveLocks = coord.locks;
      agentEvents = readCoordAgentEvents(storePath, 250);
    }
  } catch (_coordErr) {
    {
      liveSessions = [];
      liveLocks = [];
      agentEvents = [];
    }
  }
  const provenanceByTask: Record<string, WorkTaskProvenanceRow> = {  } as Record<string, WorkTaskProvenanceRow>;
  const mergedProvenanceRows: WorkTaskProvenanceRow[] = [] as WorkTaskProvenanceRow[];
  let derivedClosureTasks = 0;
  for (const row of provenanceRows) {
    {
      provenanceByTask[row.taskId] = row;
      mergedProvenanceRows.push(row);
    }
  }
  try {
    {
      const sqProvs = querySqliteTaskProvenance(storePath);
      for (const sr of sqProvs) {
        if (provenanceByTask[sr.taskId] === undefined) {
          {
            const normRow: WorkTaskProvenanceRow = { "enqueuedBy": sr.enqueuedBy, "goalId": sr.goalId, "originKind": normalizeTaskOriginKind(sr.originKind, "human"), "originRef": sr.originRef, "rationale": sr.rationale, "recordedMs": sr.recordedMs, "taskId": sr.taskId };
            provenanceByTask[normRow.taskId] = normRow;
            mergedProvenanceRows.push(normRow);
          }
        }
      }
    }
  } catch (_sqProvErr) {
    undefined;
  }
  provenanceRows = mergedProvenanceRows;
  for (const row of provenanceRows) {
    {
      if (((((row.originKind === "followup") || (row.originKind === "cleanup")) || (row.originKind === "wire_up")) || (row.originKind === "qa_capture")) || (row.originKind === "qa_fix")) {
        {
          derivedClosureTasks += 1;
        }
      }
    }
  }
  const qaMediaByTask: Record<string, OpsQaMediaSummary> = {  } as Record<string, OpsQaMediaSummary>;
  for (const art of qaArtifacts) {
    {
      const prev = qaMediaByTask[art.taskId];
      const url = `/api/ops/qa-media/${encodeURIComponent(art.relFile)}`;
      qaMediaByTask[art.taskId] = { "passed": (art.kind === "video" ? art.passed : (prev?.passed ?? art.passed)), "posterUrl": (art.kind === "poster" ? url : prev?.posterUrl), "summary": ((art.summary || prev?.summary) || ""), "videoUrl": (art.kind === "video" ? url : prev?.videoUrl) };
    }
  }
  const autonomyRatePct = (stats.autonomyRatePct !== undefined) && (stats.autonomyRatePct !== null) ? Math.max(0, Math.min(100, Math.round(stats.autonomyRatePct))) : (stats.totalTasks > 0 ? Math.min(100, Math.round(((stats.completedTasks * 100) / stats.totalTasks))) : 100);
  const attributedCount = (Object.keys(provenanceByTask)).length;
  const zeroPromptClosurePct = stats.totalTasks > 0 ? Math.min(100, Math.round(((Math.min(stats.totalTasks, (attributedCount + derivedClosureTasks)) * 100) / stats.totalTasks))) : 100;
  const intentAlignmentPct = stats.intentAlignmentPct !== null ? Math.round(stats.intentAlignmentPct) : -1;
  const firstPassQaPct = stats.firstPassQaPct !== null ? Math.round(stats.firstPassQaPct) : -1;
  const alignedAutonomyIndexPct = computeAlignedAutonomyIndexPct(intentAlignmentPct, firstPassQaPct, autonomyRatePct, zeroPromptClosurePct);
  const dimensions: OpsAutonomyDimensions = { "activeAgents": (liveSessions.filter(((s) => s.status !== "offline"))).length, autonomyRatePct, derivedClosureTasks, firstPassQaPct, intentAlignmentPct, "totalEvents": agentEvents.length, "totalTasks": stats.totalTasks, zeroPromptClosurePct };
  const latestSamples = new Map<string, number>();
  for (const s of metricSamples) {
    {
      if (!(latestSamples.has(s.metricName))) {
        {
          latestSamples.set(s.metricName, s.value);
        }
      }
    }
  }
  const fbCounts = new Map<string, number>();
  for (const f of goalFeedback) {
    {
      fbCounts.set(f.goalId, ((fbCounts.get(f.goalId) ?? 0) + 1));
    }
  }
  const mergedGoals = new Map<string, WorkGoalRow>();
  for (const seed of DEFAULT_AUTONOMY_GOALS) {
    {
      mergedGoals.set(seed.goalId, { "direction": seed.direction, "goalId": seed.goalId, "kind": seed.kind, "metricName": seed.metricName, "status": (seed.status ?? "active"), "targetValue": seed.targetValue, "title": seed.title, "updatedMs": (seed.updatedMs ?? 0) });
    }
  }
  for (const g of rawGoals) {
    {
      mergedGoals.set(g.goalId, g);
    }
  }
  let consolidation: OpsConsolidationSummary | undefined = undefined;
  try {
    consolidation = summarizeConsolidationStateCached(repoRoot, 30_000);
  } catch (_consErr) {
    consolidation = undefined;
  }
  let asyncVerify: OpsAsyncVerifySummary | undefined = undefined;
  try {
    asyncVerify = loadOpsAsyncVerifySummary(repoRoot, storePath);
  } catch (_avErr) {
    asyncVerify = undefined;
  }
  const goals: OpsGoalViewRow[] = (Array.from(mergedGoals.values())).map(((g) => ({ "currentValue": lookupLiveMetricValue(g.metricName, alignedAutonomyIndexPct, dimensions, stats.agentFrictionCount, latestSamples, iterationSpeed, consolidation, asyncVerify), "direction": g.direction, "feedbackCount": (fbCounts.get(g.goalId) ?? 0), "goalId": g.goalId, "kind": g.kind, "metricName": g.metricName, "status": g.status, "targetValue": g.targetValue, "title": g.title, "updatedMs": g.updatedMs })));
  return { agentEvents, alignedAutonomyIndexPct, asyncVerify, consolidation, dimensions, featureWiring, goalFeedback, goals, iterationSpeed, liveLocks, liveSessions, metricSamples, provenanceByTask, provenanceRows, qaArtifacts, qaMediaByTask, sessionCompletions };
};

const mimeForQaMedia = (filename: string): string => {
  if (filename.endsWith(".webm")) {
    {
      return "video/webm";
    }
  }
  if (filename.endsWith(".mp4")) {
    {
      return "video/mp4";
    }
  }
  if (filename.endsWith(".png")) {
    {
      return "image/png";
    }
  }
  if (filename.endsWith(".webp")) {
    {
      return "image/webp";
    }
  }
  return "application/octet-stream";
};

export const serveQaMediaAsset = (req: IncomingMessage, res: ServerResponse, repoRoot: string, storePath: string | undefined, rawFilename: string): boolean => {
  let decoded = rawFilename;
  try {
    {
      decoded = decodeURIComponent(rawFilename);
    }
  } catch (_err) {
    {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ "error": "Invalid QA media filename encoding" }));
      return true;
    }
  }
  if (!(isQaMediaFilenameAllowed(decoded))) {
    {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ "error": "Forbidden QA media filename" }));
      return true;
    }
  }
  const fullPath = join(resolveSharedQaMediaDir(repoRoot, storePath), decoded);
  if (!(existsSync(fullPath))) {
    {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ "error": `QA media not found: ${decoded}` }));
      return true;
    }
  }
  const st = statSync(fullPath);
  const total = st.size;
  const contentType = mimeForQaMedia(decoded);
  const rangeHeader = req.headers.range;
  if ((((typeof rangeHeader) === "string") && rangeHeader.startsWith("bytes=")) && (total > 0)) {
    {
      const parts = (rangeHeader.slice(6)).split("-");
      const rawStart = Number.parseInt((parts[0] ?? "0"), 10);
      const rawEnd = parts[1] && (parts[1].length > 0) ? Number.parseInt(parts[1], 10) : (total - 1);
      const start = clampHttpByteRangeStart((Number.isFinite(rawStart) ? rawStart : 0), total);
      const end = clampHttpByteRangeEnd(start, (Number.isFinite(rawEnd) ? rawEnd : (total - 1)), total);
      res.writeHead(206, { "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=60", "Content-Length": String(((end - start) + 1)), "Content-Range": `bytes ${start}-${end}/${total}`, "Content-Type": contentType, "X-Content-Type-Options": "nosniff" });
      (createReadStream(fullPath, { end, start })).pipe(res);
      return true;
    }
  }
  res.writeHead(200, { "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=60", "Content-Length": String(total), "Content-Type": contentType, "X-Content-Type-Options": "nosniff" });
  (createReadStream(fullPath)).pipe(res);
  return true;
};

export const handleOpsAutonomyAction = async (ctx: OpsAutonomyActionContext, action: Record<string, unknown>, currentPages: Readonly<Record<string, number>>, currentPageSizes: Readonly<Record<string, number>>, drafts: Record<string, unknown>): Promise<OpsAutonomyActionResult> => {
  const type = String((action.type ?? ""));
  if (type === "set-page") {
    {
      const key = (String((action.tableKey ?? ""))).trim();
      const page = Math.max(1, Math.floor((Number((action.page ?? 1)) || 1)));
      if (key.length === 0) {
        {
          return { "handled": true, "message": "Missing tableKey for pagination", "tone": "warn" };
        }
      }
      return { "handled": true, "nextPages": { ...(currentPages), [key]: page } };
    }
  }
  if (type === "set-page-size") {
    {
      const key = (String((action.tableKey ?? ""))).trim();
      const size = clampOpsPageSize(Math.floor((Number((action.pageSize ?? 20)) || 20)));
      if (key.length === 0) {
        {
          return { "handled": true, "message": "Missing tableKey for page size", "tone": "warn" };
        }
      }
      return { "handled": true, "nextPageSizes": { ...(currentPageSizes), [key]: size }, "nextPages": { ...(currentPages), [key]: 1 } };
    }
  }
  if (type === "upsert-goal") {
    {
      const rawId = (String(((action.goalId ?? drafts.goalId) ?? ""))).trim();
      const title = (String(((action.title ?? drafts.goalTitle) ?? ""))).trim();
      const metricName = (String(((action.metricName ?? drafts.goalMetricName) ?? rawId))).trim();
      const targetValue = Number(((action.targetValue ?? drafts.goalTargetValue) ?? 100));
      const dirRaw = (String(((action.direction ?? drafts.goalDirection) ?? "up"))).trim();
      const direction: WorkGoalDirection = (dirRaw === "down") || (dirRaw === "target") ? dirRaw : "up";
      if (title.length === 0) {
        {
          return { "handled": true, "message": "Goal title is required", "tone": "warn" };
        }
      }
      const goalId = rawId.length > 0 ? sanitizeBranchSegment(rawId) : `goal-${Date.now()}`;
      await withSharedQueueRetry(ctx.repoRoot, ctx.storePath, (async (h) => {
  return await upsertWorkGoal(h.session, { direction, goalId, "kind": "operator", "metricName": (metricName.length > 0 ? metricName : goalId), "status": "active", "targetValue": (Number.isFinite(targetValue) ? targetValue : 100), title });
}));
      return { "handled": true, "message": `Saved Mission Control goal "${goalId}"`, "tone": "ok" };
    }
  }
  if (type === "goal-feedback") {
    {
      const goalId = (String(((action.goalId ?? drafts.goalFeedbackGoalId) ?? "aligned-autonomy-100"))).trim();
      const actRaw = (String(((action.feedbackAction ?? drafts.goalFeedbackAction) ?? "endorse"))).trim();
      const fbAction: WorkGoalFeedbackAction = ((((actRaw === "adjust_target") || (actRaw === "boost_priority")) || (actRaw === "pause")) || (actRaw === "resume")) || (actRaw === "steer_intent") ? actRaw : "endorse";
      const note = (String(((action.note ?? drafts.goalFeedbackNote) ?? `Operator ${fbAction} on ${goalId}`))).trim();
      const targetRaw = action.targetOverride ?? drafts.goalFeedbackTarget;
      const targetOverride = (targetRaw !== undefined) && (((String(targetRaw)).trim()).length > 0) ? Number(targetRaw) : undefined;
      await withSharedQueueRetry(ctx.repoRoot, ctx.storePath, (async (h) => {
  return await recordWorkGoalFeedback(h.session, { "action": fbAction, goalId, "note": (note.length > 0 ? note : `Operator ${fbAction} on ${goalId}`), "targetOverride": ((targetOverride !== undefined) && Number.isFinite(targetOverride) ? targetOverride : undefined) });
}));
      return { "handled": true, "message": `Recorded ${fbAction} feedback on goal "${goalId}" (injected into worker prompts)`, "tone": "ok" };
    }
  }
  if (type === "hill-climb-goal") {
    {
      const goalId = (String((action.goalId ?? "aligned-autonomy-100"))).trim();
      const goalTitle = (String((action.title ?? goalId))).trim();
      const metricName = (String((action.metricName ?? goalId))).trim();
      const taskId = `goal-${(sanitizeBranchSegment(goalId)).slice(0, 28)}-${(String(Date.now())).slice(-5)}`;
      await withSharedQueueRetry(ctx.repoRoot, ctx.storePath, (async (h) => {
  return await enqueueWorkTask(h.session, { "createdAtMs": Date.now(), "id": taskId, "magnitude": "M", "provenance": { "enqueuedBy": "mission-control-goal", goalId, "originKind": "metric_hill_climb", "originRef": goalId, "rationale": `Hill-climb Mission Control goal ${goalId} (${metricName})` }, "title": `Hill-climb goal ${goalId} (${metricName}): ${goalTitle}` });
}));
      return { "handled": true, "message": `Enqueued hill-climbing task ${taskId} traced to goal "${goalId}"`, "tone": "ok" };
    }
  }
  if (type === "capture-qa-video") {
    {
      const taskId = (String((action.taskId ?? ""))).trim();
      const epoch = Math.max(1, Math.floor((Number((action.epoch ?? 1)) || 1)));
      const commitSha = (String((action.commitSha ?? "head"))).trim();
      const surface = (String((action.surface ?? "ops"))).trim();
      const targetUrl = ((typeof action.targetUrl) === "string") && ((action.targetUrl.trim()).length > 0) ? action.targetUrl.trim() : undefined;
      if (taskId.length === 0) {
        {
          return { "handled": true, "message": "Missing taskId for QA video capture", "tone": "warn" };
        }
      }
      const res = await withSharedQueueRetry(ctx.repoRoot, ctx.storePath, (async (h) => captureQaVideoForTask(h.session, { "authToken": ctx.authToken, commitSha, epoch, "opsBaseUrl": ctx.opsBaseUrl, "repoRoot": ctx.repoRoot, "storePath": ctx.storePath, surface, targetUrl, taskId })));
      return { "handled": true, "message": (res.passed ? `Captured QA video ${res.videoFile ?? ""} for ${taskId} (0 errors)` : `QA capture FAILED for ${taskId}${res.fixTaskId ? ` — auto-enqueued ${res.fixTaskId}` : ""}`), "tone": (res.passed ? "ok" : "warn") };
    }
  }
  if (type === "optimize-iteration-bottleneck") {
    const loopKind = (String((action.loopKind ?? "merge_queue"))).trim();
    const phase = (String((action.phase ?? "total"))).trim();
    const p50Ms = Number((action.p50Ms ?? 0));
    const sharePct = Number((action.loopSharePct ?? 0));
    const targetKey = `${loopKind}:${phase}`;
    const taskId = `speed-${(sanitizeBranchSegment(targetKey)).slice(0, 28)}-${(String(Date.now())).slice(-5)}`;
    const secLabel = p50Ms > 0 ? `${Math.round((p50Ms / 100)) / 10}s` : "measured";
    await withSharedQueueRetry(ctx.repoRoot, ctx.storePath, (async (h) => await enqueueWorkTask(h.session, { "createdAtMs": Date.now(), "id": taskId, "magnitude": "M", "provenance": { "enqueuedBy": "mission-control-velocity", "goalId": "iteration-speed-fast", "originKind": "metric_hill_climb", "originRef": targetKey, "rationale": `Optimize iteration bottleneck ${targetKey} (median ${secLabel}, ${sharePct}% of loop) to improve iteration speeds over time` }, "title": `Accelerate iteration bottleneck ${targetKey} (median ${secLabel}, ${sharePct}% share)` })));
    return { "handled": true, "message": `Enqueued velocity task ${taskId} targeting bottleneck ${targetKey}`, "tone": "ok" };
  }
  return { "handled": false };
};
