// Generated from specs/metrics/hot-reload.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Zero-downtime self-updating hot-reload supervisor, file-mtime code fingerprinting, and state/token persistence for Lion Mission Control (bun run ops) and continuous worker swarms (bun run worker --watch).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { cleanGitEnv } from "./git-env.ts";
import { clampAutoWorkerCount, HOT_RELOAD_EXIT_CODE } from "./ops-kernel.ts";
import type { OpsAutonomyState, OpsUiState } from "./ops-ui.ts";
import { loadResearchRoadmapAsync, type RoadmapCandidateItem } from "./research-promote.ts";

export interface SupervisedHotReloadOptions {
  readonly argv: readonly string[];
  readonly childEnvKey: string;
  readonly cwd?: string | undefined;
  readonly entryScript: string;
  readonly label: string;
  readonly maxCrashes?: number | undefined;
}

export const OPS_WATCHED_PATHS: readonly string[] = ["packages/metrics/src/hot-reload.ts", "packages/metrics/src/merge-queue-cli.ts", "packages/metrics/src/merge-queue-recovery.ts", "packages/metrics/src/ops-kernel.ts", "packages/metrics/src/ops-server.ts", "packages/metrics/src/ops-snapshot.ts", "packages/metrics/src/ops-ui.ts", "packages/metrics/src/queue-cli.ts"];

export const WORKER_WATCHED_PATHS: readonly string[] = ["packages/metrics/src/agent-runner.ts", "packages/metrics/src/hot-reload.ts", "packages/metrics/src/merge-queue-cli.ts", "packages/metrics/src/merge-queue-recovery.ts", "packages/metrics/src/queue-cli.ts", "packages/metrics/src/worker-cli.ts", "packages/metrics/src/worker-followups.ts", "packages/metrics/src/worker-procedure-kernel.ts"];

/** Executes a git command synchronously in cwd using sanitized cleanGitEnv and returns trimmed stdout/stderr. */
export const gitExec = (cwd: string, args: readonly string[]): { readonly ok: boolean; readonly stderr: string; readonly stdout: string } => {
  const res = spawnSync("git", [...(args)], { cwd, "encoding": "utf8", "env": cleanGitEnv() });
  return { "ok": (res.status === 0), "stderr": ((res.stderr ?? "")).trim(), "stdout": ((res.stdout ?? "")).trim() };
};

/** Checks whether a positive local OS process ID is currently alive using signal 0 (treating EPERM as alive and ESRCH as exited). */
export const isLocalPidAlive = (pid: number): boolean => {
  if (!(Number.isInteger(pid)) || (pid <= 0)) {
    return false;
  }
  try {
    {
      process.kill(pid, 0);
      return true;
    }
  } catch (killErr) {
    return (killErr !== null) && ((typeof killErr) === "object") && (((killErr as { readonly code?: string })).code === "EPERM");
  }
};

/** Computes a fast stat-only mtime+size fingerprint across watched host TypeScript modules (<0.3ms) to detect self-improvement updates landed on disk. */
export const computeCodeFingerprint = (repoRoot: string, relPaths: readonly string[]): string => {
  const parts = [] as string[];
  for (const rel of relPaths) {
    try {
      {
        const full = join(repoRoot, rel);
        if (existsSync(full)) {
          {
            const st = statSync(full);
            parts.push(`${rel}:${st.mtimeMs}:${st.size}`);
          }
        } else {
          parts.push(`${rel}:missing`);
        }
      }
    } catch (statErr) {
      parts.push(`${rel}:err`);
    }
  }
  return parts.join("|");
};

/** Reuses an existing mode-0600 bearer token file across seamless hot-reloads so open Mission Control browser tabs stay authenticated without 401 errors. */
export const loadOrPreserveOpsToken = (tokenPath: string, fallbackToken: string): string => {
  try {
    if (existsSync(tokenPath)) {
      {
        const existing = (readFileSync(tokenPath, "utf8")).trim();
        if (existing.length >= 24) {
          return existing;
        }
      }
    }
  } catch (tokErr) {
    undefined;
  }
  return fallbackToken;
};

/** Loads persisted Mission Control autonomy toggles and schedule timestamps from disk so self-upgrades preserve operator settings seamlessly. */
export const loadPersistedOpsAutonomy = (statePath: string, defaults: OpsAutonomyState): OpsAutonomyState => {
  try {
    if (existsSync(statePath)) {
      {
        const raw = JSON.parse(readFileSync(statePath, "utf8")) as Record<string, unknown>;
        return { "autoDrainWorkers": ((typeof raw["autoDrainWorkers"]) === "boolean" ? (raw["autoDrainWorkers"] as boolean) : defaults.autoDrainWorkers), "autoLandBranches": ((typeof raw["autoLandBranches"]) === "boolean" ? (raw["autoLandBranches"] as boolean) : defaults.autoLandBranches), "autoPushMain": ((typeof raw["autoPushMain"]) === "boolean" ? (raw["autoPushMain"] as boolean) : defaults.autoPushMain), "autoUpgradeOnCodeChange": ((typeof raw["autoUpgradeOnCodeChange"]) === "boolean" ? (raw["autoUpgradeOnCodeChange"] as boolean) : defaults.autoUpgradeOnCodeChange), "lastAutoDrainAtMs": ((typeof raw["lastAutoDrainAtMs"]) === "number" ? (raw["lastAutoDrainAtMs"] as number) : defaults.lastAutoDrainAtMs), "lastAutoLandAtMs": ((typeof raw["lastAutoLandAtMs"]) === "number" ? (raw["lastAutoLandAtMs"] as number) : defaults.lastAutoLandAtMs), "lastMergeSweepAtMs": ((typeof raw["lastMergeSweepAtMs"]) === "number" ? (raw["lastMergeSweepAtMs"] as number) : defaults.lastMergeSweepAtMs), "lastTriggeredAtMs": ((typeof raw["lastTriggeredAtMs"]) === "number" ? (raw["lastTriggeredAtMs"] as number) : defaults.lastTriggeredAtMs), "mergeSweepIntervalMin": ((typeof raw["mergeSweepIntervalMin"]) === "number" ? (raw["mergeSweepIntervalMin"] as number) : defaults.mergeSweepIntervalMin), "researchIntervalMin": ((typeof raw["researchIntervalMin"]) === "number" ? (raw["researchIntervalMin"] as number) : defaults.researchIntervalMin), "workerRunFilter": ((typeof raw["workerRunFilter"]) === "string" ? (raw["workerRunFilter"] as string) : defaults.workerRunFilter) };
      }
    }
  } catch (loadErr) {
    undefined;
  }
  return defaults;
};

/** Atomically writes Mission Control autonomy settings to disk so hot-reloads preserve toggles and schedule timestamps. */
export const savePersistedOpsAutonomy = (statePath: string, autonomy: OpsAutonomyState): void => {
  try {
    {
      mkdirSync(dirname(statePath), { "recursive": true });
      const tmp = `${statePath}.tmp-${process.pid}`;
      writeFileSync(tmp, `${JSON.stringify(autonomy, null, 2)}\n`, "utf8");
      renameSync(tmp, statePath);
    }
  } catch (saveErr) {
    undefined;
  }
};

/** Applies startup autonomy overrides and restores persisted Mission Control toggles across hot-reloads while anchoring fresh research schedules to boot time. */
export const restoreOpsBootAutonomy = (repoRoot: string, actualPort: number, preserveToken: boolean, statePath: string | undefined, baseState: OpsUiState, overrides: { readonly autoDrainWorkers?: boolean | undefined; readonly autoLandBranches?: boolean | undefined; readonly autoPushMain?: boolean | undefined; readonly autoUpgradeOnCodeChange?: boolean | undefined; readonly autoWorkers?: number | undefined; readonly researchIntervalMin?: number | undefined; readonly workerRunFilter?: string | undefined }): { readonly stateFilePath: string; readonly uiState: OpsUiState } => {
  let auto: OpsAutonomyState = baseState.autonomy;
  if (overrides.autoDrainWorkers === false) {
    auto = { ...(auto), "autoDrainWorkers": false };
  }
  if (overrides.autoLandBranches === false) {
    auto = { ...(auto), "autoLandBranches": false };
  }
  if (overrides.autoPushMain === false) {
    auto = { ...(auto), "autoPushMain": false };
  }
  if (overrides.autoUpgradeOnCodeChange === false) {
    auto = { ...(auto), "autoUpgradeOnCodeChange": false };
  }
  if (overrides.researchIntervalMin !== undefined) {
    auto = { ...(auto), "researchIntervalMin": overrides.researchIntervalMin };
  }
  if (overrides.workerRunFilter !== undefined) {
    auto = { ...(auto), "workerRunFilter": overrides.workerRunFilter };
  }
  let sfPath: string = "";
  if (preserveToken || (statePath !== undefined)) {
    {
      sfPath = statePath ?? join(repoRoot, ".cache/ops-server", `state-${actualPort}.json`);
      auto = loadPersistedOpsAutonomy(sfPath, auto);
    }
  }
  if ((auto.researchIntervalMin > 0) && (auto.lastTriggeredAtMs === 0)) {
    auto = { ...(auto), "lastTriggeredAtMs": Date.now() };
  }
  const initAutoWorkers = clampAutoWorkerCount((overrides.autoWorkers ?? 0));
  const initConc = initAutoWorkers > 0 ? String(initAutoWorkers) : baseState.drafts.workerConcurrency;
  const nextState = { ...(baseState), "autonomy": auto, "drafts": { ...(baseState.drafts), "researchScheduleMin": String(auto.researchIntervalMin), "workerConcurrency": initConc } };
  return { "stateFilePath": sfPath, "uiState": nextState };
};

/** Applies a Mission Control autonomy toggle or interval update action, persists state to disk when configured, and returns the updated OpsUiState plus user notice. */
export const applyOpsAutonomyAction = (uiState: OpsUiState, stateFilePath: string, type: string, value: unknown, action: Record<string, unknown>): { readonly message: string; readonly uiState: OpsUiState } => {
  const auto = uiState.autonomy;
  let nextState: OpsUiState = uiState;
  let msg: string = "Updated autonomy settings";
  if (type === "set-auto-drain") {
    {
      const nextVal = (typeof value) === "boolean" ? (value as boolean) : ((typeof action["enabled"]) === "boolean" ? (action["enabled"] as boolean) : !(auto.autoDrainWorkers));
      nextState = { ...(uiState), "autonomy": { ...(auto), "autoDrainWorkers": nextVal } };
      msg = nextVal ? "Enabled automatic queue-draining workers" : "Paused automatic queue-draining workers";
    }
  } else if (type === "set-auto-land") {
    {
      const nextVal = (typeof value) === "boolean" ? (value as boolean) : ((typeof action["enabled"]) === "boolean" ? (action["enabled"] as boolean) : !(auto.autoLandBranches));
      nextState = { ...(uiState), "autonomy": { ...(auto), "autoLandBranches": nextVal } };
      msg = nextVal ? "Enabled automatic branch landing on main" : "Paused automatic branch landing";
    }
  } else if (type === "set-auto-push") {
    {
      const nextVal = (typeof value) === "boolean" ? (value as boolean) : !(auto.autoPushMain);
      nextState = { ...(uiState), "autonomy": { ...(auto), "autoPushMain": nextVal } };
      msg = nextVal ? "Enabled automatic git push origin main after merge-queue landings" : "Disabled automatic git push";
    }
  } else if (type === "set-auto-upgrade") {
    {
      const nextVal = (typeof value) === "boolean" ? (value as boolean) : !(auto.autoUpgradeOnCodeChange);
      nextState = { ...(uiState), "autonomy": { ...(auto), "autoUpgradeOnCodeChange": nextVal } };
      msg = nextVal ? "Enabled automatic zero-downtime hot-reload when code updates land" : "Paused automatic hot-reload on code upgrades";
    }
  } else {
    {
      const isAutoWorkers = (action["target"] === "autoWorkers") || (action["autoWorkers"] !== undefined);
      if (isAutoWorkers) {
        {
          const rawAw = Number(((action["autoWorkers"] ?? value) ?? 0));
          const aw = clampAutoWorkerCount((Number.isFinite(rawAw) ? Math.floor(rawAw) : 0));
          const nextRf = (typeof action["workerRunFilter"]) === "string" ? (action["workerRunFilter"] as string) : auto.workerRunFilter;
          nextState = { ...(uiState), "autonomy": { ...(auto), "autoDrainWorkers": aw > 0, "workerRunFilter": nextRf }, "drafts": { ...(uiState.drafts), "workerConcurrency": aw > 0 ? String(aw) : uiState.drafts.workerConcurrency } };
          msg = aw > 0 ? `Enabled auto-drain worker waves (concurrency=${aw})` : "Paused auto-drain worker waves";
        }
      } else {
        {
          const isMerge = (action["target"] === "mergeSweepIntervalMin") || (action["mergeSweepIntervalMin"] !== undefined);
          const rawMin = Number((((action["mergeSweepIntervalMin"] ?? action["intervalMin"]) ?? value) ?? 0));
          const ivMin = Number.isFinite(rawMin) && (rawMin > 0) ? Math.floor(rawMin) : 0;
          if (isMerge) {
            {
              nextState = { ...(uiState), "autonomy": { ...(auto), "mergeSweepIntervalMin": ivMin }, "drafts": { ...(uiState.drafts), "mergeSweepScheduleMin": String(ivMin) } };
              msg = ivMin > 0 ? `Scheduled merge-queue sweeper every ${ivMin}m (with bounded auto-resolve)` : "Disabled background merge-queue sweeper";
            }
          } else {
            {
              nextState = { ...(uiState), "autonomy": { ...(auto), "researchIntervalMin": ivMin }, "drafts": { ...(uiState.drafts), "researchScheduleMin": String(ivMin) } };
              msg = ivMin > 0 ? `Scheduled autonomous research every ${ivMin}m (charter budget-guarded)` : "Disabled autonomous research schedule";
            }
          }
        }
      }
    }
  }
  if (stateFilePath.length > 0) {
    savePersistedOpsAutonomy(stateFilePath, nextState.autonomy);
  }
  return { "message": msg, "uiState": nextState };
};

/** Reloads open research roadmap items only when research/model.json mtime has changed (or once on first boot when research/steps exists). */
export const syncOpsRoadmapIfChanged = async (repoRoot: string, prevMtime: number, initStarted: boolean, roadmapLoading: boolean): Promise<{ readonly changed: boolean; readonly initStarted: boolean; readonly items?: readonly RoadmapCandidateItem[] | undefined; readonly mtime: number }> => {
  try {
    {
      const rmPath = join(repoRoot, "research/model.json");
      const hasModel = existsSync(rmPath);
      let nextInit: boolean = initStarted;
      if (!(hasModel)) {
        {
          if (!(existsSync(join(repoRoot, "research/steps"))) || initStarted || roadmapLoading) {
            return { "changed": false, initStarted, "mtime": prevMtime };
          }
          nextInit = true;
        }
      } else if ((statSync(rmPath)).mtimeMs === prevMtime) {
        return { "changed": false, initStarted, "mtime": prevMtime };
      }
      const rm = await loadResearchRoadmapAsync(repoRoot);
      const nextMtime = existsSync(rmPath) ? (statSync(rmPath)).mtimeMs : 0;
      return { "changed": true, "initStarted": nextInit, "items": rm.items, "mtime": nextMtime };
    }
  } catch (rmSyncErr) {
    return { "changed": false, initStarted, "mtime": prevMtime };
  }
};

/** Thin parent supervisor loop that spawns a Lion daemon child and automatically respawns it on HOT_RELOAD_EXIT_CODE (75) with crash-loop protection. */
export const runSupervisedHotReloadLoop = async (options: SupervisedHotReloadOptions): Promise<number> => {
  const maxCrashes = options.maxCrashes ?? 3;
  let crashCount: number = 0;
  let stopping: boolean = false;
  let activeChild: ReturnType<typeof spawn> | null = null;
  const forwardStop = () => {
  stopping = true;
  if (activeChild !== null) {
    activeChild.kill("SIGTERM");
  }
};
  process.on("SIGINT", forwardStop);
  process.on("SIGTERM", forwardStop);
  while (!(stopping)) {
    const startedAt = Date.now();
    const childEnv = { ...(process.env), "LION_HOT_RELOAD_SUPERVISED": "1" } as NodeJS.ProcessEnv;
    childEnv[options.childEnvKey] = "1";
    const exitCode = await new Promise<number>(((resolve: (v: number) => void) => {
  const child = spawn("bun", ["run", options.entryScript, ...(options.argv)], { "cwd": (options.cwd ?? process.cwd()), "env": childEnv, "stdio": "inherit" });
  activeChild = child;
  child.once("exit", ((code: number | null) => {
  activeChild = null;
  return resolve((code ?? 1));
}));
  return child.once("error", (() => {
  activeChild = null;
  return resolve(1);
}));
}));
    if (stopping || (exitCode === 0)) {
      {
        process.off("SIGINT", forwardStop);
        process.off("SIGTERM", forwardStop);
        return exitCode;
      }
    }
    if (exitCode === HOT_RELOAD_EXIT_CODE) {
      {
        crashCount = 0;
        process.stderr.write(`[hot-reload] ${options.label} drained cleanly (exit 75) — respawning on upgraded code...\n`);
        continue;
      }
    }
    const elapsedMs = Date.now() - startedAt;
    if (elapsedMs < 5000) {
      crashCount += 1;
    } else {
      crashCount = 1;
    }
    if (crashCount >= maxCrashes) {
      {
        process.stderr.write(`[hot-reload] ${options.label} hit crash budget (${crashCount}/${maxCrashes}) — halting supervisor.\n`);
        process.off("SIGINT", forwardStop);
        process.off("SIGTERM", forwardStop);
        return exitCode;
      }
    }
    process.stderr.write(`[hot-reload] ${options.label} exited with code ${exitCode} (crash ${crashCount}/${maxCrashes}) — retrying in 2s...\n`);
    await new Promise<void>(((r: () => void) => setTimeout(r, 2000)));
  }
  process.off("SIGINT", forwardStop);
  process.off("SIGTERM", forwardStop);
  return 0;
};
