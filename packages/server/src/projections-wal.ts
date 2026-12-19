/**
 * Published epoch-ref WAL window scanner and snapshot-diff datom extractor for
 * watermark-gated projections backed by `@lionlang/store`'s `DistributedStore`.
 */

import { DatalogEngine } from "@lionlang/core";
import type { BranchRef, DistributedStore } from "@lionlang/store/browser";
import { ApiError } from "./http-utils.ts";
import {
  canAdvanceChunkKey,
  isWalEntryInWatermarkWindow,
  shouldInspectWalChunk,
} from "./projections-kernel.ts";
import {
  type ProjectionDatom,
  type ProjectionWalCursor,
  parseSeqFromWalPath,
} from "./projections-types.ts";
import {
  assertCommitScopeDomain,
  assertResolvedCommitScope,
} from "./session-scope.ts";
import { readJsonObject } from "./wire.ts";

export interface ProjectionWalEntry {
  readonly commitId: string | null;
  readonly key: string;
  readonly revision: number;
  readonly timestampMs: number;
}

export interface WalWindowReadResult {
  readonly entries: readonly ProjectionWalEntry[];
  readonly nextCursor: ProjectionWalCursor;
}

const CANONICAL_EPOCH_FILE_RE = /^\d{12}\.json$/;

export const epochRefPrefix = (
  store: DistributedStore,
  branch: string
): string => `${store.prefix}refs/epochs/${encodeURIComponent(branch)}/`;

export const epochRefPath = (
  store: DistributedStore,
  branch: string,
  seq: number
): string =>
  `${epochRefPrefix(store, branch)}${String(seq).padStart(12, "0")}.json`;

/** Loads a `DatalogEngine` snapshot at a specific published epoch revision. */
export const loadDatabaseAtEpoch = async (
  store: DistributedStore,
  branch: string,
  targetRevision: number,
  liveDb: DatalogEngine,
  liveRevision: number,
  scopeDomain?: string
): Promise<DatalogEngine> => {
  if (targetRevision <= 0) {
    return new DatalogEngine();
  }
  if (scopeDomain === undefined && targetRevision === liveRevision) {
    return liveDb;
  }
  const ref = await readJsonObject<BranchRef>(
    store.objectStore,
    epochRefPath(store, branch, targetRevision),
    `epoch ref ${branch}@${targetRevision}`
  );
  if (scopeDomain !== undefined) {
    const head =
      ref === undefined ? await store.getBranchHead(branch) : undefined;
    const commitId =
      ref === undefined
        ? head !== undefined && head.epoch === targetRevision
          ? head.headCommitId
          : null
        : ref.headCommitId;
    if (commitId === null) {
      throw new ApiError({
        code: "forbidden",
        details: { branch, expected: scopeDomain, targetRevision },
        message: `Projection history at ${branch}@${targetRevision} has no verified commit for scopeDomain "${scopeDomain}".`,
        tag: "PermissionError",
      });
    }
    await assertResolvedCommitScope(store, scopeDomain, commitId);
    return store.loadSnapshot(commitId);
  }
  if (targetRevision === liveRevision) {
    return liveDb;
  }
  if (ref === undefined) {
    throw new Error(
      `Projection history is unavailable at revision ${targetRevision}. Backfill from a current snapshot.`
    );
  }
  if (ref.headCommitId === null) {
    return new DatalogEngine();
  }
  return store.loadSnapshot(ref.headCommitId);
};

/**
 * Reads ONLY canonical published epoch refs within `(cursor.lastSeq, watermark]`.
 * Rejects non-contiguous or GC-collected history and ignores orphan keys.
 */
export const readWalWindowUpToWatermark = async (
  store: DistributedStore,
  branch: string,
  cursor: ProjectionWalCursor,
  watermark: number,
  scopeDomain?: string
): Promise<WalWindowReadResult> => {
  if (watermark <= cursor.lastSeq) {
    return { entries: [], nextCursor: cursor };
  }
  const prefix = epochRefPrefix(store, branch);
  const allKeys = await store.objectStore.list(prefix);
  const entries: ProjectionWalEntry[] = [];
  let lastChunkKey = cursor.lastChunkKey;

  for (const key of allKeys) {
    const file = key.slice(prefix.length);
    if (!CANONICAL_EPOCH_FILE_RE.test(file)) {
      continue;
    }
    const seq = parseSeqFromWalPath(key);
    if (
      !(
        shouldInspectWalChunk(seq, cursor.lastSeq, key > cursor.lastChunkKey) &&
        isWalEntryInWatermarkWindow(seq, cursor.lastSeq, watermark)
      )
    ) {
      continue;
    }
    const ref = await readJsonObject<BranchRef>(
      store.objectStore,
      key,
      `epoch ref ${key}`
    );
    if (ref === undefined || ref.epoch !== seq || ref.branch !== branch) {
      continue;
    }
    if (ref.headCommitId !== null) {
      const commit = await store.getCommit(ref.headCommitId);
      if (commit === undefined) {
        throw new Error(
          "Projection history is unavailable. Backfill from a current snapshot."
        );
      }
      assertCommitScopeDomain(scopeDomain, commit);
    }
    entries.push({
      commitId: ref.headCommitId,
      key,
      revision: seq,
      timestampMs: ref.updatedAtMs,
    });
    if (canAdvanceChunkKey(seq, watermark)) {
      lastChunkKey = key;
    }
  }

  entries.sort((a, b) => a.revision - b.revision);
  let lastSeq = cursor.lastSeq;
  for (const entry of entries) {
    if (entry.revision !== lastSeq + 1) {
      throw new Error(
        "Projection history is not contiguous. Backfill from a current snapshot."
      );
    }
    lastSeq = entry.revision;
  }
  if (lastSeq !== watermark) {
    throw new Error(
      "Projection history is unavailable. Backfill from a current snapshot."
    );
  }
  return { entries, nextCursor: { lastChunkKey, lastSeq } };
};

/** Diffs active base facts across consecutive epochs in `entries` to emit `ProjectionDatom` deltas. */
export const computeWindowDatoms = async (
  store: DistributedStore,
  branch: string,
  prevSeq: number,
  entries: readonly ProjectionWalEntry[],
  liveDb: DatalogEngine,
  liveRevision: number,
  scopeDomain?: string
): Promise<{
  readonly changedDatoms: readonly ProjectionDatom[];
  readonly dbAtWatermark: DatalogEngine;
}> => {
  let prevDb = await loadDatabaseAtEpoch(
    store,
    branch,
    prevSeq,
    liveDb,
    liveRevision,
    scopeDomain
  );
  const changedDatoms: ProjectionDatom[] = [];

  for (const entry of entries) {
    if (entry.commitId !== null && scopeDomain !== undefined) {
      await assertResolvedCommitScope(store, scopeDomain, entry.commitId);
    }
    const nextDb =
      entry.commitId === null
        ? new DatalogEngine()
        : await store.loadSnapshot(entry.commitId);
    const prevSnap = prevDb.evaluateWFS();
    const nextSnap = nextDb.evaluateWFS();
    const prevKeys = new Set<string>();
    for (const [k, w] of prevDb.baseFacts) {
      if (w > 0n) {
        prevKeys.add(k);
      }
    }
    const nextKeys = new Set<string>();
    for (const [k, w] of nextDb.baseFacts) {
      if (w > 0n) {
        nextKeys.add(k);
      }
    }
    for (const k of nextKeys) {
      if (!prevKeys.has(k)) {
        const atom = nextSnap.atomsByKey.get(k);
        if (atom !== undefined) {
          changedDatoms.push({
            added: true,
            relation: atom.rel,
            tuple: atom.args,
            tx: entry.revision,
          });
        }
      }
    }
    for (const k of prevKeys) {
      if (!nextKeys.has(k)) {
        const atom = prevSnap.atomsByKey.get(k);
        if (atom !== undefined) {
          changedDatoms.push({
            added: false,
            relation: atom.rel,
            tuple: atom.args,
            tx: entry.revision,
          });
        }
      }
    }
    prevDb = nextDb;
  }

  return { changedDatoms, dbAtWatermark: prevDb };
};
