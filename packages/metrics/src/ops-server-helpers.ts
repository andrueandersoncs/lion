/**
 * Leaf helpers extracted from ops-server for branch-isolated safety actions (prune-branch, prune-closed-merge-items, queue-branch, enqueue-research-merge, discard-research-branch), managed subprocess supervision, queue/inbox action dispatch, and Mission Control HTTP API routing.
 */

import type { ChildProcess } from "node:child_process";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { resolve, sep } from "node:path";
import type { UiNode } from "@lionlang/ui/types";
import { Effect } from "effect";
import { shouldKeepDetachedChildOnShutdown } from "./datalog-rpc.ts";
import {
  gitExec,
  isExternalMergeQueueLockActive,
  resolveGitSha,
} from "./merge-queue-cli.ts";
import {
  normalizeBranchSlug,
  pruneMergedResearchBranches,
  pruneStaleTempWorktrees,
} from "./merge-queue-recovery.ts";
import {
  addUserPrinciple,
  adoptUserPrinciple,
  dismissUserPrinciple,
  flagLandedTask,
  readQaCommitFullDiff,
  recordIntentSignal,
  toggleUserPrinciple,
} from "./ops-alignment.ts";
import {
  serveQaMediaAsset,
  sliceOpsPaginatedCollection,
} from "./ops-autonomy-data.ts";
import {
  readDetachedLogTailLines,
  saveDetachedProcsState,
  spawnDetachedOpsProcess,
  terminateManagedProcess,
} from "./ops-detached-procs.ts";
import {
  classifyRejectedMergeItem,
  DEFAULT_AUTO_DRAIN_FAST_FAIL_MS,
  DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES,
  dismissOpsToast,
  isLockedOpsDraftField,
  isSafeOpsDocRelPath,
  nextAutoDrainFastFailureStreak,
  shouldEvictManagedProc,
  shouldTripAutoDrainCircuitBreaker,
  validateInboxUrl,
  WORKER_STARTUP_GRACE_MS,
} from "./ops-kernel.ts";
import {
  clearOpsBranchCache,
  type OpsManagedProcess,
  type OpsSnapshot,
  type OpsWorkerBranchDetail,
  readResearchInbox,
} from "./ops-snapshot.ts";
import {
  archiveWorkerRunReportFiles,
  type OpsAutonomyState,
  type OpsUiState,
  parseOpsQueryTab,
  readOpsRequestBody as readRequestBody,
  resolveOpsActionMeta,
  sendOpsJson as sendJson,
  sendOpsStaticAsset,
  writeInboxItems,
  writeOpsSseHandshake,
} from "./ops-ui.ts";
import { reconcileOpsZeroClickAutonomyTick } from "./ops-zero-click-autonomy.ts";
import {
  type SharedQueueSessionHandle,
  withSharedQueueRetry,
} from "./queue-cli.ts";
import {
  hydrateResearchLeadMetadata,
  parseRelatedUrlsText,
} from "./research-execute.ts";
import { promoteRoadmapCandidatesToQueue } from "./research-promote.ts";
import { assertBranchIsolatedSafety } from "./research-runner-kernel.ts";
import { reconcileZombieResearchRuns } from "./research-watchdog.ts";
import {
  advanceWorkClock,
  enqueueMergeItem,
  enqueueWorkTask,
  expediteWorkTask,
  normalizeTaskOriginKind,
  queryRows,
  releaseWorkLease,
  reopenWorkTaskForRetry,
  unexpediteWorkTask,
} from "./work-queue.ts";
import { reconcileAutonomousTraceMemoriesOnSession } from "./worker-memory-loop.ts";

export interface ManagedProcRecord {
  child: ChildProcess | null;
  command: string;
  detached?: boolean | undefined;
  exitCode: number | null;
  id: string;
  kind: "digest" | "merge-queue" | "research" | "scout" | "worker";
  logLines: string[];
  logPath?: string | undefined;
  pid: number | undefined;
  requestedSlots?: number | undefined;
  startedAt: string;
  startedAtMs?: number | undefined;
  status: "exited" | "running" | "stopped";
}

export interface OpsManagedSpawnContext {
  readonly broadcastUi: () => unknown;
  readonly buildCurrentSnapshot: () => Promise<OpsSnapshot>;
  readonly getLatestSnap: () => OpsSnapshot;
  readonly nextProcId: (kind: ManagedProcRecord["kind"]) => string;
  readonly onProcessExit?:
    | ((rec: ManagedProcRecord, elapsedMs: number) => void)
    | undefined;
  readonly procs: ManagedProcRecord[];
  readonly repoRoot: string;
  readonly reportSubagent: (
    id: string,
    state: "completed" | "error" | "inferring",
    label: string
  ) => void;
  readonly setLatestSnap: (snap: OpsSnapshot) => void;
  readonly snapshotProcs: () => readonly OpsManagedProcess[];
  readonly sseClients: ReadonlyMap<ServerResponse, OpsUiState["activeTab"]>;
}

export interface OpsQueueInboxActionContext {
  readonly drafts: OpsUiState["drafts"];
  readonly repoRoot: string;
  readonly storePath: string | undefined;
}

export interface OpsHttpApiRouteContext {
  readonly broadcastUi: (tab?: OpsUiState["activeTab"]) => UiNode | undefined;
  readonly buildCurrentSnapshot: () => Promise<OpsSnapshot>;
  readonly getRev: () => number;
  readonly getUiState: () => OpsUiState;
  readonly handleAction: (
    action: Record<string, unknown>,
    value: unknown
  ) => Promise<string>;
  readonly renderForTab: (tab: OpsUiState["activeTab"]) => UiNode;
  readonly repoRoot: string;
  readonly setLatestSnap: (snap: OpsSnapshot) => void;
  readonly setToast: (message: string, tone: "error" | "ok") => void;
  readonly sseClients: Map<ServerResponse, OpsUiState["activeTab"]>;
  readonly storePath?: string | undefined;
}

export interface OpsShutdownContext {
  readonly clearOsc7501: () => void;
  readonly closeReplica: () => void;
  readonly detachedProcsStatePath?: string | undefined;
  readonly pollTimer: ReturnType<typeof setInterval> | undefined;
  readonly preserveTokenOnClose: boolean;
  readonly procs: readonly ManagedProcRecord[];
  readonly server: Server;
  readonly sseClients: Map<ServerResponse, OpsUiState["activeTab"]>;
  readonly timers: readonly (ReturnType<typeof setTimeout> | undefined)[];
  readonly tokenFilePath: string;
}

/** Per-repo timestamp throttle (5 min) so background temp-worktree hygiene never runs git worktree list on every 2.5s tick. */
const LAST_TEMP_WT_HYGIENE_MS: Map<string, number> = new Map<string, number>();

/** Spawns one detached file-logged Mission Control child process (`bun <args>`) with clean git env, bounded ring-buffer log tailing, OSC 7501 status reporting, and throttled SSE broadcasts so hot-reloads never kill active workers, mergers, or research runs. */
export const spawnOpsManagedProcess = (
  ctx: OpsManagedSpawnContext,
  kind: ManagedProcRecord["kind"],
  args: readonly string[],
  requestedSlots: number | undefined = undefined
): ManagedProcRecord => {
  const id = ctx.nextProcId(kind);
  const cmdText = `bun ${args.join(" ")}`;
  const spawned = spawnDetachedOpsProcess(ctx.repoRoot, id, args);
  const child = spawned.child;
  const logPath = spawned.logPath;
  const rec = {
    child,
    command: cmdText,
    detached: true,
    exitCode: null,
    id,
    kind,
    logLines: [`[started] ${cmdText}`],
    logPath,
    pid: child.pid,
    requestedSlots,
    startedAt: new Date().toISOString(),
    startedAtMs: Date.now(),
    status: "running",
  } as ManagedProcRecord;
  ctx.procs.unshift(rec);
  trimManagedProcs(ctx.procs, 20);
  ctx.reportSubagent(id, "inferring", cmdText);
  const startedMs = Date.now();
  const syncTail = () => {
    const tail = readDetachedLogTailLines(logPath, 80);
    if (tail.length > 0) {
      rec.logLines = tail;
      return true;
    }
    return false;
  };
  const tailTimer = setInterval(() => {
    if (rec.status === "running" && ctx.sseClients.size > 0 && syncTail()) {
      ctx.setLatestSnap({
        ...ctx.getLatestSnap(),
        processes: ctx.snapshotProcs(),
      });
      ctx.broadcastUi();
    }
  }, 500);
  if (tailTimer.unref !== undefined) {
    tailTimer.unref();
  }
  child.on("close", (code: number | null) => {
    clearInterval(tailTimer);
    syncTail();
    rec.child = null;
    rec.exitCode = code;
    if (rec.status === "running") {
      rec.status = "exited";
    }
    trimManagedProcs(ctx.procs, 20);
    rec.logLines.push(`[exited code=${code ?? -1}]`);
    ctx.reportSubagent(id, code === 0 ? "completed" : "error", cmdText);
    if (ctx.onProcessExit !== undefined) {
      ctx.onProcessExit(rec, Date.now() - startedMs);
    }
    return ctx.buildCurrentSnapshot().then((s: OpsSnapshot) => {
      ctx.setLatestSnap(s);
      return ctx.broadcastUi();
    });
  });
  return rec;
};

/** Updates the Mission Control auto-drain fast-crash circuit breaker on managed worker exit: resets on clean or sustained runs, increments streak on fast crashes, and trips autoDrainWorkers with the last crash line once DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES is reached. */
export const applyOpsWorkerExitCircuitBreaker = (
  autonomy: OpsAutonomyState,
  rec: ManagedProcRecord,
  elapsedMs: number
): {
  readonly autonomy: OpsAutonomyState;
  readonly toast?:
    | { readonly message: string; readonly tone: "error" }
    | undefined;
} => {
  if (rec.kind !== "worker") {
    return { autonomy };
  }
  return applyOpsManagedExitCircuitBreaker(autonomy, rec, elapsedMs);
};

/** Updates Mission Control's fast-crash circuit breaker across all managed autonomous loops (worker, research, scout, merge-queue): resets streak on clean or sustained runs, increments on fast crashes, records last diagnostic line + timestamp, and surfaces a single toast when tripping. */
export const applyOpsManagedExitCircuitBreaker = (
  autonomy: OpsAutonomyState,
  rec: ManagedProcRecord,
  elapsedMs: number,
  nowMs: number = Date.now()
): {
  readonly autonomy: OpsAutonomyState;
  readonly toast?:
    | { readonly message: string; readonly tone: "error" }
    | undefined;
} => {
  const kind = rec.kind;
  if (
    kind !== "worker" &&
    kind !== "research" &&
    kind !== "scout" &&
    kind !== "merge-queue"
  ) {
    return { autonomy };
  }
  const code = rec.exitCode ?? 1;
  const tailLines = rec.logLines.filter(
    (l) => !(l.startsWith("[started]") || l.startsWith("[exited"))
  );
  const lastLine =
    tailLines[tailLines.length - 1] ?? `${kind} exited code ${code}`;
  if (kind === "worker") {
    const prevFails = autonomy.autoDrainFastFailures ?? 0;
    const nextFails = nextAutoDrainFastFailureStreak(
      prevFails,
      code,
      elapsedMs,
      DEFAULT_AUTO_DRAIN_FAST_FAIL_MS
    );
    const tripped = shouldTripAutoDrainCircuitBreaker(
      nextFails,
      DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES
    );
    const crashSummary = nextFails > 0 ? lastLine.slice(0, 220) : "";
    const nextAuto = {
      ...autonomy,
      autoDrainCircuitTripped: tripped,
      autoDrainFastFailures: nextFails,
      autoDrainLastCrash: crashSummary,
      autoDrainWorkers: tripped ? false : autonomy.autoDrainWorkers,
    };
    if (tripped) {
      return {
        autonomy: nextAuto,
        toast: {
          message: `Auto-drain circuit breaker tripped after ${nextFails} fast worker crashes: ${crashSummary}`,
          tone: "error",
        },
      };
    }
    return { autonomy: nextAuto };
  }
  if (kind === "research" || kind === "scout") {
    const prevFails = autonomy.researchFastFailures ?? 0;
    const nextFails = nextAutoDrainFastFailureStreak(
      prevFails,
      code,
      elapsedMs,
      DEFAULT_AUTO_DRAIN_FAST_FAIL_MS
    );
    const tripped = shouldTripAutoDrainCircuitBreaker(
      nextFails,
      DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES
    );
    const crashSummary = nextFails > 0 ? lastLine.slice(0, 220) : "";
    const nextAuto = {
      ...autonomy,
      lastResearchCrashAtMs: nextFails > 0 ? nowMs : 0,
      researchCircuitTripped: tripped,
      researchFastFailures: nextFails,
      researchLastCrash: crashSummary,
    };
    if (tripped) {
      return {
        autonomy: nextAuto,
        toast: {
          message: `Research loop paused for 5m auto-recovery after ${nextFails} fast failures: ${crashSummary}`,
          tone: "error",
        },
      };
    }
    return { autonomy: nextAuto };
  }
  const prevMergeFails = autonomy.mergeFastFailures ?? 0;
  const nextMergeFails = nextAutoDrainFastFailureStreak(
    prevMergeFails,
    code,
    elapsedMs,
    DEFAULT_AUTO_DRAIN_FAST_FAIL_MS
  );
  const mergeTripped = shouldTripAutoDrainCircuitBreaker(
    nextMergeFails,
    DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES
  );
  const mergeSummary = nextMergeFails > 0 ? lastLine.slice(0, 220) : "";
  const nextMergeAuto = {
    ...autonomy,
    lastMergeCrashAtMs: nextMergeFails > 0 ? nowMs : 0,
    mergeCircuitTripped: mergeTripped,
    mergeFastFailures: nextMergeFails,
    mergeLastCrash: mergeSummary,
  };
  if (mergeTripped) {
    return {
      autonomy: nextMergeAuto,
      toast: {
        message: `Merge-queue loop paused for 5m auto-recovery after ${nextMergeFails} fast failures: ${mergeSummary}`,
        tone: "error",
      },
    };
  }
  return { autonomy: nextMergeAuto };
};

/** Handles Mission Control queue mutations and inbox management actions (enqueue-task, release-task, advance-clock, promote-candidate, promote-run, remove-inbox-lead, queue-scout-lead). */
export const runOpsQueueAndInboxActions = async (
  ctx: OpsQueueInboxActionContext,
  type: string,
  action: Record<string, unknown>
): Promise<
  | {
      readonly drafts?: OpsUiState["drafts"] | undefined;
      readonly message: string;
    }
  | undefined
> => {
  if (type === "enqueue-task") {
    const d = ctx.drafts;
    const tid = d.taskId.trim();
    const ttl = d.taskTitle.trim();
    if (tid.length === 0 || ttl.length === 0) {
      throw new Error("Task ID and Title are required to enqueue a task.");
    }
    const deps = d.taskBlockedBy
      .split(",")
      .map((s: string) => s.trim())
      .filter((s: string) => s.length > 0);
    const mag = d.taskMagnitude as "XS" | "S" | "M" | "L" | "P-N";
    await withSharedQueueRetry(
      ctx.repoRoot,
      ctx.storePath,
      async (h: SharedQueueSessionHandle) =>
        await enqueueWorkTask(h.session, {
          blockedBy: deps,
          createdAtMs: Date.now(),
          id: tid,
          magnitude: mag,
          provenance: {
            enqueuedBy: "mission-control-operator",
            goalId: d.taskGoalId ?? "aligned-autonomy-100",
            originKind: normalizeTaskOriginKind(d.taskOriginKind, "human"),
            originRef:
              d.taskOriginRef !== undefined && d.taskOriginRef.trim().length > 0
                ? d.taskOriginRef.trim()
                : "ops-ui",
            rationale:
              d.taskRationale !== undefined && d.taskRationale.trim().length > 0
                ? d.taskRationale.trim()
                : ttl,
          },
          title: ttl,
        })
    );
    return {
      drafts: {
        ...d,
        taskBlockedBy: "",
        taskGoalId: "aligned-autonomy-100",
        taskId: "",
        taskMagnitude: "M",
        taskOriginKind: "human",
        taskOriginRef: "",
        taskRationale: "",
        taskTitle: "",
      },
      message: `Enqueued task ${tid} [${mag}]`,
    };
  }
  if (type === "expedite-task") {
    const tid = String(action["taskId"] ?? "");
    const reason = String(action["reason"] ?? "operator");
    await withSharedQueueRetry(
      ctx.repoRoot,
      ctx.storePath,
      async (h: SharedQueueSessionHandle) =>
        await expediteWorkTask(h.session, tid, reason)
    );
    return { message: `Expedited task ${tid} (starvation-free priority lane)` };
  }
  if (type === "unexpedite-task") {
    const tid = String(action["taskId"] ?? "");
    await withSharedQueueRetry(
      ctx.repoRoot,
      ctx.storePath,
      async (h: SharedQueueSessionHandle) =>
        await unexpediteWorkTask(h.session, tid)
    );
    return {
      message: `Returned task ${tid} to standard oldest-first FIFO lane`,
    };
  }
  if (type === "release-task") {
    const tid = String(action["taskId"] ?? "");
    const aid = String(action["agentId"] ?? "");
    const ep = Number(action["epoch"] ?? 1);
    await withSharedQueueRetry(
      ctx.repoRoot,
      ctx.storePath,
      async (h: SharedQueueSessionHandle) =>
        await releaseWorkLease(h.session, {
          agentId: aid,
          epoch: ep,
          taskId: tid,
        })
    );
    return { message: `Released lease on ${tid} (epoch ${ep})` };
  }
  if (type === "advance-clock") {
    const nowMs = Date.now();
    await withSharedQueueRetry(
      ctx.repoRoot,
      ctx.storePath,
      async (h: SharedQueueSessionHandle) =>
        await advanceWorkClock(h.session, nowMs)
    );
    return { message: `Advanced work/clock to ${nowMs}` };
  }
  if (type === "promote-candidate" || type === "promote-run") {
    const candId =
      typeof action["candidateId"] === "string"
        ? (action["candidateId"] as string)
        : undefined;
    const runId =
      typeof action["runId"] === "string"
        ? (action["runId"] as string)
        : undefined;
    const rep = await promoteRoadmapCandidatesToQueue({
      candidateIds: candId === undefined ? [] : [candId],
      dryRun: false,
      repoRoot: ctx.repoRoot,
      runId,
      storePath: ctx.storePath,
    });
    return {
      message: `Promoted ${rep.enqueuedCount} candidate(s) into work queue (skipped ${rep.skippedCount})`,
    };
  }
  if (type === "remove-inbox-lead") {
    const lid = String(action["leadId"] ?? "");
    const kept = readResearchInbox(ctx.repoRoot).filter(
      (it: OpsSnapshot["inboxItems"][number]) => it.id !== lid
    );
    writeInboxItems(ctx.repoRoot, kept);
    return { message: `Removed inbox lead ${lid}` };
  }
  if (type === "queue-scout-lead") {
    const rawUrl = String(action["url"] ?? "").trim();
    if (!validateInboxUrl(rawUrl)) {
      throw new Error(
        "Scout lead URL must be a valid http:// or https:// URL."
      );
    }
    const title = String(action["title"] ?? rawUrl);
    const dom = String(action["domain"] ?? "pl_compilers");
    const lvl = String(action["level"] ?? "system");
    const existing = readResearchInbox(ctx.repoRoot);
    const nextId = `inbox-${Date.now()}`;
    const nextItems = existing.concat([
      {
        addedAt: new Date().toISOString(),
        domain: dom,
        id: nextId,
        level: lvl,
        notes: "Promoted from Harvested Scout Leads in Mission Control",
        title,
        url: rawUrl,
      },
    ]);
    writeInboxItems(ctx.repoRoot, nextItems);
    return { message: `Added scout lead to Research Inbox: ${title}` };
  }
  if (type === "autofill-inbox-url") {
    const d = ctx.drafts;
    const rawUrl = d.inboxUrl.trim();
    if (!validateInboxUrl(rawUrl)) {
      throw new Error(
        "Enter a valid http:// or https:// URL before auto-filling metadata."
      );
    }
    const meta = await hydrateResearchLeadMetadata(
      rawUrl,
      "",
      d.inboxDomain,
      d.inboxLevel
    );
    return {
      drafts: {
        ...d,
        inboxDomain: meta.domain,
        inboxLevel: meta.level,
        inboxTitle: meta.title,
        inboxUrl: meta.url,
      },
      message: `Auto-filled metadata: ${meta.title}`,
    };
  }
  if (type === "add-inbox-lead") {
    const d = ctx.drafts;
    const rawUrl = d.inboxUrl.trim();
    if (!validateInboxUrl(rawUrl)) {
      throw new Error(
        "Inbox URL must be a valid http:// or https:// URL without spaces."
      );
    }
    let title: string = d.inboxTitle.trim();
    let dom: string = d.inboxDomain;
    let lvl: string = d.inboxLevel;
    let finalUrl: string = rawUrl;
    if (title.length === 0 || title === rawUrl) {
      const meta = await hydrateResearchLeadMetadata(rawUrl, "", dom, lvl);
      title = meta.title;
      dom = meta.domain;
      lvl = meta.level;
      finalUrl = meta.url;
    }
    const existing = readResearchInbox(ctx.repoRoot);
    const nextId = `inbox-${Date.now()}`;
    const relUrls = parseRelatedUrlsText(d.inboxRelatedUrls ?? "");
    const nextItems = existing.concat([
      {
        addedAt: new Date().toISOString(),
        domain: dom,
        id: nextId,
        level: lvl,
        notes: d.inboxNotes,
        relatedUrls: relUrls.length > 0 ? relUrls : undefined,
        status: "pending",
        title,
        url: finalUrl,
      },
    ]);
    writeInboxItems(ctx.repoRoot, nextItems);
    return {
      drafts: {
        ...d,
        inboxNotes: "",
        inboxRelatedUrls: "",
        inboxTitle: "",
        inboxUrl: "",
      },
      message: `Added inbox lead: ${title}`,
    };
  }
  return undefined;
};

/** Dispatches authenticated Mission Control HTTP API routes (/api/ops/snapshot, /api/ops/ui, /api/ops/events, /api/ops/qa-diff, /api/ops/doc/*, /api/ops/action, and 404). */
export const handleOpsHttpApiRoute = async (
  ctx: OpsHttpApiRouteContext,
  req: IncomingMessage,
  res: ServerResponse,
  rawUrl: string,
  pathOnly: string,
  reqMethod: string,
  corsHeaderOrigin: string | undefined
): Promise<void> => {
  if (reqMethod === "GET" && pathOnly.startsWith("/api/ops/qa-media/")) {
    serveQaMediaAsset(
      req,
      res,
      ctx.repoRoot,
      ctx.storePath,
      pathOnly.slice(18)
    );
    return;
  }
  if (reqMethod === "GET" && pathOnly === "/api/ops/collection") {
    const qIdx = rawUrl.indexOf("?");
    const qs = new URLSearchParams(qIdx >= 0 ? rawUrl.slice(qIdx + 1) : "");
    const name = qs.get("name") ?? "tasks";
    const page = Number(qs.get("page") ?? "1");
    const pageSize = Number(qs.get("pageSize") ?? "20");
    const snap = await ctx.buildCurrentSnapshot();
    const ad = snap.autonomyData;
    const list =
      name === "tasks"
        ? snap.tasks
        : name === "mergeItems"
          ? snap.mergeItems
          : name === "workerRuns"
            ? snap.workerRuns
            : name === "telemetry"
              ? snap.telemetry
              : name === "frictionEvents"
                ? snap.frictionEvents
                : name === "sessions"
                  ? ad === undefined
                    ? []
                    : ad.liveSessions
                  : name === "events"
                    ? ad === undefined
                      ? []
                      : ad.agentEvents
                    : name === "goals"
                      ? ad === undefined
                        ? []
                        : ad.goals
                      : name === "goalFeedback"
                        ? ad === undefined
                          ? []
                          : ad.goalFeedback
                        : name === "qaArtifacts"
                          ? ad === undefined
                            ? []
                            : ad.qaArtifacts
                          : snap.tasks;
    sendJson(
      res,
      200,
      sliceOpsPaginatedCollection(list as readonly unknown[], page, pageSize),
      corsHeaderOrigin
    );
    return;
  }
  if (reqMethod === "GET" && pathOnly === "/api/ops/qa-diff") {
    const qIdx = rawUrl.indexOf("?");
    const rawSha =
      qIdx >= 0
        ? (new URLSearchParams(rawUrl.slice(qIdx + 1)).get("sha") ?? "")
        : "";
    const diffRes = readQaCommitFullDiff(ctx.repoRoot, rawSha);
    if (diffRes.status !== 200) {
      sendJson(
        res,
        diffRes.status,
        { error: diffRes.error ?? "Unavailable" },
        corsHeaderOrigin
      );
      return;
    }
    sendOpsStaticAsset(res, "text/plain; charset=utf-8", diffRes.diff);
    return;
  }
  if (reqMethod === "GET" && pathOnly.startsWith("/api/ops/doc/")) {
    const rel = pathOnly.slice(13);
    if (!isSafeOpsDocRelPath(rel)) {
      sendJson(
        res,
        400,
        { error: "Invalid docs asset path." },
        corsHeaderOrigin
      );
      return;
    }
    const docsRoot = resolve(ctx.repoRoot, "docs");
    const target = resolve(docsRoot, rel);
    if (!target.startsWith(`${docsRoot}${sep}`)) {
      sendJson(
        res,
        400,
        { error: "Docs asset escapes docs/ root." },
        corsHeaderOrigin
      );
      return;
    }
    if (!existsSync(target)) {
      sendJson(
        res,
        404,
        { error: `Docs file not found: docs/${rel}` },
        corsHeaderOrigin
      );
      return;
    }
    const ct = rel.endsWith(".html")
      ? "text/html; charset=utf-8"
      : rel.endsWith(".css")
        ? "text/css; charset=utf-8"
        : rel.endsWith(".js")
          ? "application/javascript; charset=utf-8"
          : "image/svg+xml";
    sendOpsStaticAsset(res, ct, readFileSync(target, "utf8"));
    return;
  }
  if (reqMethod === "GET" && pathOnly === "/api/ops/snapshot") {
    const snap = await ctx.buildCurrentSnapshot();
    ctx.setLatestSnap(snap);
    sendJson(res, 200, snap, corsHeaderOrigin);
    return;
  }
  if (reqMethod === "GET" && pathOnly === "/api/ops/ui") {
    const reqTab = parseOpsQueryTab(rawUrl) ?? ctx.getUiState().activeTab;
    const snap = await ctx.buildCurrentSnapshot();
    ctx.setLatestSnap(snap);
    sendJson(
      res,
      200,
      { activeTab: reqTab, rev: ctx.getRev(), tree: ctx.renderForTab(reqTab) },
      corsHeaderOrigin
    );
    return;
  }
  if (reqMethod === "GET" && pathOnly === "/api/ops/events") {
    const clientTab = parseOpsQueryTab(rawUrl) ?? ctx.getUiState().activeTab;
    ctx.sseClients.set(res, clientTab);
    writeOpsSseHandshake(
      res,
      clientTab,
      ctx.getRev(),
      ctx.renderForTab(clientTab)
    );
    req.on("close", () => ctx.sseClients.delete(res));
    return;
  }
  if (reqMethod === "POST" && pathOnly === "/api/ops/action") {
    if (req.headers["x-lion-ops"] !== "1") {
      sendJson(
        res,
        403,
        { error: "Missing X-Lion-Ops: 1 CSRF header." },
        corsHeaderOrigin
      );
      return;
    }
    const queryTab = parseOpsQueryTab(rawUrl);
    const rawBody = await readRequestBody(req);
    const parsed = JSON.parse(rawBody) as {
      readonly action?: Record<string, unknown>;
      readonly value?: unknown;
    };
    const act = parsed.action ?? {};
    const actType = String(act["type"] ?? "");
    try {
      const msg = await ctx.handleAction(act, parsed.value);
      if (actType === "update-draft" && act["debounce"] === true) {
        sendJson(
          res,
          200,
          { message: msg, ok: true, rev: ctx.getRev() },
          corsHeaderOrigin
        );
        return;
      }
      const meta = resolveOpsActionMeta(
        actType,
        queryTab,
        ctx.getUiState().activeTab
      );
      if (meta.showToast) {
        ctx.setToast(msg, "ok");
      }
      const responseTab = meta.responseTab;
      const tree =
        actType === "set-tab"
          ? ctx.renderForTab(responseTab)
          : ctx.broadcastUi(responseTab);
      sendJson(
        res,
        200,
        {
          activeTab: responseTab,
          message: msg,
          ok: true,
          rev: ctx.getRev(),
          tree,
        },
        corsHeaderOrigin
      );
    } catch (actErr) {
      const errText = actErr instanceof Error ? actErr.message : String(actErr);
      ctx.setToast(errText, "error");
      const errTab = queryTab ?? ctx.getUiState().activeTab;
      const tree = ctx.broadcastUi(errTab);
      sendJson(
        res,
        400,
        {
          activeTab: errTab,
          error: errText,
          ok: false,
          rev: ctx.getRev(),
          tree,
        },
        corsHeaderOrigin
      );
    }
    return;
  }
  return sendJson(
    res,
    404,
    { error: `Not found: ${pathOnly}` },
    corsHeaderOrigin
  );
};

/** Executes branch-isolated safety actions (prune-branch, queue-branch, enqueue-research-merge, discard-research-branch) and returns the confirmation toast message, or undefined for other action types. */
export const runOpsBranchAction = async (
  repoRoot: string,
  storePath: string | undefined,
  type: string,
  action: Record<string, unknown>
): Promise<string | undefined> => {
  if (type === "prune-branch") {
    const br = String(action["branch"] ?? "").trim();
    if (!br.startsWith("worker/")) {
      throw new Error(
        "Only worker/* branches may be pruned from Mission Control."
      );
    }
    const delRes = gitExec(repoRoot, ["branch", "-D", br]);
    if (!delRes.ok) {
      throw new Error(`Failed to prune branch ${br}: ${delRes.stderr}`);
    }
    clearOpsBranchCache();
    return `Pruned orphaned branch ${br}`;
  }
  if (type === "queue-branch") {
    const br = String(action["branch"] ?? "").trim();
    if (!br.startsWith("worker/")) {
      throw new Error(
        "Only worker/* branches may be queued for merge from Mission Control."
      );
    }
    const baseSha = resolveGitSha(repoRoot, "main");
    const headSha = resolveGitSha(repoRoot, br);
    if (headSha === baseSha) {
      throw new Error(`Branch ${br} has 0 commits ahead of main.`);
    }
    const miId = `mq-manual-${br.slice(7)}`;
    await withSharedQueueRetry(
      repoRoot,
      storePath,
      async (h: SharedQueueSessionHandle) =>
        await enqueueMergeItem(h.session, {
          baseSha,
          branch: br,
          epoch: 1,
          headSha,
          id: miId,
          status: "queued",
        })
    );
    return `Queued ${br} into speculative merge queue`;
  }
  if (type === "enqueue-research-merge") {
    const br = String(action["branchName"] ?? "").trim();
    if (!assertBranchIsolatedSafety(br, true)) {
      throw new Error(`Refused non-research branch for merge enqueue: ${br}`);
    }
    const baseSha = resolveGitSha(repoRoot, "HEAD");
    const headSha = resolveGitSha(repoRoot, br);
    const mqId = `mq-res-${br.slice(14)}`;
    await withSharedQueueRetry(
      repoRoot,
      storePath,
      async (h: SharedQueueSessionHandle) =>
        await enqueueMergeItem(h.session, {
          baseSha,
          branch: br,
          epoch: 1,
          headSha,
          id: mqId,
          status: "queued",
        })
    );
    return `Enqueued verified research branch ${br} into speculative merge queue for automatic landing`;
  }
  if (type === "discard-research-branch") {
    const br = String(action["branchName"] ?? "").trim();
    if (!assertBranchIsolatedSafety(br, false)) {
      throw new Error(`Refused to discard non-research branch: ${br}`);
    }
    const delRes = gitExec(repoRoot, ["branch", "-D", br]);
    if (!delRes.ok) {
      throw new Error(`Failed to delete branch ${br}: ${delRes.stderr}`);
    }
    clearOpsBranchCache();
    return `Discarded staged research branch ${br}`;
  }
  if (type === "prune-closed-merge-items") {
    const prunedCount = await withSharedQueueRetry(
      repoRoot,
      storePath,
      async (h: SharedQueueSessionHandle) => {
        const baseRev = h.session.revision;
        const rows = await queryRows(h.session, [
          "query",
          [
            "work/merge_item",
            "?id",
            "?branch",
            "?base_sha",
            "?head_sha",
            "?epoch",
            "?status",
          ],
        ]);
        const mergedSet = new Set<string>();
        for (const r of rows) {
          if (String(r["status"] ?? "") === "merged") {
            mergedSet.add(String(r["branch"] ?? ""));
          }
        }
        const retracts = [] as unknown[];
        for (const r of rows) {
          const st = String(r["status"] ?? "");
          if (st !== "rejected") {
            continue;
          }
          const br = String(r["branch"] ?? "");
          const isManaged =
            br.startsWith("worker/") || br.startsWith("research/auto/");
          const bExists =
            br.length > 0 &&
            gitExec(repoRoot, ["rev-parse", "--verify", `refs/heads/${br}`]).ok;
          let cAhead = 0;
          if (bExists) {
            const cnt = gitExec(repoRoot, [
              "rev-list",
              "--count",
              `main..${br}`,
            ]);
            const parsed = cnt.ok ? Number.parseInt(cnt.stdout.trim(), 10) : 0;
            cAhead = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
          }
          const disp = classifyRejectedMergeItem(
            st,
            isManaged,
            bExists,
            cAhead,
            mergedSet.has(br)
          );
          if (
            disp === "closed_gone" ||
            disp === "already_landed" ||
            disp === "superseded_merged"
          ) {
            retracts.push([
              "retract",
              [
                "work/merge_item",
                ["quote", String(r["id"] ?? "")],
                ["quote", br],
                ["quote", String(r["base_sha"] ?? "")],
                ["quote", String(r["head_sha"] ?? "")],
                Number(r["epoch"] ?? 1),
                ["quote", st],
              ],
            ]);
          }
        }
        if (retracts.length > 0) {
          await Effect.runPromise(
            h.session.commit(["begin", ...retracts], {
              expectedRevision: baseRev,
            })
          );
        }
        return retracts.length;
      }
    );
    return prunedCount === 0
      ? "No closed or already-landed rejected merge items to prune."
      : `Pruned ${prunedCount} closed/already-landed rejected merge item(s)`;
  }
  return undefined;
};

/** Prunes merged 0-ahead local research/auto/* branches and, when autoLandBranches is enabled, auto-enqueues stranded unmerged 12/12 verified research/auto/* branches into work/merge_item so the speculative merge queue lands and cleans them automatically. */
export const autoIntegratePendingResearchBranches = async (
  repoRoot: string,
  storePath: string | undefined,
  snap: OpsSnapshot,
  autoLandBranches: boolean
): Promise<boolean> => {
  let changed = false;
  try {
    const wdRes = reconcileZombieResearchRuns(repoRoot, storePath);
    if (wdRes.recoveredRuns.length > 0 || wdRes.prunedWorktrees.length > 0) {
      clearOpsBranchCache();
      changed = true;
    }
  } catch (_wdErr) {
    undefined;
  }
  const prunedRes = pruneMergedResearchBranches(repoRoot, "main");
  if (prunedRes.length > 0) {
    clearOpsBranchCache();
    changed = true;
  }
  const wtNowMs = Date.now();
  const lastWtMs = LAST_TEMP_WT_HYGIENE_MS.get(repoRoot) ?? 0;
  if (wtNowMs - lastWtMs >= 300_000) {
    LAST_TEMP_WT_HYGIENE_MS.set(repoRoot, wtNowMs);
    const activeWtBr = new Set<string>();
    for (const lw of snap.liveWorkers ?? []) {
      if (lw.branch.length > 0) {
        activeWtBr.add(lw.branch);
      }
    }
    for (const tk of snap.tasks ?? []) {
      if (tk.status === "claimed") {
        activeWtBr.add(normalizeBranchSlug(tk.id));
      }
    }
    const wtPruned = pruneStaleTempWorktrees(
      repoRoot,
      "main",
      activeWtBr,
      isExternalMergeQueueLockActive(repoRoot, storePath),
      undefined,
      undefined,
      undefined,
      8
    );
    if (wtPruned.prunedPaths.length > 0 || wtPruned.prunedBranches.length > 0) {
      clearOpsBranchCache();
      changed = true;
    }
  }
  if (!autoLandBranches) {
    return changed;
  }
  const details = snap.branches.researchBranchDetails ?? [];
  const toEnqueue = [] as {
    readonly baseSha: string;
    readonly branch: string;
    readonly headSha: string;
    readonly id: string;
  }[];
  for (const rb of details) {
    if (
      rb.status !== "pending" ||
      rb.ahead <= 0 ||
      !assertBranchIsolatedSafety(rb.branch, true)
    ) {
      continue;
    }
    const br = rb.branch;
    const runRec = snap.researchRuns.find(
      (r: OpsSnapshot["researchRuns"][number]) => r.branchName === br
    );
    const tipSubjRes = gitExec(repoRoot, ["log", "-1", "--format=%s", br]);
    const tipSubj = tipSubjRes.ok ? tipSubjRes.stdout.trim() : "";
    const verified12 =
      (runRec !== undefined &&
        runRec.ok &&
        runRec.passedCount >= runRec.totalCount) ||
      (runRec === undefined &&
        (tipSubj.includes("(12/12 gates)") || tipSubj.includes("(100/100)")));
    if (!verified12) {
      continue;
    }
    let headSha = "";
    let baseSha = "";
    try {
      headSha = resolveGitSha(repoRoot, br);
      baseSha = resolveGitSha(repoRoot, "main");
    } catch (shaErr) {
      continue;
    }
    const alreadyTracked = snap.mergeItems.some(
      (m: OpsSnapshot["mergeItems"][number]) =>
        m.branch === br &&
        (m.status === "queued" ||
          m.status === "testing" ||
          (m.status === "rejected" && m.headSha === headSha))
    );
    if (alreadyTracked) {
      continue;
    }
    toEnqueue.push({
      baseSha,
      branch: br,
      headSha,
      id: `mq-res-${br.slice(14)}`,
    });
  }
  if (toEnqueue.length > 0) {
    try {
      await withSharedQueueRetry(
        repoRoot,
        storePath,
        async (h: SharedQueueSessionHandle) => {
          for (const item of toEnqueue) {
            await enqueueMergeItem(h.session, {
              baseSha: item.baseSha,
              branch: item.branch,
              epoch: 1,
              headSha: item.headSha,
              id: item.id,
              status: "queued",
            });
          }
        }
      );
      clearOpsBranchCache();
      changed = true;
    } catch (enqErr) {
      undefined;
    }
  }
  return changed;
};

/** Handles non-blocking operator flags on landed tasks (flag-task), intent alignment signals (record-intent-signal), and user principles (add-user-principle, toggle-user-principle). */
export const handleOpsAlignmentAction = async (
  repoRoot: string,
  storePath: string | undefined,
  type: string,
  action: Record<string, unknown>,
  drafts: OpsUiState["drafts"]
): Promise<
  | {
      readonly drafts?: OpsUiState["drafts"] | undefined;
      readonly message: string;
    }
  | undefined
> => {
  if (type === "flag-task") {
    const taskId = String(action["taskId"] ?? "").trim();
    if (taskId.length === 0) {
      throw new Error("Missing taskId for flag-task.");
    }
    const kind = String(
      action["mismatchKind"] ?? drafts.qaMismatchKind ?? "wrong_intent"
    );
    const note = String(action["note"] ?? drafts.qaNote ?? "");
    const res = await withSharedQueueRetry(
      repoRoot,
      storePath,
      async (h: SharedQueueSessionHandle) =>
        await flagLandedTask(h.session, taskId, kind, note)
    );
    return {
      drafts: {
        ...drafts,
        qaNote: "",
        selectedQaTaskId:
          (drafts.selectedQaTaskId ?? "") === taskId
            ? ""
            : (drafts.selectedQaTaskId ?? ""),
      },
      message: `Flagged (${res.mismatchKind}) — reopened ${taskId} for worker repair.`,
    };
  }
  if (type === "record-intent-signal") {
    const aligned = action["aligned"] === true || action["aligned"] === "true";
    const taskId = String(action["taskId"] ?? "").trim();
    const kind = String(
      action["kind"] ?? drafts.qaMismatchKind ?? "wrong_intent"
    );
    const note = String(action["note"] ?? drafts.signalNote ?? "");
    await withSharedQueueRetry(
      repoRoot,
      storePath,
      async (h: SharedQueueSessionHandle) =>
        await recordIntentSignal(h.session, taskId, kind, aligned, note)
    );
    return {
      drafts: { ...drafts, signalNote: "" },
      message: aligned
        ? "Recorded positive intent alignment signal."
        : `Recorded misalignment signal (${kind}) into Project DB.`,
    };
  }
  if (type === "add-user-principle") {
    const title = String(action["title"] ?? drafts.principleTitle ?? "");
    const statement = String(
      action["statement"] ?? drafts.principleStatement ?? ""
    );
    const res = await withSharedQueueRetry(
      repoRoot,
      storePath,
      async (h: SharedQueueSessionHandle) =>
        await addUserPrinciple(h.session, title, statement)
    );
    return {
      drafts: { ...drafts, principleStatement: "", principleTitle: "" },
      message: `Saved user principle ${res.principleId} (injected into future workers).`,
    };
  }
  if (type === "toggle-user-principle") {
    const pid = String(action["principleId"] ?? "").trim();
    if (pid.length === 0) {
      throw new Error("Missing principleId for toggle-user-principle.");
    }
    const active = action["active"] === true || action["active"] === "true";
    await withSharedQueueRetry(
      repoRoot,
      storePath,
      async (h: SharedQueueSessionHandle) =>
        await toggleUserPrinciple(h.session, pid, active)
    );
    return {
      message: `${active ? "Activated principle " : "Paused principle "}${pid}`,
    };
  }
  if (type === "adopt-user-principle") {
    const pid = String(action["principleId"] ?? "").trim();
    if (pid.length === 0) {
      throw new Error("Missing principleId for adopt-user-principle.");
    }
    await withSharedQueueRetry(
      repoRoot,
      storePath,
      async (h: SharedQueueSessionHandle) =>
        await adoptUserPrinciple(h.session, pid)
    );
    return {
      message: `Adopted principle ${pid} — now active in all autonomous worker prompts.`,
    };
  }
  if (type === "dismiss-user-principle") {
    const pid = String(action["principleId"] ?? "").trim();
    if (pid.length === 0) {
      throw new Error("Missing principleId for dismiss-user-principle.");
    }
    await withSharedQueueRetry(
      repoRoot,
      storePath,
      async (h: SharedQueueSessionHandle) =>
        await dismissUserPrinciple(h.session, pid)
    );
    return { message: `Dismissed proposed principle ${pid}.` };
  }
  if (type === "select-qa-item") {
    const tid = String(action["taskId"] ?? "").trim();
    return {
      drafts: { ...drafts, selectedQaTaskId: tid },
      message:
        tid.length > 0
          ? `Inspecting landed changes for ${tid}`
          : "Cleared QA inspector selection",
    };
  }
  return undefined;
};

/** Selects the oldest non-running process index (scanning newest-first array from tail) to evict from Mission Control's managed subprocess ring buffer, returning -1 when within maxEntries or when every entry is still running. */
export const selectManagedProcEvictionIndex = (
  statuses: readonly string[],
  maxEntries: number
): number => {
  const total = statuses.length;
  if (maxEntries <= 0 || total <= maxEntries) {
    return -1;
  }
  let i: number = total - 1;
  while (i >= 0) {
    if (statuses[i] !== "running") {
      return shouldEvictManagedProc(total, maxEntries, i) ? i : -1;
    }
    i -= 1;
  }
  return -1;
};

/** Trims finished (exited/stopped) entries oldest-first from Mission Control's newest-first managed subprocess buffer without ever evicting a still-running worker or merge process. */
export const trimManagedProcs = (
  procs: ManagedProcRecord[],
  maxEntries = 20
): number => {
  let removed = 0;
  while (procs.length > maxEntries) {
    const idx = selectManagedProcEvictionIndex(
      procs.map((p: ManagedProcRecord) => p.status),
      maxEntries
    );
    if (idx < 0) {
      break;
    }
    procs.splice(idx, 1);
    removed += 1;
  }
  return removed;
};

/** Handles pure in-memory UI state actions (set-tab, update-draft, select-research-run, select-run, select-live-worker, select-process, clear-toast) cleanly outside startOpsServer. */
export const applyOpsUiLocalAction = (
  uiState: OpsUiState,
  type: string,
  value: unknown,
  action: Readonly<Record<string, unknown>>
): {
  readonly clearToastTimer?: boolean;
  readonly handled: boolean;
  readonly message?: string;
  readonly uiState: OpsUiState;
} => {
  if (type === "set-tab") {
    const nextTab = String(
      action["tab"] ?? value ?? "overview"
    ) as OpsUiState["activeTab"];
    const keptToasts = (uiState.toasts ?? []).filter((t) => t.tone === "error");
    const firstKept = keptToasts[0];
    const keepToast =
      firstKept === undefined
        ? uiState.toast !== undefined && uiState.toast.tone === "error"
          ? uiState.toast
          : undefined
        : { message: firstKept.message, tone: firstKept.tone };
    return {
      handled: true,
      message: "Switched view",
      uiState: {
        ...uiState,
        activeTab: nextTab,
        toast: keepToast,
        toasts: keptToasts,
      },
    };
  }
  if (type === "update-draft") {
    const field = String(action["field"] ?? "");
    if (isLockedOpsDraftField(field)) {
      return {
        handled: true,
        message:
          "Locked invariant: maximum parallelism, Lion Agent runner, and no timeout are always enforced.",
        uiState,
      };
    }
    const nextDrafts = { ...uiState.drafts } as Record<string, unknown>;
    nextDrafts[field] = value;
    return {
      handled: true,
      message: "Updated draft",
      uiState: {
        ...uiState,
        drafts: nextDrafts as unknown as OpsUiState["drafts"],
      },
    };
  }
  if (type === "select-research-run") {
    const nextRunId = String(action["runId"] ?? "").trim();
    return {
      handled: true,
      message:
        nextRunId.length > 0
          ? "Opened autonomous research report"
          : "Closed research report",
      uiState: {
        ...uiState,
        activeTab: "researchers",
        selectedResearchRunId: nextRunId.length > 0 ? nextRunId : undefined,
      },
    };
  }
  if (type === "select-run") {
    return {
      handled: true,
      message: "Selected run report",
      uiState: {
        ...uiState,
        activeTab: "workers",
        selectedRunId: String(action["runId"] ?? ""),
      },
    };
  }
  if (type === "select-live-worker") {
    return {
      handled: true,
      message: "Opened live worker log",
      uiState: {
        ...uiState,
        activeTab: "workers",
        selectedLiveWorkerId: String(action["workerKey"] ?? ""),
      },
    };
  }
  if (type === "select-process") {
    return {
      handled: true,
      message: "Opened process log",
      uiState: {
        ...uiState,
        activeTab: "workers",
        selectedProcessId: String(action["processId"] ?? ""),
      },
    };
  }
  if (type === "clear-toast") {
    const rawToastId = action["toastId"];
    const toastId = typeof rawToastId === "string" ? rawToastId : "";
    const nextToasts = dismissOpsToast(uiState.toasts ?? [], toastId);
    const headToast = nextToasts[0];
    return {
      clearToastTimer: nextToasts.length === 0,
      handled: true,
      message: "Cleared notice",
      uiState: {
        ...uiState,
        toast:
          headToast === undefined
            ? undefined
            : { message: headToast.message, tone: headToast.tone },
        toasts: nextToasts,
      },
    };
  }
  return { handled: false, uiState };
};

/** Constructs bounded single-batch merge-queue CLI arguments for autonomous landing waves (each run re-collects and re-prioritizes candidates and releases the shared merge lock between batches so merge-main and newly finished research never starve behind an hours-long drain) and prunes zero-ahead orphan worker branches. Spawns a time-bounded drain (DEFAULT_MERGE_DRAIN_BUDGET_MS) so each run lands as many batches as fit, then releases the shared merge lock and re-prioritizes on the next run. */
export const buildOpsAutoLandSpawnArgs = (
  repoRoot: string,
  branchDetails: readonly OpsWorkerBranchDetail[] | undefined,
  autoPushMain: boolean,
  storePath: string | undefined
): readonly string[] => {
  for (const b of branchDetails ?? []) {
    if (b.status === "orphan" && b.ahead === 0) {
      gitExec(repoRoot, ["branch", "-d", b.branch]);
    }
  }
  const mqArgs = [
    "run",
    "packages/metrics/merge-queue.ts",
    "--auto-resolve-conflicts",
  ];
  if (autoPushMain) {
    mqArgs.push("--auto-push");
  }
  if (storePath !== undefined) {
    mqArgs.push("--store", storePath);
  }
  return mqArgs;
};

/** Validates retry-run taskId, archives the old worker run report, and reopens the task in the shared SQLite queue. */
export const prepareOpsRetryRun = async (
  repoRoot: string,
  storePath: string | undefined,
  action: Readonly<Record<string, unknown>>
): Promise<{ readonly rid: string; readonly tid: string }> => {
  const tid = String(action["taskId"] ?? "").trim();
  if (tid.length === 0) {
    throw new Error("Missing taskId for retry-run.");
  }
  const ep = Number(action["epoch"] ?? 1);
  const rid = `${tid}-e${ep}`;
  archiveWorkerRunReportFiles(repoRoot, tid, ep, storePath);
  try {
    await withSharedQueueRetry(
      repoRoot,
      storePath,
      async (h: SharedQueueSessionHandle) => {
        await reopenWorkTaskForRetry(h.session, tid);
        return await advanceWorkClock(h.session, Date.now());
      }
    );
  } catch (clkErr) {
    undefined;
  }
  return { rid, tid };
};

/** Marks a managed Mission Control process stopped and sends SIGTERM to its child handle when live. */
export const stopManagedOpsProcess = (
  procs: readonly ManagedProcRecord[],
  action: Readonly<Record<string, unknown>>
): string => {
  const pidTarget = String(action["processId"] ?? "");
  const found = procs.find((p: ManagedProcRecord) => p.id === pidTarget);
  if (
    found !== undefined &&
    (found.child !== null || found.status === "running")
  ) {
    found.status = "stopped";
    terminateManagedProcess(found);
  }
  return `Sent SIGTERM to ${pidTarget}`;
};

/** Non-fatally settles legacy pending host-verified memory proposals, rejects contaminated proposals, and auto-demotes flagged_demote noisy guardrails on the active Mission Control Conductor tick with zero SQLite work when clean. */
export const reconcileOpsAutonomousMemoriesOnStore = async (
  repoRoot: string,
  storePath: string | undefined,
  snap: OpsSnapshot,
  opsBaseUrl: string | undefined = undefined,
  authToken: string | undefined = undefined
): Promise<boolean> => {
  const tm = snap.traceMemory;
  if (tm === undefined) {
    return false;
  }
  const hasWork =
    tm.flaggedDemoteCount > 0 ||
    (tm.pendingProposalCount > 0 &&
      (tm.contaminatedPassCount > 0 ||
        tm.pendingProposals.some(
          (p) =>
            p.proposalKey.startsWith("worker-memory:") ||
            p.proposalKey.startsWith("contrastive-repair:") ||
            p.proposalKey.startsWith("meta-optimize:")
        )));
  let changed = false;
  if (hasWork) {
    try {
      const summary = await withSharedQueueRetry(
        repoRoot,
        storePath,
        async (h: SharedQueueSessionHandle) =>
          await reconcileAutonomousTraceMemoriesOnSession(h.session)
      );
      if (summary.changed) {
        changed = true;
      }
    } catch (_memRecErr) {
      undefined;
    }
  }
  try {
    const zc = await reconcileOpsZeroClickAutonomyTick(
      repoRoot,
      storePath,
      snap,
      Date.now(),
      false,
      opsBaseUrl,
      authToken
    );
    if (
      zc.enqueuedVelocityTasks.length > 0 ||
      zc.enqueuedGoalTasks.length > 0 ||
      zc.enqueuedOrphanBranches.length > 0 ||
      zc.prunedBranches.length > 0 ||
      zc.prunedMergeItems > 0 ||
      zc.capturedQaVideos.length > 0 ||
      (zc.backfilledProvenanceTasks ?? []).length > 0
    ) {
      changed = true;
    }
  } catch (_zcErr) {
    undefined;
  }
  return changed;
};

/** Clears Mission Control background timers, preserves detached running subprocesses during hot-reload (terminating all children on explicit shutdown), ends SSE streams, closes the Datalog session, unlinks ephemeral auth token when not preserved, and shuts down the loopback HTTP server. */
export const shutdownOpsServerResources = async (
  ctx: OpsShutdownContext
): Promise<void> => {
  for (const timer of ctx.timers) {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
  if (ctx.pollTimer !== undefined) {
    clearInterval(ctx.pollTimer);
  }
  if (ctx.preserveTokenOnClose && ctx.detachedProcsStatePath !== undefined) {
    saveDetachedProcsState(ctx.detachedProcsStatePath, ctx.procs);
  }
  for (const p of ctx.procs) {
    if (
      !shouldKeepDetachedChildOnShutdown(
        ctx.preserveTokenOnClose,
        p.detached === true,
        p.status === "running"
      )
    ) {
      terminateManagedProcess(p);
    }
  }
  for (const c of ctx.sseClients.keys()) {
    try {
      c.end();
    } catch (endErr) {
      undefined;
    }
  }
  ctx.sseClients.clear();
  ctx.clearOsc7501();
  try {
    ctx.closeReplica();
  } catch (repCloseErr) {
    undefined;
  }
  try {
    if (!ctx.preserveTokenOnClose && existsSync(ctx.tokenFilePath)) {
      unlinkSync(ctx.tokenFilePath);
    }
  } catch (tokUnlinkErr) {
    undefined;
  }
  ctx.server.closeAllConnections();
  await new Promise<void>((resolve: () => void) =>
    ctx.server.close(() => resolve())
  );
  return;
};

/** Sums unheartbeated requestedSlots of running managed worker waves (matching both PID and --prefix child agentIds): inside startup grace counts remaining unheartbeated slots; past startup grace keeps reserving prefixed waves that still have 0 heartbeated slots so Mission Control never spawns wave storms, while releasing finished slots once any slot heartbeats for straggler-free refill. */
export const computePendingStartupWorkerSlots = (
  procs: readonly ManagedProcRecord[],
  liveWorkers: readonly OpsSnapshot["liveWorkers"][number][],
  nowMs: number,
  graceMs: number = WORKER_STARTUP_GRACE_MS
): number => {
  const alivePids = new Set<number>();
  const aliveAgentIds: string[] = [];
  for (const w of liveWorkers) {
    if (w.alive) {
      if (w.pid !== undefined) {
        alivePids.add(w.pid);
      }
      if (w.agentId.length > 0) {
        aliveAgentIds.push(w.agentId);
      }
    }
  }
  let pending = 0;
  for (const p of procs) {
    if (p.status !== "running" || p.kind !== "worker") {
      continue;
    }
    const reqSlots = p.requestedSlots ?? 1;
    const pfxMatch = (p.command ?? "").match(/--prefix\s+([^\s]+)/);
    const pfx =
      pfxMatch !== null && pfxMatch[1] !== undefined ? pfxMatch[1] : "";
    let matchedAlive = 0;
    if (pfx.length > 0) {
      for (const aid of aliveAgentIds) {
        if (aid === pfx || aid.startsWith(`${pfx}${"-"}`)) {
          matchedAlive += 1;
        }
      }
    } else if (p.pid !== undefined && alivePids.has(p.pid)) {
      matchedAlive = reqSlots;
    }
    const unheartbeated = Math.max(0, reqSlots - matchedAlive);
    if (unheartbeated <= 0) {
      continue;
    }
    const ageMs = nowMs - (p.startedAtMs ?? 0);
    const inGrace = ageMs >= 0 && ageMs < graceMs;
    const unbootedPrefixedWave = pfx.length > 0 && matchedAlive === 0;
    if (inGrace || unbootedPrefixedWave) {
      pending += unheartbeated;
    }
  }
  return pending;
};
