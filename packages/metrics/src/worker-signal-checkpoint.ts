// Generated from specs/metrics/worker-signal-checkpoint.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified SIGTERM/SIGINT signal trapping, child agy process-group termination forwarding, and synchronous worktree WIP checkpointing for autonomous worker pools.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] resolveSignalExitCode maps SIGINT to 130 and SIGTERM to 143 (proved: true, proof/valid?: true)
 * - [prove] shouldTrapWorkerSignal traps SIGTERM and SIGINT only when unhandled (proved: true, proof/valid?: true)
 * - [prove] classifySignalKillTarget never targets selfPid, -selfPgid, -1, or 1 for valid process IDs (proved: true, proof/valid?: true)
 * - [prove] classifySignalKillTarget forwards negative pgid for isolated child process groups (proved: true, proof/valid?: true)
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { cleanGitEnv } from "./git-env.ts";
import { gitExec as gitInDir } from "./merge-queue-cli.ts";
import { appendWorkerLogLine } from "./worker-cli-helpers.ts";

export interface ActiveWorkerWorktreeEntry {
  readonly agentId: string;
  readonly branch: string;
  checkpointed: boolean;
  readonly epoch: number;
  readonly taskId: string;
  readonly workerLogPath: string;
  readonly wtDir: string;
}

export interface WorkerSignalShutdownInfo {
  readonly checkpointedTasks: readonly string[];
  readonly exitCode: number;
  readonly signal: "SIGINT" | "SIGTERM";
  readonly signaledTargets: readonly number[];
}

/** Maps a trapped POSIX termination signal to its conventional exit code (SIGINT -> 130, SIGTERM -> 143). */
export const resolveSignalExitCode = (sig: string): number =>
  sig === "SIGINT" ? 130 : 143;

/** Single-shot idempotent signal-trap guard accepting only SIGTERM or SIGINT when no shutdown has started yet. */
export const shouldTrapWorkerSignal = (sig: string, alreadyHandled: boolean): boolean =>
  !(alreadyHandled) && ((sig === "SIGTERM") || (sig === "SIGINT"));

/** Pure POSIX kill-target selector for child process forwarding: returns -childPgid for isolated child process groups, +childPid when sharing selfPgid, and 0 for invalid or self PIDs so a worker never signals itself or its parent process group. */
export const classifySignalKillTarget = (selfPid: number, selfPgid: number, childPid: number, childPgid: number): number => {
  if ((childPid <= 1) || (childPid === selfPid)) {
    return 0;
  }
  if ((childPgid > 1) && (childPgid !== selfPgid) && (childPgid !== selfPid)) {
    return 0 - childPgid;
  }
  return childPid;
};

/** Computes deduplicated POSIX process.kill targets (-pgid for isolated child process groups, +pid for same-pgid children) excluding selfPid and selfPgid. */
export const selectSignalForwardTargets = (selfPid: number, selfPgid: number, descendants: readonly { readonly pgid: number; readonly pid: number }[]): readonly number[] => {
  const seen = new Set<number>();
  const targets = [] as number[];
  for (const d of descendants) {
    {
      const tgt = classifySignalKillTarget(selfPid, selfPgid, d.pid, d.pgid);
      if ((tgt !== 0) && !(seen.has(tgt))) {
        {
          seen.add(tgt);
          targets.push(tgt);
        }
      }
    }
  }
  return targets;
};

/** Parses `ps -eo pid=,ppid=,pgid=,args=` stdout into structured process rows. */
export const parsePsProcessTable = (rawStdout: string): readonly { readonly command: string; readonly pgid: number; readonly pid: number; readonly ppid: number }[] => {
  const rows = [] as { readonly command: string; readonly pgid: number; readonly pid: number; readonly ppid: number }[];
  for (const rawLine of rawStdout.split("\n")) {
    {
      const line = rawLine.trim();
      if (line.length === 0) {
        continue;
      }
      const parts = line.split(/\s+/);
      if (parts.length < 3) {
        continue;
      }
      const pid = Number.parseInt((parts[0] ?? ""), 10);
      const ppid = Number.parseInt((parts[1] ?? ""), 10);
      const pgid = Number.parseInt((parts[2] ?? ""), 10);
      if (Number.isFinite(pid) && Number.isFinite(ppid) && Number.isFinite(pgid) && (pid > 0)) {
        rows.push({ "command": (parts.slice(3)).join(" "), pgid, pid, ppid });
      }
    }
  }
  return rows;
};

/** Performs cycle-safe breadth-first traversal over a parsed ps process table to collect all direct and transitive descendants of rootPid. */
export const collectDescendantProcesses = (rootPid: number, table: readonly { readonly command: string; readonly pgid: number; readonly pid: number; readonly ppid: number }[]): readonly { readonly command: string; readonly pgid: number; readonly pid: number; readonly ppid: number }[] => {
  const visited = new Set<number>([rootPid]);
  const queue: number[] = [rootPid];
  const out = [] as { readonly command: string; readonly pgid: number; readonly pid: number; readonly ppid: number }[];
  let idx: number = 0;
  while (idx < queue.length) {
    const cur = queue[idx] ?? -1;
    idx += 1;
    for (const row of table) {
      if ((row.ppid === cur) && !(visited.has(row.pid))) {
        {
          visited.add(row.pid);
          queue.push(row.pid);
          out.push(row);
        }
      }
    }
  }
  return out;
};

/** Discovers all descendant child processes (including agy process groups) of rootPid and forwards SIGTERM/SIGINT safely to isolated child process groups (-pgid) or same-pgid child PIDs. */
export const forwardTerminationToChildGroups = (rootPid: number = process.pid, signal: "SIGINT" | "SIGTERM" = "SIGTERM", killFn: ((target: number, sig: "SIGINT" | "SIGTERM") => void) | undefined = undefined, psOutputOverride: string | undefined = undefined): readonly number[] => {
  const psStdout = psOutputOverride !== undefined ? psOutputOverride : ((spawnSync("ps", ["-eo", "pid=,ppid=,pgid=,args="], { "encoding": "utf8", "env": cleanGitEnv() })).stdout ?? "");
  const table = parsePsProcessTable(psStdout);
  const selfRow = table.find(((r) => r.pid === rootPid));
  const selfPgid = selfRow !== undefined ? selfRow.pgid : rootPid;
  const descendants = collectDescendantProcesses(rootPid, table);
  const targets = selectSignalForwardTargets(rootPid, selfPgid, descendants);
  for (const tgt of targets) {
    try {
      if (killFn !== undefined) {
        killFn(tgt, signal);
      } else {
        process.kill(tgt, signal);
      }
    } catch (killErr) {
      undefined;
    }
  }
  return targets;
};

/** Synchronously stages and commits any dirty files in an active worker worktree as a resumable WIP checkpoint before termination. */
export const commitWorkerWipCheckpoint = (wtDir: string, branch: string, agentId: string, taskId: string, epoch: number, reason: string = "partial", workerLogPath: string | undefined = undefined): boolean => {
  if (!(existsSync(wtDir))) {
    return false;
  }
  const stRes = spawnSync("git", ["status", "--porcelain", "-uall"], { "cwd": wtDir, "encoding": "utf8", "env": cleanGitEnv() });
  if ((stRes.status !== 0) || ((((stRes.stdout ?? "")).trim()).length === 0)) {
    return false;
  }
  gitInDir(wtDir, ["add", "-A"]);
  const msg = `wip(worker): ${taskId} (epoch ${epoch}, ${reason})`;
  const cRes = gitInDir(wtDir, ["commit", "--no-verify", "-m", msg]);
  if (cRes.ok) {
    {
      const line = `[${agentId}] saved partial WIP checkpoint on branch ${branch} (${reason})`;
      process.stderr.write(`${line}\n`);
      if (workerLogPath !== undefined) {
        appendWorkerLogLine(workerLogPath, line);
      }
      return true;
    }
  }
  return false;
};

/** Handles a trapped SIGTERM/SIGINT inside runWorkerPool by forwarding termination to child agy process groups, committing WIP checkpoints for every uncheckpointed active worktree, and invoking exit or shutdown hook. */
export const handleTrappedWorkerSignal = (sig: "SIGINT" | "SIGTERM", activeWorktrees: Map<string, ActiveWorkerWorktreeEntry>, exitOnSignal: boolean | undefined, onSignalShutdown: ((info: WorkerSignalShutdownInfo) => void) | undefined): WorkerSignalShutdownInfo => {
  const signaledTargets = forwardTerminationToChildGroups(process.pid, sig, undefined, undefined);
  const checkpointedTasks = [] as string[];
  for (const entry of activeWorktrees.values()) {
    if (!(entry.checkpointed)) {
      {
        entry.checkpointed = true;
        if (commitWorkerWipCheckpoint(entry.wtDir, entry.branch, entry.agentId, entry.taskId, entry.epoch, `${sig} checkpoint`, entry.workerLogPath)) {
          checkpointedTasks.push(entry.taskId);
        }
      }
    }
  }
  process.stderr.write(`[worker] trapped ${sig}: signaled ${signaledTargets.length} child target(s), checkpointed ${checkpointedTasks.length} worktree(s)\n`);
  const exitCode = resolveSignalExitCode(sig);
  const info = { checkpointedTasks, exitCode, "signal": sig, signaledTargets };
  if (onSignalShutdown !== undefined) {
    onSignalShutdown(info);
  } else if (exitOnSignal === true) {
    process.exit(exitCode);
  }
  return info;
};

/** Installs single-shot SIGTERM and SIGINT traps on process that forward termination to child agy process groups and commit active worktree WIP checkpoints before exiting, returning an idempotent cleanup function. */
export const installWorkerSignalTraps = (activeWorktrees: Map<string, ActiveWorkerWorktreeEntry>, exitOnSignal: boolean | undefined, onSignalShutdown: ((info: WorkerSignalShutdownInfo) => void) | undefined, onTrapped: (sig: "SIGINT" | "SIGTERM") => void): () => void => {
  let handled: boolean = false;
  const dispatch = (sig: "SIGINT" | "SIGTERM") => {
  if (shouldTrapWorkerSignal(sig, handled)) {
    {
      handled = true;
      onTrapped(sig);
      handleTrappedWorkerSignal(sig, activeWorktrees, exitOnSignal, onSignalShutdown);
    }
  }
};
  const onTerm = () => dispatch("SIGTERM");
  const onInt = () => dispatch("SIGINT");
  process.on("SIGTERM", onTerm);
  process.on("SIGINT", onInt);
  return () => {
  process.off("SIGTERM", onTerm);
  process.off("SIGINT", onInt);
};
};

/** Commits either a completed chore(worker): commit or a resumable wip(worker): checkpoint for an active worker worktree unless a trapped signal already committed the WIP checkpoint. */
export const finalizeWorkerWorktreeCommit = (wtEntry: ActiveWorkerWorktreeEntry, ok: boolean): { readonly errMsg?: string | undefined; readonly ok: boolean; readonly wipSaved: boolean } => {
  if (wtEntry.checkpointed) {
    return { ok, "wipSaved": true };
  }
  wtEntry.checkpointed = true;
  if (!(ok)) {
    return { "ok": false, "wipSaved": commitWorkerWipCheckpoint(wtEntry.wtDir, wtEntry.branch, wtEntry.agentId, wtEntry.taskId, wtEntry.epoch, "partial", wtEntry.workerLogPath) };
  }
  const stDirtyRes = spawnSync("git", ["status", "--porcelain", "-uall"], { "cwd": wtEntry.wtDir, "encoding": "utf8", "env": cleanGitEnv() });
  if ((stDirtyRes.status !== 0) || (((stDirtyRes.stdout ?? "")).length === 0)) {
    return { "ok": true, "wipSaved": false };
  }
  gitInDir(wtEntry.wtDir, ["add", "-A"]);
  const cRes = gitInDir(wtEntry.wtDir, ["commit", "--no-verify", "-m", `chore(worker): ${wtEntry.taskId} (epoch ${wtEntry.epoch})`]);
  if (!(cRes.ok)) {
    return { "errMsg": `worker-commit-failed:${cRes.stderr.slice(0, 180)}`, "ok": false, "wipSaved": false };
  }
  return { "ok": true, "wipSaved": false };
};
