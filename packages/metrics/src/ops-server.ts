// Generated from specs/metrics/ops-server.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Loopback-only HTTP+SSE control plane server for Lion Mission Control (bun run ops) serving @lionlang/ui live-shell, live OpsSnapshot JSON, SSE updates, SQLite WAL mutations, inbox/roadmap promotion, and managed worker/researcher subprocess supervision.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { randomBytes } from "node:crypto";
import { existsSync, unlinkSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import type { UiNode } from "@lionlang/ui/types";
import { LOOPBACK_HTTP_HEADERS_TIMEOUT_MS, LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS, LOOPBACK_HTTP_MAX_CONNECTIONS, LOOPBACK_HTTP_REQUEST_TIMEOUT_MS } from "../../cli/src/admission.ts";
import { createOsc7501Reporter, type OscStreamWriter, shouldEnableRexSupervision } from "@lionlang/rex";
import { applyOpsAutonomyAction, computeCodeFingerprint, evaluateOpsHotReloadTick, loadOrPreserveOpsToken, OPS_WATCHED_PATHS, restoreOpsBootAutonomy, savePersistedOpsAutonomy, syncOpsRoadmapIfChanged } from "./hot-reload.ts";
import { gitExec, isExternalMergeQueueLockActive, reconcileMergeQueueInRepo } from "./merge-queue-cli.ts";
import { dispatchOpsBoardAction } from "./ops-board.ts";
import { decideOpsScheduledResearchSpawn, formatOpsCompactDbMessage, formatOpsSelfEvalToast, type OpsConductorStatus, type OpsSelfEvalEntry, readOpsConductorStatus, releaseOpsConductorLease, runOpsScheduledCompaction, runOpsSelfEvalCycle, shouldLaunchOpsAutoCompaction, shouldLaunchOpsScheduledSelfEval, tryAcquireOrRenewOpsConductor } from "./ops-conductor.ts";
import { buildOpsJazEvalArgs, clampOpsPort, computeAutoDrainSlots, HOT_RELOAD_EXIT_CODE, isAllowedOpsAction, isLoopbackHost, normalizeOpsJazEvalSuite, shouldAdvanceWorkClock, shouldAutoDrainWorkers, shouldAutoLandMergeQueue, shouldRunConductorAutonomy, shouldSpawnOpsJazEval, shouldTriggerScheduledResearch } from "./ops-kernel.ts";
import { collectOpsSnapshot, type OpsSnapshot } from "./ops-snapshot.ts";
import { archiveWorkerRunReportFiles, broadcastOpsSseClients, buildOpsAutoDrainCmdArgs, buildOpsDashboardUi, buildOpsMergeQueueArgs, buildOpsResearchSpawnSpec, buildOpsRetryCmdArgs, buildOpsWorkerCmdArgs, computeDirtyOpsSseTabs, computeOpsTabFingerprint, createDefaultOpsUiState, evaluateOpsRequestAdmission, handleOpsMergeItemAction, handleOpsTeamworkAction, normalizeOpsTabValue, type OpsProofCheckResult, type OpsUiState, persistOpsTokenFile, runOpsFormalVerificationAsync, sendOpsAdmissionRejection, sendOpsJson as sendJson, tryServeOpsStaticGet } from "./ops-ui.ts";
import { autoIntegratePendingResearchBranches, handleOpsAlignmentAction, handleOpsHttpApiRoute, type ManagedProcRecord, runOpsBranchAction, runOpsQueueAndInboxActions, spawnOpsManagedProcess } from "./ops-server-helpers.ts";
import { openSharedQueueSession, type SharedQueueSessionHandle, withSharedQueueRetry } from "./queue-cli.ts";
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
  let compactInFlight: boolean = false;
  let lastReconcileAtMs: number = 0;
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
  try {
    return { ...((await collectOpsSnapshot({ cachedRoadmap, "handle": replicaHandle, "processes": snapshotProcs(), repoRoot, storePath }))), "conductor": conductorStatus };
  } catch (syncErr) {
    try {
      replicaHandle.close();
    } catch (closeErr) {
      undefined;
    }
    replicaHandle = await openSharedQueueSession(repoRoot, storePath, { "readOnly": true });
    return { ...((await collectOpsSnapshot({ cachedRoadmap, "handle": replicaHandle, "processes": snapshotProcs(), repoRoot, storePath }))), "conductor": conductorStatus };
  }
};
  let latestSnap: OpsSnapshot = await buildCurrentSnapshot();
  const cachedTabUi = new Map() as Map<OpsUiState["activeTab"], { readonly key: string; readonly node: UiNode }>;
  const lastTabKeys = new Map() as Map<OpsUiState["activeTab"], string>;
  const renderForTab = (tab: OpsUiState["activeTab"]) => {
  const tabKey = computeOpsTabFingerprint(latestSnap, uiState, proofChecks, tab);
  const hit = cachedTabUi.get(tab);
  if ((hit !== undefined) && (hit.key === tabKey)) {
    return hit.node;
  }
  const built = buildOpsDashboardUi(latestSnap, { ...(uiState), "activeTab": tab }, proofChecks, repoRoot);
  cachedTabUi.set(tab, { "key": tabKey, "node": built });
  return built;
};
  let cachedRoadmapMtime: number = -1;
  let roadmapInitStarted: boolean = false;
  let toastSetAtMs: number = 0;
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
  const broadcastUi = (responseTab: OpsUiState["activeTab"] | undefined = undefined, forceAll = false) => {
  if ((responseTab === undefined) && (sseClients.size === 0)) {
    return undefined;
  }
  const dirtyTabs = computeDirtyOpsSseTabs(sseClients, lastTabKeys, latestSnap, uiState, proofChecks, forceAll);
  if ((responseTab === undefined) && (dirtyTabs.size === 0)) {
    return undefined;
  }
  rev += 1;
  const targetTab = responseTab ?? uiState.activeTab;
  if (responseTab !== undefined) {
    lastTabKeys.set(targetTab, computeOpsTabFingerprint(latestSnap, uiState, proofChecks, targetTab));
  }
  return broadcastOpsSseClients(sseClients, rev, targetTab, renderForTab, (responseTab === undefined ? dirtyTabs : undefined));
};
  const spawnManaged = (kind: ManagedProcRecord["kind"], args: readonly string[]) => spawnOpsManagedProcess({ "broadcastUi": (() => broadcastUi()), buildCurrentSnapshot, "getLatestSnap": (() => latestSnap), "nextProcId": ((k: ManagedProcRecord["kind"]) => {
  procSeq += 1;
  return `${k}-${procSeq}`;
}), procs, repoRoot, "reportSubagent": ((id: string, st: "completed" | "error" | "inferring", lbl: string) => osc7501.reportSubagent(id, st, lbl)), "setLatestSnap": ((s: OpsSnapshot) => {
  latestSnap = s;
}), snapshotProcs, sseClients }, kind, args);
  const startSelfEval = (withToast: boolean) => {
  selfEvalInFlight = true;
  return (((runOpsSelfEvalCycle(repoRoot, storePath)).then((async (ev: OpsSelfEvalEntry) => {
  if (!(closed)) {
    {
      const nextAuto = { ...(uiState.autonomy), "lastSelfEvalAtMs": Date.now(), "lastSelfEvalHeadSha": ev.headSha };
      uiState = withToast ? { ...(uiState), "autonomy": nextAuto, "toast": formatOpsSelfEvalToast(ev) } : { ...(uiState), "autonomy": nextAuto };
      latestSnap = await buildCurrentSnapshot();
      broadcastUi();
    }
  }
}))).catch((() => undefined))).finally((() => {
  selfEvalInFlight = false;
}));
};
  const handleAction = async (action: Record<string, unknown>, value: unknown) => {
  const type = String((action["type"] ?? ""));
  if (!(isAllowedOpsAction(type))) {
    throw new Error(`Unsupported ops action: ${type}`);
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
      startSelfEval(true);
      return "Started self-improvement evaluation cycle (quality + proc-eval)";
    }
  }
  if (type === "run-jaz-eval") {
    {
      const suite = normalizeOpsJazEvalSuite(String((action["suite"] ?? "trace-memory")));
      const runningEval = (procs.filter(((p) => (p.status === "running") && p.command.includes("jaz-eval")))).length;
      const evalModel = uiState.drafts.workerModel ?? "gemini-4-neon-medium";
      if (!(shouldSpawnOpsJazEval(runningEval, true, evalModel.startsWith("gemini-4-neon")))) {
        return runningEval > 0 ? "A jaz-eval staging run is already in progress" : "Refused jaz-eval: model must be a Gemini 4 Neon model";
      }
      spawnManaged("worker", buildOpsJazEvalArgs(suite, evalModel, (storePath ?? "")));
      return `Started live jaz-eval (${suite}, ${evalModel}) with --stage-proposals`;
    }
  }
  if (type === "compact-db") {
    if (compactInFlight) {
      return "Shared DB compaction is already running";
    }
    compactInFlight = true;
    try {
      {
        const cRes = await runOpsScheduledCompaction(repoRoot, storePath);
        latestSnap = await buildCurrentSnapshot();
        compactInFlight = false;
        return formatOpsCompactDbMessage(cRes);
      }
    } catch (cErr) {
      {
        compactInFlight = false;
        throw cErr;
      }
    }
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
  const qiRes = await runOpsQueueAndInboxActions({ "drafts": uiState.drafts, repoRoot, storePath }, type, action);
  if (qiRes !== undefined) {
    {
      if (qiRes.drafts !== undefined) {
        uiState = { ...(uiState), "drafts": qiRes.drafts };
      }
      latestSnap = await buildCurrentSnapshot();
      return qiRes.message;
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
  const resSpec = buildOpsResearchSpawnSpec(type, uiState.drafts, action, storePath);
  if (resSpec !== undefined) {
    const proc = spawnManaged(resSpec.kind, resSpec.args);
    uiState = resSpec.openWorkersTab ? { ...(uiState), "activeTab": "workers", "selectedProcessId": proc.id } : { ...(uiState), "selectedProcessId": proc.id };
    latestSnap = await buildCurrentSnapshot();
    return `Started ${resSpec.label} (${proc.id})`;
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
  if ((type === "approve-qa") || (type === "fail-qa") || (type === "record-intent-signal") || (type === "add-user-principle") || (type === "toggle-user-principle")) {
    {
      const alRes = await handleOpsAlignmentAction(repoRoot, storePath, type, action, uiState.drafts);
      if (alRes !== undefined) {
        {
          if (alRes.drafts !== undefined) {
            uiState = { ...(uiState), "drafts": alRes.drafts };
          }
          return alRes.message;
        }
      }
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
      await handleOpsHttpApiRoute({ broadcastUi, buildCurrentSnapshot, "getRev": (() => rev), "getUiState": (() => uiState), handleAction, renderForTab, "setLatestSnap": ((s: OpsSnapshot) => {
  latestSnap = s;
}), "setToast": ((m: string, t: "error" | "ok") => {
  toastSetAtMs = Date.now();
  uiState = { ...(uiState), "toast": { "message": m, "tone": t } };
}), sseClients }, req, res, rawUrl, pathOnly, reqMethod, corsHeaderOrigin);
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
  const plan = decideOpsScheduledResearchSpawn((latestSnap.inboxItems.filter(((i) => i.status === "queued"))).length, latestSnap.frontier.uncoveredNiches, runningResearch, bd.spentTodayCents, bd.dailyCapCents, bd.spentWeekCents, bd.weeklyCapCents, d.researchRunner, d.researchModel);
  return spawnManaged(plan.kind, plan.args);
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
      if (((tickNowMs - lastReconcileAtMs) >= 30_000) && !(procs.some(((p: ManagedProcRecord) => (p.status === "running") && (p.kind === "merge-queue"))))) {
        lastReconcileAtMs = tickNowMs;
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
      if (await autoIntegratePendingResearchBranches(repoRoot, storePath, latestSnap, uiState.autonomy.autoLandBranches)) {
        {
          latestSnap = await buildCurrentSnapshot();
          uiDirty = true;
        }
      }
      if (maybeAutoLandMergeQueue()) {
        uiDirty = true;
      }
      if (shouldLaunchOpsScheduledSelfEval(repoRoot, uiState.autonomy.selfEvalIntervalMin, uiState.autonomy.lastSelfEvalAtMs, uiState.autonomy.lastSelfEvalHeadSha, tickNowMs, selfEvalInFlight)) {
        startSelfEval(false);
      }
      if (shouldLaunchOpsAutoCompaction(repoRoot, storePath, replicaHandle.session.revision, ((procs.filter(((p: ManagedProcRecord) => (p.status === "running") && (p.kind === "merge-queue")))).length + (isExternalMergeQueueLockActive(repoRoot, storePath) ? 1 : 0)), tickNowMs, compactInFlight)) {
        compactInFlight = true;
        (((runOpsScheduledCompaction(repoRoot, storePath)).then((async () => {
  if (!(closed)) {
    latestSnap = await buildCurrentSnapshot();
    broadcastUi();
  }
}))).catch((() => undefined))).finally((() => {
  compactInFlight = false;
}));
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
  return broadcastUi(undefined, uiDirty);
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
