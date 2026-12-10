/**
 * Zero-downtime self-updating hot-reload supervisor, file-mtime code fingerprinting, and state/token persistence for Lion Mission Control (bun run ops) and continuous worker swarms (bun run worker --watch).
 */

import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  findStaleBuiltPackages,
  refreshStaleBuiltPackages,
} from "./dist-freshness.ts";
import { gitExec, writeFileAtomic } from "./git-env.ts";
import {
  clampAutoWorkerCount,
  HOT_RELOAD_EXIT_CODE,
  shouldAutoFastForwardCheckout,
  shouldTriggerHotReload,
} from "./ops-kernel.ts";
import type { OpsAutonomyState, OpsUiState } from "./ops-ui.ts";
import {
  loadResearchRoadmapAsync,
  type RoadmapCandidateItem,
} from "./research-promote.ts";

export { isLocalPidAlive } from "./datalog-rpc.ts";
export { gitExec } from "./git-env.ts";

export interface CheckoutUpgradeResult {
  readonly distRefresh?: HotReloadDistRefreshResult | undefined;
  readonly fromSha: string;
  readonly reason: string;
  readonly toSha: string;
  readonly upgraded: boolean;
}

export interface CheckoutUpgradeState {
  readonly branch: string;
  readonly canFastForward: boolean;
  readonly headSha: string;
  readonly isCleanTree: boolean;
  readonly isMainCheckout: boolean;
  readonly mode: "ff-merge" | "none" | "sync-updated-ref";
  readonly targetSha: string;
}

export interface SupervisedHotReloadOptions {
  readonly argv: readonly string[];
  readonly childEnvKey: string;
  readonly cwd?: string | undefined;
  readonly entryScript: string;
  readonly label: string;
  readonly maxCrashes?: number | undefined;
  readonly repoRoot?: string | undefined;
  readonly retryDelayMs?: number | undefined;
  readonly skipDistFreshness?: boolean | undefined;
}

export interface HotReloadDistRefreshResult {
  readonly ok: boolean;
  readonly packages: readonly string[];
  readonly rebuiltCount: number;
}

export const OPS_WATCHED_PATHS: readonly string[] = [
  "packages/metrics/src/hot-reload.ts",
  "packages/metrics/src/merge-queue-cli.ts",
  "packages/metrics/src/merge-queue-recovery.ts",
  "packages/metrics/src/ops-alignment.ts",
  "packages/metrics/src/ops-async-verify.ts",
  "packages/metrics/src/ops-conductor.ts",
  "packages/metrics/src/ops-kernel.ts",
  "packages/metrics/src/ops-server-helpers.ts",
  "packages/metrics/src/ops-server.ts",
  "packages/metrics/src/ops-snapshot-readers.ts",
  "packages/metrics/src/ops-snapshot.ts",
  "packages/metrics/src/ops-ui.ts",
  "packages/metrics/src/queue-cli.ts",
  "packages/metrics/src/datalog-rpc.ts",
  "packages/metrics/src/ops-detached-procs.ts",
  "packages/metrics/src/dist-freshness.ts",
  "packages/metrics/src/ops-autonomy-data.ts",
  "packages/metrics/src/ops-zero-click-autonomy.ts",
  "packages/metrics/src/qa-video-capture.ts",
  "packages/metrics/src/qa-video-kernel.ts",
];

export const WORKER_WATCHED_PATHS: readonly string[] = [
  "packages/metrics/src/agent-runner.ts",
  "packages/metrics/src/hot-reload.ts",
  "packages/metrics/src/merge-queue-cli.ts",
  "packages/metrics/src/merge-queue-recovery.ts",
  "packages/metrics/src/queue-cli.ts",
  "packages/metrics/src/worker-cli.ts",
  "packages/metrics/src/worker-followups.ts",
  "packages/metrics/src/worker-procedure-kernel.ts",
  "packages/metrics/src/datalog-rpc.ts",
];

/** Computes a fast stat-only mtime+size fingerprint across watched host TypeScript modules (<0.3ms) to detect self-improvement updates landed on disk. */
export const computeCodeFingerprint = (
  repoRoot: string,
  relPaths: readonly string[]
): string => {
  const parts = [] as string[];
  for (const rel of relPaths) {
    try {
      const full = join(repoRoot, rel);
      if (existsSync(full)) {
        const st = statSync(full);
        parts.push(`${rel}:${st.mtimeMs}:${st.size}`);
      } else {
        parts.push(`${rel}:missing`);
      }
    } catch (statErr) {
      parts.push(`${rel}:err`);
    }
  }
  return parts.join("|");
};

/** Reuses an existing mode-0600 bearer token file across seamless hot-reloads so open Mission Control browser tabs stay authenticated without 401 errors. */
export const loadOrPreserveOpsToken = (
  tokenPath: string,
  fallbackToken: string
): string => {
  try {
    if (existsSync(tokenPath)) {
      const existing = readFileSync(tokenPath, "utf8").trim();
      if (existing.length >= 24) {
        return existing;
      }
    }
  } catch (tokErr) {
    undefined;
  }
  return fallbackToken;
};

/** Loads persisted Mission Control autonomy toggles and schedule timestamps from disk so self-upgrades preserve operator settings seamlessly. */
export const loadPersistedOpsAutonomy = (
  statePath: string,
  defaults: OpsAutonomyState
): OpsAutonomyState => {
  try {
    if (existsSync(statePath)) {
      const raw = JSON.parse(readFileSync(statePath, "utf8")) as Record<
        string,
        unknown
      >;
      return {
        asyncVerifyIntervalMin:
          typeof raw["asyncVerifyIntervalMin"] === "number"
            ? (raw["asyncVerifyIntervalMin"] as number)
            : (defaults.asyncVerifyIntervalMin ?? 15),
        autoDrainCircuitTripped:
          typeof raw["autoDrainCircuitTripped"] === "boolean"
            ? (raw["autoDrainCircuitTripped"] as boolean)
            : (defaults.autoDrainCircuitTripped ?? false),
        autoDrainFastFailures:
          typeof raw["autoDrainFastFailures"] === "number"
            ? (raw["autoDrainFastFailures"] as number)
            : (defaults.autoDrainFastFailures ?? 0),
        autoDrainLastCrash:
          typeof raw["autoDrainLastCrash"] === "string"
            ? (raw["autoDrainLastCrash"] as string)
            : (defaults.autoDrainLastCrash ?? ""),
        autoDrainWorkers:
          typeof raw["autoDrainWorkers"] === "boolean"
            ? (raw["autoDrainWorkers"] as boolean)
            : defaults.autoDrainWorkers,
        autoLandBranches:
          typeof raw["autoLandBranches"] === "boolean"
            ? (raw["autoLandBranches"] as boolean)
            : defaults.autoLandBranches,
        autoPushMain:
          typeof raw["autoPushMain"] === "boolean"
            ? (raw["autoPushMain"] as boolean)
            : defaults.autoPushMain,
        autoUpgradeOnCodeChange:
          typeof raw["autoUpgradeOnCodeChange"] === "boolean"
            ? (raw["autoUpgradeOnCodeChange"] as boolean)
            : defaults.autoUpgradeOnCodeChange,
        lastAutoDrainAtMs:
          typeof raw["lastAutoDrainAtMs"] === "number"
            ? (raw["lastAutoDrainAtMs"] as number)
            : defaults.lastAutoDrainAtMs,
        lastAutoLandAtMs:
          typeof raw["lastAutoLandAtMs"] === "number"
            ? (raw["lastAutoLandAtMs"] as number)
            : defaults.lastAutoLandAtMs,
        lastMergeCrashAtMs:
          typeof raw["lastMergeCrashAtMs"] === "number"
            ? (raw["lastMergeCrashAtMs"] as number)
            : (defaults.lastMergeCrashAtMs ?? 0),
        lastMergeSweepAtMs:
          typeof raw["lastMergeSweepAtMs"] === "number"
            ? (raw["lastMergeSweepAtMs"] as number)
            : defaults.lastMergeSweepAtMs,
        lastResearchCrashAtMs:
          typeof raw["lastResearchCrashAtMs"] === "number"
            ? (raw["lastResearchCrashAtMs"] as number)
            : (defaults.lastResearchCrashAtMs ?? 0),
        lastSelfEvalAtMs:
          typeof raw["lastSelfEvalAtMs"] === "number"
            ? (raw["lastSelfEvalAtMs"] as number)
            : (defaults.lastSelfEvalAtMs ?? 0),
        lastSelfEvalHeadSha:
          typeof raw["lastSelfEvalHeadSha"] === "string"
            ? (raw["lastSelfEvalHeadSha"] as string)
            : (defaults.lastSelfEvalHeadSha ?? ""),
        lastTriggeredAtMs:
          typeof raw["lastTriggeredAtMs"] === "number"
            ? (raw["lastTriggeredAtMs"] as number)
            : defaults.lastTriggeredAtMs,
        mergeCircuitTripped:
          typeof raw["mergeCircuitTripped"] === "boolean"
            ? (raw["mergeCircuitTripped"] as boolean)
            : (defaults.mergeCircuitTripped ?? false),
        mergeFastFailures:
          typeof raw["mergeFastFailures"] === "number"
            ? (raw["mergeFastFailures"] as number)
            : (defaults.mergeFastFailures ?? 0),
        mergeLastCrash:
          typeof raw["mergeLastCrash"] === "string"
            ? (raw["mergeLastCrash"] as string)
            : (defaults.mergeLastCrash ?? ""),
        mergeSweepIntervalMin:
          typeof raw["mergeSweepIntervalMin"] === "number"
            ? (raw["mergeSweepIntervalMin"] as number)
            : defaults.mergeSweepIntervalMin,
        researchCircuitTripped:
          typeof raw["researchCircuitTripped"] === "boolean"
            ? (raw["researchCircuitTripped"] as boolean)
            : (defaults.researchCircuitTripped ?? false),
        researchFastFailures:
          typeof raw["researchFastFailures"] === "number"
            ? (raw["researchFastFailures"] as number)
            : (defaults.researchFastFailures ?? 0),
        researchIntervalMin:
          typeof raw["researchIntervalMin"] === "number"
            ? (raw["researchIntervalMin"] as number)
            : defaults.researchIntervalMin,
        researchLastCrash:
          typeof raw["researchLastCrash"] === "string"
            ? (raw["researchLastCrash"] as string)
            : (defaults.researchLastCrash ?? ""),
        selfEvalIntervalMin:
          typeof raw["selfEvalIntervalMin"] === "number"
            ? (raw["selfEvalIntervalMin"] as number)
            : (defaults.selfEvalIntervalMin ?? 60),
      };
    }
  } catch (loadErr) {
    undefined;
  }
  return defaults;
};

/** Atomically writes Mission Control autonomy settings to disk so hot-reloads preserve toggles and schedule timestamps. */
export const savePersistedOpsAutonomy = (
  statePath: string,
  autonomy: OpsAutonomyState
): void => {
  try {
    writeFileAtomic(statePath, `${JSON.stringify(autonomy, null, 2)}\n`);
  } catch (saveErr) {
    undefined;
  }
};

/** Applies startup autonomy overrides and restores persisted Mission Control toggles across hot-reloads while anchoring fresh research schedules to boot time. */
export const restoreOpsBootAutonomy = (
  repoRoot: string,
  actualPort: number,
  preserveToken: boolean,
  statePath: string | undefined,
  baseState: OpsUiState,
  overrides: {
    readonly autoDrainWorkers?: boolean | undefined;
    readonly autoLandBranches?: boolean | undefined;
    readonly autoPushMain?: boolean | undefined;
    readonly autoUpgradeOnCodeChange?: boolean | undefined;
    readonly autoWorkers?: number | undefined;
    readonly researchIntervalMin?: number | undefined;
  }
): { readonly stateFilePath: string; readonly uiState: OpsUiState } => {
  let auto: OpsAutonomyState = baseState.autonomy;
  if (overrides.autoDrainWorkers === false) {
    auto = { ...auto, autoDrainWorkers: false };
  }
  if (overrides.autoLandBranches === false) {
    auto = { ...auto, autoLandBranches: false };
  }
  if (overrides.autoPushMain === false) {
    auto = { ...auto, autoPushMain: false };
  }
  if (overrides.autoUpgradeOnCodeChange === false) {
    auto = { ...auto, autoUpgradeOnCodeChange: false };
  }
  if (overrides.researchIntervalMin !== undefined) {
    auto = { ...auto, researchIntervalMin: overrides.researchIntervalMin };
  }
  let sfPath = "";
  if (preserveToken || statePath !== undefined) {
    sfPath =
      statePath ??
      join(repoRoot, ".cache/ops-server", `state-${actualPort}.json`);
    auto = loadPersistedOpsAutonomy(sfPath, auto);
  }
  if (auto.researchIntervalMin > 0 && auto.lastTriggeredAtMs === 0) {
    auto = { ...auto, lastTriggeredAtMs: Date.now() };
  }
  if (
    (auto.selfEvalIntervalMin ?? 60) > 0 &&
    (auto.lastSelfEvalAtMs ?? 0) === 0
  ) {
    auto = { ...auto, lastSelfEvalAtMs: Date.now() };
  }
  const initAutoWorkers = clampAutoWorkerCount(overrides.autoWorkers ?? 0);
  const initConc =
    initAutoWorkers > 0
      ? String(initAutoWorkers)
      : baseState.drafts.workerConcurrency;
  const nextState = {
    ...baseState,
    autonomy: auto,
    drafts: {
      ...baseState.drafts,
      researchScheduleMin: String(auto.researchIntervalMin),
      workerConcurrency: initConc,
    },
  };
  return { stateFilePath: sfPath, uiState: nextState };
};

/** Applies a Mission Control autonomy toggle or interval update action, persists state to disk when configured, and returns the updated OpsUiState plus user notice. */
export const applyOpsAutonomyAction = (
  uiState: OpsUiState,
  stateFilePath: string,
  type: string,
  value: unknown,
  action: Record<string, unknown>
): { readonly message: string; readonly uiState: OpsUiState } => {
  const auto = uiState.autonomy;
  let nextState: OpsUiState = uiState;
  let msg = "Updated autonomy settings";
  if (type === "reset-auto-drain-breaker") {
    nextState = {
      ...uiState,
      autonomy: {
        ...auto,
        autoDrainCircuitTripped: false,
        autoDrainFastFailures: 0,
        autoDrainLastCrash: "",
        autoDrainWorkers: true,
      },
    };
    msg = "Reset auto-drain circuit breaker and resumed worker waves";
  } else if (type === "set-auto-drain") {
    const nextVal =
      typeof value === "boolean"
        ? (value as boolean)
        : typeof action["enabled"] === "boolean"
          ? (action["enabled"] as boolean)
          : !auto.autoDrainWorkers;
    nextState = {
      ...uiState,
      autonomy: {
        ...auto,
        autoDrainCircuitTripped: nextVal
          ? false
          : auto.autoDrainCircuitTripped === true,
        autoDrainFastFailures: nextVal ? 0 : (auto.autoDrainFastFailures ?? 0),
        autoDrainWorkers: nextVal,
      },
    };
    msg = nextVal
      ? "Enabled automatic queue-draining workers"
      : "Paused automatic queue-draining workers";
  } else if (type === "set-auto-land") {
    const nextVal =
      typeof value === "boolean"
        ? (value as boolean)
        : typeof action["enabled"] === "boolean"
          ? (action["enabled"] as boolean)
          : !auto.autoLandBranches;
    nextState = {
      ...uiState,
      autonomy: { ...auto, autoLandBranches: nextVal },
    };
    msg = nextVal
      ? "Enabled automatic branch landing on main"
      : "Paused automatic branch landing";
  } else if (type === "set-auto-push") {
    const nextVal =
      typeof value === "boolean" ? (value as boolean) : !auto.autoPushMain;
    nextState = { ...uiState, autonomy: { ...auto, autoPushMain: nextVal } };
    msg = nextVal
      ? "Enabled automatic git push origin main after merge-queue landings"
      : "Disabled automatic git push";
  } else if (type === "set-auto-upgrade") {
    const nextVal =
      typeof value === "boolean"
        ? (value as boolean)
        : !auto.autoUpgradeOnCodeChange;
    nextState = {
      ...uiState,
      autonomy: { ...auto, autoUpgradeOnCodeChange: nextVal },
    };
    msg = nextVal
      ? "Enabled automatic zero-downtime hot-reload when code updates land"
      : "Paused automatic hot-reload on code upgrades";
  } else {
    const isAutoWorkers =
      action["target"] === "autoWorkers" || action["autoWorkers"] !== undefined;
    if (isAutoWorkers) {
      const rawAw = Number(action["autoWorkers"] ?? value ?? 0);
      const aw = clampAutoWorkerCount(
        Number.isFinite(rawAw) ? Math.floor(rawAw) : 0
      );
      nextState = {
        ...uiState,
        autonomy: { ...auto, autoDrainWorkers: aw > 0 },
        drafts: {
          ...uiState.drafts,
          workerConcurrency:
            aw > 0 ? String(aw) : uiState.drafts.workerConcurrency,
        },
      };
      msg =
        aw > 0
          ? `Enabled auto-drain worker waves (concurrency=${aw})`
          : "Paused auto-drain worker waves";
    } else {
      const isMerge =
        action["target"] === "mergeSweepIntervalMin" ||
        action["mergeSweepIntervalMin"] !== undefined;
      const rawMin = Number(
        action["mergeSweepIntervalMin"] ?? action["intervalMin"] ?? value ?? 0
      );
      const ivMin =
        Number.isFinite(rawMin) && rawMin > 0 ? Math.floor(rawMin) : 0;
      if (isMerge) {
        nextState = {
          ...uiState,
          autonomy: { ...auto, mergeSweepIntervalMin: ivMin },
          drafts: { ...uiState.drafts, mergeSweepScheduleMin: String(ivMin) },
        };
        msg =
          ivMin > 0
            ? `Scheduled merge-queue sweeper every ${ivMin}m (with bounded auto-resolve)`
            : "Disabled background merge-queue sweeper";
      } else {
        nextState = {
          ...uiState,
          autonomy: { ...auto, researchIntervalMin: ivMin },
          drafts: { ...uiState.drafts, researchScheduleMin: String(ivMin) },
        };
        msg =
          ivMin > 0
            ? `Scheduled autonomous research every ${ivMin}m (charter budget-guarded)`
            : "Disabled autonomous research schedule";
      }
    }
  }
  if (stateFilePath.length > 0) {
    savePersistedOpsAutonomy(stateFilePath, nextState.autonomy);
  }
  return { message: msg, uiState: nextState };
};

/** Reloads open research roadmap items only when research/model.json mtime has changed (or once on first boot when research/steps exists). */
export const syncOpsRoadmapIfChanged = async (
  repoRoot: string,
  prevMtime: number,
  initStarted: boolean,
  roadmapLoading: boolean
): Promise<{
  readonly changed: boolean;
  readonly initStarted: boolean;
  readonly items?: readonly RoadmapCandidateItem[] | undefined;
  readonly mtime: number;
}> => {
  try {
    const rmPath = join(repoRoot, "research/model.json");
    const hasModel = existsSync(rmPath);
    let nextInit: boolean = initStarted;
    if (!hasModel) {
      if (
        !existsSync(join(repoRoot, "research/steps")) ||
        initStarted ||
        roadmapLoading
      ) {
        return { changed: false, initStarted, mtime: prevMtime };
      }
      nextInit = true;
    } else if (statSync(rmPath).mtimeMs === prevMtime) {
      return { changed: false, initStarted, mtime: prevMtime };
    }
    const rm = await loadResearchRoadmapAsync(repoRoot);
    const nextMtime = existsSync(rmPath) ? statSync(rmPath).mtimeMs : 0;
    return {
      changed: true,
      initStarted: nextInit,
      items: rm.items,
      mtime: nextMtime,
    };
  } catch (rmSyncErr) {
    return { changed: false, initStarted, mtime: prevMtime };
  }
};

/** Detects stale built workspace dist/ packages via SHA-256 content hashes and runs filtered rebuilds before launching, crash-retrying, or post-merge upgrading a supervised daemon so code upgrades never crash-loop on stale dist exports. */
export const ensureFreshBuiltPackagesForHotReload = (
  repoRoot: string,
  label = "ops"
): HotReloadDistRefreshResult => {
  if (!existsSync(join(repoRoot, "packages"))) {
    return { ok: true, packages: [], rebuiltCount: 0 };
  }
  const stale = findStaleBuiltPackages(repoRoot);
  if (stale.length === 0) {
    return { ok: true, packages: [], rebuiltCount: 0 };
  }
  const names = stale.map((p) => p.name);
  process.stderr.write(
    `[hot-reload] ${label} detected ${stale.length} stale dist package(s) (${names.join(", ")}) — rebuilding before launch...\n`
  );
  const res = refreshStaleBuiltPackages(repoRoot, stale);
  if (!res.ok) {
    process.stderr.write(
      `[hot-reload] ${label} stale dist rebuild failed for: ${names.join(", ")}\n`
    );
  }
  return {
    ok: res.ok,
    packages: names,
    rebuiltCount: res.ok ? names.length : 0,
  };
};

/** Thin parent supervisor loop that refreshes stale dist/ packages before launch, on hot-reload respawn, and on crash retries, spawning a Lion daemon child and automatically respawning it on HOT_RELOAD_EXIT_CODE (75) with crash-loop protection. */
export const runSupervisedHotReloadLoop = async (
  options: SupervisedHotReloadOptions
): Promise<number> => {
  const maxCrashes = options.maxCrashes ?? 3;
  const retryDelayMs = options.retryDelayMs ?? 2000;
  const distRepoRoot = options.repoRoot ?? options.cwd;
  let crashCount = 0;
  let stopping = false;
  let skipNextPrelaunchDistCheck = false;
  let activeChild: ReturnType<typeof spawn> | null = null;
  const forwardStop = () => {
    stopping = true;
    if (activeChild !== null) {
      activeChild.kill("SIGTERM");
    }
  };
  process.on("SIGINT", forwardStop);
  process.on("SIGTERM", forwardStop);
  while (!stopping) {
    if (skipNextPrelaunchDistCheck) {
      skipNextPrelaunchDistCheck = false;
    } else if (
      options.skipDistFreshness !== true &&
      distRepoRoot !== undefined &&
      distRepoRoot.length > 0
    ) {
      ensureFreshBuiltPackagesForHotReload(distRepoRoot, options.label);
    }
    const startedAt = Date.now();
    const childEnv = {
      ...process.env,
      LION_HOT_RELOAD_SUPERVISED: "1",
    } as NodeJS.ProcessEnv;
    childEnv[options.childEnvKey] = "1";
    const exitCode = await new Promise<number>(
      (resolve: (v: number) => void) => {
        const child = spawn(
          "bun",
          ["run", options.entryScript, ...options.argv],
          { cwd: options.cwd ?? process.cwd(), env: childEnv, stdio: "inherit" }
        );
        activeChild = child;
        child.once("exit", (code: number | null) => {
          activeChild = null;
          return resolve(code ?? 1);
        });
        return child.once("error", () => {
          activeChild = null;
          return resolve(1);
        });
      }
    );
    if (stopping || exitCode === 0) {
      process.off("SIGINT", forwardStop);
      process.off("SIGTERM", forwardStop);
      return exitCode;
    }
    if (exitCode === HOT_RELOAD_EXIT_CODE) {
      crashCount = 0;
      process.stderr.write(
        `[hot-reload] ${options.label} drained cleanly (exit 75) — respawning on upgraded code...\n`
      );
      continue;
    }
    const elapsedMs = Date.now() - startedAt;
    if (elapsedMs < 5000) {
      crashCount += 1;
    } else {
      crashCount = 1;
    }
    if (crashCount >= maxCrashes) {
      process.stderr.write(
        `[hot-reload] ${options.label} hit crash budget (${crashCount}/${maxCrashes}) — halting supervisor.\n`
      );
      process.off("SIGINT", forwardStop);
      process.off("SIGTERM", forwardStop);
      return exitCode;
    }
    process.stderr.write(
      `[hot-reload] ${options.label} exited with code ${exitCode} (crash ${crashCount}/${maxCrashes}) — checking stale dist/ and retrying in ${retryDelayMs}ms...\n`
    );
    if (
      options.skipDistFreshness !== true &&
      distRepoRoot !== undefined &&
      distRepoRoot.length > 0
    ) {
      ensureFreshBuiltPackagesForHotReload(
        distRepoRoot,
        `${options.label}-crash-retry`
      );
      skipNextPrelaunchDistCheck = true;
    }
    await new Promise<void>((r: () => void) => setTimeout(r, retryDelayMs));
  }
  process.off("SIGINT", forwardStop);
  process.off("SIGTERM", forwardStop);
  return 0;
};

/** Inspects whether repoRoot is a clean checkout of targetBranch behind refs/heads/<targetBranch> (either standard fast-forward or detached-worktree update-ref drift since bootHeadSha). */
export const inspectCheckoutUpgradeState = (
  repoRoot: string,
  targetBranch = "main",
  bootHeadSha = ""
): CheckoutUpgradeState => {
  const brRes = gitExec(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const branch = brRes.ok ? brRes.stdout : "";
  const isMainCheckout = branch === targetBranch;
  const headRes = gitExec(repoRoot, ["rev-parse", "HEAD"]);
  const headSha = headRes.ok ? headRes.stdout : "";
  const targetRes = gitExec(repoRoot, [
    "rev-parse",
    `refs/heads/${targetBranch}`,
  ]);
  const targetSha = targetRes.ok ? targetRes.stdout : "";
  const stRes = gitExec(repoRoot, ["status", "--porcelain"]);
  const porcelainClean = stRes.ok && stRes.stdout.length === 0;
  if (
    isMainCheckout &&
    porcelainClean &&
    headSha.length > 0 &&
    targetSha.length > 0 &&
    headSha !== targetSha &&
    gitExec(repoRoot, ["merge-base", "--is-ancestor", headSha, targetSha]).ok
  ) {
    return {
      branch,
      canFastForward: true,
      headSha,
      isCleanTree: true,
      isMainCheckout: true,
      mode: "ff-merge",
      targetSha,
    };
  }
  const refMovedUnderMain =
    isMainCheckout &&
    bootHeadSha.length > 0 &&
    targetSha.length > 0 &&
    bootHeadSha !== targetSha &&
    gitExec(repoRoot, ["merge-base", "--is-ancestor", bootHeadSha, targetSha])
      .ok;
  const untrackedRes = refMovedUnderMain
    ? gitExec(repoRoot, ["ls-files", "--others", "--exclude-standard"])
    : { ok: false, stderr: "", stdout: "" };
  const noUntracked = untrackedRes.ok && untrackedRes.stdout.length === 0;
  const matchesBootTree =
    refMovedUnderMain &&
    noUntracked &&
    gitExec(repoRoot, ["diff", "--quiet", bootHeadSha]).ok;
  if (matchesBootTree) {
    return {
      branch,
      canFastForward: true,
      headSha: bootHeadSha,
      isCleanTree: true,
      isMainCheckout: true,
      mode: "sync-updated-ref",
      targetSha,
    };
  }
  return {
    branch,
    canFastForward: false,
    headSha,
    isCleanTree: porcelainClean,
    isMainCheckout,
    mode: "none",
    targetSha,
  };
};

/** Safely fast-forwards a clean targetBranch checkout when refs/heads/<targetBranch> advances and activeChildren <= 0, governed by verified shouldAutoFastForwardCheckout, and rebuilds stale workspace dist/ packages on post-merge landing. */
export const tryAutoFastForwardCheckout = (
  repoRoot: string,
  targetBranch = "main",
  activeChildren = 0,
  enabled = true,
  bootHeadSha = "",
  skipDistFreshness = false
): CheckoutUpgradeResult => {
  const st = inspectCheckoutUpgradeState(repoRoot, targetBranch, bootHeadSha);
  if (
    !shouldAutoFastForwardCheckout(
      enabled,
      st.isMainCheckout,
      st.isCleanTree,
      st.canFastForward,
      activeChildren
    )
  ) {
    return {
      fromSha: st.headSha,
      reason: "guard-not-satisfied",
      toSha: st.targetSha,
      upgraded: false,
    };
  }
  const res =
    st.mode === "sync-updated-ref"
      ? gitExec(repoRoot, ["reset", "--hard", `refs/heads/${targetBranch}`])
      : gitExec(repoRoot, ["merge", "--ff-only", `refs/heads/${targetBranch}`]);
  const reason = res.ok
    ? st.mode
    : res.stderr.length > 0
      ? res.stderr
      : "git-ff-failed";
  const distRefresh =
    res.ok && !skipDistFreshness
      ? ensureFreshBuiltPackagesForHotReload(repoRoot, "post-merge")
      : undefined;
  if (distRefresh === undefined) {
    return {
      fromSha: st.headSha,
      reason,
      toSha: st.targetSha,
      upgraded: res.ok,
    };
  }
  return {
    distRefresh,
    fromSha: st.headSha,
    reason,
    toSha: st.targetSha,
    upgraded: res.ok,
  };
};

/** Checks whether a clean main checkout can safely auto-fast-forward (with stale dist/ auto-rebuild) and whether Mission Control should exit with HOT_RELOAD_EXIT_CODE for zero-downtime supervised restart. */
export const evaluateOpsHotReloadTick = (
  repoRoot: string,
  bootFingerprint: string,
  bootHeadSha: string,
  runningProcs: number,
  enabled: boolean,
  exitOnHotReload: boolean
): {
  readonly codeChanged: boolean;
  readonly distRefresh?: HotReloadDistRefreshResult | undefined;
  readonly ffUpgraded: boolean;
  readonly shouldReload: boolean;
} => {
  const ffRes =
    enabled && exitOnHotReload && runningProcs === 0
      ? tryAutoFastForwardCheckout(
          repoRoot,
          "main",
          runningProcs,
          true,
          bootHeadSha
        )
      : {
          distRefresh: undefined,
          fromSha: "",
          reason: "skipped",
          toSha: "",
          upgraded: false,
        };
  const checkoutPending =
    enabled &&
    exitOnHotReload &&
    runningProcs > 0 &&
    inspectCheckoutUpgradeState(repoRoot, "main", bootHeadSha).canFastForward;
  const codeChanged =
    ffRes.upgraded ||
    checkoutPending ||
    computeCodeFingerprint(repoRoot, OPS_WATCHED_PATHS) !== bootFingerprint;
  const shouldReload =
    enabled &&
    exitOnHotReload &&
    codeChanged &&
    shouldTriggerHotReload(true, codeChanged, runningProcs, 0, 3);
  return {
    codeChanged,
    distRefresh: ffRes.distRefresh,
    ffUpgraded: ffRes.upgraded,
    shouldReload,
  };
};
