/**
 * Durable GC lease roots (`pin`, `checkpoint`, `ref`, `renew`, `assertLive`, `release`, `reapExpired`) and fail-closed mark-and-sweep GC for `DistributedStore`.
 */

import { Effect } from "effect";
import type { LogicError } from "@/errors/evaluation";
import { dbApiError } from "@/logic/datomic";
import type { DistributedStore } from "@/logic/distributed";
import {
  computeRenewalIntervalMs,
  isGcRootExpired,
} from "@/logic/distributed-kernel";
import type { CommitRecord } from "@/logic/distributed-types";
import { readJsonObject, writeJsonObject } from "@/logic/object-store";
import { collectProllyBlockHashes } from "@/logic/prolly";

export type GcRootKind = "checkpoint" | "pin" | "ref";

export interface GcRootRecord {
  readonly commitId: string;
  readonly createdAtMs: number;
  readonly expiresAtMs: number;
  readonly holder?: string;
  readonly id: string;
  readonly kind: GcRootKind;
  readonly renewalIntervalMs: number;
  readonly ttlMs: number;
}

export interface GcRootAcquireOptions {
  readonly holder?: string;
  readonly id?: string;
  readonly nowMs?: number;
  readonly ttlMs?: number;
}

export interface DisGcOptions {
  readonly dryRun?: boolean;
  readonly extraKeepCommits?: readonly string[];
  /** Grace period past a GC root's `expiresAtMs` before reaping (default 60_000 ms). */
  readonly graceMs?: number;
  /** Maximum ancestor depth kept per live branch (default `Number.POSITIVE_INFINITY`; `1` keeps only branch heads). */
  readonly maxHistoryDepth?: number;
  readonly nowMs?: number;
  /** Minimum age of an unreferenced orphan object before deletion (default 0). */
  readonly orphanGraceMs?: number;
}

export interface DisGcReport {
  readonly deletedBlocks: number;
  readonly deletedCommits: number;
  readonly dryRun: boolean;
  readonly liveBlocks: number;
  readonly liveCommits: number;
  readonly reapedRoots: number;
  readonly retainedRoots: number;
}

const DEFAULT_TTL_MS = 5 * 60 * 1000;
const DEFAULT_GRACE_MS = 60 * 1000;

const isValidGcRootId = (id: string): boolean =>
  id.length > 0 &&
  !id.includes("/") &&
  !id.includes("\\") &&
  !id.includes("\0") &&
  id !== "." &&
  !id.includes("..");

/** Durable object-store GC lease root manager protecting active readers, pins, and checkpoints from concurrent GC. */
export class DurableGcRoots {
  private readonly store: DistributedStore;

  constructor(store: DistributedStore) {
    this.store = store;
  }

  private rootPrefix(): string {
    return `${this.store.prefix}gc-roots/`;
  }

  private rootPath(id: string): string {
    return `${this.rootPrefix()}${id}.json`;
  }

  private acquire(
    kind: GcRootKind,
    branchOrCommitId: string,
    options: GcRootAcquireOptions = {}
  ): Effect.Effect<GcRootRecord, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const commit = yield* this.store.resolveRef(branchOrCommitId);
      const now = options.nowMs ?? Date.now();
      const ttlMs = Math.max(1000, options.ttlMs ?? DEFAULT_TTL_MS);
      const id =
        options.id ??
        `${kind}-${now}-${Math.random().toString(36).slice(2, 10)}`;
      if (!isValidGcRootId(id)) {
        return yield* dbApiError("dis/gc-roots", "invalid root id", id);
      }
      const record: GcRootRecord = {
        commitId: commit.commitId,
        createdAtMs: now,
        expiresAtMs: now + ttlMs,
        ...(options.holder === undefined ? {} : { holder: options.holder }),
        id,
        kind,
        renewalIntervalMs: computeRenewalIntervalMs(ttlMs),
        ttlMs,
      };
      yield* writeJsonObject(this.store.objectStore, this.rootPath(id), record);
      return record;
    });
  }

  pin(
    branchOrCommitId: string,
    options?: GcRootAcquireOptions
  ): Effect.Effect<GcRootRecord, LogicError> {
    return this.acquire("pin", branchOrCommitId, options);
  }

  checkpoint(
    branchOrCommitId: string,
    options?: GcRootAcquireOptions
  ): Effect.Effect<GcRootRecord, LogicError> {
    return this.acquire("checkpoint", branchOrCommitId, options);
  }

  ref(
    branchOrCommitId: string,
    options?: GcRootAcquireOptions
  ): Effect.Effect<GcRootRecord, LogicError> {
    return this.acquire("ref", branchOrCommitId, options);
  }

  /** Renews an existing lease root, extending `expiresAtMs = now + ttlMs`. */
  renew(
    id: string,
    options: { readonly nowMs?: number; readonly ttlMs?: number } = {}
  ): Effect.Effect<GcRootRecord, LogicError> {
    return Effect.gen({ self: this }, function* () {
      if (!isValidGcRootId(id)) {
        return yield* dbApiError("dis/gc-roots", "invalid root id", id);
      }
      const existing = yield* readJsonObject<GcRootRecord>(
        this.store.objectStore,
        this.rootPath(id),
        `gc root ${id}`
      );
      if (existing === undefined) {
        return yield* dbApiError("dis/gc-roots", "missing root", id);
      }
      const now = options.nowMs ?? Date.now();
      const ttlMs = Math.max(1000, options.ttlMs ?? existing.ttlMs);
      const updated: GcRootRecord = {
        ...existing,
        expiresAtMs: now + ttlMs,
        renewalIntervalMs: computeRenewalIntervalMs(ttlMs),
        ttlMs,
      };
      yield* writeJsonObject(
        this.store.objectStore,
        this.rootPath(id),
        updated
      );
      return updated;
    });
  }

  /** Verifies that lease root `id` still exists, has not expired past `graceMs`, and its pinned commit is intact. */
  assertLive(
    id: string,
    options: { readonly graceMs?: number; readonly nowMs?: number } = {}
  ): Effect.Effect<GcRootRecord, LogicError> {
    return Effect.gen({ self: this }, function* () {
      if (!isValidGcRootId(id)) {
        return yield* dbApiError("dis/gc-roots", "invalid root id", id);
      }
      const rec = yield* readJsonObject<GcRootRecord>(
        this.store.objectStore,
        this.rootPath(id),
        `gc root ${id}`
      );
      if (rec === undefined) {
        return yield* dbApiError(
          "dis/gc-roots",
          "released or missing root",
          id
        );
      }
      const now = options.nowMs ?? Date.now();
      const grace = options.graceMs ?? 0;
      if (isGcRootExpired(now, rec.expiresAtMs, grace)) {
        return yield* dbApiError("dis/gc-roots", "expired root", id);
      }
      yield* this.store.getCommit(rec.commitId);
      return rec;
    });
  }

  /** Explicitly releases a GC root so future GC sweeps can reclaim unreferenced commits/blocks. */
  release(id: string): Effect.Effect<void, LogicError> {
    if (!isValidGcRootId(id)) {
      return dbApiError("dis/gc-roots", "invalid root id", id);
    }
    return this.store.objectStore.delete(this.rootPath(id));
  }

  /** Lists all stored GC roots (failing closed if any root file is unreadable/corrupt). */
  list(): Effect.Effect<readonly GcRootRecord[], LogicError> {
    return Effect.gen({ self: this }, function* () {
      const files = yield* this.store.objectStore.list(this.rootPrefix());
      const out: GcRootRecord[] = [];
      for (const path of files) {
        const rec = yield* readJsonObject<GcRootRecord>(
          this.store.objectStore,
          path,
          `gc root ${path}`
        );
        if (rec === undefined) {
          return yield* dbApiError("dis/gc-roots", "corrupt root", path);
        }
        out.push(rec);
      }
      return out;
    });
  }

  /** Reaps roots whose `expiresAtMs + graceMs < nowMs` and returns the count reaped. */
  reapExpired(
    options: { readonly graceMs?: number; readonly nowMs?: number } = {}
  ): Effect.Effect<number, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const now = options.nowMs ?? Date.now();
      const grace = options.graceMs ?? DEFAULT_GRACE_MS;
      const all = yield* this.list();
      let reaped = 0;
      for (const rec of all) {
        if (isGcRootExpired(now, rec.expiresAtMs, grace)) {
          yield* this.release(rec.id);
          reaped += 1;
        }
      }
      return reaped;
    });
  }
}

const markCommitReachable = (
  store: DistributedStore,
  startCommitId: string,
  maxDepth: number,
  minDepthSeen: Map<string, number>,
  liveCommits: Set<string>,
  liveBlocks: Set<string>
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    const queue: (readonly [string, number])[] = [[startCommitId, 0]];
    while (queue.length > 0) {
      const [cid, depth] = queue.shift() as readonly [string, number];
      const prevDepth = minDepthSeen.get(cid);
      if (
        depth >= maxDepth ||
        (prevDepth !== undefined && prevDepth <= depth)
      ) {
        continue;
      }
      const alreadyMarked = liveCommits.has(cid);
      const commit: CommitRecord = yield* store.getCommit(cid);
      minDepthSeen.set(cid, depth);
      liveCommits.add(cid);
      if (!alreadyMarked) {
        yield* collectProllyBlockHashes(
          commit.structureRoot,
          store.rawBlockStore,
          liveBlocks
        );
        for (const relRoot of Object.values(commit.relationRoots)) {
          yield* collectProllyBlockHashes(
            relRoot,
            store.rawBlockStore,
            liveBlocks
          );
        }
      }
      for (const pid of commit.parents) {
        const nextDepth = depth + 1;
        const pSeen = minDepthSeen.get(pid);
        if (
          nextDepth < maxDepth &&
          (pSeen === undefined || pSeen > nextDepth)
        ) {
          queue.push([pid, nextDepth]);
        }
      }
    }
  });

const extractIdFromJsonPath = (path: string, prefix: string): string => {
  const rest = path.slice(prefix.length);
  return rest.endsWith(".json") ? rest.slice(0, -5) : rest;
};

const isOldEnoughToSweep = (
  store: DistributedStore,
  path: string,
  now: number,
  orphanGraceMs: number
): Effect.Effect<boolean, LogicError> =>
  Effect.gen(function* () {
    if (orphanGraceMs <= 0 || store.objectStore.stat === undefined) {
      return true;
    }
    const st = yield* store.objectStore.stat(path);
    return st === undefined || now - st.modifiedAtMs >= orphanGraceMs;
  });

const sweepUnmarkedPrefix = (
  store: DistributedStore,
  prefix: string,
  liveIds: ReadonlySet<string>,
  now: number,
  orphanGraceMs: number,
  dryRun: boolean
): Effect.Effect<number, LogicError> =>
  Effect.gen(function* () {
    const files = yield* store.objectStore.list(prefix);
    let deleted = 0;
    for (const path of files) {
      const id = extractIdFromJsonPath(path, prefix);
      if (
        !liveIds.has(id) &&
        (yield* isOldEnoughToSweep(store, path, now, orphanGraceMs))
      ) {
        deleted += 1;
        if (!dryRun) {
          yield* store.objectStore.delete(path);
        }
      }
    }
    return deleted;
  });

const markDurableRoots = (
  store: DistributedStore,
  rootsMgr: DurableGcRoots,
  allRoots: readonly GcRootRecord[],
  now: number,
  graceMs: number,
  maxDepth: number,
  dryRun: boolean,
  minDepthSeen: Map<string, number>,
  liveCommits: Set<string>,
  liveBlocks: Set<string>
): Effect.Effect<
  { readonly reapedRoots: number; readonly retainedRoots: number },
  LogicError
> =>
  Effect.gen(function* () {
    let retainedRoots = 0;
    let reapedRoots = 0;
    for (const rec of allRoots) {
      if (isGcRootExpired(now, rec.expiresAtMs, graceMs)) {
        reapedRoots += 1;
        if (!dryRun) {
          yield* rootsMgr.release(rec.id);
        }
      } else {
        retainedRoots += 1;
        yield* markCommitReachable(
          store,
          rec.commitId,
          maxDepth,
          minDepthSeen,
          liveCommits,
          liveBlocks
        );
      }
    }
    return { reapedRoots, retainedRoots };
  });

/** Fail-closed mark-and-sweep GC over a `DistributedStore`. Refuses to sweep if the branch registry, any live branch, or any unexpired GC root is unreadable. */
export const gcDistributedStore = (
  store: DistributedStore,
  options: DisGcOptions = {}
): Effect.Effect<DisGcReport, LogicError> =>
  Effect.gen(function* () {
    const now = options.nowMs ?? Date.now();
    const graceMs = options.graceMs ?? DEFAULT_GRACE_MS;
    const orphanGraceMs = options.orphanGraceMs ?? 0;
    const maxDepth = Math.max(
      1,
      options.maxHistoryDepth ?? Number.POSITIVE_INFINITY
    );
    const dryRun = options.dryRun ?? false;
    const rootsMgr = new DurableGcRoots(store);
    const registry = yield* store.readBranchRegistry();
    const allRoots = yield* rootsMgr.list();

    const minDepthSeen = new Map<string, number>();
    const liveCommits = new Set<string>();
    const liveBlocks = new Set<string>();
    for (const headId of Object.values(registry.branches)) {
      yield* markCommitReachable(
        store,
        headId,
        maxDepth,
        minDepthSeen,
        liveCommits,
        liveBlocks
      );
    }
    const { reapedRoots, retainedRoots } = yield* markDurableRoots(
      store,
      rootsMgr,
      allRoots,
      now,
      graceMs,
      maxDepth,
      dryRun,
      minDepthSeen,
      liveCommits,
      liveBlocks
    );
    for (const extra of options.extraKeepCommits ?? []) {
      yield* markCommitReachable(
        store,
        extra,
        maxDepth,
        minDepthSeen,
        liveCommits,
        liveBlocks
      );
    }
    const deletedCommits = yield* sweepUnmarkedPrefix(
      store,
      `${store.prefix}commits/`,
      liveCommits,
      now,
      orphanGraceMs,
      dryRun
    );
    const deletedBlocks = yield* sweepUnmarkedPrefix(
      store,
      `${store.prefix}blocks/`,
      liveBlocks,
      now,
      orphanGraceMs,
      dryRun
    );
    if (!dryRun && deletedBlocks > 0) {
      store.blockStore.clear();
    }
    return {
      deletedBlocks,
      deletedCommits,
      dryRun,
      liveBlocks: liveBlocks.size,
      liveCommits: liveCommits.size,
      reapedRoots,
      retainedRoots,
    };
  });
