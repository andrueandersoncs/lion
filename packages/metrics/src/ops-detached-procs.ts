// Generated from specs/metrics/ops-detached-procs.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/metrics/src/ops-detached-procs.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { cleanGitEnv } from "./git-env.ts";
import { isLocalPidAlive } from "./hot-reload.ts";

export interface DetachedProcRecordLike {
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

export const readDetachedLogTailLines = (logPath: string | undefined, maxLines = 80): string[] => {
  if (((logPath === undefined) || (logPath.length === 0)) || !(existsSync(logPath))) {
    return [];
  }
  try {
    const raw = readFileSync(logPath, "utf8");
    const lines = ((raw.split("\n")).map(((l) => l.trimEnd()))).filter(((l) => (l.trim()).length > 0));
    return lines.length > maxLines ? lines.slice((0 - maxLines)) : lines;
  } catch (_readErr) {
    return [];
  }
};

export const resolveDetachedProcsStatePath = (repoRoot: string, port: number): string =>
  join(repoRoot, ".cache/ops-server", `detached-procs-${port}.json`);

export const spawnDetachedOpsProcess = (repoRoot: string, id: string, args: readonly string[]): { readonly child: ChildProcess; readonly logPath: string } => {
  const logsDir = join(repoRoot, ".cache/ops-server/logs");
  mkdirSync(logsDir, { "recursive": true });
  const logPath = join(logsDir, `${id}-${Date.now()}.log`);
  const logFd = openSync(logPath, "a");
  try {
    const child = spawn("bun", [...(args)], { "cwd": repoRoot, "detached": true, "env": cleanGitEnv(), "stdio": ["ignore", logFd, logFd] });
    child.unref();
    return { child, logPath };
  } finally {
    closeSync(logFd);
  }
};

export const terminateManagedProcess = (rec: DetachedProcRecordLike): void => {
  if ((rec.pid !== undefined) && (rec.pid > 0)) {
    if (rec.detached === true) {
      try {
        process.kill((0 - rec.pid), "SIGTERM");
        return;
      } catch (_pgErr) {
        undefined;
      }
    }
    try {
      process.kill(rec.pid, "SIGTERM");
      return;
    } catch (_pidErr) {
      undefined;
    }
  }
  if (rec.child !== null) {
    try {
      rec.child.kill("SIGTERM");
    } catch (_chErr) {
      undefined;
    }
  }
};

export const saveDetachedProcsState = (statePath: string, procs: readonly DetachedProcRecordLike[]): void => {
  if (statePath.length === 0) {
    return;
  }
  const active = (procs.filter(((p) => ((((p.status === "running") && (p.detached === true)) && (p.pid !== undefined)) && (p.pid > 0)) && isLocalPidAlive(p.pid)))).map(((p) => ({ "command": p.command, "detached": true, "id": p.id, "kind": p.kind, "logPath": (p.logPath ?? ""), "pid": p.pid, "requestedSlots": p.requestedSlots, "startedAt": p.startedAt, "startedAtMs": (p.startedAtMs ?? Date.now()) })));
  try {
    mkdirSync(dirname(statePath), { "recursive": true });
    const tmp = `${statePath}.tmp-${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify(active, null, 2)}\n`, "utf8");
    renameSync(tmp, statePath);
  } catch (_saveErr) {
    undefined;
  }
};

export const restoreDetachedProcsState = (statePath: string): DetachedProcRecordLike[] => {
  if ((statePath.length === 0) || !(existsSync(statePath))) {
    return [];
  }
  const out: DetachedProcRecordLike[] = [] as DetachedProcRecordLike[];
  try {
    const parsed = JSON.parse(readFileSync(statePath, "utf8")) as unknown;
    try {
      unlinkSync(statePath);
    } catch (_rmErr) {
      undefined;
    }
    if (!(Array.isArray(parsed))) {
      return [];
    }
    for (const item of parsed as readonly Record<string, unknown>[]) {
      const pid = Number((item["pid"] ?? 0));
      if ((!(Number.isInteger(pid)) || (pid <= 0)) || !(isLocalPidAlive(pid))) {
        continue;
      }
      const logPath = String((item["logPath"] ?? ""));
      const command = String((item["command"] ?? ""));
      const tail = readDetachedLogTailLines(logPath, 80);
      out.push({ "child": null, command, "detached": true, "exitCode": null, "id": String((item["id"] ?? `adopted-${pid}`)), "kind": (String((item["kind"] ?? "worker")) as DetachedProcRecordLike["kind"]), "logLines": (tail.length > 0 ? tail : [`[adopted pid=${pid}] ${command}`]), "logPath": (logPath.length > 0 ? logPath : undefined), pid, "requestedSlots": ((typeof item["requestedSlots"]) === "number" ? Number(item["requestedSlots"]) : undefined), "startedAt": String((item["startedAt"] ?? (new Date()).toISOString())), "startedAtMs": Number((item["startedAtMs"] ?? Date.now())), "status": "running" });
    }
  } catch (_loadErr) {
    return [];
  }
  return out;
};

export const reconcileDetachedProcsTick = (procs: DetachedProcRecordLike[]): boolean => {
  let changed: boolean = false;
  for (const p of procs) {
    if ((p.status !== "running") || (p.detached !== true)) {
      continue;
    }
    if ((p.logPath !== undefined) && (p.logPath.length > 0)) {
      const tail = readDetachedLogTailLines(p.logPath, 80);
      if (tail.length > 0) {
        const prevLast = p.logLines[(p.logLines.length - 1)] ?? "";
        const nextLast = tail[(tail.length - 1)] ?? "";
        if ((tail.length !== p.logLines.length) || (prevLast !== nextLast)) {
          p.logLines = tail;
          changed = true;
        }
      }
    }
    if ((p.child === null) && (((p.pid === undefined) || (p.pid <= 0)) || !(isLocalPidAlive(p.pid)))) {
      p.status = "exited";
      p.exitCode = 0;
      p.logLines.push("[exited (detached)]");
      changed = true;
    }
  }
  return changed;
};

export const countAttachedRunningProcs = (procs: readonly DetachedProcRecordLike[]): number => {
  let n: number = 0;
  for (const p of procs) {
    if ((p.status === "running") && (p.detached !== true)) {
      n += 1;
    }
  }
  return n;
};
