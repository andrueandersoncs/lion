/**
 * Unified cached LexicalIndex supporting pluggable analyzers, exact integer TF-IDF with snippets, active Block-Max WAND BM25, bounded OSA fuzzy search, and Reciprocal Rank Fusion (RRF).
 */

import { Effect } from "effect";
import { LogicError } from "@/errors/evaluation";
import { editDistance } from "@/evaluation/edit-distance-kernel";
import { ensureSpinesHydrated, type LogicDatabase } from "@/logic/database";
import { dbApiError, tupleToRow } from "@/logic/datomic";
import { ftsTermScore, snippetWindowStart } from "@/logic/fts-kernel";
import type { Tuple, TupleSet } from "@/logic/model";
import { relationNotDeclaredMsg } from "@/logic/query-options";
import {
  clampFuzziness,
  clampRrfK,
  clampSearchLimit,
  fuzzyEditTierScore,
  rrfContribution,
  wandCanSkipBlock,
  wandEffectiveThreshold,
} from "@/logic/search-index-kernel";
import { getOrSet, type RelationInfo, valueKey } from "@/logic/terms";

export interface SearchAnalyzer {
  readonly kind: "identifier" | "lowercase" | "standard" | "whitespace";
  readonly stopwords?: readonly string[];
  readonly version: number;
}

export interface SearchOptions {
  readonly allowSpilled?: boolean;
  readonly analyzer?: "identifier" | "lowercase" | "standard" | "whitespace";
  readonly b?: number;
  readonly fuzziness?: number;
  readonly k1?: number;
  readonly limit?: number;
  readonly mode?: "bm25" | "exact-tfidf" | "fuzzy";
  readonly rrf?: readonly (readonly {
    readonly id: unknown;
    readonly row?: Readonly<Record<string, unknown>>;
    readonly score?: number;
  }[])[];
  readonly rrfK?: number;
  readonly rrfWeights?: readonly number[];
  readonly snippetRadius?: number;
  readonly stopwords?: readonly string[];
}

export interface SearchHit {
  readonly id: unknown;
  readonly matchedTerms?: readonly string[];
  readonly row: Readonly<Record<string, unknown>>;
  readonly score: number;
}

export interface FtsSearchHit {
  readonly matches: readonly string[];
  readonly row: Readonly<Record<string, unknown>>;
  readonly score: number;
  readonly snippet: string;
}

export interface SearchRelationOptions {
  readonly allowSpilled?: boolean;
  readonly columns?: readonly string[];
  readonly limit?: number;
  readonly snippetRadius?: number;
}

export interface PostingBlock {
  readonly docs: readonly (readonly [number, number])[];
  readonly maxDocId: number;
  readonly maxTf: number;
  readonly minDocId: number;
  readonly minLen: number;
}

export interface IndexedDoc {
  readonly docIdx: number;
  readonly id: unknown;
  readonly idKey: string;
  readonly length: number;
  readonly primaryText: string;
  readonly row: Readonly<Record<string, unknown>>;
  readonly tuple?: Tuple;
}

interface CachedLexicalIndex {
  readonly index: LexicalIndex;
  readonly version: string;
}

interface WandCursor {
  readonly blockCeils: readonly number[];
  blockIdx: number;
  readonly blocks: readonly PostingBlock[];
  docId: number;
  docPos: number;
  readonly idf: number;
  readonly term: string;
  readonly termMax: number;
  tf: number;
}

interface TopKEntry {
  readonly docIdx: number;
  readonly idKey: string;
  readonly matched: readonly string[];
  readonly score: number;
}

const BLOCK_SIZE = 64;

export const DEFAULT_BM25_K1 = 1.2;

export const DEFAULT_BM25_B = 0.75;

export const DEFAULT_RRF_K = 60;

export const DEFAULT_SEARCH_LIMIT = 10;

const WAND_TIE_MARGIN = 0.000_001;

export const TOKEN_RE: RegExp = /[\p{L}\p{N}_]+/gu;

export const IDENTIFIER_ANALYZER: SearchAnalyzer = {
  kind: "identifier",
  version: 1,
};

const NON_WORD_RE = /[^a-z0-9]+/g;

const WS_RE = /\s+/g;

export const LEXICAL_INDEX_CACHE: WeakMap<
  LogicDatabase,
  Map<string, CachedLexicalIndex>
> = new WeakMap<LogicDatabase, Map<string, CachedLexicalIndex>>();

const roundScore = (s: number): number => Math.round(s * 1_000_000) / 1_000_000;

const compareHits = (a: SearchHit, b: SearchHit): number =>
  b.score === a.score
    ? valueKey(a.id).localeCompare(valueKey(b.id))
    : b.score - a.score;

const tokenizeIdentifier = (text: string): readonly string[] => {
  const norm = text.normalize("NFKC");
  const out: string[] = [];
  for (const m of norm.matchAll(TOKEN_RE)) {
    const tok = (m[0] ?? "").toLowerCase();
    if (tok.length > 0) {
      out.push(tok);
      if (tok.includes("_")) {
        for (const part of tok.split("_")) {
          if (part.length > 0) {
            out.push(part);
          }
        }
      }
    }
  }
  return out;
};

const applyStopwords = (
  raw: readonly string[],
  sw: readonly string[] | undefined
): readonly string[] => {
  if (sw === undefined || sw.length === 0) {
    return raw;
  }
  const stops = new Set<string>(sw);
  return raw.filter((t) => !stops.has(t));
};

/** Tokenizes `text` according to a versioned analyzer (`standard`, `lowercase`, `whitespace`, or Unicode NFKC `identifier`) with optional stopword filtering. */
export const tokenizeText = (
  text: string,
  analyzer: SearchAnalyzer = { kind: "standard" as const, version: 1 }
): readonly string[] => {
  if (analyzer.kind === "identifier") {
    return applyStopwords(tokenizeIdentifier(text), analyzer.stopwords);
  }
  const norm =
    analyzer.kind === "whitespace"
      ? text.trim()
      : analyzer.kind === "lowercase"
        ? text.toLowerCase().trim()
        : text.toLowerCase().replaceAll(NON_WORD_RE, " ").trim();
  if (norm === "") {
    return [];
  }
  return applyStopwords(norm.split(WS_RE), analyzer.stopwords);
};

const tokenMatchesQuery = (
  rawTok: string,
  queryTerms: ReadonlySet<string>
): boolean => {
  const lower = rawTok.normalize("NFKC").toLowerCase();
  if (queryTerms.has(lower)) {
    return true;
  }
  if (lower.includes("_")) {
    for (const part of lower.split("_")) {
      if (queryTerms.has(part)) {
        return true;
      }
    }
  }
  return false;
};

/** Extracts a compact context window around the earliest matching token with `[[term]]` highlights. */
export const buildSnippet = (
  text: string,
  queryTerms: ReadonlySet<string>,
  radius = 48
): string => {
  let firstStart = -1;
  let firstEnd = -1;
  const spans: {
    readonly end: number;
    readonly start: number;
    readonly text: string;
  }[] = [];
  for (const m of text.matchAll(TOKEN_RE)) {
    const tok = m[0] ?? "";
    const idx = m.index ?? 0;
    if (tokenMatchesQuery(tok, queryTerms)) {
      spans.push({ end: idx + tok.length, start: idx, text: tok });
      if (firstStart === -1) {
        firstStart = idx;
        firstEnd = idx + tok.length;
      }
    }
  }
  if (firstStart === -1) {
    return text.length > 2 * radius ? `${text.slice(0, 2 * radius)}...` : text;
  }
  const winStart = snippetWindowStart(firstStart, radius);
  const winEnd = Math.min(text.length, firstEnd + radius);
  let out = winStart > 0 ? "..." : "";
  let pos = winStart;
  for (const sp of spans) {
    if (sp.start >= winStart && sp.end <= winEnd) {
      out = `${out}${text.slice(pos, sp.start)}[[${sp.text}]]`;
      pos = sp.end;
    }
  }
  out = `${out}${text.slice(pos, winEnd)}`;
  if (winEnd < text.length) {
    out = `${out}...`;
  }
  return out;
};

/** Optimal String Alignment distance (insert, delete, substitute, adjacent transposition) with early cutoff past `maxEdits`, backed by verified `editDistance`. */
export const levenshteinOsa = (a: string, b: string, maxEdits = 2): number =>
  editDistance(a, b, maxEdits);

/** Computes Okapi BM25 length-normalized term frequency `(tf * (k1 + 1)) / (tf + k1 * (1 - b + b * docLen / avgdl))`. */
export const bm25TfNorm = (
  tf: number,
  docLen: number,
  avgdl: number,
  k1: number = DEFAULT_BM25_K1,
  b: number = DEFAULT_BM25_B
): number => {
  const normLen = avgdl > 0 ? docLen / avgdl : 1;
  const denom = tf + k1 * (1 - b + b * normLen);
  return denom <= 0 ? 0 : (tf * (k1 + 1)) / denom;
};

/** Computes Okapi BM25+ smoothed inverse document frequency `ln(1 + (nDocs - df + 0.5) / (df + 0.5))`. */
export const bm25Idf = (nDocs: number, df: number): number =>
  Math.log(1 + (nDocs - df + 0.5) / (df + 0.5));

const buildBlocks = (
  postings: readonly (readonly [number, number])[],
  docs: readonly IndexedDoc[]
): readonly PostingBlock[] => {
  const blocks = [] as PostingBlock[];
  let i = 0;
  while (i < postings.length) {
    const slice = postings.slice(i, i + BLOCK_SIZE);
    let maxTf = 0;
    let minLen = Number.POSITIVE_INFINITY;
    for (const [docIdx, tf] of slice) {
      if (tf > maxTf) {
        maxTf = tf;
      }
      const dLen = docs[docIdx]?.length ?? 1;
      if (dLen < minLen) {
        minLen = dLen;
      }
    }
    const firstEntry = slice[0] as readonly [number, number];
    const lastEntry = slice[slice.length - 1] as readonly [number, number];
    blocks.push({
      docs: slice,
      maxDocId: lastEntry[0],
      maxTf,
      minDocId: firstEntry[0],
      minLen,
    });
    i += BLOCK_SIZE;
  }
  return blocks;
};

const makeWandCursor = (
  term: string,
  idf: number,
  blocks: readonly PostingBlock[],
  avgdl: number,
  k1: number,
  b: number
): WandCursor | undefined => {
  if (blocks.length === 0) {
    return undefined;
  }
  const blockCeils = [] as number[];
  let termMax = 0;
  for (const blk of blocks) {
    const ceil = idf * bm25TfNorm(blk.maxTf, blk.minLen, avgdl, k1, b);
    blockCeils.push(ceil);
    if (ceil > termMax) {
      termMax = ceil;
    }
  }
  const firstBlk = blocks[0] as PostingBlock;
  const firstDoc = firstBlk.docs[0] as readonly [number, number];
  return {
    blockCeils,
    blockIdx: 0,
    blocks,
    docId: firstDoc[0],
    docPos: 0,
    idf,
    term,
    termMax,
    tf: firstDoc[1],
  };
};

const advanceWandCursorOne = (cursor: WandCursor): boolean => {
  cursor.docPos = cursor.docPos + 1;
  const blk = cursor.blocks[cursor.blockIdx] as PostingBlock;
  if (cursor.docPos >= blk.docs.length) {
    cursor.blockIdx = cursor.blockIdx + 1;
    cursor.docPos = 0;
    if (cursor.blockIdx >= cursor.blocks.length) {
      return false;
    }
  }
  const curBlk = cursor.blocks[cursor.blockIdx] as PostingBlock;
  const entry = curBlk.docs[cursor.docPos] as readonly [number, number];
  cursor.docId = entry[0];
  cursor.tf = entry[1];
  return true;
};

const advanceWandCursorTo = (
  cursor: WandCursor,
  targetDocId: number,
  skipped: { count: number }
): boolean => {
  if (cursor.docId >= targetDocId) {
    return true;
  }
  while (
    cursor.blockIdx < cursor.blocks.length &&
    (cursor.blocks[cursor.blockIdx] as PostingBlock).maxDocId < targetDocId
  ) {
    cursor.blockIdx = cursor.blockIdx + 1;
    cursor.docPos = 0;
    skipped.count = skipped.count + 1;
  }
  if (cursor.blockIdx >= cursor.blocks.length) {
    return false;
  }
  const blk = cursor.blocks[cursor.blockIdx] as PostingBlock;
  while (
    cursor.docPos < blk.docs.length &&
    (blk.docs[cursor.docPos] as readonly [number, number])[0] < targetDocId
  ) {
    cursor.docPos = cursor.docPos + 1;
  }
  if (cursor.docPos >= blk.docs.length) {
    return false;
  }
  const entry = blk.docs[cursor.docPos] as readonly [number, number];
  cursor.docId = entry[0];
  cursor.tf = entry[1];
  return true;
};

const findWandPivot = (
  cursors: readonly WandCursor[],
  threshold: number
): number => {
  let upperSum = 0;
  for (let i = 0; i < cursors.length; i += 1) {
    1;
    const c = cursors[i] as WandCursor;
    upperSum += c.termMax;
    if (!wandCanSkipBlock(upperSum, threshold)) {
      let p = i;
      const pDoc = c.docId;
      while (
        p + 1 < cursors.length &&
        (cursors[p + 1] as WandCursor).docId === pDoc
      ) {
        p += 1;
      }
      return p;
    }
  }
  return -1;
};

const blockUpperBoundAt = (
  cursors: readonly WandCursor[],
  pivotIdx: number,
  pivotDoc: number
): { readonly bmUpper: number; readonly minBlockEnd: number } => {
  let bmUpper = 0;
  let minBlockEnd = Number.POSITIVE_INFINITY;
  for (let i = 0; i < pivotIdx + 1; i += 1) {
    1;
    const c = cursors[i] as WandCursor;
    let bi = c.blockIdx;
    while (
      bi < c.blocks.length &&
      (c.blocks[bi] as PostingBlock).maxDocId < pivotDoc
    ) {
      bi += 1;
    }
    if (bi < c.blocks.length) {
      bmUpper += c.blockCeils[bi] as number;
      const endDoc = (c.blocks[bi] as PostingBlock).maxDocId;
      if (endDoc < minBlockEnd) {
        minBlockEnd = endDoc;
      }
    }
  }
  return { bmUpper, minBlockEnd };
};

const compareTopKEntry = (a: TopKEntry, b: TopKEntry): number => {
  const ra = roundScore(a.score);
  const rb = roundScore(b.score);
  if (rb !== ra) {
    return rb - ra;
  }
  return a.idKey.localeCompare(b.idKey);
};

const recordTopKEntry = (
  topK: TopKEntry[],
  entry: TopKEntry,
  limit: number
): number => {
  topK.push(entry);
  topK.sort(compareTopKEntry);
  if (topK.length > limit) {
    topK.pop();
  }
  if (topK.length < limit) {
    return 0;
  }
  const kth = topK[limit - 1] as TopKEntry;
  return wandEffectiveThreshold(kth.score, WAND_TIE_MARGIN);
};

const advanceCursorsPast = (
  cursors: WandCursor[],
  targetDocId: number,
  skipped: { count: number }
): WandCursor[] => {
  const alive = [] as WandCursor[];
  for (const c of cursors) {
    if (advanceWandCursorTo(c, targetDocId, skipped)) {
      alive.push(c);
    }
  }
  return alive;
};

const computeWandSkipTarget = (
  cursors: readonly WandCursor[],
  pivotIdx: number,
  minBlockEnd: number
): number => {
  const nextDoc = minBlockEnd + 1;
  if (pivotIdx + 1 < cursors.length) {
    const afterPivot = (cursors[pivotIdx + 1] as WandCursor).docId;
    if (afterPivot < nextDoc) {
      return afterPivot;
    }
  }
  return nextDoc;
};

const countRemainingBlocks = (cursors: readonly WandCursor[]): number => {
  let total = 0;
  for (const c of cursors) {
    total += c.blocks.length - c.blockIdx;
  }
  return total;
};

const topKEntriesToHits = (
  docs: readonly IndexedDoc[],
  topK: readonly TopKEntry[]
): readonly SearchHit[] => {
  const hits = [] as SearchHit[];
  for (const entry of topK) {
    const doc = docs[entry.docIdx];
    if (doc !== undefined) {
      hits.push({
        id: doc.id,
        matchedTerms: entry.matched,
        row: doc.row,
        score: roundScore(entry.score),
      });
    }
  }
  return hits;
};

/** Fuses multiple ranked candidate lists using global-statistics Reciprocal Rank Fusion `Σ weight / (k + rank)`. */
export const fuseRrfLists = (
  lists: readonly (readonly {
    readonly id: unknown;
    readonly row?: Readonly<Record<string, unknown>>;
  }[])[],
  options: {
    readonly k?: number | undefined;
    readonly limit?: number | undefined;
    readonly weights?: readonly number[] | undefined;
  } = {}
): readonly SearchHit[] => {
  const k = clampRrfK(options.k ?? DEFAULT_RRF_K);
  const limit = clampSearchLimit(options.limit ?? DEFAULT_SEARCH_LIMIT);
  const scores = new Map<
    string,
    { id: unknown; row: Readonly<Record<string, unknown>>; score: number }
  >();
  const weights = options.weights ?? [];
  for (let li = 0; li < lists.length; li += 1) {
    1;
    const list = lists[li] as readonly {
      readonly id: unknown;
      readonly row?: Readonly<Record<string, unknown>>;
    }[];
    const w = weights[li] ?? 1;
    for (let ri = 0; ri < list.length; ri += 1) {
      1;
      const item = list[ri] as {
        readonly id: unknown;
        readonly row?: Readonly<Record<string, unknown>>;
      };
      const idKey = valueKey(item.id);
      const add = rrfContribution(ri + 1, k, w);
      const prev = scores.get(idKey);
      if (prev === undefined) {
        scores.set(idKey, { id: item.id, row: item.row ?? {}, score: add });
      } else {
        prev.score = prev.score + add;
      }
    }
  }
  const sorted = [...scores.values()]
    .map((e) => ({ id: e.id, row: e.row, score: roundScore(e.score) }))
    .sort(compareHits);
  return sorted.slice(0, limit);
};

const resolveColumnIndices = (
  relation: RelationInfo,
  requested: readonly string[] | undefined
): Effect.Effect<readonly number[], LogicError> => {
  const cols = requested ?? relation.fulltext;
  if (cols === undefined) {
    const all: number[] = [];
    for (let i = 0; i < relation.columns.length; i += 1) {
      all.push(i);
    }
    return Effect.succeed(all);
  }
  const indices: number[] = [];
  for (const colName of cols) {
    const idx = relation.columns.indexOf(colName);
    if (idx < 0) {
      return dbApiError("db/search", "missing column", colName);
    }
    indices.push(idx);
  }
  return Effect.succeed(indices);
};

const valueToIndexText = (val: unknown): string => {
  if (typeof val === "string") {
    return val;
  }
  if (val === null || val === undefined) {
    return "";
  }
  if (typeof val === "object" || Array.isArray(val)) {
    return JSON.stringify(val);
  }
  return "";
};

const analyzerCacheKey = (analyzer: SearchAnalyzer): string =>
  `${analyzer.kind}:${analyzer.version}:${analyzer.stopwords === undefined ? "" : analyzer.stopwords.join(",")}`;

const getOrBuildLexicalIndex = (
  database: LogicDatabase,
  relation: RelationInfo,
  set: TupleSet,
  colIndices: readonly number[],
  analyzer: SearchAnalyzer,
  idIdx: number | undefined,
  stringOnly: boolean
): LexicalIndex => {
  const cacheKey = `${relation.name}\u0000${colIndices.join(",")}\u0000${analyzerCacheKey(analyzer)}\u0000${stringOnly ? "1" : "0"}\u0000${idIdx ?? -1}`;
  const version = `${database.nextTxId}:${database.excisions.length}:${set.size}`;
  let dbMap = LEXICAL_INDEX_CACHE.get(database);
  if (dbMap === undefined) {
    dbMap = new Map<string, CachedLexicalIndex>();
    LEXICAL_INDEX_CACHE.set(database, dbMap);
  }
  const existing = dbMap.get(cacheKey);
  if (existing !== undefined && existing.version === version) {
    return existing.index;
  }
  const index = new LexicalIndex(analyzer);
  for (const tuple of set.values()) {
    if (stringOnly && typeof tuple[colIndices[0] as number] !== "string") {
      continue;
    }
    const parts: string[] = [];
    for (const colIdx of colIndices) {
      const piece = valueToIndexText(tuple[colIdx]);
      if (piece.length > 0) {
        parts.push(piece);
      }
    }
    const primaryText = parts.join(" ");
    const docId = idIdx === undefined ? tuple : tuple[idIdx];
    index.addDocument(docId, primaryText, tupleToRow(relation, tuple), tuple);
  }
  dbMap.set(cacheKey, { index, version });
  return index;
};

const guardSpilledSearch = (
  database: LogicDatabase,
  relationName: string,
  allowSpilled: boolean | undefined
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    if (database.spines.has(relationName) && allowSpilled !== true) {
      return yield* dbApiError("db/search", "spilled relation", relationName);
    }
    if (allowSpilled === true) {
      yield* ensureSpinesHydrated(database);
    }
  });

/** Runs exact-scored, view-aware, excise-clean inverted full-text search over a relation via the cached `LexicalIndex`, returning ranked hits with highlighted snippets. */
export const searchFulltext = (
  database: LogicDatabase,
  relationName: string,
  queryText: string,
  options: SearchRelationOptions = {}
): Effect.Effect<readonly FtsSearchHit[], LogicError> =>
  Effect.gen(function* () {
    const relation = database.relations.get(relationName);
    if (relation === undefined) {
      return yield* dbApiError("db/search", "unknown relation", relationName);
    }
    yield* guardSpilledSearch(database, relationName, options.allowSpilled);
    const colIndices = yield* resolveColumnIndices(relation, options.columns);
    const set = database.facts.get(relationName);
    if (set === undefined || set.size === 0) {
      return [];
    }
    const idx = getOrBuildLexicalIndex(
      database,
      relation,
      set,
      colIndices,
      IDENTIFIER_ANALYZER,
      undefined,
      false
    );
    return idx.searchExactTfIdf(queryText, {
      limit: options.limit ?? 20,
      snippetRadius: options.snippetRadius ?? 48,
    });
  });

const resolveSearchAnalyzer = (options: SearchOptions): SearchAnalyzer => {
  return {
    kind: options.analyzer ?? "standard",
    ...(options.stopwords === undefined
      ? {}
      : { stopwords: options.stopwords }),
    version: 1,
  } as SearchAnalyzer;
};

const executeLexicalSearch = (
  idx: LexicalIndex,
  queryText: string,
  options: SearchOptions
): readonly SearchHit[] => {
  const useFuzzy = options.mode === "fuzzy" || (options.fuzziness ?? 0) > 0;
  const lexicalHits = useFuzzy
    ? idx.searchFuzzy(queryText, options)
    : idx.searchBm25(queryText, options);
  const rrfLists = options.rrf;
  if (rrfLists !== undefined && rrfLists.length > 0) {
    return fuseRrfLists([lexicalHits, ...rrfLists], {
      k: options.rrfK,
      limit: options.limit,
      weights: options.rrfWeights,
    });
  }
  return lexicalHits;
};

/** Evaluates cached BM25 (active Block-Max WAND), Levenshtein OSA fuzzy, or hybrid RRF search over `relationName` column `fieldName` inside `database`. */
export const searchRelation = (
  database: LogicDatabase,
  relationName: string,
  fieldName: string,
  queryText: string,
  options: SearchOptions = {}
): Effect.Effect<readonly SearchHit[], LogicError> =>
  Effect.gen(function* () {
    const info = database.relations.get(relationName);
    if (info === undefined) {
      return yield* Effect.fail(
        new LogicError({ message: relationNotDeclaredMsg(relationName) })
      );
    }
    yield* guardSpilledSearch(database, relationName, options.allowSpilled);
    const fieldIdx = info.columns.indexOf(fieldName);
    if (fieldIdx < 0) {
      return yield* dbApiError("db/search", "missing column", fieldName);
    }
    const idIdx = info.key === undefined ? 0 : (info.key[0] ?? 0);
    const analyzer = resolveSearchAnalyzer(options);
    const set = database.facts.get(relationName);
    const idx =
      set === undefined || set.size === 0
        ? new LexicalIndex(analyzer)
        : getOrBuildLexicalIndex(
            database,
            info,
            set,
            [fieldIdx],
            analyzer,
            idIdx,
            true
          );
    return executeLexicalSearch(idx, queryText, options);
  });

/** Unified in-memory inverted lexical index with pluggable analyzers, exact integer TF-IDF + snippets, active Block-Max WAND BM25 scoring, and bounded OSA fuzzy search. */
export class LexicalIndex {
  readonly analyzer: SearchAnalyzer;

  private readonly docs: IndexedDoc[] = [];

  private readonly postings = new Map<string, Map<number, number>>();

  private readonly blocks = new Map<string, readonly PostingBlock[]>();

  private totalLength = 0;

  private wandSkippedBlocks = 0;

  constructor(
    analyzer: SearchAnalyzer = { kind: "standard" as const, version: 1 }
  ) {
    this.analyzer = analyzer;
  }

  get docCount(): number {
    return this.docs.length;
  }

  get avgDocLength(): number {
    return this.docs.length === 0 ? 0 : this.totalLength / this.docs.length;
  }

  /** Number of posting blocks skipped by active Block-Max WAND pruning during the most recent `searchBm25` call. */
  get lastWandSkippedBlocks(): number {
    return this.wandSkippedBlocks;
  }

  addDocument(
    id: unknown,
    text: string,
    row: Readonly<Record<string, unknown>> = {},
    tuple?: Tuple
  ): void {
    const tokens = tokenizeText(text, this.analyzer);
    const docIdx = this.docs.length;
    this.docs.push({
      docIdx,
      id,
      idKey: valueKey(id),
      length: tokens.length,
      primaryText: text,
      row,
      ...(tuple === undefined ? {} : { tuple }),
    });
    this.totalLength = this.totalLength + tokens.length;
    for (const tok of tokens) {
      const bucket = getOrSet(
        this.postings,
        tok,
        () => new Map<number, number>()
      );
      bucket.set(docIdx, (bucket.get(docIdx) ?? 0) + 1);
    }
    this.blocks.clear();
  }

  private blocksFor(term: string): readonly PostingBlock[] {
    const cached = this.blocks.get(term);
    if (cached !== undefined) {
      return cached;
    }
    const bucket = this.postings.get(term);
    if (bucket === undefined) {
      return [];
    }
    const built = buildBlocks([...bucket.entries()], this.docs);
    this.blocks.set(term, built);
    return built;
  }

  private collectHits(
    scores: ReadonlyMap<number, number>,
    matched: ReadonlyMap<number, ReadonlySet<string>>,
    limit: number
  ): readonly SearchHit[] {
    const hits = [] as SearchHit[];
    for (const [docIdx, score] of scores) {
      const doc = this.docs[docIdx];
      if (doc === undefined) {
        continue;
      }
      const terms = matched.get(docIdx);
      hits.push({
        id: doc.id,
        matchedTerms: terms === undefined ? [] : [...terms].sort(),
        row: doc.row,
        score: roundScore(score),
      });
    }
    hits.sort(compareHits);
    return hits.slice(0, limit);
  }

  private scorePivotDoc(
    cursors: WandCursor[],
    pivotDoc: number,
    avgdl: number,
    k1: number,
    b: number
  ): {
    readonly alive: WandCursor[];
    readonly matched: readonly string[];
    readonly score: number;
  } {
    const docLen = this.docs[pivotDoc]?.length ?? 1;
    let score = 0;
    const matched = [] as string[];
    const alive = [] as WandCursor[];
    for (const c of cursors) {
      if (c.docId === pivotDoc) {
        score += c.idf * bm25TfNorm(c.tf, docLen, avgdl, k1, b);
        matched.push(c.term);
        if (advanceWandCursorOne(c)) {
          alive.push(c);
        }
      } else {
        alive.push(c);
      }
    }
    matched.sort();
    return { alive, matched, score };
  }

  /** Deterministic exact integer TF-IDF search with `[[term]]` snippets (zero floating-point logarithms). */
  searchExactTfIdf(
    queryText: string,
    options: { readonly limit?: number; readonly snippetRadius?: number } = {}
  ): readonly FtsSearchHit[] {
    const queryTokens = tokenizeText(queryText, this.analyzer);
    if (queryTokens.length === 0 || this.docs.length === 0) {
      return [];
    }
    const uniqueTerms = new Set(queryTokens);
    const scores = new Map<number, number>();
    const matchedTerms = new Map<number, Set<string>>();
    const docCount = this.docs.length;
    for (const term of uniqueTerms) {
      const pm = this.postings.get(term);
      if (pm !== undefined) {
        const df = pm.size;
        for (const [docId, tf] of pm) {
          const contrib = ftsTermScore(tf, df, docCount);
          scores.set(docId, (scores.get(docId) ?? 0) + contrib);
          getOrSet(matchedTerms, docId, () => new Set<string>()).add(term);
        }
      }
    }
    const candidates = [] as {
      readonly doc: IndexedDoc;
      readonly matches: readonly string[];
      readonly score: number;
    }[];
    for (const [docId, score] of scores) {
      const doc = this.docs[docId];
      if (doc !== undefined) {
        const ms = matchedTerms.get(docId);
        const matchList = ms === undefined ? [] : [...ms].sort();
        candidates.push({ doc, matches: matchList, score });
      }
    }
    candidates.sort((a, b) =>
      b.score === a.score
        ? a.doc.idKey.localeCompare(b.doc.idKey)
        : b.score - a.score
    );
    const limit = options.limit ?? 20;
    const radius = options.snippetRadius ?? 48;
    const sliced = limit >= 0 ? candidates.slice(0, limit) : candidates;
    const hits = [] as FtsSearchHit[];
    for (const c of sliced) {
      hits.push({
        matches: c.matches,
        row: c.doc.row,
        score: c.score,
        snippet: buildSnippet(c.doc.primaryText, uniqueTerms, radius),
      });
    }
    return hits;
  }

  private initWandCursors(
    terms: readonly string[],
    nDocs: number,
    avgdl: number,
    k1: number,
    b: number
  ): WandCursor[] {
    const cursors = [] as WandCursor[];
    for (const term of terms) {
      const bucket = this.postings.get(term);
      if (bucket === undefined) {
        continue;
      }
      const idf = bm25Idf(nDocs, bucket.size);
      const cur = makeWandCursor(term, idf, this.blocksFor(term), avgdl, k1, b);
      if (cur !== undefined) {
        cursors.push(cur);
      }
    }
    return cursors;
  }

  /** BM25 lexical search with namespace-level IDF/avgdl and active top-k Block-Max WAND block pruning. */
  searchBm25(
    queryText: string,
    options: SearchOptions = {}
  ): readonly SearchHit[] {
    this.wandSkippedBlocks = 0;
    const terms = [...new Set<string>(tokenizeText(queryText, this.analyzer))];
    if (terms.length === 0 || this.docs.length === 0) {
      return [];
    }
    const limit = clampSearchLimit(options.limit ?? DEFAULT_SEARCH_LIMIT);
    const k1 = options.k1 ?? DEFAULT_BM25_K1;
    const b = options.b ?? DEFAULT_BM25_B;
    const avgdl = this.avgDocLength;
    let cursors = this.initWandCursors(terms, this.docs.length, avgdl, k1, b);
    const topK = [] as TopKEntry[];
    const skipped = { count: 0 };
    let threshold = 0;
    while (cursors.length > 0) {
      cursors.sort((a, b) => a.docId - b.docId);
      const pivotIdx = findWandPivot(cursors, threshold);
      if (pivotIdx < 0) {
        skipped.count = skipped.count + countRemainingBlocks(cursors);
        break;
      }
      const pivotDoc = (cursors[pivotIdx] as WandCursor).docId;
      const { bmUpper, minBlockEnd } = blockUpperBoundAt(
        cursors,
        pivotIdx,
        pivotDoc
      );
      if (wandCanSkipBlock(bmUpper, threshold)) {
        cursors = advanceCursorsPast(
          cursors,
          computeWandSkipTarget(cursors, pivotIdx, minBlockEnd),
          skipped
        );
        continue;
      }
      if ((cursors[0] as WandCursor).docId === pivotDoc) {
        const scored = this.scorePivotDoc(cursors, pivotDoc, avgdl, k1, b);
        const doc = this.docs[pivotDoc];
        if (doc !== undefined) {
          threshold = recordTopKEntry(
            topK,
            {
              docIdx: pivotDoc,
              idKey: doc.idKey,
              matched: scored.matched,
              score: scored.score,
            },
            limit
          );
        }
        cursors = scored.alive;
      } else {
        cursors = advanceCursorsPast(cursors, pivotDoc, skipped);
      }
    }
    this.wandSkippedBlocks = skipped.count;
    return topKEntriesToHits(this.docs, topK);
  }

  /** Typo-tolerant fuzzy lexical search expanding each query token via bounded Optimal String Alignment (0-2 edits) and scoring with tiered `fuzzyEditTierScore`. */
  searchFuzzy(
    queryText: string,
    options: SearchOptions = {}
  ): readonly SearchHit[] {
    const terms = [...new Set<string>(tokenizeText(queryText, this.analyzer))];
    if (terms.length === 0 || this.docs.length === 0) {
      return [];
    }
    const limit = clampSearchLimit(options.limit ?? DEFAULT_SEARCH_LIMIT);
    const maxEdits = clampFuzziness(options.fuzziness ?? 1);
    const k1 = options.k1 ?? DEFAULT_BM25_K1;
    const b = options.b ?? DEFAULT_BM25_B;
    const avgdl = this.avgDocLength;
    const scores = new Map<number, number>();
    const matched = new Map<number, Set<string>>();
    for (const qTerm of terms) {
      for (const [vocabTerm, bucket] of this.postings) {
        const edits = editDistance(qTerm, vocabTerm, maxEdits);
        if (edits > maxEdits) {
          continue;
        }
        for (const [docIdx, tf] of bucket) {
          const docLen = this.docs[docIdx]?.length ?? 1;
          const tfNorm = bm25TfNorm(tf, docLen, avgdl, k1, b) / (k1 + 1.0001);
          const s = fuzzyEditTierScore(edits, tfNorm);
          const prev = scores.get(docIdx) ?? 0;
          if (s > prev) {
            scores.set(docIdx, s);
          }
          getOrSet(matched, docIdx, () => new Set<string>()).add(vocabTerm);
        }
      }
    }
    return this.collectHits(scores, matched, limit);
  }

  /** Unified search dispatch supporting `bm25` (default), `fuzzy`, and `exact-tfidf` modes. */
  search(
    queryText: string,
    options: SearchOptions = {}
  ): readonly SearchHit[] | readonly FtsSearchHit[] {
    if (options.mode === "exact-tfidf") {
      return this.searchExactTfIdf(queryText, {
        limit: options.limit ?? 20,
        snippetRadius: options.snippetRadius ?? 48,
      });
    }
    if (options.mode === "fuzzy" || (options.fuzziness ?? 0) > 0) {
      return this.searchFuzzy(queryText, options);
    }
    return this.searchBm25(queryText, options);
  }
}

/** Compatibility subclass alias for `LexicalIndex`. */
export class SearchIndex extends LexicalIndex {}
