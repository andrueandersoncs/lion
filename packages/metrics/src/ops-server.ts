// Generated from specs/metrics/ops-server.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Loopback-only HTTP+SSE control plane server for Lion Mission Control (bun run ops) serving @lionlang/ui live-shell, live OpsSnapshot JSON, SSE updates, SQLite WAL mutations, inbox/roadmap promotion, and managed worker/researcher subprocess supervision.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, unlinkSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import { LOOPBACK_HTTP_HEADERS_TIMEOUT_MS, LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS, LOOPBACK_HTTP_MAX_CONNECTIONS, LOOPBACK_HTTP_REQUEST_TIMEOUT_MS } from "../../cli/src/admission.ts";
import type { UiNode } from "../../ui/src/types.ts";
import { createOsc7501Reporter, type OscStreamWriter, shouldEnableRexSupervision } from "@lionlang/rex";
import { cleanGitEnv } from "./git-env.ts";
import { applyOpsAutonomyAction, computeCodeFingerprint, evaluateOpsHotReloadTick, loadOrPreserveOpsToken, OPS_WATCHED_PATHS, restoreOpsBootAutonomy, savePersistedOpsAutonomy, syncOpsRoadmapIfChanged } from "./hot-reload.ts";
import { gitExec, isExternalMergeQueueLockActive, reconcileMergeQueueInRepo } from "./merge-queue-cli.ts";
import { dispatchOpsBoardAction } from "./ops-board.ts";
import { type OpsConductorStatus, type OpsSelfEvalEntry, readOpsConductorStatus, releaseOpsConductorLease, runOpsSelfEvalCycle, tryAcquireOrRenewOpsConductor } from "./ops-conductor.ts";
import { clampOpsPort, computeAutoDrainSlots, HOT_RELOAD_EXIT_CODE, isAllowedOpsAction, isLoopbackHost, shouldAdvanceWorkClock, shouldAutoDrainWorkers, shouldAutoLandMergeQueue, shouldRunConductorAutonomy, shouldRunScheduledSelfEval, shouldTriggerScheduledResearch, validateInboxUrl } from "./ops-kernel.ts";
import { collectOpsSnapshot, type OpsManagedProcess, type OpsSnapshot } from "./ops-snapshot.ts";
import { archiveWorkerRunReportFiles, broadcastOpsSseClients, buildOpsAutoDrainCmdArgs, buildOpsDashboardUi, buildOpsMergeQueueArgs, buildOpsRetryCmdArgs, buildOpsWorkerCmdArgs, createDefaultOpsUiState, evaluateOpsRequestAdmission, handleOpsMergeItemAction, handleOpsTeamworkAction, normalizeOpsTabValue, type OpsProofCheckResult, type OpsUiState, parseOpsQueryTab, persistOpsTokenFile, readOpsRequestBody as readRequestBody, resolveOpsActionMeta, runOpsFormalVerification, runOpsFormalVerificationAsync, sendOpsAdmissionRejection, sendOpsJson as sendJson, tryServeOpsStaticGet, writeOpsSseHandshake } from "./ops-ui.ts";
import { applyOpsViewAction, runOpsBranchAction, runOpsDataAction } from "./ops-server-helpers.ts";
import { openSharedQueueSession, type SharedQueueSessionHandle, withSharedQueueRetry } from "./queue-cli.ts";
import { hydrateResearchLeadMetadata } from "./research-execute.ts";
import { loadResearchRoadmapAsync, type RoadmapCandidateItem } from "./research-promote.ts";
import { REPOSITORY } from "./sources.ts";
import { advanceWorkClock } from "./work-queue.ts";
import { curateOpsProposalOnSession } from "./worker-memory-loop.ts";

export interface OpsServerOptions {
  readonly authToken?: string | undefined;
  readonly autoDrainWorkers?: boolean | undefined;
  readonly autoLandBranches?: boolean | undefined;
  readonly autoPushMain?: boolean | undefined;
  readonly autoUpgradeOnCodeChange?: boolean | undefined;
  readonly autoWorkers?: number | undefined;
  readonly corsOrigins?: readonly string[] | undefined;
  readonly exitOnHotReload?: boolean | undefined;
  readonly host?: string | undefined;
  readonly includeInitialRoadmap?: boolean | undefined;
  readonly passiveMirror?: boolean | undefined;
  readonly pollIntervalMs?: number | undefined;
  readonly port?: number | undefined;
  readonly preserveToken?: boolean | undefined;
  readonly repoRoot?: string | undefined;
  readonly researchIntervalMin?: number | undefined;
  readonly rex?: boolean | undefined;
  readonly rexOscStream?: OscStreamWriter | undefined;
  readonly statePath?: string | undefined;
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

/** Normalizes an untrusted tab string into one of Mission Control's 6 valid tab IDs, returning undefined otherwise. */
export const normalizeOpsTab = (raw: unknown): OpsUiState["activeTab"] | undefined =>
  normalizeOpsTabValue(raw);

/** Non-destructively archives a persisted worker run report (.json and optional .log) from shared <git-common-dir>/lion-worker-runs/ and legacy .cache/worker-runs/ into archived/. */
export const archiveWorkerRunReport = (repoRoot: string, taskId: string, epoch: number, storePath: string | undefined = undefined): boolean =>
  archiveWorkerRunReportFiles(repoRoot, taskId, epoch, storePath);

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
  let authToken: string = rawAuthToken.length > 0 ? rawAuthToken : (randomBytes(24)).toString("base64url");
  const corsOrigins = options.corsOrigins ?? [];
  let tokenFilePath: string = "";
  let stateFilePath: string = "";
  let preserveTokenOnClose: boolean = false;
  let closed: boolean = false;
  let closeServerRef: (() => Promise<void>) | undefined = undefined;
  const bootFingerprint = computeCodeFingerprint(repoRoot, OPS_WATCHED_PATHS);
  const bootHeadRes = gitExec(repoRoot, ["rev-parse", "HEAD"]);
  const bootHeadSha = bootHeadRes.ok ? bootHeadRes.stdout : "";
  let passiveMirrorMode: boolean = options.passiveMirror === true;
  let selfEvalInFlight: boolean = false;
  let lastClockedExpiredSig: string = "";
  let lastClockAdvanceMs: number = 0;
  let lastBgTickAtMs: number = 0;
  let logBroadcastTimer: ReturnType<typeof setTimeout> | undefined = undefined;
  const storePath = options.storePath;
  let conductorStatus: OpsConductorStatus = readOpsConductorStatus(repoRoot, storePath);
  const pollMs = options.pollIntervalMs ?? 2500;
  const opsOperatorToken = (randomBytes(16)).toString("hex");
  let replicaHandle: SharedQueueSessionHandle = await openSharedQueueSession(repoRoot, storePath, { "readOnly": true });
  let pollInFlight: boolean = false;
  let uiState: OpsUiState = createDefaultOpsUiState();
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
  let rawSnap: OpsSnapshot | undefined = undefined as OpsSnapshot | undefined;
  try {
    rawSnap = await collectOpsSnapshot({ cachedRoadmap, "handle": replicaHandle, "processes": snapshotProcs(), repoRoot, storePath });
  } catch (syncErr) {
    {
      try {
        replicaHandle.close();
      } catch (closeErr) {
        undefined;
      }
      replicaHandle = await openSharedQueueSession(repoRoot, storePath, { "readOnly": true });
      rawSnap = await collectOpsSnapshot({ cachedRoadmap, "handle": replicaHandle, "processes": snapshotProcs(), repoRoot, storePath });
    }
  }
  return { ...((rawSnap as OpsSnapshot)), "conductor": conductorStatus };
};
  let latestSnap: OpsSnapshot = await buildCurrentSnapshot();
  const renderForTab = (tab: OpsUiState["activeTab"]) => buildOpsDashboardUi(latestSnap, { ...(uiState), "activeTab": tab }, proofChecks, repoRoot);
  let cachedRoadmapMtime: number = -1;
  let roadmapInitStarted: boolean = false;
  let toastSetAtMs: number = 0;
  const snapFingerprint = (s: OpsSnapshot) => JSON.stringify({ ...(s), "conductor": s.conductor === undefined ? undefined : { ...(s.conductor), "expiresAtMs": 0 }, "updatedAt": "" });
  let lastSnapKey: string = snapFingerprint(latestSnap);
  const syncRoadmapIfChanged = async () => {
  const res = await syncOpsRoadmapIfChanged(repoRoot, cachedRoadmapMtime, roadmapInitStarted, uiState.roadmapLoading);
  roadmapInitStarted = res.initStarted;
  if (res.changed) {
    {
      cachedRoadmap = res.items ?? [];
      cachedRoadmapMtime = res.mtime;
      uiState = { ...(uiState), "roadmapLoading": false };
    }
  }
  return res.changed;
};
  const broadcastUi = (responseTab: OpsUiState["activeTab"] | undefined = undefined) => {
  rev += 1;
  lastSnapKey = snapFingerprint(latestSnap);
  if ((responseTab === undefined) && (sseClients.size === 0)) {
    return undefined;
  }
  const targetTab = responseTab ?? uiState.activeTab;
  return broadcastOpsSseClients(sseClients, rev, targetTab, renderForTab);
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
  if (sseClients.size > 0) {
    scheduleLogBroadcast();
  }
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
  const viewRes = applyOpsViewAction(uiState, type, action, value);
  if (viewRes !== undefined) {
    {
      uiState = viewRes.uiState;
      return viewRes.message;
    }
  }
  if (type === "take-conductor") {
    {
      passiveMirrorMode = false;
      conductorStatus = tryAcquireOrRenewOpsConductor(repoRoot, storePath, process.pid, boundPort, true);
      latestSnap = { ...(latestSnap), "conductor": conductorStatus };
      return "Acquired active Mission Control conductor lease";
    }
  }
  if (type === "run-self-eval") {
    {
      if (selfEvalInFlight) {
        return "Self-improvement evaluation is already running";
      }
      selfEvalInFlight = true;
      (((runOpsSelfEvalCycle(repoRoot, storePath)).then((async (ev: OpsSelfEvalEntry) => {
  if (!(closed)) {
    {
      uiState = { ...(uiState), "autonomy": { ...(uiState.autonomy), "lastSelfEvalAtMs": Date.now(), "lastSelfEvalHeadSha": ev.headSha }, "toast": { "message": (ev.regressionDetected ? `Self-eval regression detected: ${ev.regressionSummary}` : `Self-eval healthy: quality=${ev.healthPct.toFixed(1)}% proc=${ev.procPassPct.toFixed(1)}%`), "tone": (ev.regressionDetected ? "warn" : "ok") } };
      latestSnap = await buildCurrentSnapshot();
      broadcastUi();
    }
  }
}))).catch((() => undefined))).finally((() => {
  selfEvalInFlight = false;
}));
      return "Started self-improvement evaluation cycle (quality + proc-eval)";
    }
  }
  if (type === "archive-run") {
    const tid = String((action["taskId"] ?? ""));
    const ep = Number((action["epoch"] ?? 1));
    const rid = `${tid}-e${ep}`;
    const archived = archiveWorkerRunReport(repoRoot, tid, ep, storePath);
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
      archiveWorkerRunReport(repoRoot, tid, ep, storePath);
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
  if ((type === "set-auto-drain") || (type === "set-auto-land") || (type === "set-auto-push") || (type === "set-auto-upgrade") || (type === "set-autonomy")) {
    {
      const autoRes = applyOpsAutonomyAction(uiState, stateFilePath, type, value, action);
      uiState = autoRes.uiState;
      return autoRes.message;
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
  const dataRes = await runOpsDataAction(repoRoot, storePath, uiState, type, action);
  if (dataRes !== undefined) {
    {
      uiState = dataRes.uiState;
      latestSnap = await buildCurrentSnapshot();
      return dataRes.message;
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
  const branchMsg = await runOpsBranchAction(repoRoot, storePath, type, action);
  if (branchMsg !== undefined) {
    {
      latestSnap = await buildCurrentSnapshot();
      return branchMsg;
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
      const mqArgs = buildOpsMergeQueueArgs(type, action, storePath, uiState.autonomy.autoPushMain);
      const proc = spawnManaged("merge-queue", mqArgs);
      uiState = { ...(uiState), "selectedProcessId": proc.id };
      latestSnap = await buildCurrentSnapshot();
      return type === "auto-resolve-branch" ? `Started auto-resolve merge cycle (${proc.id})` : `Started merge-queue cycle (${proc.id})`;
    }
  }
  if ((type === "requeue-merge-item") || (type === "dismiss-merge-item")) {
    {
      const msg = await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await handleOpsMergeItemAction(h.session, repoRoot, type, action)));
      latestSnap = await buildCurrentSnapshot();
      return msg;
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
  if ((type === "approve-brief") || (type === "approve-child") || (type === "deny-child") || (type === "post-board")) {
    {
      const msg = await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await handleOpsTeamworkAction(h.session, type, action, uiState.drafts)));
      if (type === "post-board") {
        uiState = { ...(uiState), "drafts": { ...(uiState.drafts), "boardDraftBody": "" } };
      }
      latestSnap = await buildCurrentSnapshot();
      return msg;
    }
  }
  return type.startsWith("board-") ? (await dispatchOpsBoardAction({ action, "applyState": ((next: OpsUiState) => {
  uiState = next;
}), "refresh": (async () => {
  latestSnap = await buildCurrentSnapshot();
}), replicaHandle, repoRoot, storePath, uiState })) : "OK";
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
      const adm = evaluateOpsRequestAdmission(req, boundPort, authToken, corsOrigins, rawUrl, pathOnly, reqMethod);
      const corsHeaderOrigin = adm.corsHeaderOrigin;
      if (adm.verdict !== "admit") {
        {
          sendOpsAdmissionRejection(res, adm.verdict, adm.isDocRoot, tokenFilePath);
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
  const maybeAutoDrainWorkers = () => {
  const autoCfg = uiState.autonomy;
  if (!(autoCfg.autoDrainWorkers)) {
    return false;
  }
  const rf = autoCfg.workerRunFilter.trim();
  const claimableCount = rf.length === 0 ? latestSnap.claimableCount : (latestSnap.tasks.filter(((t: OpsSnapshot["tasks"][number]) => t.isClaimable && (t.title.startsWith(`[${rf}]`) || t.title.includes(`research/runs/${rf}/`))))).length;
  const runningWorkers = (procs.filter(((p: ManagedProcRecord) => (p.status === "running") && (p.kind === "worker")))).length;
  const aliveWorkers = (((latestSnap.liveWorkers ?? [])).filter(((w: OpsSnapshot["liveWorkers"][number]) => w.alive))).length;
  const rawConc = Number(uiState.drafts.workerConcurrency);
  const targetConc = Number.isFinite(rawConc) && (rawConc > 0) ? Math.floor(rawConc) : 1;
  const nowMs = Date.now();
  const cooldownMs = 30_000;
  const elapsedMs = autoCfg.lastAutoDrainAtMs === 0 ? cooldownMs : (nowMs - autoCfg.lastAutoDrainAtMs);
  if (!(shouldAutoDrainWorkers(autoCfg.autoDrainWorkers, claimableCount, runningWorkers, aliveWorkers, targetConc, elapsedMs, cooldownMs))) {
    return false;
  }
  const slots = computeAutoDrainSlots(claimableCount, aliveWorkers, targetConc);
  if (slots <= 0) {
    return false;
  }
  spawnManaged("worker", buildOpsAutoDrainCmdArgs(uiState.drafts, slots, storePath, rf));
  uiState = { ...(uiState), "autonomy": { ...(autoCfg), "lastAutoDrainAtMs": nowMs } };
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
  const runningMerge = (procs.filter(((p: ManagedProcRecord) => (p.status === "running") && (p.kind === "merge-queue")))).length + (isExternalMergeQueueLockActive(repoRoot, storePath) ? 1 : 0);
  const nowMs = Date.now();
  const cooldownMs = 30_000;
  const elapsedMs = autoCfg.lastAutoLandAtMs === 0 ? cooldownMs : (nowMs - autoCfg.lastAutoLandAtMs);
  if (!(shouldAutoLandMergeQueue(autoCfg.autoLandBranches, queuedCount, runningMerge, elapsedMs, cooldownMs))) {
    return false;
  }
  const mqArgs = ["run", "merge-queue", "--drain-all", "--auto-resolve-conflicts"];
  if (autoCfg.autoPushMain) {
    mqArgs.push("--auto-push");
  }
  if (storePath !== undefined) {
    mqArgs.push("--store", storePath);
  }
  spawnManaged("merge-queue", mqArgs);
  uiState = { ...(uiState), "autonomy": { ...(autoCfg), "lastAutoLandAtMs": nowMs } };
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
  const tickNowMs = Date.now();
  lastBgTickAtMs = tickNowMs;
  const expiredSig = ((latestSnap.tasks.filter(((t) => t.hasExpiredLease))).map(((t) => t.id))).join(",");
  if (shouldAdvanceWorkClock((expiredSig.length > 0), (tickNowMs - lastClockAdvanceMs), 30_000, (lastClockAdvanceMs > 0), (expiredSig !== lastClockedExpiredSig))) {
    try {
      {
        await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await advanceWorkClock(h.session, tickNowMs)));
        lastClockedExpiredSig = expiredSig;
        lastClockAdvanceMs = tickNowMs;
      }
    } catch (expErr) {
      undefined;
    }
  }
  if (expiredSig.length === 0) {
    lastClockedExpiredSig = "";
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
  conductorStatus = passiveMirrorMode ? readOpsConductorStatus(repoRoot, storePath) : tryAcquireOrRenewOpsConductor(repoRoot, storePath, process.pid, boundPort, false);
  const isActiveConductor = shouldRunConductorAutonomy(conductorStatus.isConductor, passiveMirrorMode);
  if (isActiveConductor) {
    {
      if (!(procs.some(((p: ManagedProcRecord) => (p.status === "running") && (p.kind === "merge-queue"))))) {
        try {
          await reconcileMergeQueueInRepo(repoRoot, storePath, "main");
        } catch (recErr) {
          undefined;
        }
      }
      if (maybeTriggerScheduledResearch()) {
        uiDirty = true;
      }
      if (maybeAutoDrainWorkers()) {
        uiDirty = true;
      }
      if (maybeAutoLandMergeQueue()) {
        uiDirty = true;
      }
      const evAuto = uiState.autonomy;
      const evIvMin = evAuto.selfEvalIntervalMin ?? 60;
      const curHead = (gitExec(repoRoot, ["rev-parse", "HEAD"])).stdout;
      const evElapsedMs = (evAuto.lastSelfEvalAtMs ?? 0) === 0 ? 0 : (tickNowMs - (evAuto.lastSelfEvalAtMs ?? 0));
      if (!(selfEvalInFlight) && existsSync(join(repoRoot, "package.json")) && shouldRunScheduledSelfEval(evIvMin, 0, ((curHead.length > 0) && (curHead !== (evAuto.lastSelfEvalHeadSha ?? ""))), evElapsedMs)) {
        {
          selfEvalInFlight = true;
          (((runOpsSelfEvalCycle(repoRoot, storePath)).then((async (ev: OpsSelfEvalEntry) => {
  if (!(closed)) {
    {
      uiState = { ...(uiState), "autonomy": { ...(uiState.autonomy), "lastSelfEvalAtMs": Date.now(), "lastSelfEvalHeadSha": ev.headSha } };
      latestSnap = await buildCurrentSnapshot();
      broadcastUi();
    }
  }
}))).catch((() => undefined))).finally((() => {
  selfEvalInFlight = false;
}));
        }
      }
    }
  }
  const runningProcs = (procs.filter(((p: ManagedProcRecord) => p.status === "running"))).length;
  const hrCheck = evaluateOpsHotReloadTick(repoRoot, bootFingerprint, bootHeadSha, runningProcs, uiState.autonomy.autoUpgradeOnCodeChange, (options.exitOnHotReload === true));
  if (hrCheck.shouldReload) {
    {
      if (stateFilePath.length > 0) {
        savePersistedOpsAutonomy(stateFilePath, uiState.autonomy);
      }
      preserveTokenOnClose = true;
      process.stderr.write("[ops] Host code upgrade detected — hot-reloading cleanly...\n");
      if (closeServerRef !== undefined) {
        await closeServerRef();
      }
      process.exit(HOT_RELOAD_EXIT_CODE);
    }
  } else if (hrCheck.codeChanged && (options.exitOnHotReload === true) && uiState.autonomy.autoUpgradeOnCodeChange) {
    uiState = { ...(uiState), "toast": { "message": `Code upgrade ready — waiting for ${runningProcs} active run(s) to finish before seamless reload`, "tone": "warn" } };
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
  const idleOk = (sseClients.size > 0) || ((Date.now() - lastBgTickAtMs) >= 10_000);
  if (idleOk && ((sseClients.size > 0) || uiState.autonomy.autoDrainWorkers || uiState.autonomy.autoLandBranches || (uiState.autonomy.researchIntervalMin > 0) || uiState.autonomy.autoUpgradeOnCodeChange) && !(pollInFlight)) {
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
  conductorStatus = passiveMirrorMode ? readOpsConductorStatus(repoRoot, storePath) : tryAcquireOrRenewOpsConductor(repoRoot, storePath, process.pid, actualPort, false);
  latestSnap = { ...(latestSnap), "conductor": conductorStatus };
  const defaultTokenPath = join(repoRoot, ".cache/ops-server", `token-${actualPort}`);
  tokenFilePath = options.tokenPath ?? defaultTokenPath;
  if ((rawAuthToken.length === 0) && (options.preserveToken === true)) {
    authToken = loadOrPreserveOpsToken(tokenFilePath, authToken);
  }
  persistOpsTokenFile(tokenFilePath, authToken);
  const bootRestored = restoreOpsBootAutonomy(repoRoot, actualPort, (options.preserveToken === true), options.statePath, uiState, options);
  stateFilePath = bootRestored.stateFilePath;
  uiState = bootRestored.uiState;
  const baseUrl = `http://${host}:${actualPort}`;
  const launchUrl = `${baseUrl}/?token=${authToken}`;
  const warmupTimer = (pollMs > 0) || (options.includeInitialRoadmap === true) ? setTimeout((() => {
  if (closed) {
    return;
  }
  if (pollMs > 0) {
    ((runOpsFormalVerificationAsync(repoRoot, false)).then(((checks: readonly OpsProofCheckResult[]) => {
  if (!(closed)) {
    {
      proofChecks = checks;
      broadcastUi();
    }
  }
}))).catch((() => undefined));
  }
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
}), 10) : undefined;
  const closeServerInternal = async () => {
  closed = true;
  if (!(passiveMirrorMode)) {
    releaseOpsConductorLease(repoRoot, storePath, process.pid);
  }
  if (warmupTimer !== undefined) {
    clearTimeout(warmupTimer);
  }
  if (logBroadcastTimer !== undefined) {
    clearTimeout(logBroadcastTimer);
  }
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
    if (!(preserveTokenOnClose) && existsSync(tokenFilePath)) {
      unlinkSync(tokenFilePath);
    }
  } catch (tokUnlinkErr) {
    undefined;
  }
  server.closeAllConnections();
  await new Promise<void>(((resolve: () => void) => server.close((() => resolve()))));
  return;
};
  closeServerRef = closeServerInternal;
  return { authToken, "close": closeServerInternal, host, launchUrl, "port": actualPort, server, "tokenPath": tokenFilePath, "url": baseUrl };
};
