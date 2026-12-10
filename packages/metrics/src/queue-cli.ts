/**
 * Live multi-agent work-queue CLI backed by a shared SQLite WAL in git's common directory (<git-common-dir>/lion-project.sqlite).
 */

import { existsSync, mkdirSync, statSync } from "node:fs";
import { dirname } from "node:path";
import type { LionRuntimeSession } from "@lionlang/cli/runtime";
import { SqliteObjectStore } from "@lionlang/cli/storage";
import { ObjectStoreJournalStore } from "@lionlang/core/logic/object-store";
import { Effect } from "effect";
import { clampWorkerConcurrency as clampOccRetries } from "./agent-runner.ts";
import {
  getInProcessDatalogHost,
  isDatalogRpcRetryableError,
  migrateAndDropLegacySqliteWorkTables,
  shouldFallbackToDirectSqliteWriter,
  tryCompactViaRemoteDatalogRpc,
  tryOpenRemoteDatalogSessionWithRetry,
} from "./datalog-rpc.ts";
import {
  acquireSharedWriteLock,
  isTransientWalFenceError,
  openRepoBrain,
  queryWorkChangesSince,
  queryWorkTaskPull,
  releasePidLockFile,
  watchProjectDbTasks,
} from "./mcp-repo.ts";
import {
  computeSharedQueueBackoffMs,
  SHARED_QUEUE_RETRY_DEFAULT_ATTEMPTS,
} from "./merge-queue-lock-kernel.ts";
import { isLeaseWallClockExpired } from "./ops-kernel.ts";
import {
  assertSafeProjectDbWritePath,
  resolveSharedProjectDbPath,
} from "./project-db-collectors.ts";
import {
  clampCompactEvery,
  clampSpillThreshold,
} from "./reactive-journal-kernel.ts";
import { REPOSITORY } from "./sources.ts";
import {
  advanceWorkClock,
  claimWorkTask,
  completeWorkTask,
  DEFAULT_LEASE_TTL_MS,
  DEFAULT_NORTH_STAR_GOAL_ID,
  enqueueMergeItem,
  enqueueWorkTask,
  expediteWorkTask,
  normalizeTaskOriginKind,
  queryClaimableWork,
  queryRows as querySimpleRows,
  recordWorkFriction,
  releaseWorkLease,
  renewWorkLease,
  unexpediteWorkTask,
  type WorkClaimableTask,
  type WorkLeaseReceipt,
  type WorkScopeLockInput,
} from "./work-queue.ts";

export { clampWorkerConcurrency as clampOccRetries } from "./agent-runner.ts";
export {
  acquireSharedWriteLock,
  isProcessAlive,
  releasePidLockFile,
} from "./mcp-repo.ts";

export interface SharedQueueSessionOptions {
  readonly forceDirect?: boolean;
  readonly readOnly?: boolean;
}

export interface SharedQueueSessionHandle {
  readonly close: () => void;
  readonly session: LionRuntimeSession;
  readonly storePath: string;
}

export interface QueueStatusSnapshot {
  readonly claimable: readonly WorkClaimableTask[];
  readonly expiredLeases: readonly Record<string, unknown>[];
  readonly liveLeases: readonly Record<string, unknown>[];
  readonly mergeItems: readonly Record<string, unknown>[];
  readonly scopeLocks: readonly Record<string, unknown>[];
  readonly storePath: string;
  readonly tasks: readonly Record<string, unknown>[];
}

export interface QueueCliOptions {
  readonly agentId?: string | undefined;
  readonly baseSha?: string | undefined;
  readonly blockedBy: readonly string[];
  readonly branch?: string | undefined;
  readonly category?: string | undefined;
  readonly command: string;
  readonly enqueuedBy?: string | undefined;
  readonly epoch?: number | undefined;
  readonly expedite?: boolean | undefined;
  readonly goalId?: string | undefined;
  readonly headSha?: string | undefined;
  readonly help: boolean;
  readonly intervalMs?: number | undefined;
  readonly iterations?: number | undefined;
  readonly json: boolean;
  readonly magnitude: "XS" | "S" | "M" | "L" | "P-N";
  readonly next: boolean;
  readonly nowMs?: number | undefined;
  readonly originKind?: string | undefined;
  readonly originRef?: string | undefined;
  readonly rationale?: string | undefined;
  readonly reason?: string | undefined;
  readonly repoRoot?: string | undefined;
  readonly scopes: readonly string[];
  readonly sinceTx?: number | undefined;
  readonly source: "agent" | "human";
  readonly storePath?: string | undefined;
  readonly summary?: string | undefined;
  readonly targetId?: string | undefined;
  readonly title?: string | undefined;
  readonly ttlMs?: number | undefined;
  readonly turn: number;
  readonly unknownFlags: readonly string[];
}

export const MIN_LEASE_TTL_MS: number = 1000;

export const MAX_LEASE_TTL_MS: number = 86_400_000;

const QUEUE_CLI_USAGE: string =
  "Usage: bun run queue <command> [id] [options]\n\nCommands:\n  enqueue <id>         --title <text> [--mag XS|S|M|L|P-N] [--blocked-by a,b] [--expedite]\n  expedite <id>        [--reason <text>] Prioritize task in starvation-free expedite lane\n  unexpedite <id>      Return task to standard oldest-first FIFO lane\n  claim [id|--next]    --agent <id> [--scope write:path,read:path] [--ttl <ms>]\n  renew <id>           --agent <id> --epoch <n> [--ttl <ms>]\n  complete <id>        --agent <id> --epoch <n>\n  release <id>         --agent <id> --epoch <n>\n  clock                [--now <ms>]\n  compact              Compact shared SQLite WAL into a Prolly checkpoint and GC superseded WAL/manifests\n  status               Show tasks, claimable queue, leases, scope locks, merge items\n  pull <id>            Declaratively project a work/task entity via Lion db/pull on a ReadReplica\n  since [--tx <n>]     Query work/task changes since transaction cutoff via Lion db/since\n  watch                [--interval <ms>] [--iterations <n>] Reactive ReadReplica + syncReplica() + watchQuery dashboard\n  friction <id>        --agent <id> --category <cat> --summary <text> [--source agent|human] [--turn <n>]\n  enqueue-merge <id>   --branch <name> --base <sha> --head <sha> --epoch <n>\n\nGlobal options:\n  --store <path>       Override shared SQLite WAL path (default: <git-common-dir>/lion-project.sqlite)\n  --json               Emit structured JSON output\n  --help               Show this help message\n";

const SHARED_STORE_CHAINS: Map<string, Promise<unknown>> = new Map();

/** Clamps a requested lease TTL into [1_000, 86_400_000] ms. */
export const clampLeaseTtlMs = (ttlMs: number): number => {
  if (ttlMs < 1000) {
    return 1000;
  }
  if (ttlMs > 86_400_000) {
    return 86_400_000;
  }
  return ttlMs;
};

/** Clamps queue watch polling interval into [100, 60_000] ms. */
export const clampWatchIntervalMs = (intervalMs: number): number => {
  if (intervalMs < 100) {
    return 100;
  }
  if (intervalMs > 60_000) {
    return 60_000;
  }
  return intervalMs;
};

/** Extracts inline [scope:write:path,read:path] directives embedded in a queued work/task title. */
export const extractTaskScopeSpecs = (title: string): readonly string[] => {
  const out: string[] = [];
  let cursor = 0;
  while (cursor < title.length) {
    const start = title.indexOf("[scope:", cursor);
    if (start < 0) {
      break;
    }
    const end = title.indexOf("]", start + 7);
    if (end < 0) {
      break;
    }
    const body = title.slice(start + 7, end).trim();
    if (body.length > 0) {
      out.push(body);
    }
    cursor = end + 1;
  }
  return out;
};

/** Parses scope lock specs like write:packages/core or read:docs-model into WorkScopeLockInput entries. */
export const parseScopeSpecs = (
  rawSpecs: readonly string[]
): readonly WorkScopeLockInput[] => {
  const out: WorkScopeLockInput[] = [];
  for (const entry of rawSpecs) {
    for (const part of entry.split(",")) {
      const trimmed = part.trim();
      if (trimmed.length === 0) {
        continue;
      }
      if (trimmed.startsWith("read:")) {
        out.push({ mode: "read", pathPrefix: trimmed.slice(5) });
        continue;
      }
      if (trimmed.startsWith("write:")) {
        out.push({ mode: "write", pathPrefix: trimmed.slice(6) });
        continue;
      }
      out.push({ mode: "write", pathPrefix: trimmed });
    }
  }
  return out;
};

/** Opens the shared pure-Lion-Datalog Project DB session. When forceDirect is not set, reuses an in-process Conductor writer host or connects to the live single-writer Datalog RPC (<1ms, 0 writer fencing), falling back cleanly to direct local ObjectStoreJournalStore access when standalone. */
export const openSharedQueueSession = async (
  repoRoot: string = REPOSITORY,
  overrideStorePath: string | undefined = undefined,
  options: SharedQueueSessionOptions = {}
): Promise<SharedQueueSessionHandle> => {
  const storePath = resolveSharedProjectDbPath(repoRoot, overrideStorePath);
  const readOnly = options.readOnly === true;
  assertSafeProjectDbWritePath(storePath, readOnly, repoRoot);
  if (options.forceDirect !== true) {
    const inProcHost = getInProcessDatalogHost(storePath);
    if (inProcHost !== undefined) {
      return {
        close: () => undefined,
        session: inProcHost.getSession(),
        storePath,
      };
    }
    const remoteRes = await tryOpenRemoteDatalogSessionWithRetry(
      storePath,
      readOnly ? 3 : 6
    );
    if (remoteRes.handle !== undefined) {
      return remoteRes.handle;
    }
    if (
      !(
        readOnly ||
        shouldFallbackToDirectSqliteWriter(remoteRes.endpointPresent)
      )
    ) {
      throw new Error(
        "Live Mission Control Datalog RPC host is busy; refusing direct SQLite writer fallback"
      );
    }
  }
  mkdirSync(dirname(storePath), { recursive: true });
  const sqlite = await Effect.runPromise(SqliteObjectStore.open(storePath));
  try {
    const journal = new ObjectStoreJournalStore(sqlite, "project-db/");
    const session = await Effect.runPromise(
      openRepoBrain({
        fast: true,
        includeDocs: false,
        includeHistory: false,
        includeImprovement: false,
        includeMessageRules: false,
        includePolicyFacts: false,
        includeReach: false,
        includeResearch: false,
        mcpOptions: {
          compactEvery: clampCompactEvery(readOnly, 200),
          objectStoreJournal: journal,
          replica: readOnly,
          spillThreshold: clampSpillThreshold(readOnly, 5000),
          store: journal,
        },
        readOnly,
        repoRoot,
        skipRefreshIfInitialized: !readOnly,
      })
    );
    if (!readOnly) {
      try {
        const curManifest = await Effect.runPromise(
          journal.readLatestManifest()
        );
        if (
          session.journal !== undefined &&
          curManifest.latestRevision - curManifest.lastCompactedRevision >= 100
        ) {
          await Effect.runPromise(session.journal.compact());
        }
      } catch (_cmpErr) {
        undefined;
      }
      if (journal.writerEpoch === 0) {
        await Effect.runPromise(journal.claimWriter());
      }
      await migrateAndDropLegacySqliteWorkTables(storePath, session, readOnly);
    }
    return { close: () => sqlite.close(), session, storePath };
  } catch (err) {
    sqlite.close();
    throw err;
  }
};

/** Executes a writable pure-Lion-Datalog queue mutation: runs in-process on the active Conductor writer when hosted locally, routes over <1ms authenticated loopback Datalog RPC when Mission Control is live, or falls back to .write.lock-serialized direct local JournaledDatabase access with bounded OCC/fence retry. */
export const withSharedQueueRetry = async <T>(
  repoRoot: string,
  overrideStorePath: string | undefined,
  fn: (handle: SharedQueueSessionHandle) => Promise<T>,
  maxAttempts: number = SHARED_QUEUE_RETRY_DEFAULT_ATTEMPTS
): Promise<T> => {
  const storeKey = resolveSharedProjectDbPath(repoRoot, overrideStorePath);
  assertSafeProjectDbWritePath(storeKey, false, repoRoot);
  {
    const inProc = getInProcessDatalogHost(storeKey);
    if (inProc !== undefined) {
      return await inProc.runSerialized(fn);
    }
    const remoteInit = await tryOpenRemoteDatalogSessionWithRetry(storeKey, 6);
    if (remoteInit.handle !== undefined) {
      let remoteHandle = remoteInit.handle;
      for (let rpcAttempt = 0; rpcAttempt < maxAttempts; rpcAttempt += 1) {
        try {
          const rpcOut = await fn(remoteHandle);
          remoteHandle.close();
          return rpcOut;
        } catch (rpcErr) {
          remoteHandle.close();
          if (
            !isDatalogRpcRetryableError(rpcErr) ||
            rpcAttempt + 1 >= maxAttempts
          ) {
            throw rpcErr;
          }
          await sleepWatchMs(
            computeSharedQueueBackoffMs(
              rpcAttempt,
              Math.floor(Math.random() * 25)
            )
          );
          const nextRemote = await tryOpenRemoteDatalogSessionWithRetry(
            storeKey,
            4
          );
          if (nextRemote.handle !== undefined) {
            remoteHandle = nextRemote.handle;
            continue;
          }
          if (!shouldFallbackToDirectSqliteWriter(nextRemote.endpointPresent)) {
            throw new Error(
              "Live Mission Control Datalog RPC host is busy; refusing direct SQLite writer fallback"
            );
          }
          break;
        }
      }
    } else if (
      !shouldFallbackToDirectSqliteWriter(remoteInit.endpointPresent)
    ) {
      throw new Error(
        "Live Mission Control Datalog RPC host is busy; refusing direct SQLite writer fallback"
      );
    }
  }
  const writeLockPath = `${storeKey}.write.lock`;
  const prev = SHARED_STORE_CHAINS.get(storeKey) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const gate = new Promise((r) => {
    release = () => r(undefined);
  });
  SHARED_STORE_CHAINS.set(
    storeKey,
    prev.then(() => gate)
  );
  await prev;
  let heldWriteLock = false;
  try {
    heldWriteLock = await acquireSharedWriteLock(writeLockPath);
    let lastErr: unknown;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      let handle: SharedQueueSessionHandle | undefined;
      try {
        handle = await openSharedQueueSession(repoRoot, overrideStorePath, {
          forceDirect: true,
        });
        const out = await fn(handle);
        handle.close();
        if (heldWriteLock) {
          releasePidLockFile(writeLockPath);
        }
        release();
        return out;
      } catch (err) {
        if (handle !== undefined) {
          handle.close();
        }
        lastErr = err;
        if (!isDatalogRpcRetryableError(err) || attempt + 1 >= maxAttempts) {
          throw err;
        }
        await sleepWatchMs(
          computeSharedQueueBackoffMs(attempt, Math.floor(Math.random() * 40))
        );
      }
    }
    throw lastErr;
  } catch (outerErr) {
    if (heldWriteLock) {
      releasePidLockFile(writeLockPath);
    }
    release();
    throw outerErr;
  }
};

/** Compacts the shared SQLite WAL into a single Prolly checkpoint, garbage-collects superseded WAL and manifest objects, and runs SQLite checkpoint+VACUUM to reclaim disk space. */
export const compactSharedQueue = async (
  repoRoot: string = REPOSITORY,
  overrideStorePath: string | undefined = undefined
): Promise<{
  readonly afterBytes: number;
  readonly beforeBytes: number;
  readonly checkpointRevision: number;
  readonly deletedBlocks: number;
  readonly deletedManifests: number;
  readonly deletedWalObjects: number;
  readonly storePath: string;
}> => {
  const targetPath = resolveSharedProjectDbPath(repoRoot, overrideStorePath);
  assertSafeProjectDbWritePath(targetPath, false, repoRoot);
  {
    const inProcCmp = getInProcessDatalogHost(targetPath);
    if (inProcCmp !== undefined) {
      return await inProcCmp.compact();
    }
    const remoteCmp = await tryCompactViaRemoteDatalogRpc(targetPath);
    if (remoteCmp !== undefined) {
      return remoteCmp;
    }
  }
  const beforeBytes = existsSync(targetPath) ? statSync(targetPath).size : 0;
  const res = await withSharedQueueRetry(
    repoRoot,
    overrideStorePath,
    async (handle) => {
      const j = handle.session.journal;
      const osj = handle.session.objectStoreJournal;
      if (j === undefined) {
        return {
          checkpointRevision: handle.session.revision,
          deletedBlocks: 0,
          deletedManifests: 0,
          deletedWalObjects: 0,
          storePath: handle.storePath,
        };
      }
      const cp = await Effect.runPromise(j.compact());
      if (osj === undefined) {
        return {
          checkpointRevision: cp.revision,
          deletedBlocks: 0,
          deletedManifests: 0,
          deletedWalObjects: 0,
          storePath: handle.storePath,
        };
      }
      const gcRes = await Effect.runPromise(osj.gc({ graceMs: 0 }));
      return {
        checkpointRevision: cp.revision,
        deletedBlocks: gcRes.deletedBlocks,
        deletedManifests: gcRes.deletedManifests,
        deletedWalObjects: gcRes.deletedWalObjects,
        storePath: handle.storePath,
      };
    }
  );
  {
    const vacLockPath = `${res.storePath}.write.lock`;
    const heldVacLock = await acquireSharedWriteLock(vacLockPath, 15_000);
    try {
      const vacStore = await Effect.runPromise(
        SqliteObjectStore.open(res.storePath)
      );
      try {
        vacStore.vacuum();
      } catch (_vErr) {
        undefined;
      }
      vacStore.close();
    } catch (_openErr) {
      undefined;
    }
    if (heldVacLock) {
      releasePidLockFile(vacLockPath);
    }
  }
  const afterBytes = existsSync(res.storePath)
    ? statSync(res.storePath).size
    : 0;
  return {
    afterBytes,
    beforeBytes,
    checkpointRevision: res.checkpointRevision,
    deletedBlocks: res.deletedBlocks,
    deletedManifests: res.deletedManifests,
    deletedWalObjects: res.deletedWalObjects,
    storePath: res.storePath,
  };
};

/** Claims the oldest unblocked claimable task from the top of the FIFO queue with OCC retry, immediately propagating transient WAL fence errors to withSharedQueueRetry instead of spinning on a fenced session. */
export const claimNextClaimableWork = async (
  session: LionRuntimeSession,
  req: {
    readonly agentId: string;
    readonly maxRetries?: number;
    readonly nowMs: number;
    readonly scopeLocks?: readonly WorkScopeLockInput[];
    readonly ttlMs?: number;
  }
): Promise<WorkLeaseReceipt | undefined> => {
  const attempts = clampOccRetries(req.maxRetries ?? 16);
  const ttlMs = clampLeaseTtlMs(req.ttlMs ?? DEFAULT_LEASE_TTL_MS);
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const claimable = await queryClaimableWork(session);
    if (claimable.length === 0) {
      return undefined;
    }
    let ordered = claimable;
    const firstCand = claimable[0];
    if (
      attempt > 0 &&
      claimable.length > 1 &&
      firstCand !== undefined &&
      firstCand.expedited !== true
    ) {
      let h = 0;
      for (let ci = 0; ci < req.agentId.length; ci += 1) {
        h = h * 31 + req.agentId.charCodeAt(ci);
      }
      const spread = Math.min(claimable.length, 16);
      const offset = (Math.abs(h) + attempt) % spread;
      ordered = [
        ...claimable.slice(offset, spread),
        ...claimable.slice(0, offset),
        ...claimable.slice(spread),
      ];
    }
    for (const candidate of ordered) {
      const candidateLocks = [
        ...(req.scopeLocks ?? []),
        ...parseScopeSpecs(extractTaskScopeSpecs(candidate.title)),
      ];
      try {
        return await claimWorkTask(session, {
          agentId: req.agentId,
          nowMs: req.nowMs,
          scopeLocks: candidateLocks,
          taskId: candidate.taskId,
          ttlMs,
        });
      } catch (err) {
        if (isTransientWalFenceError(err)) {
          throw err;
        }
        try {
          await Effect.runPromise(session.syncReplica());
        } catch (_syncErr) {
          undefined;
        }
        if (isDatalogRpcRetryableError(err)) {
          await sleepWatchMs(
            15 + attempt * 10 + Math.floor(Math.random() * 35)
          );
          break;
        }
      }
    }
  }
  return undefined;
};

/** Formats one compact live swarm status frame for bun run queue watch. */
export const formatQueueWatchFrame = (
  snap: QueueStatusSnapshot,
  tick: number
): string => {
  const lines: string[] = [
    `[watch #${tick}] Queue (${snap.storePath}): ${snap.tasks.length} tasks (${snap.claimable.length} claimable) | ${snap.liveLeases.length} active leases | ${snap.expiredLeases.length} expired | ${snap.scopeLocks.length} scope locks | ${snap.mergeItems.length} merge items`,
  ];
  for (const lease of snap.liveLeases) {
    lines.push(
      `  lease: ${String(lease["task_id"] ?? "")} <- ${String(lease["agent_id"] ?? "")} (epoch=${String(lease["epoch"] ?? "")})`
    );
  }
  for (const lock of snap.scopeLocks) {
    lines.push(
      `  lock:  ${String(lock["task_id"] ?? "")} <- ${String(lock["agent_id"] ?? "")} [${String(lock["mode"] ?? "")}] ${String(lock["path_prefix"] ?? "")}`
    );
  }
  for (const item of snap.mergeItems) {
    lines.push(
      `  merge: ${String(item["id"] ?? "")} ${String(item["branch"] ?? "")} [${String(item["status"] ?? "")}]`
    );
  }
  return lines.join("\n");
};

export const sleepWatchMs = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** Returns the set of task IDs whose latest (maximum expires_at) work/lease row has expired in real wall-clock time (>= 1e12 and <= wallNowMs), breaking the stale work/clock Catch-22 deadlock without falsely expiring renewed epochs or synthetic unit test clocks. */
export const queryWallClockExpiredLeaseTaskIds = async (
  session: LionRuntimeSession,
  wallNowMs: number = Date.now()
): Promise<ReadonlySet<string>> => {
  const rows = await querySimpleRows(session, [
    "query",
    ["work/lease", "?task_id", "?_agent", "?_epoch", "?expires_at"],
  ]);
  const maxExpByTask = new Map<string, number>();
  for (const row of rows) {
    const tid = String(row["task_id"] ?? "");
    const exp = Number(row["expires_at"] ?? 0);
    const prev = maxExpByTask.get(tid) ?? -1;
    if (tid.length > 0 && exp > prev) {
      maxExpByTask.set(tid, exp);
    }
  }
  const expired = new Set<string>();
  for (const entry of maxExpByTask.entries()) {
    if (isLeaseWallClockExpired(entry[1], wallNowMs)) {
      expired.add(entry[0]);
    }
  }
  return expired;
};

/** Returns a full live snapshot of tasks, claimable queue, leases, scope locks, and merge-queue items. */
export const queryQueueStatus = async (
  session: LionRuntimeSession,
  storePath: string
): Promise<QueueStatusSnapshot> => {
  const tasks = await querySimpleRows(session, [
    "query",
    ["work/task", "?id", "?title", "?magnitude", "?status", "?created_at"],
  ]);
  const claimable = await queryClaimableWork(session);
  const claimedTaskIds = new Set<string>(
    tasks.filter((t) => t.status === "claimed").map((t) => String(t.id))
  );
  const activeLeaseRel = session.database.relations.has(
    "work/lease_active_claimed"
  )
    ? "work/lease_active_claimed"
    : "work/lease_active";
  const liveLeases = (
    await querySimpleRows(session, [
      "query",
      [activeLeaseRel, "?task_id", "?agent_id", "?epoch"],
    ])
  ).filter((r) => claimedTaskIds.has(String(r.task_id)));
  const expiredLeaseRel = session.database.relations.has(
    "work/lease_expired_claimed"
  )
    ? "work/lease_expired_claimed"
    : "work/lease_expired";
  const expiredLeases = (
    await querySimpleRows(session, [
      "query",
      [expiredLeaseRel, "?task_id", "?agent_id", "?epoch"],
    ])
  ).filter((r) => claimedTaskIds.has(String(r.task_id)));
  const scopeLocks = await querySimpleRows(session, [
    "query",
    ["work/scope_lock", "?task_id", "?agent_id", "?path_prefix", "?mode"],
  ]);
  const mergeItems = await querySimpleRows(session, [
    "query",
    [
      "work/merge_item",
      "?id",
      "?branch",
      "?base_sha",
      "?head_sha",
      "?epoch",
      "?status",
    ],
  ]);
  return {
    claimable,
    expiredLeases,
    liveLeases,
    mergeItems,
    scopeLocks,
    storePath,
    tasks,
  };
};

const emitOutput = (
  asJson: boolean,
  payload: unknown,
  humanLine: string
): void => {
  if (asJson) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    process.stdout.write(`${humanLine}\n`);
  }
  return;
};

const requireArg = (val: string | undefined, label: string): string => {
  if (val === undefined || val.trim().length === 0) {
    throw new Error(`Missing required argument: ${label}`);
  }
  return val;
};

const dispatchQueueCommand = async (
  handle: {
    readonly close: () => void;
    readonly session: LionRuntimeSession;
    readonly storePath: string;
  },
  args: QueueCliOptions,
  nowMs: number
): Promise<unknown> => {
  const cmd = args.command;
  if (cmd === "enqueue") {
    const id = requireArg(args.targetId, "<taskId>");
    const title = requireArg(args.title, "--title");
    const rev = await enqueueWorkTask(handle.session, {
      blockedBy: args.blockedBy,
      createdAtMs: nowMs,
      expedited: args.expedite === true,
      id,
      magnitude: args.magnitude,
      provenance: {
        enqueuedBy: args.enqueuedBy ?? args.agentId ?? "queue-cli",
        goalId: args.goalId ?? DEFAULT_NORTH_STAR_GOAL_ID,
        originKind: normalizeTaskOriginKind(args.originKind, "human"),
        originRef: args.originRef ?? id,
        rationale: args.rationale ?? title,
      },
      title,
    });
    const out = {
      id,
      magnitude: args.magnitude,
      revision: rev,
      storePath: handle.storePath,
      title,
    };
    emitOutput(
      args.json,
      out,
      `Enqueued task ${id} [${args.magnitude}] (rev ${rev})`
    );
    return out;
  }
  if (cmd === "expedite" || cmd === "unexpedite") {
    const taskId = requireArg(args.targetId, "<taskId>");
    const rev =
      cmd === "expedite"
        ? await expediteWorkTask(
            handle.session,
            taskId,
            args.reason ?? "operator",
            nowMs
          )
        : await unexpediteWorkTask(handle.session, taskId, nowMs);
    const out = {
      action: cmd,
      revision: rev,
      storePath: handle.storePath,
      taskId,
    };
    emitOutput(args.json, out, `${cmd} ${taskId} (rev ${rev})`);
    return out;
  }
  if (cmd === "claim") {
    const agentId = requireArg(args.agentId, "--agent");
    const scopeLocks = parseScopeSpecs(args.scopes);
    const ttlMs = clampLeaseTtlMs(args.ttlMs ?? DEFAULT_LEASE_TTL_MS);
    const receipt =
      args.next || args.targetId === undefined
        ? await claimNextClaimableWork(handle.session, {
            agentId,
            nowMs,
            scopeLocks,
            ttlMs,
          })
        : await claimWorkTask(handle.session, {
            agentId,
            nowMs,
            scopeLocks,
            taskId: args.targetId,
            ttlMs,
          });
    emitOutput(
      args.json,
      { claimed: receipt, storePath: handle.storePath },
      receipt === undefined
        ? "No claimable tasks available."
        : `Claimed ${receipt.taskId} for ${agentId} (epoch=${receipt.epoch}, expires=${receipt.expiresAtMs})`
    );
    return receipt;
  }
  if (cmd === "renew") {
    const taskId = requireArg(args.targetId, "<taskId>");
    const agentId = requireArg(args.agentId, "--agent");
    const epoch = args.epoch ?? 0;
    const receipt = await renewWorkLease(handle.session, {
      agentId,
      epoch,
      nowMs,
      taskId,
      ttlMs: clampLeaseTtlMs(args.ttlMs ?? DEFAULT_LEASE_TTL_MS),
    });
    emitOutput(
      args.json,
      receipt,
      `Renewed ${taskId} for ${agentId} (epoch=${receipt.epoch}, expires=${receipt.expiresAtMs})`
    );
    return receipt;
  }
  if (cmd === "complete" || cmd === "release") {
    const taskId = requireArg(args.targetId, "<taskId>");
    const agentId = requireArg(args.agentId, "--agent");
    const epoch = args.epoch ?? 0;
    const rev =
      cmd === "complete"
        ? await completeWorkTask(handle.session, { agentId, epoch, taskId })
        : await releaseWorkLease(handle.session, { agentId, epoch, taskId });
    const out = { action: cmd, agentId, epoch, revision: rev, taskId };
    emitOutput(args.json, out, `${cmd} ${taskId} (epoch=${epoch}, rev=${rev})`);
    return out;
  }
  if (cmd === "clock") {
    const rev = await advanceWorkClock(handle.session, nowMs);
    const out = { nowMs, revision: rev, storePath: handle.storePath };
    emitOutput(args.json, out, `Advanced work/clock to ${nowMs} (rev ${rev})`);
    return out;
  }
  if (cmd === "friction") {
    const id = requireArg(args.targetId, "<frictionId>");
    const agentId = requireArg(args.agentId, "--agent");
    const category = requireArg(args.category, "--category");
    const summary = requireArg(args.summary, "--summary");
    const rev = await recordWorkFriction(handle.session, {
      agentId,
      category,
      id,
      source: args.source,
      summary,
      turn: args.turn,
    });
    const out = { category, id, revision: rev };
    emitOutput(
      args.json,
      out,
      `Recorded friction ${id} [${category}] (rev ${rev})`
    );
    return out;
  }
  if (cmd === "enqueue-merge") {
    const id = requireArg(args.targetId, "<mergeItemId>");
    const branch = requireArg(args.branch, "--branch");
    const baseSha = requireArg(args.baseSha, "--base");
    const headSha = requireArg(args.headSha, "--head");
    const epoch = args.epoch ?? 1;
    const rev = await enqueueMergeItem(handle.session, {
      baseSha,
      branch,
      epoch,
      headSha,
      id,
      status: "queued",
    });
    const out = { branch, epoch, id, revision: rev };
    emitOutput(
      args.json,
      out,
      `Enqueued merge item ${id} (${branch}, epoch=${epoch}, rev=${rev})`
    );
    return out;
  }
  if (cmd === "status") {
    const snap = await queryQueueStatus(handle.session, handle.storePath);
    emitOutput(
      args.json,
      snap,
      `Queue (${snap.storePath}): ${snap.tasks.length} tasks | ${snap.claimable.length} claimable | ${snap.liveLeases.length} active leases | ${snap.scopeLocks.length} scope locks | ${snap.mergeItems.length} merge items`
    );
    return snap;
  }
  if (cmd === "pull") {
    const taskId = requireArg(args.targetId, "<taskId>");
    const pulled = await Effect.runPromise(
      queryWorkTaskPull(handle.session, taskId)
    );
    emitOutput(
      args.json,
      pulled,
      `Pulled task ${taskId} (rev=${pulled.revision}, found=${pulled.entity !== null})`
    );
    return pulled;
  }
  if (cmd === "since") {
    const sinceOut = await Effect.runPromise(
      queryWorkChangesSince(handle.session, args.sinceTx ?? 0)
    );
    emitOutput(
      args.json,
      sinceOut,
      `Changes since tx ${sinceOut.cutoffTx} (latestTx=${sinceOut.latestTx}): ${sinceOut.tasks.length} task(s)`
    );
    return sinceOut;
  }
  throw new Error(`Unknown queue command: ${cmd}`);
};

/** Executes bun run queue subcommands against the shared SQLite Project DB and always closes the store. */
export const runQueueCli = async (args: QueueCliOptions): Promise<unknown> => {
  if (args.unknownFlags.length > 0) {
    console.error(`Unknown option(s): ${args.unknownFlags.join(", ")}`);
    console.error(QUEUE_CLI_USAGE);
    process.exit(2);
  }
  if (args.help || args.command === "") {
    process.stdout.write(QUEUE_CLI_USAGE);
    return undefined;
  }
  const repoRoot = args.repoRoot ?? REPOSITORY;
  if (args.command === "compact") {
    const out = await compactSharedQueue(repoRoot, args.storePath);
    emitOutput(
      args.json,
      out,
      `Compacted queue (${out.storePath}) at rev ${out.checkpointRevision}: ${out.beforeBytes} -> ${out.afterBytes} bytes (deleted ${out.deletedWalObjects} WAL, ${out.deletedManifests} manifests, ${out.deletedBlocks} blocks)`
    );
    return out;
  }
  if (args.command === "watch") {
    const intervalMs = clampWatchIntervalMs(args.intervalMs ?? 2000);
    const maxTicks =
      args.iterations !== undefined && args.iterations > 0
        ? Math.floor(args.iterations)
        : 0;
    const frames: QueueStatusSnapshot[] = [];
    let tick = 0;
    let reactiveDeltas = 0;
    const watchHandle = await openSharedQueueSession(repoRoot, args.storePath, {
      forceDirect: true,
      readOnly: true,
    });
    let stopWatcher = undefined as (() => void) | undefined;
    try {
      if (watchHandle.session.database.relations.has("work/task")) {
        const watched = await Effect.runPromise(
          watchProjectDbTasks(watchHandle.session, (delta) => {
            if (delta.added.length > 0 || delta.removed.length > 0) {
              reactiveDeltas += 1;
            }
          })
        );
        stopWatcher = watched.stop;
      }
      while (true) {
        tick += 1;
        if (tick > 1) {
          await Effect.runPromise(watchHandle.session.syncReplica());
        }
        const snap = await queryQueueStatus(
          watchHandle.session,
          watchHandle.storePath
        );
        frames.push(snap);
        if (!args.json) {
          process.stdout.write(`${formatQueueWatchFrame(snap, tick)}\n`);
        }
        if (maxTicks > 0 && tick >= maxTicks) {
          break;
        }
        await sleepWatchMs(intervalMs);
      }
    } finally {
      stopWatcher?.();
      watchHandle.close();
    }
    const watchOut = {
      frames,
      iterations: frames.length,
      reactiveDeltas,
      storePath: resolveSharedProjectDbPath(repoRoot, args.storePath),
    };
    if (args.json) {
      emitOutput(true, watchOut, "");
    }
    return watchOut;
  }
  const nowMs = args.nowMs ?? Date.now();
  if (
    args.command === "status" ||
    args.command === "pull" ||
    args.command === "since"
  ) {
    const roHandle = await openSharedQueueSession(repoRoot, args.storePath, {
      readOnly: true,
    });
    try {
      const out = await dispatchQueueCommand(roHandle, args, nowMs);
      roHandle.close();
      return out;
    } catch (err) {
      roHandle.close();
      throw err;
    }
  }
  return await withSharedQueueRetry(
    repoRoot,
    args.storePath,
    async (handle) => await dispatchQueueCommand(handle, args, nowMs)
  );
};
