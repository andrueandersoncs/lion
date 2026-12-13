/** Read only the manifest-published WAL chain. Unpublished PUTs may share revisions. */
import type {
  JournalEntry,
  JournalStore,
  ObjectStoreJournalStore,
} from "@lionlang/core/logic";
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

export interface WalWindowReadResult {
  readonly entries: readonly JournalEntry[];
  readonly nextCursor: ProjectionWalCursor;
}

export const readWalWindowUpToWatermark = async (
  journalStore: JournalStore,
  objectStoreJournal: ObjectStoreJournalStore | undefined,
  cursor: ProjectionWalCursor,
  watermark: number
): Promise<WalWindowReadResult> => {
  if (watermark <= cursor.lastSeq) {
    return { entries: [], nextCursor: cursor };
  }
  let lastChunkKey = cursor.lastChunkKey;
  const visit = (path: string) => {
    const seq = parseSeqFromWalPath(path);
    if (
      shouldInspectWalChunk(seq, cursor.lastSeq, path > lastChunkKey) &&
      canAdvanceChunkKey(seq, watermark)
    ) {
      lastChunkKey = path;
    }
  };
  const raw = await Effect.runPromise(
    objectStoreJournal === undefined
      ? journalStore.readRange(cursor.lastSeq, watermark)
      : objectStoreJournal.readRange(cursor.lastSeq, watermark, visit)
  );
  const entries = raw.filter((e) =>
    isWalEntryInWatermarkWindow(e.revision, cursor.lastSeq, watermark)
  );
  let lastSeq = cursor.lastSeq;
  for (const entry of entries) {
    if (entry.baseRevision !== lastSeq || entry.revision !== lastSeq + 1) {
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
