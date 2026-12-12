/**
 * Browser local-first Distributed Index Space (DIS) controller for `@lionlang/repl`:
 * - Durable IndexedDB persistence (`IndexedDBObjectStore` from `@lionlang/store/browser`) with automatic in-memory fallback in non-IDB environments
 * - Multi-tier read caching via `TieredBlockStore` (L1 `CachedBlockStore` -> L2 `ObjectStoreBlockStore`)
 * - Offline commits, branch management, branch diffs, cryptographic `verifyCommitChain`, and historical commit time-travel queries via `DistributedSnapshot`
 * - Live SSE server sync via `RemoteDistributedReplica` (`@lionlang/server/client`) over `/v1/dis/events/stream`
 */

import { readJson, run, stringifyWire } from "@lionlang/core/evaluation";
import {
  CachedBlockStore,
  type CommitAuditReport,
  type CommitDiffReport,
  type CommitRecord,
  DistributedSnapshot,
  type DistributedStore,
  LogicDatabase,
  MemoryObjectStore,
  type ObjectStore,
  ObjectStoreBlockStore,
  openDistributedStore,
  type SyncCommitEvent,
  saveDatabase,
  TieredBlockStore,
} from "@lionlang/core/logic";
import { safeStdlib } from "@lionlang/core/modules";
import {
  openRemoteReplica,
  type RemoteDistributedReplica,
} from "@lionlang/server/client";
import {
  type IdbFactoryLike,
  type IdbKeyRangeFactory,
  IndexedDBObjectStore,
} from "@lionlang/store/browser";
import { Effect } from "effect";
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
  readonly diffReport: CommitDiffReport | null;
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
  readonly diffAgainstBranch: (
    otherBranch: string
  ) => Promise<CommitDiffReport>;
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

const parseWireLionJson = (text: string): Promise<unknown> =>
  Effect.runPromise(readJson(text));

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
  relations: Object.keys(commit.relationRoots).sort(),
  timestampMs: commit.timestampMs,
});

const formatWireJson = (value: unknown): string => {
  try {
    return JSON.stringify(JSON.parse(stringifyWire(value)), null, 2);
  } catch {
    return JSON.stringify(value, null, 2);
  }
};

const collectBranchCommits = async (
  dis: DistributedStore,
  branch: string
): Promise<{
  readonly commits: readonly LocalDisCommitSummary[];
  readonly headId: string | undefined;
}> => {
  const headId = await Effect.runPromise(dis.branchHead(branch));
  if (headId === undefined) {
    return { commits: [], headId: undefined };
  }
  const records = await Effect.runPromise(
    dis.branchHistory(branch, MAX_HISTORY_COMMITS)
  );
  return { commits: records.map(summarizeCommit), headId };
};

/** Creates a browser local-first DIS controller backed by `IndexedDBObjectStore` + `TieredBlockStore` + `RemoteDistributedReplica`. */
export const createLocalDisController = (
  options?: LocalDisControllerOptions
): LocalDisController => {
  const resolved = resolveBrowserObjectStore(options);
  const dis = openDistributedStore(resolved.objectStore);
  const l2Blocks = new ObjectStoreBlockStore(
    resolved.objectStore,
    `${dis.prefix}blocks/`
  );
  const l1Cache = new CachedBlockStore(l2Blocks, 256);
  const tieredBlocks = new TieredBlockStore({
    cold: l2Blocks,
    hot: l1Cache,
    warm: l2Blocks,
  });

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
    const branchMap = await Effect.runPromise(dis.listBranches());
    if (disposed) {
      return;
    }
    const branches = [
      ...new Set(["main", state.activeBranch, ...Object.keys(branchMap)]),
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
      const parsed = await parseWireLionJson(sourceText);
      const headId = await Effect.runPromise(
        dis.branchHead(state.activeBranch)
      );
      let db: LogicDatabase;
      let afterForms: readonly unknown[] = [];
      if (headId === undefined || mode === "snapshot") {
        db = new LogicDatabase();
      } else {
        const declared = collectParsedDeclarations(parsed);
        const existingDb = await Effect.runPromise(
          dis.branchAsDb(state.activeBranch)
        );
        const overlapRelations = new Set(
          [...declared.relations].filter((n) => existingDb.relations.has(n))
        );
        const overlapSchemas = new Set(
          [...declared.schemas].filter((n) => existingDb.schemas.has(n))
        );
        const overlapDefines = new Set(
          [...declared.defines].filter((n) => existingDb.definitions.has(n))
        );
        const overlap = {
          allNames: new Set([
            ...overlapRelations,
            ...overlapSchemas,
            ...overlapDefines,
          ]),
          defines: overlapDefines,
          relations: overlapRelations,
          schemas: overlapSchemas,
        };
        if (overlap.allNames.size === 0) {
          db = existingDb;
        } else {
          db = new LogicDatabase();
          const snapProgram = await Effect.runPromise(
            saveDatabase(existingDb, {
              isBound: (name) =>
                name in safeStdlib || declared.allNames.has(name),
            })
          );
          const partitioned = partitionPreservedSnapshot(snapProgram, overlap);
          afterForms = partitioned.after;
          if (partitioned.before.length > 0) {
            await Effect.runPromise(
              run(["begin", ...partitioned.before], safeStdlib, {
                database: db,
              })
            );
          }
        }
      }
      await Effect.runPromise(run(parsed, safeStdlib, { database: db }));
      if (afterForms.length > 0) {
        await Effect.runPromise(
          run(["begin", ...afterForms], safeStdlib, { database: db })
        );
      }
      const commit = await Effect.runPromise(
        dis.commit(db, { branch: state.activeBranch })
      );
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
      await Effect.runPromise(dis.branch(state.activeBranch, target));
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

  const diffAgainstBranch = (otherBranch: string): Promise<CommitDiffReport> =>
    runBusy(async () => {
      const target = otherBranch.trim();
      if (target === "") {
        throw new Error("Target branch name must not be empty.");
      }
      const diff = await Effect.runPromise(
        dis.diffCommits(target, state.activeBranch)
      );
      patch({ diffReport: diff });
      return diff;
    });

  const runAudit = (): Promise<CommitAuditReport> =>
    runBusy(async () => {
      const headId = await Effect.runPromise(
        dis.branchHead(state.activeBranch)
      );
      if (headId === undefined) {
        throw new Error(
          `Branch "${state.activeBranch}" has no commits to audit.`
        );
      }
      const report = await Effect.runPromise(
        dis.verifyCommitChain(headId, { deep: true })
      );
      patch({ auditReport: report });
      return report;
    });

  const querySnapshot = async (
    queryText: string,
    commitId?: string | null
  ): Promise<readonly Record<string, unknown>[]> => {
    patch({ queryError: null });
    try {
      const goal = await parseWireLionJson(queryText);
      const targetId =
        commitId ??
        state.selectedCommitId ??
        (await Effect.runPromise(dis.branchHead(state.activeBranch)));
      if (targetId === undefined) {
        throw new Error(
          `Branch "${state.activeBranch}" has no commits yet. Commit a document or sync from a server first.`
        );
      }
      const commit = await Effect.runPromise(dis.getCommit(targetId));
      const snap = new DistributedSnapshot(commit, tieredBlocks, safeStdlib);
      const rows = (await Effect.runPromise(
        snap.query(goal)
      )) as readonly Record<string, unknown>[];
      patch({ queryResultText: formatWireJson(rows) });
      return rows;
    } catch (error) {
      patch({ queryError: formatErrorMessage(error) });
      throw error;
    }
  };

  const syncFromServer = (config: LiveServerConfig): Promise<void> =>
    runBusy(async () => {
      const active = ensureReplica(config);
      const report = await active.sync();
      await refresh();
      patch({
        lastSyncSummary: `Synced ${report.branch} (${report.headCommitId.slice(0, 12)}, +${report.transferredCommits} commits, +${report.transferredBlocks} blocks)`,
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
        onEvent: (event: SyncCommitEvent) => {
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
