// Generated from specs/metrics/ops-server.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Loopback-only HTTP+SSE control plane server for Lion Mission Control (bun run ops) serving @lionlang/ui live-shell, live OpsSnapshot JSON, SSE updates, SQLite WAL mutations, inbox/roadmap promotion, and managed worker/researcher subprocess supervision.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import type { UiNode } from "../../ui/src/types.ts";
import { cleanGitEnv } from "./git-env.ts";
import { gitExec, resolveGitSha } from "./merge-queue-cli.ts";
import { clampOpsPort, isAllowedOpsAction, isLoopbackHost, shouldTriggerScheduledResearch, validateInboxUrl } from "./ops-kernel.ts";
import { collectOpsSnapshot, type OpsInboxItem, type OpsManagedProcess, type OpsSnapshot, readResearchInbox } from "./ops-snapshot.ts";
import { buildOpsDashboardUi, createDefaultOpsUiState, type OpsProofCheckResult, type OpsUiState, runOpsFormalVerification, runOpsFormalVerificationAsync } from "./ops-ui.ts";
import { openSharedQueueSession, type SharedQueueSessionHandle, withSharedQueueRetry } from "./queue-cli.ts";
import { hydrateResearchLeadMetadata } from "./research-execute.ts";
import { loadResearchRoadmapAsync, promoteRoadmapCandidatesToQueue, type RoadmapCandidateItem } from "./research-promote.ts";
import { assertBranchIsolatedSafety } from "./research-runner-kernel.ts";
import { REPOSITORY } from "./sources.ts";
import { advanceWorkClock, enqueueMergeItem, enqueueWorkTask, releaseWorkLease } from "./work-queue.ts";

export interface OpsServerOptions {
  readonly host?: string | undefined;
  readonly includeInitialRoadmap?: boolean | undefined;
  readonly pollIntervalMs?: number | undefined;
  readonly port?: number | undefined;
  readonly repoRoot?: string | undefined;
  readonly storePath?: string | undefined;
}

export interface OpsServerHandle {
  readonly close: () => Promise<void>;
  readonly host: string;
  readonly port: number;
  readonly server: Server;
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

const OPS_INDEX_HTML: string = "<!doctype html>\n<html lang=\"en\">\n<head>\n  <meta charset=\"utf-8\" />\n  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />\n  <title>Lion Mission Control</title>\n  <link rel=\"stylesheet\" href=\"/ui-styles.css\" />\n</head>\n<body>\n  <main id=\"lion-live-root\" data-api-base=\"/api/ops\" data-lion-tab-hash=\"1\" data-theme=\"light\"></main>\n  <script src=\"/ops-shell.js\" defer></script>\n</body>\n</html>\n";

const OPS_EXTRA_CSS: string = "\nbody { margin: 0; background: var(--lion-bg, #faf8f4); color: var(--lion-fg, #1c1917); font-family: system-ui, -apple-system, sans-serif; }\n.ops-shell { max-width: 1320px; margin: 0 auto; padding: 20px 20px 64px; }\n.ops-shell .lion-ui-card-subtitle { max-width: none; }\n.ops-topbar { flex-wrap: wrap; justify-content: space-between; }\n.ops-nav-tabs { flex-wrap: wrap; }\n.ops-toast-bar { display: flex; align-items: center; gap: 10px; background: var(--lion-ui-surface, #fdfcf9); border: 1px solid var(--lion-ui-border-strong, rgba(28, 25, 23, 0.16)); border-radius: 10px; box-shadow: 0 4px 16px rgba(28, 25, 23, 0.1); padding: 6px 10px 6px 6px; }\n.ops-toast-bar > :first-child { flex: 1 1 auto; border: 0; box-shadow: none; background: transparent; padding: 6px 8px; }\n.ops-toast-wrap { position: relative; z-index: 20; }\n.lion-ui-badge { white-space: nowrap; }\n.ops-proofs-table td:first-child, [data-ui-key=\"ops-proofs-table\"] td:first-child, [data-ui-key=\"ops-ov-live-workers-table\"] td:first-child, [data-ui-key=\"ops-active-workers-table\"] td:first-child, [data-ui-key=\"ops-active-workers-table\"] td:nth-child(4), [data-ui-key=\"ops-friction-table\"] td:first-child, [data-ui-key=\"ops-friction-table\"] td:nth-child(2), [data-ui-key=\"ops-inbox-table\"] td:nth-child(2), [data-ui-key=\"ops-inbox-table\"] td:nth-child(3) { white-space: nowrap; overflow-wrap: normal; }\n[data-ui-key=\"ops-proc-log-code\"], [data-ui-key=\"ops-live-worker-log-code\"] { max-height: 420px; overflow-y: auto; }\n.ops-btn-link, [data-ui-key=\"ops-rr-src-link\"] { display: inline-flex; align-items: center; padding: 0.42rem 0.85rem; border: 1px solid var(--lion-ui-border-strong, rgba(28, 25, 23, 0.2)); border-radius: 999px; text-decoration: none; font-size: 0.82rem; font-weight: 550; color: var(--lion-ui-fg, #1c1917); background: var(--lion-ui-surface, #fdfcf9); }\n.ops-btn-link:hover, [data-ui-key=\"ops-rr-src-link\"]:hover { border-color: var(--lion-ui-accent, #b45309); color: var(--lion-ui-accent, #b45309); }\n.ops-report-body { max-height: 72vh; overflow-y: auto; padding: 16px 20px; border: 1px solid var(--lion-ui-border, rgba(28, 25, 23, 0.1)); border-radius: 8px; background: var(--lion-ui-surface-inset, #f3efe8); }\n.ops-report-bullet { padding-left: 14px; }\n@media (min-width: 600px) and (max-width: 860px) { .ops-kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }\n";

const readRequestBody = (req: IncomingMessage): Promise<string> =>
  new Promise(((resolve, reject) => {
  const chunks = [] as Buffer[];
  let total: number = 0;
  req.on("data", ((chunk: Buffer) => {
  total += chunk.length;
  if (total > 262_144) {
    reject(new Error("Request body exceeds 256 KB limit"));
  }
  return chunks.push(chunk);
}));
  req.on("end", (() => resolve((Buffer.concat(chunks)).toString("utf8"))));
  return req.on("error", reject);
}));

const sendJson = (res: ServerResponse, status: number, payload: unknown, origin: string | undefined = undefined): void => {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  if ((origin !== undefined) && (origin.startsWith("http://localhost:") || origin.startsWith("http://127.0.0.1:"))) {
    {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Lion-Ops");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    }
  }
  res.end(JSON.stringify(payload));
  return;
};

const writeInboxItems = (repoRoot: string, items: readonly OpsInboxItem[]): void => {
  const inboxPath = join(repoRoot, "research/inbox.json");
  mkdirSync(dirname(inboxPath), { "recursive": true });
  writeFileSync(inboxPath, `${JSON.stringify({ "description": "Manual human drop-box for ad-hoc links, X threads, papers, repos, or UX ideas. Entries are harvested at top human priority by `bun run research-scout`.", items, "version": 1 }, null, 2)}\n`, "utf8");
  return;
};

/** Normalizes an untrusted tab string into one of Mission Control's 6 valid tab IDs, returning undefined otherwise. */
export const normalizeOpsTab = (raw: unknown): OpsUiState["activeTab"] | undefined => {
  if ((typeof raw) !== "string") {
    return undefined;
  }
  const s = (raw.trim()).toLowerCase();
  if ((s === "overview") || (s === "queue") || (s === "workers") || (s === "researchers") || (s === "merge") || (s === "proofs")) {
    return s as OpsUiState["activeTab"];
  }
  return undefined;
};

/** Non-destructively archives a persisted worker run report (.json and optional .log) from .cache/worker-runs/ into .cache/worker-runs/archived/. */
export const archiveWorkerRunReport = (repoRoot: string, taskId: string, epoch: number): boolean => {
  const safeId = ((taskId.toLowerCase()).replace(/[^a-z0-9._-]+/g, "-")).replace(/^-+|-+$/g, "");
  const slug = safeId.length > 0 ? safeId : "task";
  const runsDir = join(repoRoot, ".cache/worker-runs");
  const archDir = join(runsDir, "archived");
  const base = `${slug}-e${epoch}`;
  const jsonSrc = join(runsDir, `${base}.json`);
  const logSrc = join(runsDir, `${base}.log`);
  let moved: boolean = false;
  if (existsSync(jsonSrc)) {
    {
      mkdirSync(archDir, { "recursive": true });
      renameSync(jsonSrc, join(archDir, `${base}.json`));
      moved = true;
    }
  }
  if (existsSync(logSrc)) {
    {
      mkdirSync(archDir, { "recursive": true });
      renameSync(logSrc, join(archDir, `${base}.log`));
      moved = true;
    }
  }
  return moved;
};

/** Starts Lion Mission Control loopback HTTP+SSE server with live @lionlang/ui rendering, read-only WAL polling, direct queue/research mutations, and managed local worker/researcher process supervision. */
export const startOpsServer = async (options: OpsServerOptions = {}): Promise<OpsServerHandle> => {
  const repoRoot = options.repoRoot ?? REPOSITORY;
  const host = options.host ?? "127.0.0.1";
  if (!(isLoopbackHost(host))) {
    throw new Error(`Security guard: bun run ops only binds to loopback hosts (127.0.0.1, localhost, ::1); refused ${host}`);
  }
  const requestedPort = options.port === 0 ? 0 : clampOpsPort((options.port ?? 3040));
  const storePath = options.storePath;
  const pollMs = options.pollIntervalMs ?? 2500;
  let replicaHandle: SharedQueueSessionHandle = await openSharedQueueSession(repoRoot, storePath, { "readOnly": true });
  let pollInFlight: boolean = false;
  let uiState: OpsUiState = createDefaultOpsUiState();
  let rev: number = 1;
  let proofChecks: readonly OpsProofCheckResult[] = [] as readonly OpsProofCheckResult[];
  let cachedRoadmap: readonly RoadmapCandidateItem[] | undefined = undefined;
  let procSeq: number = 0;
  const procs = [] as ManagedProcRecord[];
  const sseClients = new Map<ServerResponse, OpsUiState["activeTab"]>();
  const parseQueryTab = (rawUrl: string) => {
  try {
    {
      const qIdx = rawUrl.indexOf("?");
      if (qIdx < 0) {
        return undefined;
      }
      const params = new URLSearchParams(rawUrl.slice((qIdx + 1)));
      return normalizeOpsTab(params.get("tab"));
    }
  } catch (qErr) {
    return undefined;
  }
};
  const snapshotProcs = () => procs.map(((p: ManagedProcRecord) => ({ "command": p.command, "exitCode": p.exitCode, "id": p.id, "kind": p.kind, "logLines": p.logLines.slice(), "pid": p.pid, "startedAt": p.startedAt, "status": p.status })));
  const buildCurrentSnapshot = async () => {
  try {
    return await collectOpsSnapshot({ cachedRoadmap, "handle": replicaHandle, "processes": snapshotProcs(), repoRoot, storePath });
  } catch (syncErr) {
    {
      try {
        replicaHandle.close();
      } catch (closeErr) {
        undefined;
      }
      replicaHandle = await openSharedQueueSession(repoRoot, storePath, { "readOnly": true });
      return await collectOpsSnapshot({ cachedRoadmap, "handle": replicaHandle, "processes": snapshotProcs(), repoRoot, storePath });
    }
  }
};
  let latestSnap: OpsSnapshot = await buildCurrentSnapshot();
  const renderForTab = (tab: OpsUiState["activeTab"]) => buildOpsDashboardUi(latestSnap, { ...(uiState), "activeTab": tab }, proofChecks, repoRoot);
  let cachedRoadmapMtime: number = -1;
  let roadmapInitStarted: boolean = false;
  let toastSetAtMs: number = 0;
  const snapFingerprint = (s: OpsSnapshot) => JSON.stringify({ ...(s), "updatedAt": "" });
  let lastSnapKey: string = snapFingerprint(latestSnap);
  const syncRoadmapIfChanged = async () => {
  try {
    {
      const rmPath = join(repoRoot, "research/model.json");
      const stepsPath = join(repoRoot, "research/steps");
      const hasModel = existsSync(rmPath);
      if (!(hasModel)) {
        {
          if (!(existsSync(stepsPath)) || roadmapInitStarted || uiState.roadmapLoading) {
            return false;
          }
          roadmapInitStarted = true;
          uiState = { ...(uiState), "roadmapLoading": true };
          try {
            {
              const rmInit = await loadResearchRoadmapAsync(repoRoot);
              cachedRoadmap = rmInit.items;
              cachedRoadmapMtime = existsSync(rmPath) ? (statSync(rmPath)).mtimeMs : 0;
              uiState = { ...(uiState), "roadmapLoading": false };
              return true;
            }
          } catch (rmInitErr) {
            {
              cachedRoadmap = [];
              uiState = { ...(uiState), "roadmapLoading": false };
              return true;
            }
          }
        }
      }
      const mtime = (statSync(rmPath)).mtimeMs;
      if (mtime === cachedRoadmapMtime) {
        return false;
      }
      const rm = await loadResearchRoadmapAsync(repoRoot);
      cachedRoadmap = rm.items;
      cachedRoadmapMtime = mtime;
      uiState = { ...(uiState), "roadmapLoading": false };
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
  let chunkTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleLogBroadcast = () => {
  if (chunkTimer === null) {
    chunkTimer = setTimeout((() => {
  chunkTimer = null;
  latestSnap = { ...(latestSnap), "processes": snapshotProcs() };
  return broadcastUi();
}), 120);
  }
};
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
  return scheduleLogBroadcast();
};
  if (child.stdout !== null) {
    child.stdout.on("data", appendChunk);
  }
  if (child.stderr !== null) {
    child.stderr.on("data", appendChunk);
  }
  child.on("close", ((code: number | null) => {
  if (chunkTimer !== null) {
    {
      clearTimeout(chunkTimer);
      chunkTimer = null;
    }
  }
  rec.child = null;
  rec.exitCode = code;
  if (rec.status === "running") {
    rec.status = "exited";
  }
  rec.logLines.push(`[exited code=${code ?? -1}]`);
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
    {
      const nextTab = String(((action["tab"] ?? value) ?? "overview")) as OpsUiState["activeTab"];
      const keepToast = (uiState.toast !== undefined) && (uiState.toast.tone === "error") ? uiState.toast : undefined;
      uiState = { ...(uiState), "activeTab": nextTab, "toast": keepToast };
      return "Switched view";
    }
  }
  if (type === "update-draft") {
    {
      const field = String((action["field"] ?? ""));
      const nextDrafts = { ...(uiState.drafts) } as Record<string, unknown>;
      nextDrafts[field] = value;
      uiState = { ...(uiState), "drafts": (nextDrafts as unknown) as OpsUiState["drafts"] };
      return "Updated draft";
    }
  }
  if (type === "select-research-run") {
    {
      const nextRunId = (String((action["runId"] ?? ""))).trim();
      uiState = { ...(uiState), "activeTab": "researchers", "selectedResearchRunId": nextRunId.length > 0 ? nextRunId : undefined };
      return nextRunId.length > 0 ? "Opened autonomous research report" : "Closed research report";
    }
  }
  if (type === "select-run") {
    {
      uiState = { ...(uiState), "activeTab": "workers", "selectedRunId": String((action["runId"] ?? "")) };
      return "Selected run report";
    }
  }
  if (type === "select-live-worker") {
    {
      uiState = { ...(uiState), "activeTab": "workers", "selectedLiveWorkerId": String((action["workerKey"] ?? "")) };
      return "Opened live worker log";
    }
  }
  if (type === "archive-run") {
    {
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
      const d = uiState.drafts;
      const cmdArgs = ["run", "worker", "--concurrency", "1", "--once", "--task", tid, "--runner", d.workerRunner, "--print-timeout", `${d.workerTimeoutSec ?? "0"}s`];
      if (storePath !== undefined) {
        cmdArgs.push("--store", storePath);
      }
      if (d.workerStrictProcedure) {
        cmdArgs.push("--strict-procedure");
      }
      if (d.workerDrainMerge) {
        cmdArgs.push("--drain-merge-queue");
      }
      const proc = spawnManaged("worker", cmdArgs);
      uiState = { ...(uiState), "activeTab": "workers", "selectedProcessId": proc.id, "selectedRunId": uiState.selectedRunId === rid ? undefined : uiState.selectedRunId };
      latestSnap = await buildCurrentSnapshot();
      return `Archived ${rid} and started retry worker for ${tid}`;
    }
  }
  if (type === "set-autonomy") {
    {
      const rawMin = Number(((action["intervalMin"] ?? value) ?? 0));
      const ivMin = Number.isFinite(rawMin) && (rawMin > 0) ? Math.floor(rawMin) : 0;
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
      return `Auto-filled metadata: ${meta.title}`;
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
      const nextItems = existing.concat([{ "addedAt": (new Date()).toISOString(), "domain": dom, "id": nextId, "level": lvl, "notes": d.inboxNotes, "status": "queued", title, "url": finalUrl }]);
      writeInboxItems(repoRoot, nextItems);
      uiState = { ...(uiState), "drafts": { ...(d), "inboxNotes": "", "inboxTitle": "", "inboxUrl": "" } };
      latestSnap = await buildCurrentSnapshot();
      return `Added inbox lead: ${title}`;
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
      proofChecks = await runOpsFormalVerificationAsync(repoRoot, (action["force"] === true));
      const okCnt = (proofChecks.filter(((pr: OpsProofCheckResult) => pr.holds && pr.valid))).length;
      return `Verified ${okCnt}/${proofChecks.length} Lion formal proofs & TLA+ checks`;
    }
  }
  if ((type === "start-worker") || (type === "run-task")) {
    {
      const d = uiState.drafts;
      const explicitTask = type === "run-task" ? (String((action["taskId"] ?? ""))).trim() : ((d.workerTaskFilter ?? "")).trim();
      const conc = type === "run-task" ? "1" : d.workerConcurrency;
      const cmdArgs = ["run", "worker", "--concurrency", conc, "--runner", d.workerRunner, "--model", (d.workerModel ?? "gemini-4-neon-high"), "--effort", (d.workerEffort ?? "high"), "--print-timeout", `${d.workerTimeoutSec ?? "0"}s`];
      if (storePath !== undefined) {
        cmdArgs.push("--store", storePath);
      }
      if (explicitTask.length > 0) {
        cmdArgs.push("--task", explicitTask);
      }
      if (d.workerStrictProcedure) {
        cmdArgs.push("--strict-procedure");
      }
      if (d.workerVerifyGate === false) {
        cmdArgs.push("--no-default-validate");
      }
      if (d.workerWatch && (type !== "run-task")) {
        cmdArgs.push("--watch");
      } else if (d.workerOnce || (type === "run-task")) {
        cmdArgs.push("--once");
      }
      if (d.workerDrainMerge) {
        cmdArgs.push("--drain-merge-queue");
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
      const proc = spawnManaged("research", ["run", "research-runner", "execute", "--runner", d.researchRunner, "--model", d.researchModel]);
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
      const proc = spawnManaged("research", execArgs);
      uiState = { ...(uiState), "activeTab": "workers", "selectedProcessId": proc.id };
      latestSnap = await buildCurrentSnapshot();
      return `Started autonomous deep research for ${lid} (${proc.id})`;
    }
  }
  if (type === "enqueue-research-merge") {
    {
      const br = (String((action["branchName"] ?? ""))).trim();
      if (!(assertBranchIsolatedSafety(br, false))) {
        throw new Error(`Refused non-research branch for HITL merge enqueue: ${br}`);
      }
      const baseSha = resolveGitSha(repoRoot, "HEAD");
      const headSha = resolveGitSha(repoRoot, br);
      const mqId = `mq-res-${br.slice(14)}`;
      await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await enqueueMergeItem(h.session, { baseSha, "branch": br, "epoch": 1, headSha, "id": mqId, "status": "queued" })));
      latestSnap = await buildCurrentSnapshot();
      return `Enqueued HITL-reviewed research branch ${br} into merge queue (run Drain Merge Queue or bun run merge-main to land)`;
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
  if (type === "run-merge-queue") {
    {
      const mqArgs = ["run", "merge-queue", "--drain-all"];
      if (storePath !== undefined) {
        mqArgs.push("--store", storePath);
      }
      if (action["dryRun"] === true) {
        mqArgs.push("--dry-run");
      }
      const proc = spawnManaged("merge-queue", mqArgs);
      uiState = { ...(uiState), "selectedProcessId": proc.id };
      latestSnap = await buildCurrentSnapshot();
      return `Started merge-queue cycle (${proc.id})`;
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
      const origin = (typeof req.headers["origin"]) === "string" ? (req.headers["origin"] as string) : undefined;
      if (req.method === "OPTIONS") {
        {
          sendJson(res, 204, { "ok": true }, origin);
          return;
        }
      }
      if ((req.method === "GET") && ((pathOnly === "/") || (pathOnly === "/index.html"))) {
        {
          res.statusCode = 200;
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.end(OPS_INDEX_HTML);
          return;
        }
      }
      if ((req.method === "GET") && (pathOnly === "/ops-shell.js")) {
        {
          if (!(existsSync(shellJsPath))) {
            {
              sendJson(res, 503, { "error": "Missing packages/ui/dist/live-shell.js — run bun run build first." }, origin);
              return;
            }
          }
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/javascript; charset=utf-8");
          res.setHeader("Cache-Control", "no-store");
          res.end(readFileSync(shellJsPath, "utf8"));
          return;
        }
      }
      if ((req.method === "GET") && (pathOnly === "/ui-styles.css")) {
        {
          const baseCss = existsSync(uiCssPath) ? readFileSync(uiCssPath, "utf8") : "";
          res.statusCode = 200;
          res.setHeader("Content-Type", "text/css; charset=utf-8");
          res.setHeader("Cache-Control", "no-store");
          res.end(`${baseCss}${OPS_EXTRA_CSS}`);
          return;
        }
      }
      if ((req.method === "GET") && (pathOnly === "/api/ops/snapshot")) {
        {
          latestSnap = await buildCurrentSnapshot();
          sendJson(res, 200, latestSnap, origin);
          return;
        }
      }
      if ((req.method === "GET") && (pathOnly === "/api/ops/ui")) {
        {
          const reqTab = parseQueryTab(rawUrl) ?? uiState.activeTab;
          latestSnap = await buildCurrentSnapshot();
          sendJson(res, 200, { "activeTab": reqTab, rev, "tree": renderForTab(reqTab) }, origin);
          return;
        }
      }
      if ((req.method === "GET") && (pathOnly === "/api/ops/events")) {
        {
          const clientTab = parseQueryTab(rawUrl) ?? uiState.activeTab;
          res.statusCode = 200;
          res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
          res.setHeader("Cache-Control", "no-cache");
          res.setHeader("Connection", "keep-alive");
          sseClients.set(res, clientTab);
          res.write(`event: ui\ndata: ${JSON.stringify({ "activeTab": clientTab, rev, "tree": renderForTab(clientTab) })}\n\n`);
          req.on("close", (() => sseClients.delete(res)));
          return;
        }
      }
      if ((req.method === "POST") && (pathOnly === "/api/ops/action")) {
        {
          if (req.headers["x-lion-ops"] !== "1") {
            {
              sendJson(res, 403, { "error": "Missing X-Lion-Ops: 1 CSRF header." }, origin);
              return;
            }
          }
          const queryTab = parseQueryTab(rawUrl);
          const rawBody = await readRequestBody(req);
          const parsed = JSON.parse(rawBody) as { readonly action?: Record<string, unknown>; readonly value?: unknown };
          const act = parsed.action ?? {  };
          const actType = String((act["type"] ?? ""));
          try {
            {
              const msg = await handleAction(act, parsed.value);
              if ((actType === "update-draft") && (act["debounce"] === true)) {
                {
                  sendJson(res, 200, { "message": msg, "ok": true, rev }, origin);
                  return;
                }
              }
              if ((actType !== "update-draft") && (actType !== "set-tab") && (actType !== "select-run") && (actType !== "select-research-run") && (actType !== "select-process") && (actType !== "select-live-worker") && (actType !== "clear-toast")) {
                {
                  toastSetAtMs = Date.now();
                  uiState = { ...(uiState), "toast": { "message": msg, "tone": "ok" } };
                }
              }
              const jumpsToWorkers = (actType === "select-run") || (actType === "select-process") || (actType === "select-live-worker") || (actType === "start-worker") || (actType === "retry-run") || (actType === "run-research-cycle") || (actType === "run-inbox-research");
              const jumpsToResearchers = actType === "select-research-run";
              const responseTab = actType === "set-tab" ? uiState.activeTab : (jumpsToWorkers ? "workers" : (jumpsToResearchers ? "researchers" : (queryTab ?? uiState.activeTab)));
              const tree = actType === "set-tab" ? renderForTab(responseTab) : broadcastUi(responseTab);
              sendJson(res, 200, { "activeTab": responseTab, "message": msg, "ok": true, rev, tree }, origin);
            }
          } catch (actErr) {
            {
              const errText = actErr instanceof Error ? actErr.message : String(actErr);
              toastSetAtMs = Date.now();
              uiState = { ...(uiState), "toast": { "message": errText, "tone": "error" } };
              const errTab = queryTab ?? uiState.activeTab;
              const tree = broadcastUi(errTab);
              sendJson(res, 400, { "activeTab": errTab, "error": errText, "ok": false, rev, tree }, origin);
            }
          }
          return;
        }
      }
      sendJson(res, 404, { "error": `Not found: ${pathOnly}` }, origin);
    }
  } catch (reqErr) {
    sendJson(res, 500, { "error": (reqErr instanceof Error ? reqErr.message : String(reqErr)) }, undefined);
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
  let closed: boolean = false;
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
  ((runOpsFormalVerificationAsync(repoRoot, false)).then(((checks: readonly OpsProofCheckResult[]) => {
  if (!(closed) && (checks !== proofChecks)) {
    {
      proofChecks = checks;
      broadcastUi();
    }
  }
}))).catch((() => undefined));
  if (await syncRoadmapIfChanged()) {
    uiDirty = true;
  }
  if (maybeTriggerScheduledResearch()) {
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
  if ((sseClients.size > 0) && !(pollInFlight)) {
    {
      pollInFlight = true;
      ((runBackgroundTick()).catch((() => undefined))).finally((() => {
  pollInFlight = false;
}));
    }
  }
}), pollMs) : undefined;
  await new Promise(((resolve, reject) => {
  server.once("error", reject);
  return server.listen(requestedPort, host, (() => resolve(undefined)));
}));
  const addr = server.address();
  const actualPort = (addr !== null) && ((typeof addr) === "object") ? addr.port : requestedPort;
  const warmupTimer = setTimeout((() => {
  if (closed) {
    return;
  }
  ((runOpsFormalVerificationAsync(repoRoot, false)).then(((checks: readonly OpsProofCheckResult[]) => {
  if (!(closed)) {
    {
      proofChecks = checks;
      broadcastUi();
    }
  }
}))).catch((() => undefined));
  if (!(closed) && ((options.includeInitialRoadmap === true) || existsSync(join(repoRoot, "research/model.json")) || existsSync(join(repoRoot, "research/steps")))) {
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
  return { "close": (async () => {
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
  try {
    replicaHandle.close();
  } catch (repCloseErr) {
    undefined;
  }
  return await new Promise(((resolve) => server.close((() => resolve(undefined)))));
}), host, "port": actualPort, server, "url": `http://${host}:${actualPort}` };
};
