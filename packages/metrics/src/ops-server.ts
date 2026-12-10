/**
 * Loopback-only HTTP+SSE control plane server for Lion Mission Control (bun run ops) serving @lionlang/ui live-shell, live OpsSnapshot JSON, SSE updates, SQLite WAL mutations, inbox/roadmap promotion, and managed worker/researcher subprocess supervision.
 */

import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { join } from "node:path";
import {
  applyLoopbackHttpTimeouts,
  FairSemaphore,
  isLoopbackHost,
  listenHttpServer,
} from "@lionlang/cli/runtime";
import {
  createOsc7501Reporter,
  type OscStreamWriter,
  shouldEnableRexSupervision,
} from "@lionlang/rex";
import type { UiNode } from "@lionlang/ui/types";
import {
  capWorkerConcurrencyForModel,
  DEFAULT_WORKER_MODEL,
} from "./agent-runner.ts";
import {
  countCompactionBlockingWriters,
  createDatalogRpcHost,
  type LocalDatalogRpcHost,
  publishDatalogRpcEndpoint,
  registerInProcessDatalogHost,
  unpublishDatalogRpcEndpoint,
  unregisterInProcessDatalogHost,
} from "./datalog-rpc.ts";
import {
  applyOpsAutonomyAction,
  computeCodeFingerprint,
  evaluateOpsHotReloadTick,
  loadOrPreserveOpsToken,
  OPS_WATCHED_PATHS,
  restoreOpsBootAutonomy,
  savePersistedOpsAutonomy,
  syncOpsRoadmapIfChanged,
} from "./hot-reload.ts";
import {
  gitExec,
  isExternalMergeQueueLockActive,
  reconcileMergeQueueInRepo,
} from "./merge-queue-cli.ts";
import { maybeLaunchOpsAsyncVerify } from "./ops-async-verify.ts";
import { handleOpsAutonomyAction } from "./ops-autonomy-data.ts";
import { dispatchOpsBoardAction } from "./ops-board.ts";
import {
  formatOpsCompactDbMessage,
  formatOpsSelfEvalToast,
  type OpsConductorStatus,
  type OpsSelfEvalEntry,
  readOpsConductorStatus,
  releaseOpsConductorLease,
  runOpsScheduledCompaction,
  runOpsSelfEvalCycle,
  shouldLaunchOpsAutoCompaction,
  shouldLaunchOpsScheduledSelfEval,
  tryAcquireOrRenewOpsConductor,
} from "./ops-conductor.ts";
import {
  countAttachedRunningProcs,
  reconcileDetachedProcsTick,
  resolveDetachedProcsStatePath,
  restoreDetachedProcsState,
} from "./ops-detached-procs.ts";
import {
  buildOpsJazEvalArgs,
  clampAutoWorkerCount,
  clampOpsPort,
  computeAutoDrainRetryCooldownMs,
  computeAutoDrainSlotsForMaxParallelism,
  DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES,
  HOT_RELOAD_EXIT_CODE,
  isAllowedOpsAction,
  MAX_AUTO_WORKER_CONCURRENCY,
  MAX_OPS_TOAST_STACK,
  normalizeOpsJazEvalSuite,
  pruneExpiredOpsToasts,
  pushOpsToast,
  shouldAdvanceWorkClock,
  shouldAutoDrainWorkersAtMaxParallelism,
  shouldAutoLandMergeQueue,
  shouldPauseConductorSpawnsForHotReload,
  shouldRunConductorAutonomy,
  shouldRunScheduledMergeSweep,
  shouldSpawnOpsJazEval,
  shouldTriggerScheduledResearch,
  shouldTripAutoDrainCircuitBreaker,
} from "./ops-kernel.ts";
import {
  applyOpsManagedExitCircuitBreaker,
  applyOpsUiLocalAction,
  autoIntegratePendingResearchBranches,
  buildOpsAutoLandSpawnArgs,
  computePendingStartupWorkerSlots,
  handleOpsAlignmentAction,
  handleOpsHttpApiRoute,
  type ManagedProcRecord,
  prepareOpsRetryRun,
  reconcileOpsAutonomousMemoriesOnStore,
  runOpsBranchAction,
  runOpsQueueAndInboxActions,
  shutdownOpsServerResources,
  spawnOpsManagedProcess,
  stopManagedOpsProcess,
} from "./ops-server-helpers.ts";
import { collectOpsSnapshot, type OpsSnapshot } from "./ops-snapshot.ts";
import {
  archiveWorkerRunReportFiles,
  broadcastOpsSseClients,
  buildOpsAutoDrainCmdArgs,
  buildOpsDashboardUi,
  buildOpsMergeQueueArgs,
  buildOpsResearchSpawnSpec,
  buildOpsWorkerCmdArgs,
  computeDirtyOpsSseTabs,
  computeOpsTabFingerprint,
  createDefaultOpsUiState,
  evaluateOpsRequestAdmission,
  handleOpsMergeItemAction,
  handleOpsTeamworkAction,
  type OpsProofCheckResult,
  type OpsUiState,
  persistOpsTokenFile,
  runOpsFormalVerificationAsync,
  sendOpsJson as sendJson,
  sendOpsAdmissionRejection,
  tryServeOpsStaticGet,
} from "./ops-ui.ts";
import {
  computeOpsMergeLandCooldownMs,
  evaluateOpsResearchDispatchGate,
  resolveEffectiveAutoDrainFailures,
  shouldAutoDispatchInboxResearch,
} from "./ops-zero-click-autonomy.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import {
  openSharedQueueSession,
  type SharedQueueSessionHandle,
  withSharedQueueRetry,
} from "./queue-cli.ts";
import {
  clampOpsAdmissionConcurrency,
  clampOpsAdmissionQueueDepth,
} from "./reactive-journal-kernel.ts";
import { isInboxLeadPendingResearch } from "./research-autonomy-kernel.ts";
import {
  loadResearchRoadmapAsync,
  type RoadmapCandidateItem,
} from "./research-promote.ts";
import { planOpsScheduledResearchAction } from "./research-watchdog.ts";
import { REPOSITORY } from "./sources.ts";
import { advanceWorkClock } from "./work-queue.ts";
import {
  curateOpsProposalOnSession,
  demoteOpsGuardrailOnSession,
  selectPromptGuardrailsForTask,
} from "./worker-memory-loop.ts";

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

/** Starts Lion Mission Control loopback HTTP+SSE server with live @lionlang/ui rendering, read-only WAL polling, direct queue/research mutations, and managed local worker/researcher process supervision. */
export const startOpsServer = async (
  options: OpsServerOptions = {}
): Promise<OpsServerHandle> => {
  const repoRoot = options.repoRoot ?? REPOSITORY;
  const host = options.host ?? "127.0.0.1";
  if (!isLoopbackHost(host)) {
    throw new Error(
      `Security guard: bun run ops only binds to loopback hosts (127.0.0.1, localhost, ::1); refused ${host}`
    );
  }
  const requestedPort =
    options.port === 0 ? 0 : clampOpsPort(options.port ?? 3040);
  let boundPort: number = requestedPort;
  const rawAuthToken =
    options.authToken === undefined ? "" : options.authToken.trim();
  let authToken: string =
    rawAuthToken.length > 0
      ? rawAuthToken
      : randomBytes(24).toString("base64url");
  const corsOrigins = options.corsOrigins ?? [];
  let tokenFilePath = "";
  let stateFilePath = "";
  let preserveTokenOnClose = false;
  let closed = false;
  let closeServerRef: (() => Promise<void>) | undefined;
  const bootFingerprint = computeCodeFingerprint(repoRoot, OPS_WATCHED_PATHS);
  const bootHeadRes = gitExec(repoRoot, ["rev-parse", "HEAD"]);
  const bootHeadSha = bootHeadRes.ok ? bootHeadRes.stdout : "";
  let passiveMirrorMode: boolean = options.passiveMirror === true;
  let selfEvalInFlight = false;
  let compactInFlight = false;
  let researchIntegrateInFlight = false;
  let lastReconcileAtMs = 0;
  let lastClockedExpiredSig = "";
  let lastClockAdvanceMs = 0;
  let lastBgTickAtMs = 0;
  const storePath = options.storePath;
  let conductorStatus: OpsConductorStatus = readOpsConductorStatus(
    repoRoot,
    storePath
  );
  const pollMs = options.pollIntervalMs ?? 2500;
  const opsOperatorToken = randomBytes(16).toString("hex");
  const resolvedStorePath = resolveSharedProjectDbPath(repoRoot, storePath);
  let datalogRpcHost: LocalDatalogRpcHost | undefined;
  let detachedStatePath = "";
  const bootConductorCheck = passiveMirrorMode
    ? conductorStatus
    : tryAcquireOrRenewOpsConductor(
        repoRoot,
        storePath,
        process.pid,
        requestedPort,
        false
      );
  conductorStatus = bootConductorCheck;
  const activateDatalogRpcHost = async (portNum: number, tokenStr: string) => {
    if (resolvedStorePath === ":memory:") {
      return;
    }
    if (datalogRpcHost === undefined) {
      const createdHost = await createDatalogRpcHost({
        openDirectWriter: async () =>
          await openSharedQueueSession(repoRoot, storePath, {
            forceDirect: true,
            readOnly: false,
          }),
        selectGuardrails: selectPromptGuardrailsForTask,
        storePath: resolvedStorePath,
      });
      datalogRpcHost = createdHost;
      registerInProcessDatalogHost(resolvedStorePath, createdHost);
    }
    if (portNum > 0 && tokenStr.length > 0) {
      publishDatalogRpcEndpoint(resolvedStorePath, {
        pid: process.pid,
        port: portNum,
        startedAtMs: Date.now(),
        storePath: resolvedStorePath,
        token: tokenStr,
        url: `http://${host}:${portNum}`,
      });
    }
  };
  if (
    shouldRunConductorAutonomy(
      conductorStatus.isConductor,
      passiveMirrorMode
    ) &&
    resolvedStorePath !== ":memory:"
  ) {
    await activateDatalogRpcHost(0, "");
  }
  const bootRpcHost = datalogRpcHost as LocalDatalogRpcHost | undefined;
  let replicaHandle: SharedQueueSessionHandle =
    bootRpcHost === undefined
      ? await openSharedQueueSession(repoRoot, storePath, {
          forceDirect: true,
          readOnly: true,
        })
      : {
          close: () => undefined,
          session: bootRpcHost.getSession(),
          storePath: resolvedStorePath,
        };
  const activeSessionHandle = () =>
    datalogRpcHost === undefined
      ? replicaHandle
      : {
          close: () => undefined,
          session: datalogRpcHost.getSession(),
          storePath: resolvedStorePath,
        };
  let pollInFlight = false;
  let uiState: OpsUiState = createDefaultOpsUiState();
  let rev = 1;
  let proofChecks: readonly OpsProofCheckResult[] =
    [] as readonly OpsProofCheckResult[];
  let cachedRoadmap: readonly RoadmapCandidateItem[] | undefined;
  let procSeq = 0;
  const procs = [] as ManagedProcRecord[];
  const sseClients = new Map<ServerResponse, OpsUiState["activeTab"]>();
  const rexEnabled = shouldEnableRexSupervision(
    options.rex === true,
    process.env.REX_BLOCK ?? "",
    process.env.REX_SERVER ?? ""
  );
  const osc7501 = createOsc7501Reporter({
    app: "lion-ops",
    disabled: !rexEnabled,
    ...(options.rexOscStream === undefined
      ? {}
      : { stream: options.rexOscStream }),
  });
  const snapshotProcs = () =>
    procs.map((p: ManagedProcRecord) => ({
      command: p.command,
      exitCode: p.exitCode,
      id: p.id,
      kind: p.kind,
      logLines: p.logLines.slice(),
      pid: p.pid,
      startedAt: p.startedAt,
      status: p.status,
    }));
  const buildCurrentSnapshot = async () => {
    if (datalogRpcHost !== undefined) {
      return {
        ...(await collectOpsSnapshot({
          cachedRoadmap,
          handle: activeSessionHandle(),
          processes: snapshotProcs(),
          repoRoot,
          storePath,
        })),
        conductor: conductorStatus,
      };
    }
    try {
      return {
        ...(await collectOpsSnapshot({
          cachedRoadmap,
          handle: replicaHandle,
          processes: snapshotProcs(),
          repoRoot,
          storePath,
        })),
        conductor: conductorStatus,
      };
    } catch (syncErr) {
      try {
        replicaHandle.close();
      } catch (closeErr) {
        undefined;
      }
      replicaHandle = await openSharedQueueSession(repoRoot, storePath, {
        forceDirect: true,
        readOnly: true,
      });
      return {
        ...(await collectOpsSnapshot({
          cachedRoadmap,
          handle: replicaHandle,
          processes: snapshotProcs(),
          repoRoot,
          storePath,
        })),
        conductor: conductorStatus,
      };
    }
  };
  let latestSnap: OpsSnapshot = await buildCurrentSnapshot();
  const cachedTabUi = new Map() as Map<
    OpsUiState["activeTab"],
    { readonly key: string; readonly node: UiNode }
  >;
  const lastTabKeys = new Map() as Map<OpsUiState["activeTab"], string>;
  const renderForTab = (tab: OpsUiState["activeTab"]) => {
    const tabKey = computeOpsTabFingerprint(
      latestSnap,
      uiState,
      proofChecks,
      tab
    );
    const hit = cachedTabUi.get(tab);
    if (hit !== undefined && hit.key === tabKey) {
      return hit.node;
    }
    const built = buildOpsDashboardUi(
      latestSnap,
      { ...uiState, activeTab: tab },
      proofChecks,
      repoRoot
    );
    cachedTabUi.set(tab, { key: tabKey, node: built });
    return built;
  };
  let cachedRoadmapMtime = -1;
  let roadmapInitStarted = false;
  let toastSetAtMs = 0;
  let toastSeq = 0;
  const pushToast = (msg: string, tone: "error" | "ok" | "warn") => {
    const nowMs = Date.now();
    toastSetAtMs = nowMs;
    toastSeq += 1;
    const nextToasts = pushOpsToast(
      uiState.toasts ?? [],
      { createdAtMs: nowMs, id: `t-${toastSeq}`, message: msg, tone },
      MAX_OPS_TOAST_STACK
    );
    const head = nextToasts[0];
    uiState = {
      ...uiState,
      toast:
        head === undefined
          ? undefined
          : { message: head.message, tone: head.tone },
      toasts: nextToasts,
    };
  };
  const syncRoadmapIfChanged = async () => {
    const res = await syncOpsRoadmapIfChanged(
      repoRoot,
      cachedRoadmapMtime,
      roadmapInitStarted,
      uiState.roadmapLoading
    );
    roadmapInitStarted = res.initStarted;
    if (res.changed) {
      cachedRoadmap = res.items ?? [];
      cachedRoadmapMtime = res.mtime;
      uiState = { ...uiState, roadmapLoading: false };
    }
    return res.changed;
  };
  const broadcastUi = (
    responseTab: OpsUiState["activeTab"] | undefined = undefined,
    forceAll = false
  ) => {
    if (responseTab === undefined && sseClients.size === 0) {
      return undefined;
    }
    const dirtyTabs = computeDirtyOpsSseTabs(
      sseClients,
      lastTabKeys,
      latestSnap,
      uiState,
      proofChecks,
      forceAll
    );
    if (responseTab === undefined && dirtyTabs.size === 0) {
      return undefined;
    }
    rev += 1;
    const targetTab = responseTab ?? uiState.activeTab;
    if (responseTab !== undefined) {
      lastTabKeys.set(
        targetTab,
        computeOpsTabFingerprint(latestSnap, uiState, proofChecks, targetTab)
      );
    }
    return broadcastOpsSseClients(
      sseClients,
      rev,
      targetTab,
      renderForTab,
      responseTab === undefined ? dirtyTabs : undefined
    );
  };
  const spawnManaged = (
    kind: ManagedProcRecord["kind"],
    args: readonly string[],
    requestedSlots: number | undefined = undefined
  ) =>
    spawnOpsManagedProcess(
      {
        broadcastUi: () => broadcastUi(),
        buildCurrentSnapshot,
        getLatestSnap: () => latestSnap,
        onProcessExit: (rec: ManagedProcRecord, elapsedMs: number) => {
          const cb = applyOpsManagedExitCircuitBreaker(
            uiState.autonomy,
            rec,
            elapsedMs,
            Date.now()
          );
          uiState = { ...uiState, autonomy: cb.autonomy };
          if (cb.toast !== undefined) {
            pushToast(cb.toast.message, cb.toast.tone);
          }
        },
        nextProcId: (k: ManagedProcRecord["kind"]) => {
          procSeq += 1;
          return `${k}-${procSeq}`;
        },
        procs,
        repoRoot,
        reportSubagent: (
          id: string,
          st: "completed" | "error" | "inferring",
          lbl: string
        ) => osc7501.reportSubagent(id, st, lbl),
        setLatestSnap: (s: OpsSnapshot) => {
          latestSnap = s;
        },
        snapshotProcs,
        sseClients,
      },
      kind,
      args,
      requestedSlots
    );
  const startSelfEval = (withToast: boolean) => {
    selfEvalInFlight = true;
    return runOpsSelfEvalCycle(repoRoot, storePath)
      .then(async (ev: OpsSelfEvalEntry) => {
        if (!closed) {
          const nextAuto = {
            ...uiState.autonomy,
            lastSelfEvalAtMs: Date.now(),
            lastSelfEvalHeadSha: ev.headSha,
          };
          uiState = { ...uiState, autonomy: nextAuto };
          if (withToast) {
            const seToast = formatOpsSelfEvalToast(ev);
            pushToast(seToast.message, seToast.tone);
          }
          latestSnap = await buildCurrentSnapshot();
          broadcastUi();
        }
      })
      .catch(() => undefined)
      .finally(() => {
        selfEvalInFlight = false;
      });
  };
  const handleAction = async (
    action: Record<string, unknown>,
    value: unknown
  ) => {
    const type = String(action["type"] ?? "");
    if (!isAllowedOpsAction(type)) {
      throw new Error(`Unsupported ops action: ${type}`);
    }
    const autonomyRes = await handleOpsAutonomyAction(
      {
        authToken,
        opsBaseUrl: `http://${host}:${boundPort}`,
        repoRoot,
        storePath,
      },
      action,
      uiState.pages ?? {},
      uiState.pageSizes ?? {},
      uiState.drafts as unknown as Record<string, unknown>
    );
    if (autonomyRes.handled) {
      uiState =
        autonomyRes.nextPages !== undefined ||
        autonomyRes.nextPageSizes !== undefined
          ? {
              ...uiState,
              ...(autonomyRes.nextPages === undefined
                ? {}
                : { pages: autonomyRes.nextPages }),
              ...(autonomyRes.nextPageSizes === undefined
                ? {}
                : { pageSizes: autonomyRes.nextPageSizes }),
            }
          : uiState;
      if (
        autonomyRes.nextPages === undefined &&
        autonomyRes.nextPageSizes === undefined
      ) {
        latestSnap = await buildCurrentSnapshot();
      }
      return autonomyRes.message ?? "Updated Mission Control state";
    }
    if (type === "take-conductor") {
      passiveMirrorMode = false;
      conductorStatus = tryAcquireOrRenewOpsConductor(
        repoRoot,
        storePath,
        process.pid,
        boundPort,
        true
      );
      latestSnap = { ...latestSnap, conductor: conductorStatus };
      await activateDatalogRpcHost(boundPort, authToken);
      return "Acquired active Mission Control conductor lease";
    }
    if (type === "run-jaz-eval") {
      const suite = normalizeOpsJazEvalSuite(
        String(action["suite"] ?? "trace-memory")
      );
      const runningEval = procs.filter(
        (p) => p.status === "running" && p.command.includes("jaz-eval")
      ).length;
      const evalModel = uiState.drafts.workerModel ?? "gemini-4-neon-medium";
      if (
        !shouldSpawnOpsJazEval(
          runningEval,
          true,
          evalModel.startsWith("gemini-4-neon")
        )
      ) {
        return runningEval > 0
          ? "A jaz-eval staging run is already in progress"
          : "Refused jaz-eval: model must be a Gemini 4 Neon model";
      }
      spawnManaged(
        "worker",
        buildOpsJazEvalArgs(suite, evalModel, storePath ?? "")
      );
      return `Started live jaz-eval (${suite}, ${evalModel}) with automatic memory storage (--stage-proposals)`;
    }
    if (type === "run-self-eval") {
      if (selfEvalInFlight) {
        return "Self-improvement evaluation is already running";
      }
      startSelfEval(true);
      return "Started self-improvement evaluation cycle (quality + proc-eval)";
    }
    if (type === "compact-db") {
      if (compactInFlight) {
        return "Shared DB compaction is already running";
      }
      compactInFlight = true;
      try {
        const cRes = await runOpsScheduledCompaction(repoRoot, storePath);
        latestSnap = await buildCurrentSnapshot();
        compactInFlight = false;
        return formatOpsCompactDbMessage(cRes);
      } catch (cErr) {
        compactInFlight = false;
        throw cErr;
      }
    }
    {
      const localRes = applyOpsUiLocalAction(uiState, type, value, action);
      if (localRes.handled) {
        uiState = localRes.uiState;
        if (localRes.clearToastTimer === true) {
          toastSetAtMs = 0;
        }
        return localRes.message ?? "OK";
      }
    }
    if (type === "archive-run") {
      const tid = String(action["taskId"] ?? "");
      const ep = Number(action["epoch"] ?? 1);
      const rid = `${tid}-e${ep}`;
      const archived = archiveWorkerRunReportFiles(
        repoRoot,
        tid,
        ep,
        storePath
      );
      if (uiState.selectedRunId === rid) {
        uiState = { ...uiState, selectedRunId: undefined };
      }
      latestSnap = await buildCurrentSnapshot();
      return archived
        ? `Archived run report ${rid} to .cache/worker-runs/archived/`
        : `Run report not found: ${rid}`;
    }
    if (type === "retry-run") {
      const rr = await prepareOpsRetryRun(repoRoot, storePath, action);
      const proc = spawnManaged(
        "worker",
        buildOpsAutoDrainCmdArgs(
          uiState.drafts,
          1,
          storePath,
          uiState.autonomy.autoLandBranches,
          `worker-w${procSeq + 1}`
        )
      );
      uiState = {
        ...uiState,
        activeTab: "workers",
        selectedProcessId: proc.id,
        selectedRunId:
          uiState.selectedRunId === rr.rid ? undefined : uiState.selectedRunId,
      };
      latestSnap = await buildCurrentSnapshot();
      return `Archived ${rr.rid} and started retry worker for ${rr.tid}`;
    }
    if (
      type === "set-auto-drain" ||
      type === "reset-auto-drain-breaker" ||
      type === "set-auto-land" ||
      type === "set-auto-push" ||
      type === "set-auto-upgrade" ||
      type === "set-autonomy"
    ) {
      const autoRes = applyOpsAutonomyAction(
        uiState,
        stateFilePath,
        type,
        value,
        action
      );
      uiState = autoRes.uiState;
      return autoRes.message;
    }
    if (type === "refresh") {
      latestSnap = await buildCurrentSnapshot();
      return "Refreshed live Mission Control snapshot";
    }
    if (type === "refresh-roadmap") {
      if (uiState.roadmapLoading) {
        return "Adoption roadmap refresh is already running in the background...";
      }
      uiState = { ...uiState, roadmapLoading: true };
      loadResearchRoadmapAsync(repoRoot)
        .then(
          async (rm: { readonly items: readonly RoadmapCandidateItem[] }) => {
            cachedRoadmap = rm.items;
            latestSnap = await buildCurrentSnapshot();
            uiState = { ...uiState, roadmapLoading: false };
            pushToast(
              `Loaded ${rm.items.length} open to_build research candidates`,
              "ok"
            );
            return broadcastUi();
          }
        )
        .catch((rmErr: unknown) => {
          uiState = { ...uiState, roadmapLoading: false };
          pushToast(
            `Roadmap refresh failed: ${rmErr instanceof Error ? rmErr.message : String(rmErr)}`,
            "error"
          );
          return broadcastUi();
        });
      return "Loading adoption roadmap from research/model.json in background...";
    }
    const qiRes = await runOpsQueueAndInboxActions(
      { drafts: uiState.drafts, repoRoot, storePath },
      type,
      action
    );
    if (qiRes !== undefined) {
      if (qiRes.drafts !== undefined) {
        uiState = { ...uiState, drafts: qiRes.drafts };
      }
      latestSnap = await buildCurrentSnapshot();
      return qiRes.message;
    }
    if (type === "verify-models") {
      proofChecks = await runOpsFormalVerificationAsync(
        repoRoot,
        action["force"] === true
      );
      const okCnt = proofChecks.filter(
        (pr: OpsProofCheckResult) => pr.holds && pr.valid
      ).length;
      return `Verified ${okCnt}/${proofChecks.length} Lion formal proofs & TLA+ checks`;
    }
    if (type === "start-worker") {
      const d = uiState.drafts;
      const cmdArgs = buildOpsWorkerCmdArgs(d, d.workerConcurrency, storePath);
      if (options.rex === true) {
        cmdArgs.push("--rex");
      }
      const proc = spawnManaged("worker", cmdArgs);
      uiState = {
        ...uiState,
        activeTab: "workers",
        selectedProcessId: proc.id,
      };
      latestSnap = await buildCurrentSnapshot();
      return `Started ${proc.id} (PID ${proc.pid ?? "?"})`;
    }
    const branchMsg = await runOpsBranchAction(
      repoRoot,
      storePath,
      type,
      action
    );
    if (branchMsg !== undefined) {
      latestSnap = await buildCurrentSnapshot();
      return branchMsg;
    }
    const resSpec = buildOpsResearchSpawnSpec(
      type,
      uiState.drafts,
      action,
      storePath
    );
    if (resSpec !== undefined) {
      const proc = spawnManaged(resSpec.kind, resSpec.args);
      uiState = resSpec.openWorkersTab
        ? { ...uiState, activeTab: "workers", selectedProcessId: proc.id }
        : { ...uiState, selectedProcessId: proc.id };
      latestSnap = await buildCurrentSnapshot();
      return `Started ${resSpec.label} (${proc.id})`;
    }
    if (type === "run-merge-queue" || type === "auto-resolve-branch") {
      const mqArgs = buildOpsMergeQueueArgs(
        type,
        action,
        storePath,
        uiState.autonomy.autoPushMain
      );
      const proc = spawnManaged("merge-queue", mqArgs);
      uiState = { ...uiState, selectedProcessId: proc.id };
      latestSnap = await buildCurrentSnapshot();
      return type === "auto-resolve-branch"
        ? `Started auto-resolve merge cycle (${proc.id})`
        : `Started merge-queue cycle (${proc.id})`;
    }
    if (type === "requeue-merge-item" || type === "dismiss-merge-item") {
      const msg = await withSharedQueueRetry(
        repoRoot,
        storePath,
        async (h: SharedQueueSessionHandle) =>
          await handleOpsMergeItemAction(h.session, repoRoot, type, action)
      );
      latestSnap = await buildCurrentSnapshot();
      return msg;
    }
    if (type === "stop-process") {
      const msg = stopManagedOpsProcess(procs, action);
      latestSnap = await buildCurrentSnapshot();
      return msg;
    }
    if (type === "approve-proposal" || type === "reject-proposal") {
      const dec = type === "approve-proposal" ? "approved" : "rejected";
      const msg = await withSharedQueueRetry(
        repoRoot,
        storePath,
        async (h: SharedQueueSessionHandle) =>
          await curateOpsProposalOnSession(
            h.session,
            opsOperatorToken,
            dec,
            action
          )
      );
      latestSnap = await buildCurrentSnapshot();
      return msg;
    }
    if (type === "demote-guardrail") {
      const msg = await withSharedQueueRetry(
        repoRoot,
        storePath,
        async (h: SharedQueueSessionHandle) =>
          await demoteOpsGuardrailOnSession(h.session, action)
      );
      latestSnap = await buildCurrentSnapshot();
      return msg;
    }
    const alRes = await handleOpsAlignmentAction(
      repoRoot,
      storePath,
      type,
      action,
      uiState.drafts
    );
    if (alRes !== undefined) {
      if (alRes.drafts !== undefined) {
        uiState = { ...uiState, drafts: alRes.drafts };
      }
      if (type !== "select-qa-item") {
        latestSnap = await buildCurrentSnapshot();
      }
      return alRes.message;
    }
    if (
      type === "approve-brief" ||
      type === "approve-child" ||
      type === "deny-child" ||
      type === "post-board"
    ) {
      const msg = await withSharedQueueRetry(
        repoRoot,
        storePath,
        async (h: SharedQueueSessionHandle) =>
          await handleOpsTeamworkAction(h.session, type, action, uiState.drafts)
      );
      if (type === "post-board") {
        uiState = {
          ...uiState,
          drafts: { ...uiState.drafts, boardDraftBody: "" },
        };
      }
      latestSnap = await buildCurrentSnapshot();
      return msg;
    }
    return type.startsWith("board-")
      ? await dispatchOpsBoardAction({
          action,
          applyState: (next: OpsUiState) => {
            uiState = next;
          },
          refresh: async () => {
            latestSnap = await buildCurrentSnapshot();
          },
          replicaHandle: activeSessionHandle(),
          repoRoot,
          storePath,
          uiState,
        })
      : "OK";
  };
  const localShellJs = join(repoRoot, "packages/ui/dist/live-shell.js");
  const shellJsPath = existsSync(localShellJs)
    ? localShellJs
    : join(REPOSITORY, "packages/ui/dist/live-shell.js");
  const localUiCss = join(repoRoot, "packages/ui/src/styles.css");
  const uiCssPath = existsSync(localUiCss)
    ? localUiCss
    : join(REPOSITORY, "packages/ui/src/styles.css");
  const admissionSemaphore = new FairSemaphore({
    maxConcurrent: clampOpsAdmissionConcurrency(16),
    maxQueueDepth: clampOpsAdmissionQueueDepth(64),
  });
  const server = createServer(
    async (req: IncomingMessage, res: ServerResponse) => {
      try {
        const rawUrl = req.url ?? "/";
        const pathOnly = rawUrl.split("?")[0] ?? "/";
        const reqMethod = req.method ?? "GET";
        const admission = evaluateOpsRequestAdmission(
          req,
          boundPort,
          authToken,
          corsOrigins,
          rawUrl,
          pathOnly,
          reqMethod
        );
        const corsHeaderOrigin = admission.corsHeaderOrigin;
        if (admission.verdict !== "admit") {
          sendOpsAdmissionRejection(
            res,
            admission.verdict,
            admission.isDocRoot,
            tokenFilePath
          );
          return;
        }
        if (reqMethod === "OPTIONS") {
          sendJson(res, 204, { ok: true }, corsHeaderOrigin);
          return;
        }
        if (
          datalogRpcHost !== undefined &&
          pathOnly.startsWith("/api/datalog/")
        ) {
          await datalogRpcHost.handleHttpRequest(
            req,
            res,
            pathOnly,
            reqMethod,
            corsHeaderOrigin
          );
          return;
        }
        if (
          reqMethod === "GET" &&
          tryServeOpsStaticGet(
            res,
            pathOnly,
            repoRoot,
            shellJsPath,
            uiCssPath,
            corsHeaderOrigin,
            authToken
          )
        ) {
          return;
        }
        const releaseAdmission =
          reqMethod === "POST"
            ? await admissionSemaphore.acquire("ops")
            : undefined;
        try {
          await handleOpsHttpApiRoute(
            {
              broadcastUi,
              buildCurrentSnapshot,
              getRev: () => rev,
              getUiState: () => uiState,
              handleAction,
              renderForTab,
              repoRoot,
              setLatestSnap: (s: OpsSnapshot) => {
                latestSnap = s;
              },
              setToast: (m: string, t: "error" | "ok") => pushToast(m, t),
              sseClients,
              storePath,
            },
            req,
            res,
            rawUrl,
            pathOnly,
            reqMethod,
            corsHeaderOrigin
          );
        } finally {
          releaseAdmission?.();
        }
      } catch (reqErr) {
        const reqErrMsg =
          reqErr instanceof Error ? reqErr.message : String(reqErr);
        const reqErrStatus = reqErrMsg.includes("256 KB") ? 413 : 500;
        sendJson(res, reqErrStatus, { error: reqErrMsg }, undefined);
      }
    }
  );
  let lastScoutAttemptMs = 0;
  const maybeTriggerScheduledResearch = () => {
    const autoCfg = uiState.autonomy;
    const runningResearch = procs.filter(
      (p: ManagedProcRecord) =>
        p.status === "running" && (p.kind === "research" || p.kind === "scout")
    ).length;
    const bd = latestSnap.budget;
    const nowMs = Date.now();
    const elapsedMs =
      autoCfg.lastTriggeredAtMs === 0
        ? autoCfg.researchIntervalMin * 60_000
        : nowMs - autoCfg.lastTriggeredAtMs;
    if (
      autoCfg.researchIntervalMin <= 0 ||
      !evaluateOpsResearchDispatchGate(
        autoCfg,
        bd.allowance ?? "allow",
        nowMs
      ) ||
      !(
        shouldTriggerScheduledResearch(
          autoCfg.researchIntervalMin,
          runningResearch,
          bd.spentTodayCents,
          bd.dailyCapCents,
          bd.spentWeekCents,
          bd.weeklyCapCents,
          elapsedMs
        ) ||
        shouldAutoDispatchInboxResearch(
          latestSnap.inboxItems.filter((i) =>
            isInboxLeadPendingResearch(
              i.status ?? "",
              (i.branchName ?? "").length > 0,
              (i.runId ?? "").length > 0
            )
          ).length,
          runningResearch,
          bd.spentTodayCents,
          bd.dailyCapCents,
          bd.spentWeekCents,
          bd.weeklyCapCents
        )
      )
    ) {
      return false;
    }
    const plan = planOpsScheduledResearchAction({
      budget: bd,
      inboxItems: latestSnap.inboxItems,
      nowMs,
      repoRoot,
      researchModel: uiState.drafts.researchModel,
      researchRunner: "lion",
      runningResearch,
      storePath,
      uncoveredNiches: latestSnap.frontier.uncoveredNiches,
    });
    if (
      plan.kind === "none" ||
      (plan.kind === "scout" && nowMs - lastScoutAttemptMs < 300_000)
    ) {
      return false;
    }
    spawnManaged(plan.kind, plan.args);
    if (plan.kind === "scout") {
      lastScoutAttemptMs = nowMs;
    } else {
      uiState = {
        ...uiState,
        autonomy: { ...autoCfg, lastTriggeredAtMs: nowMs },
      };
    }
    return true;
  };
  const maybeAutoDrainWorkers = () => {
    const autoCfg = uiState.autonomy;
    if (
      !autoCfg.autoDrainWorkers ||
      shouldTripAutoDrainCircuitBreaker(
        resolveEffectiveAutoDrainFailures(
          autoCfg.autoDrainFastFailures ?? 0,
          DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES,
          autoCfg.lastAutoDrainAtMs,
          Date.now()
        ),
        DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES
      )
    ) {
      return false;
    }
    const claimableCount = latestSnap.claimableCount;
    const runningWorkers = procs.filter(
      (p: ManagedProcRecord) => p.status === "running" && p.kind === "worker"
    ).length;
    const aliveWorkers = (latestSnap.liveWorkers ?? []).filter(
      (w: OpsSnapshot["liveWorkers"][number]) => w.alive
    ).length;
    const targetConc = capWorkerConcurrencyForModel(
      uiState.drafts.workerModel ?? DEFAULT_WORKER_MODEL,
      clampAutoWorkerCount(
        Number.isFinite(Number(uiState.drafts.workerConcurrency)) &&
          Number(uiState.drafts.workerConcurrency) > 0
          ? Math.floor(Number(uiState.drafts.workerConcurrency))
          : MAX_AUTO_WORKER_CONCURRENCY
      ),
      process.env.LMSTUDIO_PARALLEL
    );
    const nowMs = Date.now();
    const pendingStartup = computePendingStartupWorkerSlots(
      procs,
      latestSnap.liveWorkers ?? [],
      nowMs
    );
    const cooldownMs = computeAutoDrainRetryCooldownMs(
      15_000,
      autoCfg.autoDrainFastFailures ?? 0,
      120_000
    );
    const elapsedMs =
      autoCfg.lastAutoDrainAtMs === 0
        ? cooldownMs
        : nowMs - autoCfg.lastAutoDrainAtMs;
    if (
      !shouldAutoDrainWorkersAtMaxParallelism(
        autoCfg.autoDrainWorkers,
        claimableCount,
        runningWorkers,
        aliveWorkers,
        pendingStartup,
        targetConc,
        elapsedMs,
        cooldownMs
      )
    ) {
      return false;
    }
    const slots = computeAutoDrainSlotsForMaxParallelism(
      claimableCount,
      aliveWorkers,
      pendingStartup,
      targetConc
    );
    if (slots <= 0) {
      return false;
    }
    spawnManaged(
      "worker",
      buildOpsAutoDrainCmdArgs(
        uiState.drafts,
        slots,
        storePath,
        autoCfg.autoLandBranches,
        `worker-w${procSeq + 1}`
      ),
      slots
    );
    uiState = {
      ...uiState,
      autonomy: { ...autoCfg, lastAutoDrainAtMs: nowMs },
    };
    return true;
  };
  const maybeAutoLandMergeQueue = () => {
    const autoCfg = uiState.autonomy;
    if (!autoCfg.autoLandBranches) {
      return false;
    }
    const mqArgs = buildOpsAutoLandSpawnArgs(
      repoRoot,
      latestSnap.branches.workerBranchDetails,
      autoCfg.autoPushMain,
      storePath
    );
    const queuedCount = latestSnap.mergeItems.filter(
      (m: OpsSnapshot["mergeItems"][number]) => m.status === "queued"
    ).length;
    const runningMerge =
      procs.filter(
        (p: ManagedProcRecord) =>
          p.status === "running" && p.kind === "merge-queue"
      ).length + (isExternalMergeQueueLockActive(repoRoot, storePath) ? 1 : 0);
    const nowMs = Date.now();
    const cooldownMs = computeOpsMergeLandCooldownMs(autoCfg, nowMs);
    const elapsedMs =
      autoCfg.lastAutoLandAtMs === 0
        ? cooldownMs
        : nowMs - autoCfg.lastAutoLandAtMs;
    const sweepElapsedMs =
      autoCfg.lastMergeSweepAtMs === 0
        ? autoCfg.mergeSweepIntervalMin * 60_000
        : nowMs - autoCfg.lastMergeSweepAtMs;
    const scheduledSweepReady = shouldRunScheduledMergeSweep(
      autoCfg.mergeSweepIntervalMin,
      runningMerge,
      queuedCount,
      sweepElapsedMs
    );
    if (
      cooldownMs < 0 ||
      !(
        shouldAutoLandMergeQueue(
          autoCfg.autoLandBranches,
          queuedCount,
          runningMerge,
          elapsedMs,
          cooldownMs
        ) || scheduledSweepReady
      )
    ) {
      return false;
    }
    spawnManaged("merge-queue", mqArgs);
    uiState = {
      ...uiState,
      autonomy: {
        ...autoCfg,
        lastAutoLandAtMs: nowMs,
        lastMergeSweepAtMs: scheduledSweepReady
          ? nowMs
          : autoCfg.lastMergeSweepAtMs,
      },
    };
    return true;
  };
  const runBackgroundTick = async () => {
    let uiDirty = false;
    const toastNowMs = Date.now();
    const curToasts = uiState.toasts ?? [];
    if (curToasts.length > 0) {
      const freshToasts = pruneExpiredOpsToasts(curToasts, toastNowMs, 10_000);
      if (freshToasts.length !== curToasts.length) {
        const headToast = freshToasts[0];
        if (freshToasts.length === 0) {
          toastSetAtMs = 0;
        }
        uiState = {
          ...uiState,
          toast:
            headToast === undefined
              ? undefined
              : { message: headToast.message, tone: headToast.tone },
          toasts: freshToasts,
        };
        uiDirty = true;
      }
    } else if (
      uiState.toast !== undefined &&
      toastSetAtMs > 0 &&
      toastNowMs - toastSetAtMs >= 10_000
    ) {
      toastSetAtMs = 0;
      uiState = { ...uiState, toast: undefined };
      uiDirty = true;
    }
    const tickNowMs = Date.now();
    lastBgTickAtMs = tickNowMs;
    const expiredSig = latestSnap.tasks
      .filter((t) => t.hasExpiredLease)
      .map((t) => t.id)
      .join(",");
    if (
      shouldAdvanceWorkClock(
        expiredSig.length > 0,
        tickNowMs - lastClockAdvanceMs,
        30_000,
        lastClockAdvanceMs > 0,
        expiredSig !== lastClockedExpiredSig
      )
    ) {
      try {
        await withSharedQueueRetry(
          repoRoot,
          storePath,
          async (h: SharedQueueSessionHandle) =>
            await advanceWorkClock(h.session, tickNowMs)
        );
        lastClockedExpiredSig = expiredSig;
        lastClockAdvanceMs = tickNowMs;
      } catch (expErr) {
        undefined;
      }
    }
    if (expiredSig.length === 0) {
      lastClockedExpiredSig = "";
    }
    runOpsFormalVerificationAsync(repoRoot, false)
      .then((checks: readonly OpsProofCheckResult[]) => {
        if (!closed && checks !== proofChecks) {
          proofChecks = checks;
          broadcastUi();
        }
      })
      .catch(() => undefined);
    if (await syncRoadmapIfChanged()) {
      uiDirty = true;
    }
    conductorStatus = passiveMirrorMode
      ? readOpsConductorStatus(repoRoot, storePath)
      : tryAcquireOrRenewOpsConductor(
          repoRoot,
          storePath,
          process.pid,
          boundPort,
          false
        );
    const isActiveConductor = shouldRunConductorAutonomy(
      conductorStatus.isConductor,
      passiveMirrorMode
    );
    if (reconcileDetachedProcsTick(procs)) {
      uiDirty = true;
    }
    const runningProcs = countAttachedRunningProcs(procs);
    const hrCheck = evaluateOpsHotReloadTick(
      repoRoot,
      bootFingerprint,
      bootHeadSha,
      runningProcs,
      uiState.autonomy.autoUpgradeOnCodeChange,
      options.exitOnHotReload === true
    );
    if (hrCheck.shouldReload) {
      if (stateFilePath.length > 0) {
        savePersistedOpsAutonomy(stateFilePath, uiState.autonomy);
      }
      preserveTokenOnClose = true;
      const rebuiltNote =
        hrCheck.distRefresh !== undefined &&
        hrCheck.distRefresh.rebuiltCount > 0
          ? `${" (rebuilt "}${String(hrCheck.distRefresh.rebuiltCount)}${" stale dist package(s): "}${hrCheck.distRefresh.packages.join(", ")}${")"}`
          : "";
      process.stderr.write(
        `${"[ops] Host code upgrade detected"}${rebuiltNote}${" — hot-reloading cleanly...\n"}`
      );
      if (closeServerRef !== undefined) {
        await closeServerRef();
      }
      process.exit(HOT_RELOAD_EXIT_CODE);
    }
    const pauseSpawnsForHotReload = shouldPauseConductorSpawnsForHotReload(
      hrCheck.codeChanged,
      uiState.autonomy.autoUpgradeOnCodeChange,
      options.exitOnHotReload === true
    );
    if (pauseSpawnsForHotReload) {
      pushToast(
        `Code upgrade ready — draining ${runningProcs} active run(s) before seamless reload`,
        "warn"
      );
      uiDirty = true;
    }
    if (isActiveConductor && !pauseSpawnsForHotReload) {
      if (maybeTriggerScheduledResearch()) {
        uiDirty = true;
      }
      if (maybeAutoDrainWorkers()) {
        uiDirty = true;
      }
      if (maybeAutoLandMergeQueue()) {
        uiDirty = true;
      }
      if (!researchIntegrateInFlight) {
        researchIntegrateInFlight = true;
        (async () => {
          let bgChanged = false;
          if (
            tickNowMs - lastReconcileAtMs >= 30_000 &&
            !procs.some(
              (p: ManagedProcRecord) =>
                p.status === "running" && p.kind === "merge-queue"
            )
          ) {
            lastReconcileAtMs = tickNowMs;
            try {
              await reconcileMergeQueueInRepo(repoRoot, storePath, "main");
            } catch (recErr) {
              undefined;
            }
          }
          if (
            await reconcileOpsAutonomousMemoriesOnStore(
              repoRoot,
              storePath,
              latestSnap,
              `${"http://"}${host}${":"}${String(boundPort)}`,
              authToken
            )
          ) {
            bgChanged = true;
          }
          if (
            await autoIntegratePendingResearchBranches(
              repoRoot,
              storePath,
              latestSnap,
              uiState.autonomy.autoLandBranches
            )
          ) {
            bgChanged = true;
          }
          if (bgChanged && !closed) {
            latestSnap = await buildCurrentSnapshot();
            broadcastUi(undefined, true);
          }
        })()
          .catch(() => undefined)
          .finally(() => {
            researchIntegrateInFlight = false;
          });
      }
      maybeLaunchOpsAsyncVerify({
        broadcastUi,
        buildCurrentSnapshot,
        intervalMin: uiState.autonomy.asyncVerifyIntervalMin,
        isClosed: () => closed,
        pushToast,
        repoRoot,
        setLatestSnap: (s: OpsSnapshot) => {
          latestSnap = s;
        },
        storePath,
        tickNowMs,
      });
      if (
        shouldLaunchOpsScheduledSelfEval(
          repoRoot,
          uiState.autonomy.selfEvalIntervalMin,
          uiState.autonomy.lastSelfEvalAtMs,
          uiState.autonomy.lastSelfEvalHeadSha,
          tickNowMs,
          selfEvalInFlight
        )
      ) {
        startSelfEval(false);
      }
      if (
        shouldLaunchOpsAutoCompaction(
          repoRoot,
          storePath,
          activeSessionHandle().session.revision,
          countCompactionBlockingWriters(
            procs.filter(
              (p: ManagedProcRecord) =>
                p.status === "running" && p.kind === "merge-queue"
            ).length +
              (isExternalMergeQueueLockActive(repoRoot, storePath) ? 1 : 0),
            datalogRpcHost !== undefined
          ),
          tickNowMs,
          compactInFlight
        )
      ) {
        compactInFlight = true;
        runOpsScheduledCompaction(repoRoot, storePath)
          .then(async () => {
            if (!closed) {
              latestSnap = await buildCurrentSnapshot();
              broadcastUi();
            }
          })
          .catch(() => undefined)
          .finally(() => {
            compactInFlight = false;
          });
      }
    }
    const s = await buildCurrentSnapshot();
    latestSnap = s;
    return broadcastUi(undefined, uiDirty);
  };
  const initialBgTimer =
    pollMs > 0
      ? setTimeout(() => {
          if (!pollInFlight) {
            pollInFlight = true;
            runBackgroundTick()
              .catch(() => undefined)
              .finally(() => {
                pollInFlight = false;
              });
          }
        }, 50)
      : undefined;
  const pollTimer =
    pollMs > 0
      ? setInterval(() => {
          const idleOk =
            sseClients.size > 0 || Date.now() - lastBgTickAtMs >= 10_000;
          if (
            idleOk &&
            (sseClients.size > 0 ||
              uiState.autonomy.autoDrainWorkers ||
              uiState.autonomy.autoLandBranches ||
              uiState.autonomy.researchIntervalMin > 0 ||
              uiState.autonomy.autoUpgradeOnCodeChange) &&
            !pollInFlight
          ) {
            pollInFlight = true;
            runBackgroundTick()
              .catch(() => undefined)
              .finally(() => {
                pollInFlight = false;
              });
          }
        }, pollMs)
      : undefined;
  applyLoopbackHttpTimeouts(server);
  await listenHttpServer(server, requestedPort, host);
  const addr = server.address();
  const actualPort =
    addr !== null && typeof addr === "object" ? addr.port : requestedPort;
  boundPort = actualPort;
  conductorStatus = passiveMirrorMode
    ? readOpsConductorStatus(repoRoot, storePath)
    : tryAcquireOrRenewOpsConductor(
        repoRoot,
        storePath,
        process.pid,
        actualPort,
        false
      );
  latestSnap = { ...latestSnap, conductor: conductorStatus };
  const defaultTokenPath = join(
    repoRoot,
    ".cache/ops-server",
    `token-${actualPort}`
  );
  tokenFilePath = options.tokenPath ?? defaultTokenPath;
  if (rawAuthToken.length === 0 && options.preserveToken === true) {
    authToken = loadOrPreserveOpsToken(tokenFilePath, authToken);
  }
  persistOpsTokenFile(tokenFilePath, authToken);
  detachedStatePath = resolveDetachedProcsStatePath(repoRoot, actualPort);
  for (const adoptedProc of restoreDetachedProcsState(detachedStatePath)) {
    procs.push(adoptedProc);
  }
  if (
    shouldRunConductorAutonomy(conductorStatus.isConductor, passiveMirrorMode)
  ) {
    await activateDatalogRpcHost(actualPort, authToken);
  }
  const bootRestored = restoreOpsBootAutonomy(
    repoRoot,
    actualPort,
    options.preserveToken === true,
    options.statePath,
    uiState,
    options
  );
  stateFilePath = bootRestored.stateFilePath;
  uiState = bootRestored.uiState;
  const baseUrl = `http://${host}:${actualPort}`;
  const launchUrl = `${baseUrl}/?token=${authToken}`;
  const warmupTimer =
    pollMs > 0 || options.includeInitialRoadmap === true
      ? setTimeout(() => {
          if (closed) {
            return;
          }
          if (pollMs > 0) {
            runOpsFormalVerificationAsync(repoRoot, false)
              .then((checks: readonly OpsProofCheckResult[]) => {
                if (!closed) {
                  proofChecks = checks;
                  broadcastUi();
                }
              })
              .catch(() => undefined);
          }
          if (
            !closed &&
            (options.includeInitialRoadmap === true ||
              existsSync(join(repoRoot, "research/model.json")) ||
              existsSync(join(repoRoot, "research/steps")))
          ) {
            syncRoadmapIfChanged()
              .then(async (changed: boolean) => {
                if (!closed && changed) {
                  latestSnap = await buildCurrentSnapshot();
                  broadcastUi();
                }
              })
              .catch(() => undefined);
          }
        }, 10)
      : undefined;
  const closeServerInternal = async () => {
    closed = true;
    unpublishDatalogRpcEndpoint(resolvedStorePath, process.pid);
    if (datalogRpcHost !== undefined) {
      unregisterInProcessDatalogHost(resolvedStorePath, datalogRpcHost);
    }
    if (!passiveMirrorMode) {
      releaseOpsConductorLease(repoRoot, storePath, process.pid);
    }
    await shutdownOpsServerResources({
      clearOsc7501: () => osc7501.clearAll(),
      closeReplica: () =>
        datalogRpcHost === undefined
          ? replicaHandle.close()
          : datalogRpcHost.close(),
      detachedProcsStatePath: detachedStatePath,
      pollTimer,
      preserveTokenOnClose,
      procs,
      server,
      sseClients,
      timers: [warmupTimer, initialBgTimer],
      tokenFilePath,
    });
    return;
  };
  closeServerRef = closeServerInternal;
  return {
    authToken,
    close: closeServerInternal,
    host,
    launchUrl,
    port: actualPort,
    server,
    tokenPath: tokenFilePath,
    url: baseUrl,
  };
};
