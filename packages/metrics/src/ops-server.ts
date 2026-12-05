// Generated from specs/metrics/ops-server.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Loopback-only HTTP+SSE control plane server for Lion Mission Control (bun run ops) serving @lionlang/ui live-shell, live OpsSnapshot JSON, SSE updates, SQLite WAL mutations, inbox/roadmap promotion, and managed worker/researcher subprocess supervision.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, statSync, unlinkSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import { classifyLoopbackHttpAdmission, isAllowedCorsOrigin, isCrossSiteFetchMetadata, isExactLoopbackHostHeader, isSameLoopbackOrigin, LOOPBACK_HTTP_HEADERS_TIMEOUT_MS, LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS, LOOPBACK_HTTP_MAX_CONNECTIONS, LOOPBACK_HTTP_REQUEST_TIMEOUT_MS, parseCookieValue } from "../../cli/src/admission.ts";
import type { UiNode } from "../../ui/src/types.ts";
import { createOsc7501Reporter, type OscStreamWriter, shouldEnableRexSupervision } from "@lionlang/rex";
import { cleanGitEnv } from "./git-env.ts";
import { gitExec, reconcileMergeQueueInRepo, resolveGitSha } from "./merge-queue-cli.ts";
import { clampAutoWorkerCount, clampOpsPort, isAllowedOpsAction, isLoopbackHost, shouldAutoLandMergeQueue, shouldSpawnAutoWorkers, shouldTriggerScheduledResearch, validateInboxUrl } from "./ops-kernel.ts";
import { collectOpsSnapshot, type OpsManagedProcess, type OpsSnapshot, readResearchInbox } from "./ops-snapshot.ts";
import { archiveWorkerRunReportFiles, buildOpsAutoWorkerCmdArgs, buildOpsDashboardUi, buildOpsMergeQueueArgs, buildOpsRetryCmdArgs, buildOpsWorkerCmdArgs, createDefaultOpsUiState, normalizeOpsTabValue, type OpsProofCheckResult, type OpsUiState, parseOpsQueryTab, parseOpsQueryToken, persistOpsTokenFile, readOpsRequestBody as readRequestBody, resolveOpsActionMeta, runOpsFormalVerification, sendOpsAdmissionRejection, sendOpsJson as sendJson, tryServeOpsStaticGet, writeInboxItems, writeOpsSseHandshake } from "./ops-ui.ts";
import { openSharedQueueSession, type SharedQueueSessionHandle, withSharedQueueRetry } from "./queue-cli.ts";
import { hydrateResearchLeadMetadata, parseRelatedUrlsText } from "./research-execute.ts";
import { loadResearchRoadmapAsync, promoteRoadmapCandidatesToQueue, type RoadmapCandidateItem } from "./research-promote.ts";
import { assertBranchIsolatedSafety } from "./research-runner-kernel.ts";
import { REPOSITORY } from "./sources.ts";
import { advanceWorkClock, enqueueMergeItem, enqueueWorkTask, releaseWorkLease } from "./work-queue.ts";
import { curateOpsProposalOnSession } from "./worker-memory-loop.ts";

export interface OpsServerOptions {
  readonly authToken?: string | undefined;
  readonly autoLandBranches?: boolean | undefined;
  readonly autoWorkers?: number | undefined;
  readonly corsOrigins?: readonly string[] | undefined;
  readonly host?: string | undefined;
  readonly includeInitialRoadmap?: boolean | undefined;
  readonly pollIntervalMs?: number | undefined;
  readonly port?: number | undefined;
  readonly repoRoot?: string | undefined;
  readonly researchIntervalMin?: number | undefined;
  readonly rex?: boolean | undefined;
  readonly rexOscStream?: OscStreamWriter | undefined;
  readonly storePath?: string | undefined;
  readonly tokenPath?: string | undefined;
  readonly workerRunFilter?: string | undefined;
}

export interface OpsServerHandle {
  readonly authToken: string;
  readonly close: () => Promise<void>;
  readonly host: string;
  readonly launchUrl: string;
  readonly port: number;
  readonly server: Server;
  readonly tokenPath: string;
  readonly url: string;
}

interface ManagedProcRecord {
  child: ChildProcess | null;
  command: string;
  exitCode: number | null;
  id: string;
  kind: "digest" | "merge-queue" | "research" | "scout" | "worker";
  logLines: string[];
  pid: number | undefined;
  startedAt: string;
  status: "exited" | "running" | "stopped";
}

/** Constant-time comparison for Mission Control bearer/session tokens using node:crypto timingSafeEqual. */
const matchesOpsToken = (candidate: string, expected: string): boolean => {
  if ((candidate.length === 0) || (expected.length === 0)) {
    return false;
  }
  const a = Buffer.from(candidate, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
};

/** Normalizes an untrusted tab string into one of Mission Control's 6 valid tab IDs, returning undefined otherwise. */
export const normalizeOpsTab = (raw: unknown): OpsUiState["activeTab"] | undefined =>
  normalizeOpsTabValue(raw);

/** Non-destructively archives a persisted worker run report (.json and optional .log) from .cache/worker-runs/ into .cache/worker-runs/archived/. */
export const archiveWorkerRunReport = (repoRoot: string, taskId: string, epoch: number): boolean =>
  archiveWorkerRunReportFiles(repoRoot, taskId, epoch);

/** Starts Lion Mission Control loopback HTTP+SSE server with live @lionlang/ui rendering, read-only WAL polling, direct queue/research mutations, and managed local worker/researcher process supervision. */
export const startOpsServer = async (options: OpsServerOptions = {}): Promise<OpsServerHandle> => {
  const repoRoot = options.repoRoot ?? REPOSITORY;
  const host = options.host ?? "127.0.0.1";
  if (!(isLoopbackHost(host))) {
    throw new Error(`Security guard: bun run ops only binds to loopback hosts (127.0.0.1, localhost, ::1); refused ${host}`);
  }
  const requestedPort = options.port === 0 ? 0 : clampOpsPort((options.port ?? 3040));
  let boundPort: number = requestedPort;
  const rawAuthToken = options.authToken !== undefined ? options.authToken.trim() : "";
  const authToken = rawAuthToken.length > 0 ? rawAuthToken : (randomBytes(24)).toString("base64url");
  const corsOrigins = options.corsOrigins ?? [];
  let tokenFilePath: string = "";
  const storePath = options.storePath;
  const pollMs = options.pollIntervalMs ?? 2500;
  const opsOperatorToken = (randomBytes(16)).toString("hex");
  let replicaHandle: SharedQueueSessionHandle = await openSharedQueueSession(repoRoot, storePath, { "readOnly": true });
  let pollInFlight: boolean = false;
  let uiState: OpsUiState = createDefaultOpsUiState();
  if (options.autoLandBranches === false) {
    uiState = { ...(uiState), "autonomy": { ...(uiState.autonomy), "autoLandBranches": false } };
  }
  if ((options.autoWorkers !== undefined) || (options.researchIntervalMin !== undefined) || (options.workerRunFilter !== undefined)) {
    {
      const initAutoWorkers = clampAutoWorkerCount((options.autoWorkers ?? 0));
      const initResIv = (options.researchIntervalMin ?? 0) > 0 ? Math.floor((options.researchIntervalMin ?? 0)) : 0;
      const initRunFilter = options.workerRunFilter ?? "";
      uiState = { ...(uiState), "autonomy": { ...(uiState.autonomy), "autoWorkers": initAutoWorkers, "researchIntervalMin": initResIv, "workerRunFilter": initRunFilter }, "drafts": { ...(uiState.drafts), "researchScheduleMin": String(initResIv) } };
    }
  }
  let rev: number = 1;
  let proofChecks: readonly OpsProofCheckResult[] = [] as readonly OpsProofCheckResult[];
  let cachedRoadmap: readonly RoadmapCandidateItem[] | undefined = undefined;
  let procSeq: number = 0;
  const procs = [] as ManagedProcRecord[];
  const sseClients = new Map<ServerResponse, OpsUiState["activeTab"]>();
  const rexEnabled = shouldEnableRexSupervision((options.rex === true), (process.env.REX_BLOCK ?? ""), (process.env.REX_SERVER ?? ""));
  const osc7501 = createOsc7501Reporter({ "app": "lion-ops", "disabled": !(rexEnabled), ...((options.rexOscStream === undefined ? {  } : { "stream": options.rexOscStream })) });
  const snapshotProcs = () => procs.map(((p: ManagedProcRecord) => ({ "command": p.command, "exitCode": p.exitCode, "id": p.id, "kind": p.kind, "logLines": p.logLines.slice(), "pid": p.pid, "startedAt": p.startedAt, "status": p.status })));
  const buildCurrentSnapshot = async () => {
  try {
    return await collectOpsSnapshot({ cachedRoadmap, "handle": replicaHandle, "processes": snapshotProcs(), repoRoot, storePath });
  } catch (syncErr) {
    try {
      replicaHandle.close();
    } catch (closeErr) {
      undefined;
    }
    replicaHandle = await openSharedQueueSession(repoRoot, storePath, { "readOnly": true });
    return await collectOpsSnapshot({ cachedRoadmap, "handle": replicaHandle, "processes": snapshotProcs(), repoRoot, storePath });
  }
};
  let latestSnap: OpsSnapshot = await buildCurrentSnapshot();
  const renderForTab = (tab: OpsUiState["activeTab"]) => buildOpsDashboardUi(latestSnap, { ...(uiState), "activeTab": tab }, proofChecks, repoRoot);
  let cachedRoadmapMtime: number = -1;
  let toastSetAtMs: number = 0;
  const snapFingerprint = (s: OpsSnapshot) => JSON.stringify({ ...(s), "updatedAt": "" });
  let lastSnapKey: string = snapFingerprint(latestSnap);
  const syncRoadmapIfChanged = async () => {
  try {
    {
      const rmPath = join(repoRoot, "research/model.json");
      if (!(existsSync(rmPath))) {
        return false;
      }
      const mtime = (statSync(rmPath)).mtimeMs;
      if (mtime === cachedRoadmapMtime) {
        return false;
      }
      const rm = await loadResearchRoadmapAsync(repoRoot);
      cachedRoadmap = rm.items;
      cachedRoadmapMtime = mtime;
      return true;
    }
  } catch (rmSyncErr) {
    return false;
  }
};
  const broadcastUi = (responseTab: OpsUiState["activeTab"] | undefined = undefined) => {
  rev += 1;
  lastSnapKey = snapFingerprint(latestSnap);
  const targetTab = responseTab ?? uiState.activeTab;
  const treesByTab = new Map<OpsUiState["activeTab"], UiNode>();
  const framesByTab = new Map<OpsUiState["activeTab"], string>();
  const getTreeForTab = (tab: OpsUiState["activeTab"]) => {
  const existing = treesByTab.get(tab);
  if (existing !== undefined) {
    return existing;
  }
  const built = renderForTab(tab);
  treesByTab.set(tab, built);
  framesByTab.set(tab, `event: ui\ndata: ${JSON.stringify({ "activeTab": tab, rev, "tree": built })}\n\n`);
  return built;
};
  for (const entry of sseClients.entries()) {
    {
      const client = entry[0];
      const clientTab = entry[1];
      getTreeForTab(clientTab);
      const frame = framesByTab.get(clientTab) ?? "";
      try {
        client.write(frame);
      } catch (writeErr) {
        sseClients.delete(client);
      }
    }
  }
  return getTreeForTab(targetTab);
};
  const spawnManaged = (kind: "digest" | "merge-queue" | "research" | "scout" | "worker", args: readonly string[]) => {
  procSeq += 1;
  const id = `${kind}-${procSeq}`;
  const cmdText = `bun ${args.join(" ")}`;
  const child = spawn("bun", [...(args)], { "cwd": repoRoot, "env": cleanGitEnv(), "stdio": ["ignore", "pipe", "pipe"] });
  const rec = { child, "command": cmdText, "exitCode": null, id, kind, "logLines": [`[started] ${cmdText}`], "pid": child.pid, "startedAt": (new Date()).toISOString(), "status": "running" } as ManagedProcRecord;
  procs.unshift(rec);
  if (procs.length > 20) {
    procs.pop();
  }
  osc7501.reportSubagent(id, "inferring", cmdText);
  const appendChunk = (chunk: Buffer) => {
  for (const line of (chunk.toString("utf8")).split("\n")) {
    if ((line.trim()).length > 0) {
      {
        rec.logLines.push(line);
        if (rec.logLines.length > 80) {
          rec.logLines.shift();
        }
      }
    }
  }
  return broadcastUi();
};
  if (child.stdout !== null) {
    child.stdout.on("data", appendChunk);
  }
  if (child.stderr !== null) {
    child.stderr.on("data", appendChunk);
  }
  child.on("close", ((code: number | null) => {
  rec.child = null;
  rec.exitCode = code;
  if (rec.status === "running") {
    rec.status = "exited";
  }
  rec.logLines.push(`[exited code=${code ?? -1}]`);
  osc7501.reportSubagent(id, (code === 0 ? "completed" : "error"), cmdText);
  return (buildCurrentSnapshot()).then(((s: OpsSnapshot) => {
  latestSnap = s;
  return broadcastUi();
}));
}));
  return rec;
};
  const handleAction = async (action: Record<string, unknown>, value: unknown) => {
  const type = String((action["type"] ?? ""));
  if (!(isAllowedOpsAction(type))) {
    throw new Error(`Unsupported ops action: ${type}`);
  }
  if (type === "set-tab") {
    const nextTab = String(((action["tab"] ?? value) ?? "overview")) as OpsUiState["activeTab"];
    const keepToast = (uiState.toast !== undefined) && (uiState.toast.tone === "error") ? uiState.toast : undefined;
    uiState = { ...(uiState), "activeTab": nextTab, "toast": keepToast };
    return "Switched view";
  }
  if (type === "update-draft") {
    const field = String((action["field"] ?? ""));
    const nextDrafts = { ...(uiState.drafts) } as Record<string, unknown>;
    nextDrafts[field] = value;
    uiState = { ...(uiState), "drafts": (nextDrafts as unknown) as OpsUiState["drafts"] };
    return "Updated draft";
  }
  if (type === "select-research-run") {
    const nextRunId = (String((action["runId"] ?? ""))).trim();
    uiState = { ...(uiState), "activeTab": "researchers", "selectedResearchRunId": nextRunId.length > 0 ? nextRunId : undefined };
    return nextRunId.length > 0 ? "Opened autonomous research report" : "Closed research report";
  }
  if (type === "select-run") {
    uiState = { ...(uiState), "activeTab": "workers", "selectedRunId": String((action["runId"] ?? "")) };
    return "Selected run report";
  }
  if (type === "select-live-worker") {
    uiState = { ...(uiState), "activeTab": "workers", "selectedLiveWorkerId": String((action["workerKey"] ?? "")) };
    return "Opened live worker log";
  }
  if (type === "archive-run") {
    const tid = String((action["taskId"] ?? ""));
    const ep = Number((action["epoch"] ?? 1));
    const rid = `${tid}-e${ep}`;
    const archived = archiveWorkerRunReport(repoRoot, tid, ep);
    if (uiState.selectedRunId === rid) {
      uiState = { ...(uiState), "selectedRunId": undefined };
    }
    latestSnap = await buildCurrentSnapshot();
    return archived ? `Archived run report ${rid} to .cache/worker-runs/archived/` : `Run report not found: ${rid}`;
  }
  if (type === "retry-run") {
    {
      const tid = (String((action["taskId"] ?? ""))).trim();
      if (tid.length === 0) {
        throw new Error("Missing taskId for retry-run.");
      }
      const ep = Number((action["epoch"] ?? 1));
      const rid = `${tid}-e${ep}`;
      archiveWorkerRunReport(repoRoot, tid, ep);
      try {
        await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await advanceWorkClock(h.session, Date.now())));
      } catch (clkErr) {
        undefined;
      }
      const cmdArgs = buildOpsRetryCmdArgs(uiState.drafts, tid, storePath);
      const proc = spawnManaged("worker", cmdArgs);
      uiState = { ...(uiState), "activeTab": "workers", "selectedProcessId": proc.id, "selectedRunId": uiState.selectedRunId === rid ? undefined : uiState.selectedRunId };
      latestSnap = await buildCurrentSnapshot();
      return `Archived ${rid} and started retry worker for ${tid}`;
    }
  }
  if (type === "set-auto-land") {
    {
      const nextAutoLand = (typeof value) === "boolean" ? (value as boolean) : ((typeof action["enabled"]) === "boolean" ? (action["enabled"] as boolean) : !(uiState.autonomy.autoLandBranches));
      uiState = { ...(uiState), "autonomy": { ...(uiState.autonomy), "autoLandBranches": nextAutoLand } };
      return nextAutoLand ? "Enabled automatic branch landing on main" : "Paused automatic branch landing";
    }
  }
  if (type === "set-autonomy") {
    {
      const isAutoWorkers = (action["target"] === "autoWorkers") || (action["autoWorkers"] !== undefined);
      if (isAutoWorkers) {
        {
          const rawAw = Number(((action["autoWorkers"] ?? value) ?? 0));
          const aw = clampAutoWorkerCount((Number.isFinite(rawAw) ? Math.floor(rawAw) : 0));
          const nextRf = (typeof action["workerRunFilter"]) === "string" ? (action["workerRunFilter"] as string) : uiState.autonomy.workerRunFilter;
          uiState = { ...(uiState), "autonomy": { ...(uiState.autonomy), "autoWorkers": aw, "workerRunFilter": nextRf } };
          return aw > 0 ? `Enabled 24/7 auto-worker pool (concurrency=${aw})` : "Disabled background auto-worker pool";
        }
      }
      const isMerge = (action["target"] === "mergeSweepIntervalMin") || (action["mergeSweepIntervalMin"] !== undefined);
      const rawMin = Number((((action["mergeSweepIntervalMin"] ?? action["intervalMin"]) ?? value) ?? 0));
      const ivMin = Number.isFinite(rawMin) && (rawMin > 0) ? Math.floor(rawMin) : 0;
      if (isMerge) {
        {
          uiState = { ...(uiState), "autonomy": { ...(uiState.autonomy), "mergeSweepIntervalMin": ivMin }, "drafts": { ...(uiState.drafts), "mergeSweepScheduleMin": String(ivMin) } };
          return ivMin > 0 ? `Scheduled merge-queue sweeper every ${ivMin}m (with bounded auto-resolve)` : "Disabled background merge-queue sweeper";
        }
      }
      uiState = { ...(uiState), "autonomy": { ...(uiState.autonomy), "researchIntervalMin": ivMin }, "drafts": { ...(uiState.drafts), "researchScheduleMin": String(ivMin) } };
      return ivMin > 0 ? `Scheduled autonomous research every ${ivMin}m (charter budget-guarded)` : "Disabled autonomous research schedule";
    }
  }
  if (type === "select-process") {
    {
      uiState = { ...(uiState), "activeTab": "workers", "selectedProcessId": String((action["processId"] ?? "")) };
      return "Opened process log";
    }
  }
  if (type === "clear-toast") {
    {
      toastSetAtMs = 0;
      uiState = { ...(uiState), "toast": undefined };
      return "Cleared notice";
    }
  }
  if (type === "refresh") {
    {
      latestSnap = await buildCurrentSnapshot();
      return "Refreshed live Mission Control snapshot";
    }
  }
  if (type === "refresh-roadmap") {
    {
      if (uiState.roadmapLoading) {
        return "Adoption roadmap refresh is already running in the background...";
      }
      uiState = { ...(uiState), "roadmapLoading": true };
      ((loadResearchRoadmapAsync(repoRoot)).then((async (rm: { readonly items: readonly RoadmapCandidateItem[] }) => {
  cachedRoadmap = rm.items;
  latestSnap = await buildCurrentSnapshot();
  uiState = { ...(uiState), "roadmapLoading": false, "toast": { "message": `Loaded ${rm.items.length} open to_build research candidates`, "tone": "ok" } };
  return broadcastUi();
}))).catch(((rmErr: unknown) => {
  uiState = { ...(uiState), "roadmapLoading": false, "toast": { "message": `Roadmap refresh failed: ${rmErr instanceof Error ? rmErr.message : String(rmErr)}`, "tone": "error" } };
  return broadcastUi();
}));
      return "Loading adoption roadmap from research/model.json in background...";
    }
  }
  if (type === "enqueue-task") {
    {
      const d = uiState.drafts;
      const tid = d.taskId.trim();
      const ttl = d.taskTitle.trim();
      if ((tid.length === 0) || (ttl.length === 0)) {
        throw new Error("Task ID and Title are required to enqueue a task.");
      }
      const deps = ((d.taskBlockedBy.split(",")).map(((s: string) => s.trim()))).filter(((s: string) => s.length > 0));
      const mag = d.taskMagnitude as "XS" | "S" | "M" | "L" | "P-N";
      await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await enqueueWorkTask(h.session, { "blockedBy": deps, "createdAtMs": Date.now(), "id": tid, "magnitude": mag, "title": ttl })));
      uiState = { ...(uiState), "drafts": { ...(d), "taskBlockedBy": "", "taskId": "", "taskTitle": "" } };
      latestSnap = await buildCurrentSnapshot();
      return `Enqueued task ${tid} [${mag}]`;
    }
  }
  if (type === "release-task") {
    {
      const tid = String((action["taskId"] ?? ""));
      const aid = String((action["agentId"] ?? ""));
      const ep = Number((action["epoch"] ?? 1));
      await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await releaseWorkLease(h.session, { "agentId": aid, "epoch": ep, "taskId": tid })));
      latestSnap = await buildCurrentSnapshot();
      return `Released lease on ${tid} (epoch ${ep})`;
    }
  }
  if (type === "advance-clock") {
    {
      const nowMs = Date.now();
      await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await advanceWorkClock(h.session, nowMs)));
      latestSnap = await buildCurrentSnapshot();
      return `Advanced work/clock to ${nowMs}`;
    }
  }
  if ((type === "promote-candidate") || (type === "promote-run")) {
    {
      const candId = (typeof action["candidateId"]) === "string" ? (action["candidateId"] as string) : undefined;
      const runId = (typeof action["runId"]) === "string" ? (action["runId"] as string) : undefined;
      const rep = await promoteRoadmapCandidatesToQueue({ "candidateIds": (candId !== undefined ? [candId] : []), "dryRun": false, repoRoot, runId, storePath });
      latestSnap = await buildCurrentSnapshot();
      return `Promoted ${rep.enqueuedCount} candidate(s) into work queue (skipped ${rep.skippedCount})`;
    }
  }
  if (type === "autofill-inbox-url") {
    {
      const d = uiState.drafts;
      const rawUrl = d.inboxUrl.trim();
      if (!(validateInboxUrl(rawUrl))) {
        throw new Error("Enter a valid http:// or https:// URL before auto-filling metadata.");
      }
      const meta = await hydrateResearchLeadMetadata(rawUrl, "", d.inboxDomain, d.inboxLevel);
      uiState = { ...(uiState), "drafts": { ...(d), "inboxDomain": meta.domain, "inboxLevel": meta.level, "inboxTitle": meta.title, "inboxUrl": meta.url } };
      return `Auto-filled metadata: ${meta.title} (${meta.domain} / ${meta.level})`;
    }
  }
  if (type === "add-inbox-lead") {
    {
      const d = uiState.drafts;
      const rawUrl = d.inboxUrl.trim();
      if (!(validateInboxUrl(rawUrl))) {
        throw new Error("Inbox URL must be a valid http:// or https:// URL without spaces.");
      }
      let title: string = d.inboxTitle.trim();
      let dom: string = d.inboxDomain;
      let lvl: string = d.inboxLevel;
      let finalUrl: string = rawUrl;
      if ((title.length === 0) || (title === rawUrl)) {
        {
          const meta = await hydrateResearchLeadMetadata(rawUrl, "", dom, lvl);
          title = meta.title;
          dom = meta.domain;
          lvl = meta.level;
          finalUrl = meta.url;
        }
      }
      const existing = readResearchInbox(repoRoot);
      const nextId = `inbox-${Date.now()}`;
      const relUrls = parseRelatedUrlsText((d.inboxRelatedUrls ?? ""));
      const nextItems = existing.concat([{ "addedAt": (new Date()).toISOString(), "domain": dom, "id": nextId, "level": lvl, "notes": d.inboxNotes, "relatedUrls": (relUrls.length > 0 ? relUrls : undefined), "status": "queued", title, "url": finalUrl }]);
      writeInboxItems(repoRoot, nextItems);
      uiState = { ...(uiState), "drafts": { ...(d), "inboxNotes": "", "inboxRelatedUrls": "", "inboxTitle": "", "inboxUrl": "" } };
      latestSnap = await buildCurrentSnapshot();
      return `Added inbox lead: ${title} (${dom} / ${lvl})`;
    }
  }
  if (type === "remove-inbox-lead") {
    {
      const lid = String((action["leadId"] ?? ""));
      const kept = (readResearchInbox(repoRoot)).filter(((it: OpsSnapshot["inboxItems"][number]) => it.id !== lid));
      writeInboxItems(repoRoot, kept);
      latestSnap = await buildCurrentSnapshot();
      return `Removed inbox lead ${lid}`;
    }
  }
  if (type === "queue-scout-lead") {
    {
      const rawUrl = (String((action["url"] ?? ""))).trim();
      if (!(validateInboxUrl(rawUrl))) {
        throw new Error("Scout lead URL must be a valid http:// or https:// URL.");
      }
      const title = String((action["title"] ?? rawUrl));
      const dom = String((action["domain"] ?? "pl_compilers"));
      const lvl = String((action["level"] ?? "system"));
      const existing = readResearchInbox(repoRoot);
      const nextId = `inbox-${Date.now()}`;
      const nextItems = existing.concat([{ "addedAt": (new Date()).toISOString(), "domain": dom, "id": nextId, "level": lvl, "notes": "Promoted from Harvested Scout Leads in Mission Control", title, "url": rawUrl }]);
      writeInboxItems(repoRoot, nextItems);
      latestSnap = await buildCurrentSnapshot();
      return `Added scout lead to Research Inbox: ${title}`;
    }
  }
  if (type === "verify-models") {
    {
      proofChecks = runOpsFormalVerification(repoRoot, (action["force"] === true));
      const okCnt = (proofChecks.filter(((pr: OpsProofCheckResult) => pr.holds && pr.valid))).length;
      return `Verified ${okCnt}/${proofChecks.length} Lion formal proofs & TLA+ checks`;
    }
  }
  if ((type === "start-worker") || (type === "run-task")) {
    {
      const d = uiState.drafts;
      const explicitTask = type === "run-task" ? (String((action["taskId"] ?? ""))).trim() : ((d.workerTaskFilter ?? "")).trim();
      const conc = type === "run-task" ? "1" : d.workerConcurrency;
      const cmdArgs = buildOpsWorkerCmdArgs(d, explicitTask, conc, storePath, (type === "run-task"));
      if (options.rex === true) {
        cmdArgs.push("--rex");
      }
      const proc = spawnManaged("worker", cmdArgs);
      uiState = { ...(uiState), "activeTab": "workers", "selectedProcessId": proc.id };
      latestSnap = await buildCurrentSnapshot();
      return `Started ${proc.id}${explicitTask.length > 0 ? ` targeting ${explicitTask}` : ""} (PID ${proc.pid ?? "?"})`;
    }
  }
  if (type === "prune-branch") {
    {
      const br = (String((action["branch"] ?? ""))).trim();
      if (!(br.startsWith("worker/"))) {
        throw new Error("Only worker/* branches may be pruned from Mission Control.");
      }
      const delRes = gitExec(repoRoot, ["branch", "-D", br]);
      if (!(delRes.ok)) {
        throw new Error(`Failed to prune branch ${br}: ${delRes.stderr}`);
      }
      latestSnap = await buildCurrentSnapshot();
      return `Pruned orphaned branch ${br}`;
    }
  }
  if (type === "queue-branch") {
    {
      const br = (String((action["branch"] ?? ""))).trim();
      if (!(br.startsWith("worker/"))) {
        throw new Error("Only worker/* branches may be queued for merge from Mission Control.");
      }
      const baseSha = resolveGitSha(repoRoot, "main");
      const headSha = resolveGitSha(repoRoot, br);
      if (headSha === baseSha) {
        throw new Error(`Branch ${br} has 0 commits ahead of main.`);
      }
      const miId = `mq-manual-${br.slice(7)}`;
      await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await enqueueMergeItem(h.session, { baseSha, "branch": br, "epoch": 1, headSha, "id": miId, "status": "queued" })));
      latestSnap = await buildCurrentSnapshot();
      return `Queued ${br} into speculative merge queue`;
    }
  }
  if (type === "run-research-cycle") {
    {
      const d = uiState.drafts;
      const rcArgs = ["run", "research-runner", "execute", "--runner", d.researchRunner, "--model", d.researchModel];
      if (storePath !== undefined) {
        rcArgs.push("--store", storePath);
      }
      const proc = spawnManaged("research", rcArgs);
      uiState = { ...(uiState), "activeTab": "workers", "selectedProcessId": proc.id };
      latestSnap = await buildCurrentSnapshot();
      return `Started autonomous deep research (${proc.id}) with ${d.researchRunner} / ${d.researchModel}`;
    }
  }
  if (type === "run-inbox-research") {
    {
      const d = uiState.drafts;
      const lid = String((action["leadId"] ?? ""));
      const execArgs = ["run", "research-runner", "execute", "--runner", d.researchRunner, "--model", d.researchModel];
      if (lid.length > 0) {
        execArgs.push("--lead-id", lid);
      }
      if (storePath !== undefined) {
        execArgs.push("--store", storePath);
      }
      const proc = spawnManaged("research", execArgs);
      uiState = { ...(uiState), "activeTab": "workers", "selectedProcessId": proc.id };
      latestSnap = await buildCurrentSnapshot();
      return `Started autonomous deep research for ${lid} (${proc.id})`;
    }
  }
  if (type === "enqueue-research-merge") {
    {
      const br = (String((action["branchName"] ?? ""))).trim();
      if (!(assertBranchIsolatedSafety(br, true))) {
        throw new Error(`Refused non-research branch for merge enqueue: ${br}`);
      }
      const baseSha = resolveGitSha(repoRoot, "HEAD");
      const headSha = resolveGitSha(repoRoot, br);
      const mqId = `mq-res-${br.slice(14)}`;
      await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await enqueueMergeItem(h.session, { baseSha, "branch": br, "epoch": 1, headSha, "id": mqId, "status": "queued" })));
      latestSnap = await buildCurrentSnapshot();
      return `Enqueued verified research branch ${br} into speculative merge queue for automatic landing`;
    }
  }
  if (type === "discard-research-branch") {
    {
      const br = (String((action["branchName"] ?? ""))).trim();
      if (!(assertBranchIsolatedSafety(br, false))) {
        throw new Error(`Refused to discard non-research branch: ${br}`);
      }
      const delRes = gitExec(repoRoot, ["branch", "-D", br]);
      if (!(delRes.ok)) {
        throw new Error(`Failed to delete branch ${br}: ${delRes.stderr}`);
      }
      latestSnap = await buildCurrentSnapshot();
      return `Discarded staged research branch ${br}`;
    }
  }
  if (type === "run-scout-harvest") {
    {
      const proc = spawnManaged("scout", ["run", "research-scout", "harvest", "--limit", "5"]);
      uiState = { ...(uiState), "selectedProcessId": proc.id };
      latestSnap = await buildCurrentSnapshot();
      return `Started research scout harvest (${proc.id})`;
    }
  }
  if (type === "run-research-digest") {
    {
      const proc = spawnManaged("digest", ["run", "research-runner", "digest", "--cadence", "daily"]);
      uiState = { ...(uiState), "selectedProcessId": proc.id };
      latestSnap = await buildCurrentSnapshot();
      return `Started daily research digest (${proc.id})`;
    }
  }
  if ((type === "run-merge-queue") || (type === "auto-resolve-branch")) {
    {
      const mqArgs = buildOpsMergeQueueArgs(type, action, storePath);
      const proc = spawnManaged("merge-queue", mqArgs);
      uiState = { ...(uiState), "selectedProcessId": proc.id };
      latestSnap = await buildCurrentSnapshot();
      return type === "auto-resolve-branch" ? `Started auto-resolve merge cycle (${proc.id})` : `Started merge-queue cycle (${proc.id})`;
    }
  }
  if (type === "stop-process") {
    {
      const pidTarget = String((action["processId"] ?? ""));
      const found = procs.find(((p: ManagedProcRecord) => p.id === pidTarget));
      if ((found !== undefined) && (found.child !== null)) {
        {
          found.status = "stopped";
          found.child.kill("SIGTERM");
        }
      }
      latestSnap = await buildCurrentSnapshot();
      return `Sent SIGTERM to ${pidTarget}`;
    }
  }
  if ((type === "approve-proposal") || (type === "reject-proposal")) {
    {
      const dec = type === "approve-proposal" ? "approved" : "rejected";
      const msg = await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await curateOpsProposalOnSession(h.session, opsOperatorToken, dec, action)));
      latestSnap = await buildCurrentSnapshot();
      return msg;
    }
  }
  return "OK";
};
  const localShellJs = join(repoRoot, "packages/ui/dist/live-shell.js");
  const shellJsPath = existsSync(localShellJs) ? localShellJs : join(REPOSITORY, "packages/ui/dist/live-shell.js");
  const localUiCss = join(repoRoot, "packages/ui/src/styles.css");
  const uiCssPath = existsSync(localUiCss) ? localUiCss : join(REPOSITORY, "packages/ui/src/styles.css");
  const server = createServer((async (req: IncomingMessage, res: ServerResponse) => {
  try {
    {
      const rawUrl = req.url ?? "/";
      const pathOnly = (rawUrl.split("?"))[0] ?? "/";
      const reqMethod = req.method ?? "GET";
      const hostHeader = (typeof req.headers["host"]) === "string" ? (req.headers["host"] as string) : "";
      const origin = (typeof req.headers["origin"]) === "string" ? (req.headers["origin"] as string) : undefined;
      const fetchSite = (typeof req.headers["sec-fetch-site"]) === "string" ? (req.headers["sec-fetch-site"] as string) : "";
      const corsAllowed = (origin !== undefined) && isAllowedCorsOrigin(origin, corsOrigins);
      const corsHeaderOrigin = corsAllowed ? origin : undefined;
      const authHeader = (typeof req.headers["authorization"]) === "string" ? ((req.headers["authorization"] as string)).trim() : "";
      const bearerCandidate = authHeader.startsWith("Bearer ") ? (authHeader.slice(7)).trim() : "";
      const bearerOk = matchesOpsToken(bearerCandidate, authToken);
      const cookieHeader = (typeof req.headers["cookie"]) === "string" ? (req.headers["cookie"] as string) : "";
      const cookieOk = matchesOpsToken(parseCookieValue(cookieHeader, "lion_ops_session"), authToken);
      const isDocRoot = (reqMethod === "GET") && ((pathOnly === "/") || (pathOnly === "/index.html"));
      const isSessionAssetOrSse = (reqMethod === "GET") && ((pathOnly === "/ops-shell.js") || (pathOnly === "/ui-styles.css") || (pathOnly === "/api/ops/events") || pathOnly.startsWith("/api/ops/research-explorer/"));
      const queryOk = isDocRoot && matchesOpsToken(parseOpsQueryToken(rawUrl), authToken);
      const requireAuth = reqMethod !== "OPTIONS";
      const tokenOk = isDocRoot ? (bearerOk || cookieOk || queryOk) : (isSessionAssetOrSse ? (bearerOk || cookieOk) : bearerOk);
      const verdict = classifyLoopbackHttpAdmission(isExactLoopbackHostHeader(hostHeader, boundPort), isCrossSiteFetchMetadata(fetchSite), (origin !== undefined), ((origin !== undefined) && isSameLoopbackOrigin(origin, boundPort)), corsAllowed, requireAuth, tokenOk);
      if (verdict !== "admit") {
        {
          sendOpsAdmissionRejection(res, verdict, isDocRoot, tokenFilePath);
          return;
        }
      }
      if (reqMethod === "OPTIONS") {
        {
          sendJson(res, 204, { "ok": true }, corsHeaderOrigin);
          return;
        }
      }
      if ((reqMethod === "GET") && tryServeOpsStaticGet(res, pathOnly, repoRoot, shellJsPath, uiCssPath, corsHeaderOrigin, authToken)) {
        return;
      }
      if ((reqMethod === "GET") && (pathOnly === "/api/ops/snapshot")) {
        {
          latestSnap = await buildCurrentSnapshot();
          sendJson(res, 200, latestSnap, corsHeaderOrigin);
          return;
        }
      }
      if ((reqMethod === "GET") && (pathOnly === "/api/ops/ui")) {
        {
          const reqTab = parseOpsQueryTab(rawUrl) ?? uiState.activeTab;
          latestSnap = await buildCurrentSnapshot();
          sendJson(res, 200, { "activeTab": reqTab, rev, "tree": renderForTab(reqTab) }, corsHeaderOrigin);
          return;
        }
      }
      if ((reqMethod === "GET") && (pathOnly === "/api/ops/events")) {
        {
          const clientTab = parseOpsQueryTab(rawUrl) ?? uiState.activeTab;
          sseClients.set(res, clientTab);
          writeOpsSseHandshake(res, clientTab, rev, renderForTab(clientTab));
          req.on("close", (() => sseClients.delete(res)));
          return;
        }
      }
      if ((reqMethod === "POST") && (pathOnly === "/api/ops/action")) {
        {
          if (req.headers["x-lion-ops"] !== "1") {
            {
              sendJson(res, 403, { "error": "Missing X-Lion-Ops: 1 CSRF header." }, corsHeaderOrigin);
              return;
            }
          }
          const queryTab = parseOpsQueryTab(rawUrl);
          const rawBody = await readRequestBody(req);
          const parsed = JSON.parse(rawBody) as { readonly action?: Record<string, unknown>; readonly value?: unknown };
          const act = parsed.action ?? {  };
          const actType = String((act["type"] ?? ""));
          try {
            {
              const msg = await handleAction(act, parsed.value);
              if ((actType === "update-draft") && (act["debounce"] === true)) {
                {
                  sendJson(res, 200, { "message": msg, "ok": true, rev }, corsHeaderOrigin);
                  return;
                }
              }
              const meta = resolveOpsActionMeta(actType, queryTab, uiState.activeTab);
              if (meta.showToast) {
                {
                  toastSetAtMs = Date.now();
                  uiState = { ...(uiState), "toast": { "message": msg, "tone": "ok" } };
                }
              }
              const responseTab = meta.responseTab;
              const tree = actType === "set-tab" ? renderForTab(responseTab) : broadcastUi(responseTab);
              sendJson(res, 200, { "activeTab": responseTab, "message": msg, "ok": true, rev, tree }, corsHeaderOrigin);
            }
          } catch (actErr) {
            {
              const errText = actErr instanceof Error ? actErr.message : String(actErr);
              toastSetAtMs = Date.now();
              uiState = { ...(uiState), "toast": { "message": errText, "tone": "error" } };
              const errTab = queryTab ?? uiState.activeTab;
              const tree = broadcastUi(errTab);
              sendJson(res, 400, { "activeTab": errTab, "error": errText, "ok": false, rev, tree }, corsHeaderOrigin);
            }
          }
          return;
        }
      }
      sendJson(res, 404, { "error": `Not found: ${pathOnly}` }, corsHeaderOrigin);
    }
  } catch (reqErr) {
    {
      const reqErrMsg = reqErr instanceof Error ? reqErr.message : String(reqErr);
      const reqErrStatus = reqErrMsg.includes("256 KB") ? 413 : 500;
      sendJson(res, reqErrStatus, { "error": reqErrMsg }, undefined);
    }
  }
}));
  const maybeTriggerScheduledResearch = () => {
  const autoCfg = uiState.autonomy;
  const ivMin = autoCfg.researchIntervalMin;
  if (ivMin <= 0) {
    return false;
  }
  const runningResearch = (procs.filter(((p: ManagedProcRecord) => (p.status === "running") && ((p.kind === "research") || (p.kind === "scout"))))).length;
  const bd = latestSnap.budget;
  const nowMs = Date.now();
  const elapsedMs = autoCfg.lastTriggeredAtMs === 0 ? (ivMin * 60_000) : (nowMs - autoCfg.lastTriggeredAtMs);
  if (!(shouldTriggerScheduledResearch(ivMin, runningResearch, bd.spentTodayCents, bd.dailyCapCents, bd.spentWeekCents, bd.weeklyCapCents, elapsedMs))) {
    return false;
  }
  const d = uiState.drafts;
  spawnManaged("research", ["run", "research-runner", "execute", "--runner", d.researchRunner, "--model", d.researchModel]);
  uiState = { ...(uiState), "autonomy": { ...(autoCfg), "lastTriggeredAtMs": nowMs } };
  return true;
};
  const maybeAutoLandMergeQueue = () => {
  for (const b of latestSnap.branches.workerBranchDetails ?? []) {
    if ((b.status === "orphan") && (b.ahead === 0)) {
      gitExec(repoRoot, ["branch", "-d", b.branch]);
    }
  }
  const autoCfg = uiState.autonomy;
  if (!(autoCfg.autoLandBranches)) {
    return false;
  }
  const queuedCount = (latestSnap.mergeItems.filter(((m: OpsSnapshot["mergeItems"][number]) => m.status === "queued"))).length;
  const runningMerge = (procs.filter(((p: ManagedProcRecord) => (p.status === "running") && (p.kind === "merge-queue")))).length;
  const nowMs = Date.now();
  const cooldownMs = 30_000;
  const elapsedMs = autoCfg.lastAutoLandAtMs === 0 ? cooldownMs : (nowMs - autoCfg.lastAutoLandAtMs);
  if (!(shouldAutoLandMergeQueue(autoCfg.autoLandBranches, queuedCount, runningMerge, elapsedMs, cooldownMs))) {
    return false;
  }
  const mqArgs = ["run", "merge-queue", "--drain-all", "--auto-resolve-conflicts"];
  if (storePath !== undefined) {
    mqArgs.push("--store", storePath);
  }
  spawnManaged("merge-queue", mqArgs);
  uiState = { ...(uiState), "autonomy": { ...(autoCfg), "lastAutoLandAtMs": nowMs } };
  return true;
};
  const maybeSpawnAutoWorkers = () => {
  const autoCfg = uiState.autonomy;
  if (autoCfg.autoWorkers <= 0) {
    return false;
  }
  const rf = autoCfg.workerRunFilter.trim();
  const claimableCount = (latestSnap.tasks.filter(((t: OpsSnapshot["tasks"][number]) => t.isClaimable && ((rf.length === 0) || t.title.startsWith(`[${rf}]`) || t.title.includes(`research/runs/${rf}/`))))).length;
  const runningWorkers = (procs.filter(((p: ManagedProcRecord) => (p.status === "running") && (p.kind === "worker")))).length;
  const nowMs = Date.now();
  const cooldownMs = 15_000;
  const elapsedMs = autoCfg.lastAutoWorkersAtMs === 0 ? cooldownMs : (nowMs - autoCfg.lastAutoWorkersAtMs);
  if (!(shouldSpawnAutoWorkers(autoCfg.autoWorkers, claimableCount, runningWorkers, elapsedMs, cooldownMs))) {
    return false;
  }
  spawnManaged("worker", buildOpsAutoWorkerCmdArgs(autoCfg.autoWorkers, rf, storePath));
  uiState = { ...(uiState), "autonomy": { ...(autoCfg), "lastAutoWorkersAtMs": nowMs } };
  return true;
};
  const runBackgroundTick = async () => {
  let uiDirty: boolean = false;
  if ((uiState.toast !== undefined) && (toastSetAtMs > 0) && ((Date.now() - toastSetAtMs) >= 10_000)) {
    {
      toastSetAtMs = 0;
      uiState = { ...(uiState), "toast": undefined };
      uiDirty = true;
    }
  }
  const hasExpired = latestSnap.tasks.some(((t) => t.hasExpiredLease));
  if (hasExpired) {
    try {
      await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await advanceWorkClock(h.session, Date.now())));
    } catch (expErr) {
      undefined;
    }
  }
  const prevProofs = proofChecks;
  try {
    proofChecks = runOpsFormalVerification(repoRoot, false);
  } catch (pfErr) {
    undefined;
  }
  if (proofChecks !== prevProofs) {
    uiDirty = true;
  }
  if (await syncRoadmapIfChanged()) {
    uiDirty = true;
  }
  const runningMergeProcs = (procs.filter(((p: ManagedProcRecord) => (p.status === "running") && (p.kind === "merge-queue")))).length;
  if (runningMergeProcs === 0) {
    try {
      {
        const rec = await reconcileMergeQueueInRepo(repoRoot, storePath, "main");
        if ((rec.requeuedItems.length + (rec.settledMergedItems.length + (rec.settledRejectedItems.length + (rec.completedTasks.length + (rec.reopenedTasks.length + rec.quarantinedTasks.length))))) > 0) {
          {
            latestSnap = await buildCurrentSnapshot();
            uiDirty = true;
          }
        }
      }
    } catch (recErr) {
      undefined;
    }
  }
  if (maybeTriggerScheduledResearch()) {
    uiDirty = true;
  }
  if (maybeAutoLandMergeQueue()) {
    uiDirty = true;
  }
  if (maybeSpawnAutoWorkers()) {
    uiDirty = true;
  }
  const s = await buildCurrentSnapshot();
  latestSnap = s;
  const nextKey = snapFingerprint(s);
  if (uiDirty || (nextKey !== lastSnapKey)) {
    broadcastUi();
  }
};
  const initialBgTimer = pollMs > 0 ? setTimeout((() => {
  if (!(pollInFlight)) {
    {
      pollInFlight = true;
      ((runBackgroundTick()).catch((() => undefined))).finally((() => {
  pollInFlight = false;
}));
    }
  }
}), 50) : undefined;
  const pollTimer = pollMs > 0 ? setInterval((() => {
  if (((sseClients.size > 0) || uiState.autonomy.autoLandBranches || (uiState.autonomy.autoWorkers > 0) || (uiState.autonomy.researchIntervalMin > 0)) && !(pollInFlight)) {
    {
      pollInFlight = true;
      ((runBackgroundTick()).catch((() => undefined))).finally((() => {
  pollInFlight = false;
}));
    }
  }
}), pollMs) : undefined;
  server.headersTimeout = LOOPBACK_HTTP_HEADERS_TIMEOUT_MS;
  server.requestTimeout = LOOPBACK_HTTP_REQUEST_TIMEOUT_MS;
  server.keepAliveTimeout = LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS;
  server.maxConnections = LOOPBACK_HTTP_MAX_CONNECTIONS;
  await new Promise(((resolve, reject) => {
  server.once("error", reject);
  return server.listen(requestedPort, host, (() => resolve(undefined)));
}));
  const addr = server.address();
  const actualPort = (addr !== null) && ((typeof addr) === "object") ? addr.port : requestedPort;
  boundPort = actualPort;
  const defaultTokenPath = join(repoRoot, ".cache/ops-server", `token-${actualPort}`);
  tokenFilePath = options.tokenPath ?? defaultTokenPath;
  persistOpsTokenFile(tokenFilePath, authToken);
  const baseUrl = `http://${host}:${actualPort}`;
  const launchUrl = `${baseUrl}/?token=${authToken}`;
  let closed: boolean = false;
  const warmupTimer = setTimeout((() => {
  if (closed) {
    return;
  }
  try {
    {
      proofChecks = runOpsFormalVerification(repoRoot, false);
      broadcastUi();
    }
  } catch (proofWarmErr) {
    undefined;
  }
  if (!(closed) && (options.includeInitialRoadmap === true)) {
    ((syncRoadmapIfChanged()).then((async (changed: boolean) => {
  if (!(closed) && changed) {
    {
      latestSnap = await buildCurrentSnapshot();
      broadcastUi();
    }
  }
}))).catch((() => undefined));
  }
}), 10);
  return { authToken, "close": (async () => {
  closed = true;
  clearTimeout(warmupTimer);
  if (initialBgTimer !== undefined) {
    clearTimeout(initialBgTimer);
  }
  if (pollTimer !== undefined) {
    clearInterval(pollTimer);
  }
  for (const p of procs) {
    if (p.child !== null) {
      p.child.kill("SIGTERM");
    }
  }
  for (const c of sseClients.keys()) {
    try {
      c.end();
    } catch (endErr) {
      undefined;
    }
  }
  sseClients.clear();
  osc7501.clearAll();
  try {
    replicaHandle.close();
  } catch (repCloseErr) {
    undefined;
  }
  try {
    if (existsSync(tokenFilePath)) {
      unlinkSync(tokenFilePath);
    }
  } catch (tokUnlinkErr) {
    undefined;
  }
  server.closeAllConnections();
  return await new Promise(((resolve) => server.close((() => resolve(undefined)))));
}), host, launchUrl, "port": actualPort, server, "tokenPath": tokenFilePath, "url": baseUrl };
};
