/**
 * Single canonical cross-process PID advisory lock coordinator for <storePath>.merge.lock shared between bun run merge-queue and bun run merge-main, backed by the formally verified decideSharedMergeLockWaitAction kernel.
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import {
  computeWriteLockWaitMs,
  decideSharedMergeLockWaitAction,
  MERGE_QUEUE_LOCK_STALE_MS,
} from "./merge-queue-lock-kernel.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { REPOSITORY } from "./sources.ts";

export interface AcquireSharedMergeLockOptions {
  readonly holder?: "merge-main" | "merge-queue" | undefined;
  readonly lockPath: string;
  readonly pollMs?: number | undefined;
  readonly staleMs?: number | undefined;
  readonly waitMs?: number | undefined;
}

export interface SharedMergeLockHandle {
  readonly acquired: boolean;
  readonly holderPid: number | undefined;
  readonly lockPath: string;
  readonly release: () => void;
  readonly waitedMs: number;
}

export interface SharedMergeLockInfo {
  readonly alive: boolean;
  readonly exists: boolean;
  readonly holder: string | undefined;
  readonly pid: number | undefined;
  readonly startedAtMs: number | undefined;
}

const SHARED_MERGE_LOCK_SLEEP_BUF: Int32Array = new Int32Array(
  new SharedArrayBuffer(4)
);

export const DEFAULT_SHARED_MERGE_LOCK_WAIT_MS: number = 120_000;

const isPidAliveLocal = (pid: number): boolean => {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (killErr) {
    const code = (killErr as { readonly code?: string } | undefined)?.code;
    return code === "EPERM";
  }
};

const sleepSyncMs = (ms: number): void => {
  if (ms > 0) {
    Atomics.wait(SHARED_MERGE_LOCK_SLEEP_BUF, 0, 0, ms);
  }
};

/** Resolves the canonical <storePath>.merge.lock path shared by merge-queue and merge-main. */
export const resolveSharedMergeLockPath = (
  repoRoot: string = REPOSITORY,
  storePath: string | undefined = undefined
): string => `${resolveSharedProjectDbPath(repoRoot, storePath)}.merge.lock`;

/** Reads and validates the current owner PID, holder label, and liveness of <storePath>.merge.lock without mutating it. */
export const inspectSharedMergeLock = (
  lockPath: string
): SharedMergeLockInfo => {
  if (!existsSync(lockPath)) {
    return {
      alive: false,
      exists: false,
      holder: undefined,
      pid: undefined,
      startedAtMs: undefined,
    };
  }
  try {
    const parsed = JSON.parse(readFileSync(lockPath, "utf8")) as {
      readonly holder?: unknown;
      readonly pid?: unknown;
      readonly startedAtMs?: unknown;
    };
    const rawPid = Number(parsed.pid);
    const rawStart = Number(parsed.startedAtMs);
    const pid = Number.isInteger(rawPid) ? rawPid : undefined;
    const startedAtMs = Number.isFinite(rawStart) ? rawStart : undefined;
    const holder =
      typeof parsed.holder === "string" ? (parsed.holder as string) : undefined;
    const alive = pid !== undefined && isPidAliveLocal(pid);
    return { alive, exists: true, holder, pid, startedAtMs };
  } catch (readErr) {
    const code = (readErr as { readonly code?: string } | undefined)?.code;
    if (code === "ENOENT") {
      return {
        alive: false,
        exists: false,
        holder: undefined,
        pid: undefined,
        startedAtMs: undefined,
      };
    }
    return {
      alive: false,
      exists: true,
      holder: undefined,
      pid: undefined,
      startedAtMs: undefined,
    };
  }
};

/** Releases lockPath iff the on-disk lock is still owned by process.pid, preventing accidental removal of another process's lock. */
export const releaseOwnedSharedMergeLock = (lockPath: string): void => {
  try {
    const info = inspectSharedMergeLock(lockPath);
    if (info.exists && info.pid === process.pid) {
      unlinkSync(lockPath);
    }
  } catch (_releaseErr) {
    undefined;
  }
};

/** Returns true iff a live merge-main process is waiting for the merge lock; prunes PID files of dead waiters. The merge queue checks this between batches and before taking the lock, so an interactive landing waits at most one batch instead of a whole drain. */
export const hasLiveMergeLockWaiter = (lockPath: string): boolean => {
  const dir = `${lockPath}.waiters`;
  const names = existsSync(dir) ? readdirSync(dir) : [];
  const dead = names.filter((n) => !isPidAliveLocal(Number.parseInt(n, 10)));
  for (const n of dead) {
    try {
      unlinkSync(`${dir}/${n}`);
    } catch (_rmErr) {
      undefined;
    }
  }
  return dead.length < names.length;
};

/** Registers or clears this process's waiter PID file for the merge lock. */
const setMergeLockWaiter = (lockPath: string, waiting: boolean): void => {
  const file = `${lockPath}.waiters/${process.pid}`;
  try {
    mkdirSync(`${lockPath}.waiters`, { recursive: true });
    waiting ? writeFileSync(file, "") : unlinkSync(file);
  } catch (_wErr) {
    undefined;
  }
};

/** Acquires <storePath>.merge.lock atomically (wx) with fail-closed mutual exclusion, waiting up to waitMs when a live process holds the lock and immediately reclaiming dead-PID or expired locks. */
export const acquireSharedMergeLockBlocking = (
  options: AcquireSharedMergeLockOptions
): SharedMergeLockHandle => {
  const lockPath = options.lockPath;
  const waitMs =
    options.waitMs !== undefined && options.waitMs >= 0
      ? options.waitMs
      : DEFAULT_SHARED_MERGE_LOCK_WAIT_MS;
  const staleMs =
    options.staleMs !== undefined && options.staleMs > 0
      ? options.staleMs
      : MERGE_QUEUE_LOCK_STALE_MS;
  const holder = options.holder ?? "merge-main";
  mkdirSync(dirname(lockPath), { recursive: true });
  const startMs = Date.now();
  let attempt = 0;
  if (holder === "merge-main") {
    setMergeLockWaiter(lockPath, true);
  }
  let released = false;
  while (true) {
    try {
      writeFileSync(
        lockPath,
        JSON.stringify({ holder, pid: process.pid, startedAtMs: Date.now() }),
        { encoding: "utf8", flag: "wx" }
      );
      setMergeLockWaiter(lockPath, false);
      return {
        acquired: true,
        holderPid: process.pid,
        lockPath,
        release: () => {
          if (released) {
            return;
          }
          released = true;
          return releaseOwnedSharedMergeLock(lockPath);
        },
        waitedMs: Date.now() - startMs,
      };
    } catch (err) {
      const code = (err as { readonly code?: string } | undefined)?.code;
      if (code !== "EEXIST") {
        throw err;
      }
    }
    const info = inspectSharedMergeLock(lockPath);
    const nowMs = Date.now();
    const waitedMs = nowMs - startMs;
    const ageMs =
      info.startedAtMs !== undefined && info.startedAtMs > 0
        ? Math.max(0, nowMs - info.startedAtMs)
        : staleMs;
    const action = decideSharedMergeLockWaitAction(
      info.exists,
      info.alive,
      ageMs,
      staleMs,
      waitedMs,
      waitMs
    );
    if (action === "reclaim_stale") {
      try {
        unlinkSync(lockPath);
      } catch (_unlinkErr) {
        undefined;
      }
      attempt += 1;
      continue;
    }
    if (action === "timeout_busy") {
      setMergeLockWaiter(lockPath, false);
      return {
        acquired: false,
        holderPid: info.pid,
        lockPath,
        release: () => undefined,
        waitedMs,
      };
    }
    if (action === "wait") {
      const remaining = Math.max(1, waitMs - waitedMs);
      const baseSlice =
        options.pollMs !== undefined && options.pollMs > 0
          ? options.pollMs
          : computeWriteLockWaitMs(attempt, 0);
      sleepSyncMs(Math.min(remaining, baseSlice));
      attempt += 1;
    }
  }
};
