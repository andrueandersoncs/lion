/**
 * Hybrid BM25 + SPANN/IVF+RaBitQ ANN semantic retrieval layer over distilled trace memories backed by ObjectStoreVectorIndex, with a deterministic offline feature-hash embedder, pluggable async cloud embedder hook, and strict LogicDatabase excise() tombstone enforcement.
 */

import type { LogicDatabase } from "@lionlang/core/logic/database";
import {
  MemoryObjectStore,
  type ObjectStore,
} from "@lionlang/core/logic/object-store";
import { Effect } from "effect";
import {
  type AnnQueryStats,
  createObjectStoreVectorIndex,
  type HybridSearchResult,
  type VectorRecordInput,
} from "./vector-ann.ts";

export interface MemoryEmbedder {
  readonly dim: number;
  readonly embed: (
    text: string
  ) => Promise<readonly number[]> | readonly number[];
}

export interface HybridMemorySearchOptions {
  readonly embedder?: MemoryEmbedder;
  readonly excisedIds?: readonly string[];
  readonly limit?: number;
  readonly prefix?: string;
  readonly queryText: string;
  readonly relation: string;
  readonly store?: ObjectStore;
}

export interface HybridMemorySearchOutput {
  readonly bm25HitCount: number;
  readonly hits: readonly {
    readonly id: string;
    readonly row: Record<string, unknown>;
    readonly score: number;
  }[];
  readonly stats: AnnQueryStats;
  readonly vectorHitCount: number;
}

export const DEFAULT_MEMORY_EMBED_DIM: number = 64;

const fnv1aHash32 = (text: string): number => {
  let h = 2_166_136_261;
  for (let i = 0; i < text.length; i += 1) {
    h = h ^ text.charCodeAt(i);
    h = Math.imul(h, 16_777_619);
  }
  return h >>> 0;
};

/** Deterministic offline signed feature-hash embedder over normalized unigrams and character trigrams, L2-normalized to unit length for cosine ANN search. */
export const embedMemoryTextLocal = (
  text: string,
  dim = 64
): readonly number[] => {
  const d = Math.max(8, Math.floor(dim));
  const vec = new Array<number>(d).fill(0);
  const clean = text.toLowerCase().replace(/[^a-z0-9_]+/g, " ");
  const tokens = clean
    .trim()
    .split(" ")
    .filter((t) => t.length > 0);
  const accumulate = (feature: string, weight: number) => {
    const h = fnv1aHash32(feature);
    const bucket = h % d;
    const sign = ((h >>> 16) & 1) === 0 ? 1 : -1;
    const prev = vec[bucket] ?? 0;
    vec[bucket] = prev + sign * weight;
  };
  for (const tok of tokens) {
    accumulate(`w:${tok}`, 2);
    if (tok.length >= 3) {
      for (let ci = 0; ci < tok.length - 2; ci += 1) {
        accumulate(`g:${tok.slice(ci, ci + 3)}`, 1);
      }
    }
  }
  let sumSq = 0;
  for (const v of vec) {
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  if (norm <= 0) {
    vec[0] = 1;
    return vec;
  }
  return vec.map((v) => v / norm);
};

const rowToSearchText = (row: Readonly<Record<string, unknown>>): string => {
  const parts = [] as string[];
  for (const k of [
    "topic",
    "entity",
    "attribute",
    "value",
    "trigger_pattern",
    "guidance",
    "symptom",
    "avoidance_rule",
    "task_family",
    "kind",
  ]) {
    const val = row[k];
    if (typeof val === "string" && (val as string).length > 0) {
      parts.push(val as string);
    }
  }
  return parts.join(" ");
};

/** Runs hybrid BM25 + SPANN/IVF+RaBitQ ANN search over tenant-filtered distilled memory rows via ObjectStoreVectorIndex, honoring live LogicDatabase rows and excise() tombstones. */
export const hybridSearchMemoryRows = (
  db: LogicDatabase,
  rows: readonly Record<string, unknown>[],
  options: HybridMemorySearchOptions
): Effect.Effect<HybridMemorySearchOutput, unknown> => {
  return Effect.gen(function* () {
    const limit = Math.max(1, Math.floor(options.limit ?? 10));
    if (rows.length === 0) {
      return {
        bm25HitCount: 0,
        hits: [],
        stats: {
          bytesRead: 0,
          candidatesReranked: 0,
          candidatesScanned: 0,
          clustersProbed: 0,
          pagesRead: 0,
          rangeReads: 0,
          tombstonesFiltered: 0,
          usedPagedDirectory: false,
          waves: 0,
          withinWaveBudget: true,
        },
        vectorHitCount: 0,
      };
    }
    const dim = options.embedder?.dim ?? DEFAULT_MEMORY_EMBED_DIM;
    const embedOne = (txt: string) =>
      options.embedder === undefined
        ? Effect.succeed(embedMemoryTextLocal(txt, dim))
        : Effect.tryPromise({
            catch: (e) => e,
            try: async () =>
              await (options.embedder as MemoryEmbedder).embed.call(
                undefined,
                txt
              ),
          });
    const records = [] as VectorRecordInput[];
    const rowById = new Map<string, Record<string, unknown>>();
    for (const row of rows) {
      const id = String(row.id ?? "");
      if (id.length === 0) {
        continue;
      }
      const txt = rowToSearchText(row);
      const vec = yield* embedOne(txt);
      rowById.set(id, row);
      records.push({ id, metadata: row, text: txt, vector: vec });
    }
    const store = options.store ?? new MemoryObjectStore();
    const index = createObjectStoreVectorIndex({
      dim,
      metric: "cosine",
      prefix: options.prefix ?? "mem-ann",
      store,
    });
    yield* index.upsert(records);
    const qVec = yield* embedOne(options.queryText);
    const idCol =
      options.relation === "compiled_workflow"
        ? "wf_id"
        : options.relation === "trace_run"
          ? "run_id"
          : "id";
    const res = (yield* index.hybridSearch(qVec, options.queryText, {
      database: db,
      ...(options.excisedIds === undefined
        ? {}
        : { excisedIds: options.excisedIds }),
      idColumn: idCol,
      limit,
      relationName: options.relation,
    })) as HybridSearchResult;
    const outHits = [] as {
      readonly id: string;
      readonly row: Record<string, unknown>;
      readonly score: number;
    }[];
    for (const h of res.hits) {
      const hid = String(h.id);
      const matchedRow = rowById.get(hid);
      if (!(matchedRow === undefined)) {
        outHits.push({ id: hid, row: matchedRow, score: h.score });
      }
    }
    return {
      bm25HitCount: res.bm25Hits.length,
      hits: outHits,
      stats: res.stats,
      vectorHitCount: res.vectorHits.length,
    };
  });
};
