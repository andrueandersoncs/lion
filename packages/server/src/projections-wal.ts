/**
 * Chunk-safe WAL reader for watermark-gated durable projections.
 */

import type { JournalEntry, JournalStore } from "@lionlang/core/logic/journal";
import {
  type ObjectStoreJournalStore,
  readJsonObject,
} from "@lionlang/core/logic/object-store";
import { Effect } from "effect";
import {
  canAdvanceChunkKey,
  isWalEntryInWatermarkWindow,
  shouldInspectWalChunk,
} from "./projections-kernel.ts";
import {
  type ProjectionWalCursor,
  parseSeqFromWalPath,
} from "./projections-selectors.ts";

interface StoredWalChunk {
  readonly entries?: readonly JournalEntry[];
  readonly entry?: JournalEntry;
}

export interface WalWindowReadResult {
  readonly entries: readonly JournalEntry[];
  readonly nextCursor: ProjectionWalCursor;
}

const collectChunkEntries = (
  chunk: StoredWalChunk | undefined,
  lastSeq: number,
  watermark: number,
  out: JournalEntry[]
): number => {
  if (chunk === undefined) {
    return lastSeq;
  }
  const items =
    chunk.entries ?? (chunk.entry === undefined ? [] : [chunk.entry]);
  let maxSeq = lastSeq;
  for (const item of items) {
    if (isWalEntryInWatermarkWindow(item.revision, lastSeq, watermark)) {
      out.push(item);
      if (item.revision > maxSeq) {
        maxSeq = item.revision;
      }
    }
  }
  return maxSeq;
};

const readObjectStoreWalChunks = async (
  osj: ObjectStoreJournalStore,
  cursor: ProjectionWalCursor,
  watermark: number
): Promise<WalWindowReadResult> => {
  const files = await Effect.runPromise(
    osj.objectStore.list(`${osj.prefix}wal/`)
  );
  const collected: JournalEntry[] = [] as JournalEntry[];
  let nextLastSeq = cursor.lastSeq;
  let nextLastChunkKey = cursor.lastChunkKey;
  for (const path of files) {
    const chunkMaxRev = parseSeqFromWalPath(path);
    if (
      !shouldInspectWalChunk(
        chunkMaxRev,
        cursor.lastSeq,
        path > nextLastChunkKey
      )
    ) {
      continue;
    }
    const chunk = await Effect.runPromise(
      readJsonObject<StoredWalChunk>(osj.objectStore, path, `WAL chunk ${path}`)
    );
    const chunkSeq = collectChunkEntries(
      chunk,
      cursor.lastSeq,
      watermark,
      collected
    );
    if (chunkSeq > nextLastSeq) {
      nextLastSeq = chunkSeq;
    }
    if (canAdvanceChunkKey(chunkMaxRev, watermark)) {
      nextLastChunkKey = path;
    }
  }
  collected.sort((a, b) => a.revision - b.revision);
  return {
    entries: collected,
    nextCursor: {
      lastChunkKey: nextLastChunkKey,
      lastSeq: Math.max(nextLastSeq, cursor.lastSeq),
    },
  };
};

export const readWalWindowUpToWatermark = async (
  journalStore: JournalStore,
  objectStoreJournal: ObjectStoreJournalStore | undefined,
  cursor: ProjectionWalCursor,
  watermark: number
): Promise<WalWindowReadResult> => {
  if (watermark <= cursor.lastSeq) {
    return { entries: [], nextCursor: cursor };
  }
  if (objectStoreJournal !== undefined) {
    return readObjectStoreWalChunks(objectStoreJournal, cursor, watermark);
  }
  const raw = await Effect.runPromise(
    journalStore.readRange(cursor.lastSeq, watermark)
  );
  const filtered = raw
    .filter((e) =>
      isWalEntryInWatermarkWindow(e.revision, cursor.lastSeq, watermark)
    )
    .sort((a, b) => a.revision - b.revision);
  const last = filtered.at(-1);
  return {
    entries: filtered,
    nextCursor: {
      lastChunkKey: cursor.lastChunkKey,
      lastSeq: last?.revision ?? cursor.lastSeq,
    },
  };
};
