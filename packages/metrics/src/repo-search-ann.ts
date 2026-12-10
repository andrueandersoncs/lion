/**
 * Persistent @lionlang/cli/vector-ann hybrid BM25 + SPANN/IVF+RaBitQ ANN search and cross-URL semantic deduplication for research-scout and repo/Project DB retrieval.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { LionRuntimeSession } from "@lionlang/cli/runtime";
import { FsObjectStore } from "@lionlang/cli/storage";
import {
  type AnnQueryStats,
  createObjectStoreVectorIndex,
  type HybridSearchResult,
  type ObjectStoreVectorIndex,
  type VectorRecordInput,
} from "@lionlang/cli/vector-ann";
import {
  MemoryObjectStore,
  type ObjectStore,
} from "@lionlang/core/logic/object-store";
import { Effect } from "effect";
import {
  clampHybridSearchLimit,
  clampPreflightFuzzyLimit,
  isCrossUrlSemanticDuplicate,
} from "./repo-search-ann-kernel.ts";
import { canonicalizeUrl } from "./research-scout-kernel.ts";

export interface KnownResearchSource {
  readonly id: string;
  readonly title: string;
  readonly url: string;
}

export interface ScoutAnnDedupOptions {
  readonly checkpointDir?: string | undefined;
  readonly dim?: number | undefined;
  readonly minBm25Milli?: number | undefined;
  readonly minCosineMilli?: number | undefined;
  readonly prefix?: string | undefined;
  readonly store?: ObjectStore | undefined;
}

export interface ScoutDedupIndex {
  readonly batchIds: Set<string>;
  readonly batchIndex: ObjectStoreVectorIndex;
  readonly dim: number;
  readonly index: ObjectStoreVectorIndex;
  readonly indexedIds: Set<string>;
  readonly minBm25Milli: number;
  readonly minCosineMilli: number;
  readonly store: ObjectStore;
}

export interface ScoutDedupLeadInput {
  readonly id: string;
  readonly summary: string;
  readonly title: string;
  readonly url: string;
}

export interface ScoutSemanticDedupDecision {
  readonly bm25Milli: number;
  readonly cosineMilli: number;
  readonly duplicate: boolean;
  readonly matchedId?: string;
}

export interface RepoAnnRecord {
  readonly id: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly text: string;
}

export interface RepoHybridAnnOptions {
  readonly checkpointDir?: string;
  readonly dim?: number;
  readonly limit?: number;
  readonly prefix?: string;
  readonly store?: ObjectStore;
}

export interface RepoHybridAnnHit {
  readonly id: string;
  readonly metadata?: Readonly<Record<string, unknown>> | undefined;
  readonly score: number;
}

export interface RepoHybridAnnResult {
  readonly bm25HitCount: number;
  readonly hits: readonly RepoHybridAnnHit[];
  readonly stats: AnnQueryStats;
  readonly vectorHitCount: number;
}

export interface FuzzyPreflightFinding {
  readonly detail: string;
  readonly kind: string;
  readonly path: string;
  readonly ref: string;
}

export const DEFAULT_REPO_ANN_DIM: number = 64;

export const DEFAULT_SEMANTIC_DEDUP_MIN_COSINE_MILLI: number = 820;

export const DEFAULT_SEMANTIC_DEDUP_MIN_BM25_MILLI: number = 450;

const NON_IDENT_RE: RegExp = /[^a-z0-9_]+/g;

const NON_ALNUM_RE: RegExp = /[^a-zA-Z0-9]+/g;

/** Deterministic 32-bit FNV-1a hash for offline feature-hash embeddings. */
const fnv1aHash32 = (text: string): number => {
  let h = 2_166_136_261;
  for (let i = 0; i < text.length; i += 1) {
    h = h ^ text.charCodeAt(i);
    h = Math.imul(h, 16_777_619);
  }
  return h >>> 0;
};

/** Deterministic offline signed feature-hash embedder over normalized unigrams and character trigrams, L2-normalized for cosine @lionlang/cli/vector-ann search. */
export const embedRepoSearchText = (
  text: string,
  dim: number = DEFAULT_REPO_ANN_DIM
): readonly number[] => {
  const d = Math.max(8, Math.floor(dim));
  const vec = new Array<number>(d).fill(0);
  const clean = text.toLowerCase().replace(NON_IDENT_RE, " ");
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

/** Opens a persistent FsObjectStore checkpoint directory when checkpointDir is provided, or an ephemeral MemoryObjectStore otherwise. */
export const createAnnObjectStore = (
  checkpointDir: string | undefined
): ObjectStore => {
  if (checkpointDir !== undefined && checkpointDir.length > 0) {
    mkdirSync(checkpointDir, { recursive: true });
    return new FsObjectStore(checkpointDir);
  }
  return new MemoryObjectStore();
};

/** Unwraps a Lion quote string node or plain string. */
const unwrapQuotedString = (raw: unknown): string => {
  if (Array.isArray(raw) && raw[0] === "quote" && typeof raw[1] === "string") {
    return raw[1] as string;
  }
  return typeof raw === "string" ? (raw as string) : "";
};

/** Extracts (source id url title ...) entries from parsed research step forms. */
const extractSourcesFromStepForms = (
  forms: readonly unknown[],
  byUrl: Map<string, KnownResearchSource>
): void => {
  for (const form of forms) {
    if (!Array.isArray(form) || form[0] !== "fact") {
      continue;
    }
    for (const atom of form.slice(1)) {
      if (!Array.isArray(atom) || atom[0] !== "source" || atom.length < 3) {
        continue;
      }
      const rawUrl = unwrapQuotedString(atom[2]);
      if (rawUrl.length === 0) {
        continue;
      }
      const url = canonicalizeUrl(rawUrl);
      const id = unwrapQuotedString(atom[1]) || url;
      const title = unwrapQuotedString(atom[3]) || id;
      if (!byUrl.has(url)) {
        byUrl.set(url, { id, title, url });
      }
    }
  }
};

/** Scans research/steps/*.json for all already-ingested source records (id, canonical url, title) for cross-URL vector-ann semantic deduplication. */
export const collectKnownResearchSources = (
  repoRoot: string
): readonly KnownResearchSource[] => {
  const stepsDir = join(repoRoot, "research/steps");
  if (!existsSync(stepsDir)) {
    return [];
  }
  const byUrl = new Map<string, KnownResearchSource>();
  const files = readdirSync(stepsDir)
    .filter((f) => f.endsWith(".json") && !f.endsWith(".src.json"))
    .sort();
  for (const file of files) {
    const parsed = JSON.parse(
      readFileSync(join(stepsDir, file), "utf8")
    ) as unknown;
    if (Array.isArray(parsed)) {
      extractSourcesFromStepForms(parsed, byUrl);
    }
  }
  return [...byUrl.values()].sort((a, b) => a.url.localeCompare(b.url));
};

/** Creates or resumes a persistent @lionlang/cli/vector-ann ObjectStoreVectorIndex over known research sources for cross-URL semantic deduplication. */
export const buildScoutDedupIndex = (
  knownSources: readonly KnownResearchSource[],
  options: ScoutAnnDedupOptions = {}
): Effect.Effect<ScoutDedupIndex, unknown> =>
  Effect.gen(function* () {
    const dim = options.dim ?? DEFAULT_REPO_ANN_DIM;
    const store = options.store ?? createAnnObjectStore(options.checkpointDir);
    const prefix = options.prefix ?? "scout-dedup";
    const index = createObjectStoreVectorIndex({
      dim,
      metric: "cosine",
      prefix,
      store,
    });
    const indexedIds = new Set<string>();
    const existingManifest = yield* index.loadManifest();
    if (existingManifest !== undefined) {
      for (const cl of existingManifest.clusterDirectory) {
        for (const docId of cl.docIds) {
          indexedIds.add(docId);
        }
      }
    }
    const toUpsert = [] as VectorRecordInput[];
    for (const src of knownSources) {
      const docId = `src:${src.id}`;
      if (indexedIds.has(docId)) {
        continue;
      }
      const text = `${src.title} ${src.id}`;
      toUpsert.push({
        id: docId,
        metadata: { title: src.title, url: src.url },
        text,
        vector: embedRepoSearchText(text, dim),
      });
      indexedIds.add(docId);
    }
    if (toUpsert.length > 0) {
      yield* index.upsert(toUpsert);
    }
    const batchIndex = createObjectStoreVectorIndex({
      dim,
      metric: "cosine",
      prefix: "scout-batch",
      store: new MemoryObjectStore(),
    });
    const batchIds = new Set<string>();
    return {
      batchIds,
      batchIndex,
      dim,
      index,
      indexedIds,
      minBm25Milli:
        options.minBm25Milli ?? DEFAULT_SEMANTIC_DEDUP_MIN_BM25_MILLI,
      minCosineMilli:
        options.minCosineMilli ?? DEFAULT_SEMANTIC_DEDUP_MIN_COSINE_MILLI,
      store,
    };
  });

/** Queries one ObjectStoreVectorIndex and applies verified conjunctive cosine + BM25 cross-URL duplicate floors. */
const probeIndexForSemanticDup = (
  index: ObjectStoreVectorIndex,
  vec: readonly number[],
  queryText: string,
  minCosineMilli: number,
  minBm25Milli: number
): Effect.Effect<ScoutSemanticDedupDecision | undefined, unknown> =>
  Effect.gen(function* () {
    const res = (yield* index.hybridSearch(vec, queryText, {
      limit: 3,
    })) as HybridSearchResult;
    const topVec = res.vectorHits[0];
    if (topVec === undefined) {
      return undefined;
    }
    const bm25Hit = res.bm25Hits.find((h) => String(h.id) === topVec.id);
    const cosineMilli = Math.round(topVec.score * 1000);
    const bm25Milli = Math.round((bm25Hit?.score ?? 0) * 1000);
    if (
      isCrossUrlSemanticDuplicate(
        cosineMilli,
        bm25Milli,
        minCosineMilli,
        minBm25Milli
      )
    ) {
      return { bm25Milli, cosineMilli, duplicate: true, matchedId: topVec.id };
    }
    return undefined;
  });

/** Checks a candidate scout lead against the persistent @lionlang/cli/vector-ann known-sources index and ephemeral intra-batch index using verified conjunctive cosine + BM25 floors, indexing novel leads into the batch index. */
export const checkAndIndexScoutLead = (
  dedupIndex: ScoutDedupIndex,
  lead: ScoutDedupLeadInput
): Effect.Effect<ScoutSemanticDedupDecision, unknown> =>
  Effect.gen(function* () {
    const queryText = `${lead.title} ${lead.summary}`.trim();
    if (queryText.length === 0) {
      return { bm25Milli: 0, cosineMilli: 0, duplicate: false };
    }
    const vec = embedRepoSearchText(queryText, dedupIndex.dim);
    const leadDocId = `lead:${lead.id}`;
    if (dedupIndex.indexedIds.size > 0) {
      const knownDup = yield* probeIndexForSemanticDup(
        dedupIndex.index,
        vec,
        queryText,
        dedupIndex.minCosineMilli,
        dedupIndex.minBm25Milli
      );
      if (knownDup !== undefined) {
        return knownDup;
      }
    }
    if (dedupIndex.batchIds.size > 0) {
      const batchDup = yield* probeIndexForSemanticDup(
        dedupIndex.batchIndex,
        vec,
        queryText,
        dedupIndex.minCosineMilli,
        dedupIndex.minBm25Milli
      );
      if (batchDup !== undefined) {
        return batchDup;
      }
    }
    if (!dedupIndex.batchIds.has(leadDocId)) {
      yield* dedupIndex.batchIndex.upsert([
        {
          id: leadDocId,
          metadata: { title: lead.title, url: lead.url },
          text: queryText,
          vector: vec,
        },
      ]);
      dedupIndex.batchIds.add(leadDocId);
    }
    return { bm25Milli: 0, cosineMilli: 0, duplicate: false };
  });

/** Runs persistent @lionlang/cli/vector-ann hybrid BM25 + SPANN/IVF+RaBitQ ANN retrieval over repo/Project DB records. */
export const searchRepoHybridAnn = (
  records: readonly RepoAnnRecord[],
  queryText: string,
  options: RepoHybridAnnOptions = {}
): Effect.Effect<RepoHybridAnnResult, unknown> =>
  Effect.gen(function* () {
    const limit = clampHybridSearchLimit(options.limit ?? 10);
    if (records.length === 0 || queryText.trim().length === 0) {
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
    const dim = options.dim ?? DEFAULT_REPO_ANN_DIM;
    const store = options.store ?? createAnnObjectStore(options.checkpointDir);
    const prefix = options.prefix ?? "repo-ann";
    const index = createObjectStoreVectorIndex({
      dim,
      metric: "cosine",
      prefix,
      store,
    });
    const metaById = new Map<
      string,
      Readonly<Record<string, unknown>> | undefined
    >();
    const inputs = [] as VectorRecordInput[];
    for (const rec of records) {
      metaById.set(rec.id, rec.metadata);
      inputs.push(
        rec.metadata === undefined
          ? {
              id: rec.id,
              text: rec.text,
              vector: embedRepoSearchText(rec.text, dim),
            }
          : {
              id: rec.id,
              metadata: rec.metadata,
              text: rec.text,
              vector: embedRepoSearchText(rec.text, dim),
            }
      );
    }
    yield* index.upsert(inputs);
    const qVec = embedRepoSearchText(queryText, dim);
    const res = (yield* index.hybridSearch(qVec, queryText, {
      limit,
    })) as HybridSearchResult;
    const hits = [] as RepoHybridAnnHit[];
    for (const h of res.hits) {
      const hid = String(h.id);
      const meta = metaById.get(hid);
      hits.push({ id: hid, metadata: meta, score: h.score });
    }
    return {
      bm25HitCount: res.bm25Hits.length,
      hits,
      stats: res.stats,
      vectorHitCount: res.vectorHits.length,
    };
  });

/** Runs native Lion db/search fuzzy queries across pol/friction, hist/decision, and res/caveat to enrich work/preflight when exact path matches are absent. */
export const queryProjectDbFuzzyPreflight = (
  session: LionRuntimeSession,
  queryText: string,
  limit = 2
): Effect.Effect<readonly FuzzyPreflightFinding[], unknown> =>
  Effect.gen(function* () {
    const cleanQuery = queryText.replace(NON_ALNUM_RE, " ").trim();
    if (cleanQuery.length === 0) {
      return [];
    }
    const cap = clampPreflightFuzzyLimit(limit);
    const targets = [
      {
        col: "target",
        detailCol: "enforcement",
        kind: "fuzzy_friction",
        refCol: "id",
        rel: "pol/friction",
      },
      {
        col: "decision",
        detailCol: "chose",
        kind: "fuzzy_decision",
        refCol: "decision",
        rel: "hist/decision",
      },
      {
        col: "detail",
        detailCol: "detail",
        kind: "fuzzy_caveat",
        refCol: "id",
        rel: "res/caveat",
      },
    ];
    const out = [] as FuzzyPreflightFinding[];
    for (const t of targets) {
      if (!session.database.relations.has(t.rel)) {
        continue;
      }
      const res = yield* session
        .evalReadOnly([
          "db/search",
          ["quote", t.rel],
          ["quote", t.col],
          ["quote", cleanQuery],
          { fuzziness: 1, limit: cap },
        ])
        .pipe(Effect.orElseSucceed(() => ({ value: [] })));
      const hits = (res.value ?? []) as readonly {
        readonly id?: unknown;
        readonly row?: Readonly<Record<string, unknown>>;
      }[];
      for (const h of hits) {
        const row = h.row ?? {};
        const ref = String(row[t.refCol] ?? h.id ?? "");
        const detail = String(row[t.detailCol] ?? "");
        if (ref.length > 0) {
          out.push({ detail, kind: t.kind, path: queryText, ref });
        }
      }
    }
    return out;
  });

/** Runs persistent @lionlang/cli/vector-ann hybrid BM25 + SPANN/IVF+RaBitQ ANN search over targeted Project DB metadata columns (pol/friction, hist/decision, res/caveat, doc/page). */
export const searchProjectDbViaHybridAnn = (
  session: LionRuntimeSession,
  queryText: string,
  options: RepoHybridAnnOptions = {}
): Effect.Effect<RepoHybridAnnResult, unknown> =>
  Effect.gen(function* () {
    const records = [] as RepoAnnRecord[];
    const collectRel = (
      rel: string,
      idIdx: number,
      textCols: readonly number[]
    ) => {
      const tuples = session.database.facts.get(rel);
      if (tuples === undefined) {
        return;
      }
      for (const tup of tuples.values()) {
        const idVal = String(tup[idIdx] ?? "");
        if (idVal.length === 0) {
          continue;
        }
        const text = textCols.map((ci) => String(tup[ci] ?? "")).join(" ");
        records.push({
          id: `${rel}:${idVal}`,
          metadata: { id: idVal, relation: rel },
          text,
        });
      }
    };
    collectRel("pol/friction", 0, [0, 2, 4, 5]);
    collectRel("hist/decision", 1, [1, 3, 4]);
    collectRel("res/caveat", 0, [1, 2, 3]);
    collectRel("doc/page", 0, [1, 2]);
    return yield* searchRepoHybridAnn(records, queryText, options);
  });
