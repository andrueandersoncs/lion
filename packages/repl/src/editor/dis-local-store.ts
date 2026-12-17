/**
 * Browser local-first Distributed Index Space (DIS) controller for `@lionlang/repl`:
 * - Durable IndexedDB persistence (`IndexedDBObjectStore` from `@lionlang/store/browser`)
 *   with automatic `MemoryObjectStore` fallback in non-IDB environments
 * - Offline commits, branch management, branch diffs, cryptographic `audit`,
 *   and historical commit time-travel queries via `DistributedStore` + `@lionlang/core`
 * - Live SSE server sync via `RemoteDistributedReplica` (`@lionlang/server/client`)
 */

import {
  DatalogEngine,
  defaultEnv,
  isDataVal,
  type JsonExpr,
  KernelState,
  runEval,
  saveDatabase,
  valToJson,
} from "@lionlang/core";
import {
  openRemoteReplica,
  type RemoteDistributedReplica,
} from "@lionlang/server/client";
import {
  type CommitAuditReport,
  type CommitDiff,
  type CommitRecord,
  type DistributedStore,
  type IdbFactoryLike,
  type IdbKeyRangeFactory,
  IndexedDBObjectStore,
  MemoryObjectStore,
  type ObjectStore,
  openDistributedStore,
} from "@lionlang/store/browser";
import { parseJsonExact } from "@lionlang/ui/why-answers";
import { formatOutcomeError } from "./environment";
import {
  collectParsedDeclarations,
  partitionPreservedSnapshot,
} from "./ui-helpers";
import { formatErrorMessage, type LiveServerConfig } from "./use-live-server";

export type LocalDisCommitMode = "merge" | "snapshot";

export interface LocalDisCommitSummary {
  readonly commitId: string;
  readonly parents: readonly string[];
  readonly relations: readonly string[];
  readonly timestampMs: number;
}

export interface LocalDisStreamEntry {
  readonly branch: string;
  readonly commitId: string;
  readonly epoch: number;
  readonly id: number;
  readonly receivedAt: number;
}

export interface LocalDisStateSnapshot {
  readonly activeBranch: string;
  readonly auditReport: CommitAuditReport | null;
  readonly backendKind: "indexeddb" | "memory";
  readonly branches: readonly string[];
  readonly busy: boolean;
  readonly commits: readonly LocalDisCommitSummary[];
  readonly diffReport: CommitDiff | null;
  readonly error: string | null;
  readonly headCommitId: string | null;
  readonly lastSyncSummary: string | null;
  readonly queryError: string | null;
  readonly queryResultText: string | null;
  readonly selectedCommitId: string | null;
  readonly streamError: string | null;
  readonly streamEvents: readonly LocalDisStreamEntry[];
  readonly streaming: boolean;
}

export interface LocalDisControllerOptions {
  readonly dbName?: string;
  readonly fetchFn?: typeof globalThis.fetch;
  readonly idbFactory?: IdbFactoryLike;
  readonly keyRange?: IdbKeyRangeFactory;
  readonly objectStore?: ObjectStore;
}

export interface LocalDisController {
  readonly commitDocument: (
    sourceText: string,
    mode?: LocalDisCommitMode
  ) => Promise<CommitRecord>;
  readonly createBranch: (name: string) => Promise<void>;
  readonly diffAgainstBranch: (otherBranch: string) => Promise<CommitDiff>;
  readonly dispose: () => void;
  readonly getState: () => LocalDisStateSnapshot;
  readonly querySnapshot: (
    queryText: string,
    commitId?: string | null
  ) => Promise<readonly Record<string, unknown>[]>;
  readonly refresh: () => Promise<void>;
  readonly runAudit: () => Promise<CommitAuditReport>;
  readonly selectCommit: (commitId: string | null) => void;
  readonly startStream: (config: LiveServerConfig) => Promise<void>;
  readonly stopStream: () => void;
  readonly subscribe: (listener: () => void) => () => void;
  readonly switchBranch: (name: string) => Promise<void>;
  readonly syncFromServer: (config: LiveServerConfig) => Promise<void>;
}

const MAX_STREAM_EVENTS = 40;
const MAX_HISTORY_COMMITS = 20;

const resolveBrowserObjectStore = (
  options?: LocalDisControllerOptions
): {
  readonly backendKind: "indexeddb" | "memory";
  readonly close?: () => Promise<void>;
  readonly objectStore: ObjectStore;
} => {
  if (options?.objectStore !== undefined) {
    return {
      backendKind:
        options.objectStore instanceof IndexedDBObjectStore
          ? "indexeddb"
          : "memory",
      objectStore: options.objectStore,
    };
  }
  const idbFactory =
    options?.idbFactory ??
    (typeof globalThis !== "undefined" && "indexedDB" in globalThis
      ? (globalThis.indexedDB as unknown as IdbFactoryLike | undefined)
      : undefined);
  if (idbFactory !== undefined) {
    const keyRange =
      options?.keyRange ??
      (typeof globalThis !== "undefined" && "IDBKeyRange" in globalThis
        ? (globalThis.IDBKeyRange as unknown as IdbKeyRangeFactory | undefined)
        : undefined);
    const idb = new IndexedDBObjectStore({
      dbName: options?.dbName ?? "lion-repl-dis",
      indexedDB: idbFactory,
      ...(keyRange === undefined ? {} : { keyRange }),
    });
    return {
      backendKind: "indexeddb",
      close: () => idb.close(),
      objectStore: idb,
    };
  }
  return { backendKind: "memory", objectStore: new MemoryObjectStore() };
};

const summarizeCommit = (commit: CommitRecord): LocalDisCommitSummary => ({
  commitId: commit.commitId,
  parents: commit.parents,
  relations: [...commit.relations].sort(),
  timestampMs: commit.timestampMs,
});

const evalIntoDb = (expr: JsonExpr, db: DatalogEngine): unknown => {
  const outcome = runEval(expr, defaultEnv(), new KernelState({ db }));
  if (outcome.tag !== "ok") {
    throw new Error(formatOutcomeError(outcome));
  }
  return isDataVal(outcome.value) ? valToJson(outcome.value) : null;
};

const collectBranchCommits = async (
  dis: DistributedStore,
  branch: string
): Promise<{
  readonly commits: readonly LocalDisCommitSummary[];
  readonly headId: string | undefined;
}> => {
  const headRef = await dis.getBranchHead(branch);
  const headId = headRef?.headCommitId ?? undefined;
  if (headId === undefined) {
    return { commits: [], headId: undefined };
  }
  const records = await dis.log(branch, { limit: MAX_HISTORY_COMMITS });
  return { commits: records.map(summarizeCommit), headId };
};

/** Creates a browser local-first DIS controller backed by `IndexedDBObjectStore` / `MemoryObjectStore` + `DistributedStore` + `RemoteDistributedReplica`. */
export const createLocalDisController = (
  options?: LocalDisControllerOptions
): LocalDisController => {
  const resolved = resolveBrowserObjectStore(options);
  const dis = openDistributedStore(resolved.objectStore);

  const listeners = new Set<() => void>();
  let replica: RemoteDistributedReplica | undefined;
  let replicaKey = "";
  let streamSeq = 0;
  let streamGen = 0;
  let busyCount = 0;
  let disposed = false;
  let state: LocalDisStateSnapshot = {
    activeBranch: "main",
    auditReport: null,
    backendKind: resolved.backendKind,
    branches: ["main"],
    busy: false,
    commits: [],
    diffReport: null,
    error: null,
    headCommitId: null,
    lastSyncSummary: null,
    queryError: null,
    queryResultText: null,
    selectedCommitId: null,
    streamError: null,
    streamEvents: [],
    streaming: false,
  };

  const emit = () => {
    if (disposed) {
      return;
    }
    for (const listener of listeners) {
      listener();
    }
  };
  const patch = (next: Partial<LocalDisStateSnapshot>) => {
    state = { ...state, ...next };
    emit();
  };

  const teardownReplica = (): void => {
    streamGen += 1;
    if (replica !== undefined) {
      replica.close();
      replica = undefined;
      replicaKey = "";
    }
  };

  const refresh = async (): Promise<void> => {
    if (disposed) {
      return;
    }
    const branchRefs = await dis.listBranches();
    if (disposed) {
      return;
    }
    const branches = [
      ...new Set([
        "main",
        state.activeBranch,
        ...branchRefs.map((b) => b.branch),
      ]),
    ].sort();
    const { commits, headId } = await collectBranchCommits(
      dis,
      state.activeBranch
    );
    const validSelected =
      state.selectedCommitId !== null &&
      commits.some((c) => c.commitId === state.selectedCommitId)
        ? state.selectedCommitId
        : null;
    patch({
      branches,
      commits,
      headCommitId: headId ?? null,
      selectedCommitId: validSelected,
    });
  };

  const runBusy = async <A>(work: () => Promise<A>): Promise<A> => {
    busyCount += 1;
    patch({ busy: true, error: null });
    try {
      return await work();
    } catch (error) {
      patch({ error: formatErrorMessage(error) });
      throw error;
    } finally {
      busyCount = Math.max(0, busyCount - 1);
      patch({ busy: busyCount > 0 });
    }
  };

  const ensureReplica = (
    config: LiveServerConfig
  ): RemoteDistributedReplica => {
    const baseUrl = config.baseUrl.trim() || "http://127.0.0.1:4100";
    const authToken = config.authToken.trim();
    const key = `${baseUrl}\0${authToken}\0${state.activeBranch}`;
    if (replica !== undefined && replicaKey === key) {
      return replica;
    }
    teardownReplica();
    replica = openRemoteReplica({
      ...(authToken === "" ? {} : { authToken }),
      baseUrl,
      branch: state.activeBranch,
      ...(options?.fetchFn === undefined ? {} : { fetch: options.fetchFn }),
      localObjectStore: resolved.objectStore,
    });
    replicaKey = key;
    return replica;
  };

  const commitDocument = (
    sourceText: string,
    mode: LocalDisCommitMode = "merge"
  ): Promise<CommitRecord> =>
    runBusy(async () => {
      const parsed = parseJsonExact<JsonExpr>(sourceText);
      const headRef = await dis.getBranchHead(state.activeBranch);
      const headId = headRef?.headCommitId ?? null;
      let db: DatalogEngine;
      let afterForms: readonly unknown[] = [];

      if (headId === null || mode === "snapshot") {
        db = new DatalogEngine();
      } else {
        const declared = collectParsedDeclarations(parsed);
        const existingDb = await dis.loadSnapshot(state.activeBranch);
        const overlapRelations = new Set(
          [...declared.relations].filter((n) => existingDb.schemas.has(n))
        );
        if (overlapRelations.size === 0) {
          db = existingDb;
        } else {
          db = new DatalogEngine();
          const snapProgram = saveDatabase(existingDb);
          const partitioned = partitionPreservedSnapshot(snapProgram, {
            allNames: overlapRelations,
            relations: overlapRelations,
          });
          afterForms = partitioned.after;
          if (partitioned.before.length > 0) {
            evalIntoDb(["begin", ...(partitioned.before as JsonExpr[])], db);
          }
        }
      }

      evalIntoDb(parsed, db);
      if (afterForms.length > 0) {
        evalIntoDb(["begin", ...(afterForms as JsonExpr[])], db);
      }

      await reconcileBranchEpoch(state.activeBranch);
      const commit = await dis.commit(state.activeBranch, db);
      patch({ auditReport: null, diffReport: null });
      await refresh();
      return commit;
    });

  const createBranch = (name: string): Promise<void> =>
    runBusy(async () => {
      const target = name.trim();
      if (target === "") {
        throw new Error("Branch name must not be empty.");
      }
      const headRef = await dis.getBranchHead(state.activeBranch);
      await dis.createBranch(
        target,
        headRef?.headCommitId ? state.activeBranch : undefined
      );
      teardownReplica();
      patch({
        activeBranch: target,
        auditReport: null,
        diffReport: null,
        selectedCommitId: null,
        streaming: false,
      });
      await refresh();
    });

  const switchBranch = (name: string): Promise<void> =>
    runBusy(async () => {
      const target = name.trim() || "main";
      teardownReplica();
      patch({
        activeBranch: target,
        auditReport: null,
        diffReport: null,
        selectedCommitId: null,
        streaming: false,
      });
      await refresh();
    });

  const diffAgainstBranch = (otherBranch: string): Promise<CommitDiff> =>
    runBusy(async () => {
      const target = otherBranch.trim();
      if (target === "") {
        throw new Error("Target branch name must not be empty.");
      }
      const diff = await dis.diff(target, state.activeBranch);
      patch({ diffReport: diff });
      return diff;
    });

  const runAudit = (): Promise<CommitAuditReport> =>
    runBusy(async () => {
      const headRef = await dis.getBranchHead(state.activeBranch);
      const headId = headRef?.headCommitId ?? null;
      if (headId === null) {
        throw new Error(
          `Branch "${state.activeBranch}" has no commits to audit.`
        );
      }
      const report = await dis.audit(headId, { deep: true });
      patch({ auditReport: report });
      return report;
    });

  const querySnapshot = async (
    queryText: string,
    commitId?: string | null
  ): Promise<readonly Record<string, unknown>[]> => {
    patch({ queryError: null });
    try {
      const parsedGoal = parseJsonExact<JsonExpr>(queryText);
      const headRef = await dis.getBranchHead(state.activeBranch);
      const targetId =
        commitId ?? state.selectedCommitId ?? headRef?.headCommitId ?? null;
      if (targetId === null) {
        throw new Error(
          `Branch "${state.activeBranch}" has no commits yet. Commit a document or sync from a server first.`
        );
      }
      const db = await dis.loadSnapshot(targetId);
      const queryExpr: JsonExpr =
        Array.isArray(parsedGoal) && parsedGoal[0] === "query"
          ? parsedGoal
          : ["query", parsedGoal];
      const raw = evalIntoDb(queryExpr, db);
      const rows = Array.isArray(raw)
        ? (raw as readonly Record<string, unknown>[])
        : [];
      patch({ queryResultText: JSON.stringify(rows, null, 2) });
      return rows;
    } catch (error) {
      patch({ queryError: formatErrorMessage(error) });
      throw error;
    }
  };

  const reconcileBranchEpoch = async (branch: string): Promise<void> => {
    const headRef = await dis.getBranchHead(branch);
    if (headRef === undefined) {
      return;
    }
    const encBranch = encodeURIComponent(branch);
    const epochPrefix = `${dis.prefix}refs/epochs/${encBranch}/`;
    const keys = await resolved.objectStore.list(epochPrefix);
    let maxEpoch = headRef.epoch;
    for (const key of keys) {
      const match = /\/(\d+)\.json$/.exec(key);
      if (match?.[1] !== undefined) {
        const parsed = Number.parseInt(match[1], 10);
        if (Number.isFinite(parsed) && parsed > maxEpoch) {
          maxEpoch = parsed;
        }
      }
    }
    if (maxEpoch > headRef.epoch) {
      const updated = { ...headRef, epoch: maxEpoch };
      await resolved.objectStore.put(
        `${dis.prefix}refs/heads/${encBranch}.json`,
        new TextEncoder().encode(JSON.stringify(updated))
      );
    }
  };

  const syncFromServer = (config: LiveServerConfig): Promise<void> =>
    runBusy(async () => {
      const active = ensureReplica(config);
      const report = await active.sync();
      await reconcileBranchEpoch(state.activeBranch);
      await refresh();
      patch({
        lastSyncSummary: `Synced ${report.branch} (${(report.headCommitId ?? "empty").slice(0, 12)}, +${report.transferredCommits} commits, +${report.transferredSnapshots} snapshots)`,
      });
    });

  const startStream = async (config: LiveServerConfig): Promise<void> => {
    if (disposed) {
      return;
    }
    patch({ streamError: null });
    const active = ensureReplica(config);
    streamGen += 1;
    const myGen = streamGen;
    try {
      await active.startStream({
        onError: (err) => {
          if (disposed || myGen !== streamGen) {
            return;
          }
          patch({
            streamError: formatErrorMessage(err),
            streaming: false,
          });
        },
        onEvent: (event) => {
          if (disposed || myGen !== streamGen) {
            return;
          }
          streamSeq += 1;
          const entry: LocalDisStreamEntry = {
            branch: event.branch,
            commitId: event.commitId,
            epoch: event.epoch,
            id: streamSeq,
            receivedAt: Date.now(),
          };
          patch({
            streamEvents: [entry, ...state.streamEvents].slice(
              0,
              MAX_STREAM_EVENTS
            ),
          });
          refresh().catch((err) => {
            if (!disposed) {
              patch({ streamError: formatErrorMessage(err) });
            }
          });
        },
      });
    } catch (err) {
      if (disposed || myGen !== streamGen) {
        return;
      }
      patch({
        streamError: formatErrorMessage(err),
        streaming: false,
      });
      throw err;
    }
    if (disposed || myGen !== streamGen) {
      return;
    }
    patch({ streaming: true });
    await syncFromServer(config).catch(() => undefined);
  };

  const stopStream = (): void => {
    streamGen += 1;
    replica?.stopStream();
    patch({ streaming: false });
  };

  const selectCommit = (commitId: string | null): void => {
    patch({ selectedCommitId: commitId });
  };

  const dispose = (): void => {
    disposed = true;
    teardownReplica();
    listeners.clear();
    resolved.close?.().catch(() => undefined);
  };

  return {
    commitDocument,
    createBranch,
    diffAgainstBranch,
    dispose,
    getState: () => state,
    querySnapshot,
    refresh,
    runAudit,
    selectCommit,
    startStream,
    stopStream,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    switchBranch,
    syncFromServer,
  };
};
