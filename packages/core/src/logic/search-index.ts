// Generated from specs/search-index.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Opt-in inverted-index BM25 with block-max WAND pruning, Optimal String Alignment fuzzy search, versioned analyzers, and global-statistics Reciprocal Rank Fusion (RRF).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { LogicError } from "@/errors/evaluation";
import type { LogicDatabase } from "@/logic/database";
import { dbApiError } from "@/logic/fts";
import { relationNotDeclaredMsg } from "@/logic/query-options";
import { clampFuzziness, clampRrfK, clampSearchLimit, fuzzyEditTierScore, rrfContribution } from "@/logic/search-index-kernel";
import { getOrSet, valueKey } from "@/logic/terms";
import { Effect } from "effect";

export interface SearchAnalyzer {
  readonly kind: "lowercase" | "standard" | "whitespace";
  readonly stopwords?: readonly string[];
  readonly version: number;
}

export interface SearchOptions {
  readonly analyzer?: "lowercase" | "standard" | "whitespace";
  readonly b?: number;
  readonly fuzziness?: number;
  readonly k1?: number;
  readonly limit?: number;
  readonly mode?: "bm25" | "fuzzy";
  readonly rrf?: readonly (readonly { readonly id: unknown; readonly row?: Readonly<Record<string, unknown>>; readonly score?: number }[])[];
  readonly rrfK?: number;
  readonly rrfWeights?: readonly number[];
  readonly stopwords?: readonly string[];
}

export interface SearchHit {
  readonly id: unknown;
  readonly matchedTerms?: readonly string[];
  readonly row: Readonly<Record<string, unknown>>;
  readonly score: number;
}

export interface PostingBlock {
  readonly docs: readonly (readonly [number, number])[];
  readonly maxTf: number;
  readonly minLen: number;
}

export interface IndexedDoc {
  readonly docIdx: number;
  readonly id: unknown;
  readonly idKey: string;
  readonly length: number;
  readonly row: Readonly<Record<string, unknown>>;
}

const BLOCK_SIZE = 64;

export const DEFAULT_BM25_K1 = 1.2;

export const DEFAULT_BM25_B = 0.75;

export const DEFAULT_RRF_K = 60;

export const DEFAULT_SEARCH_LIMIT = 10;

const NON_WORD_RE = /[^a-z0-9]+/g;

const WS_RE = /\s+/g;

const roundScore = (s: number): number =>
  Math.round((s * 1_000_000)) / 1_000_000;

const compareHits = (a: SearchHit, b: SearchHit): number =>
  b.score !== a.score ? (b.score - a.score) : (valueKey(a.id)).localeCompare(valueKey(b.id));

/** Tokenizes `text` according to a versioned analyzer (`standard`, `lowercase`, or `whitespace`) with optional stopword filtering. */
export const tokenizeText = (text: string, analyzer: SearchAnalyzer = { "kind": "standard" as const, "version": 1 }): readonly string[] => {
  const norm = analyzer.kind === "whitespace" ? text.trim() : (analyzer.kind === "lowercase" ? (text.toLowerCase()).trim() : ((text.toLowerCase()).replaceAll(NON_WORD_RE, " ")).trim());
  if (norm === "") {
    return [];
  }
  const raw = norm.split(WS_RE);
  const sw = analyzer.stopwords;
  if ((sw === undefined) || (sw.length === 0)) {
    return raw;
  }
  const stops = new Set<string>(sw);
  return raw.filter(((t) => !(stops.has(t))));
};

const osaCell = (a: string, b: string, i: number, j: number, prev2: readonly number[], prev1: readonly number[], curr: readonly number[]): number => {
  const cost = a.charCodeAt((i - 1)) === b.charCodeAt((j - 1)) ? 0 : 1;
  let best = Math.min(((prev1[j] as number) + 1), ((curr[(j - 1)] as number) + 1), ((prev1[(j - 1)] as number) + cost));
  if (((i > 1) && (j > 1)) && ((a.charCodeAt((i - 1)) === b.charCodeAt((j - 2))) && (a.charCodeAt((i - 2)) === b.charCodeAt((j - 1))))) {
    best = Math.min(best, ((prev2[(j - 2)] as number) + 1));
  }
  return best;
};

/** Optimal String Alignment distance (insert, delete, substitute, adjacent transposition) with early cutoff past `maxEdits`. */
export const levenshteinOsa = (a: string, b: string, maxEdits = 2): number => {
  if (a === b) {
    return 0;
  }
  const la = a.length;
  const lb = b.length;
  if (Math.abs((la - lb)) > maxEdits) {
    return maxEdits + 1;
  }
  let prev2 = [] as number[];
  let prev1 = Array.from({ "length": lb + 1 }, ((_, j) => j));
  for (let i = 1; i <= la; i += 1) {
    const curr = [i];
    let rowMin = i;
    for (let j = 1; j <= lb; j += 1) {
      const best = osaCell(a, b, i, j, prev2, prev1, curr);
      curr.push(best);
      if (best < rowMin) {
        rowMin = best;
      }
    }
    if (rowMin > maxEdits) {
      return maxEdits + 1;
    }
    prev2 = prev1;
    prev1 = curr;
  }
  return prev1[lb] as number;
};

const bm25TfNorm = (tf: number, docLen: number, avgdl: number, k1: number, b: number): number => {
  const normLen = avgdl > 0 ? (docLen / avgdl) : 1;
  const denom = tf + (k1 * ((1 - b) + (b * normLen)));
  return denom <= 0 ? 0 : ((tf * (k1 + 1)) / denom);
};

const bm25Idf = (nDocs: number, df: number): number =>
  Math.log((1 + (((nDocs - df) + 0.5) / (df + 0.5))));

const buildBlocks = (postings: readonly (readonly [number, number])[], docs: readonly IndexedDoc[]): readonly PostingBlock[] => {
  const blocks = [] as PostingBlock[];
  for (let i = 0; i < postings.length; i += BLOCK_SIZE) {
    const slice = postings.slice(i, (i + BLOCK_SIZE));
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
    blocks.push({ "docs": slice, maxTf, minLen });
  }
  return blocks;
};

/** Fuses multiple ranked candidate lists using global-statistics Reciprocal Rank Fusion `Σ weight / (k + rank)`. */
export const fuseRrfLists = (lists: readonly (readonly { readonly id: unknown; readonly row?: Readonly<Record<string, unknown>> }[])[], options: { readonly k?: number | undefined; readonly limit?: number | undefined; readonly weights?: readonly number[] | undefined } = {  }): readonly SearchHit[] => {
  const k = clampRrfK((options.k ?? DEFAULT_RRF_K));
  const limit = clampSearchLimit((options.limit ?? DEFAULT_SEARCH_LIMIT));
  const scores = new Map<string, { id: unknown; row: Readonly<Record<string, unknown>>; score: number }>();
  const weights = options.weights ?? [];
  for (let li = 0; li < lists.length; li += 1) {
    const list = lists[li] as readonly { readonly id: unknown; readonly row?: Readonly<Record<string, unknown>> }[];
    const w = weights[li] ?? 1;
    for (let ri = 0; ri < list.length; ri += 1) {
      const item = list[ri] as { readonly id: unknown; readonly row?: Readonly<Record<string, unknown>> };
      const idKey = valueKey(item.id);
      const add = rrfContribution((ri + 1), k, w);
      const prev = scores.get(idKey);
      if (prev === undefined) {
        scores.set(idKey, { "id": item.id, "row": item.row ?? {  }, "score": add });
      } else {
        prev.score = prev.score + add;
      }
    }
  }
  const sorted = (([...(scores.values())]).map(((e) => ({ "id": e.id, "row": e.row, "score": roundScore(e.score) })))).sort(compareHits);
  return sorted.slice(0, limit);
};

const populateRelationIndex = (database: LogicDatabase, relationName: string, columns: readonly string[], fieldIdx: number, idIdx: number, idx: SearchIndex): void => {
  const rows = database.facts.get(relationName);
  if (rows === undefined) {
    return;
  }
  for (const tuple of rows.values()) {
    const text = tuple[fieldIdx];
    if ((typeof text) !== "string") {
      continue;
    }
    const row = {  } as Record<string, unknown>;
    for (let ci = 0; ci < columns.length; ci += 1) {
      row[(columns[ci] as string)] = tuple[ci];
    }
    idx.addDocument(tuple[idIdx], text, row);
  }
};

/** Evaluates BM25, Levenshtein fuzzy, or hybrid RRF search over `relationName` column `fieldName` inside `database`. */
export const searchRelation = (database: LogicDatabase, relationName: string, fieldName: string, queryText: string, options: SearchOptions = {  }): Effect.Effect<readonly SearchHit[], LogicError> => {
  const info = database.relations.get(relationName);
  if (info === undefined) {
    return Effect.fail(new LogicError({ "message": relationNotDeclaredMsg(relationName) }));
  }
  const fieldIdx = info.columns.indexOf(fieldName);
  if (fieldIdx < 0) {
    return dbApiError("db/search", "missing column", fieldName);
  }
  const idIdx = info.key === undefined ? 0 : (info.key[0] ?? 0);
  const analyzer = { "kind": options.analyzer ?? "standard", ...((options.stopwords === undefined ? {  } : { "stopwords": options.stopwords })), "version": 1 } as SearchAnalyzer;
  const idx = new SearchIndex(analyzer);
  populateRelationIndex(database, relationName, info.columns, fieldIdx, idIdx, idx);
  const useFuzzy = (options.mode === "fuzzy") || ((options.fuzziness ?? 0) > 0);
  const lexicalHits = useFuzzy ? idx.searchFuzzy(queryText, options) : idx.searchBm25(queryText, options);
  if ((options.rrf?.length ?? 0) > 0) {
    return Effect.succeed(fuseRrfLists([lexicalHits, ...((options.rrf ?? []))], { "k": options.rrfK, "limit": options.limit, "weights": options.rrfWeights }));
  }
  return Effect.succeed(lexicalHits);
};

/** In-memory inverted index with versioned analyzers, block-max WAND BM25 scoring, and Levenshtein OSA fuzzy expansion. */
export class SearchIndex {
  readonly analyzer: SearchAnalyzer;

  private readonly docs: IndexedDoc[] = [];

  private readonly postings = new Map<string, Map<number, number>>();

  private readonly blocks = new Map<string, readonly PostingBlock[]>();

  private totalLength = 0;

  constructor(analyzer: SearchAnalyzer = { "kind": "standard" as const, "version": 1 }) {
    this.analyzer = analyzer;
  }

  get docCount(): number {
    return this.docs.length;
  }

  get avgDocLength(): number {
    return this.docs.length === 0 ? 0 : (this.totalLength / this.docs.length);
  }

  addDocument(id: unknown, text: string, row: Readonly<Record<string, unknown>> = {  }): void {
    const tokens = tokenizeText(text, this.analyzer);
    const docIdx = this.docs.length;
    this.docs.push({ docIdx, id, "idKey": valueKey(id), "length": tokens.length, row });
    this.totalLength = this.totalLength + tokens.length;
    for (const tok of tokens) {
      const bucket = getOrSet(this.postings, tok, (() => new Map<number, number>()));
      bucket.set(docIdx, ((bucket.get(docIdx) ?? 0) + 1));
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
    const built = buildBlocks([...(bucket.entries())], this.docs);
    this.blocks.set(term, built);
    return built;
  }

  private scoreTermBlocks(term: string, idf: number, avgdl: number, k1: number, b: number, floor: number, singleTerm: boolean, scores: Map<number, number>, matched: Map<number, Set<string>>): void {
    const termBlocks = this.blocksFor(term);
    for (const blk of termBlocks) {
      const ceil = idf * bm25TfNorm(blk.maxTf, blk.minLen, avgdl, k1, b);
      if (singleTerm && (ceil <= floor)) {
        continue;
      }
      for (const [docIdx, tf] of blk.docs) {
        const docLen = this.docs[docIdx]?.length ?? 1;
        const s = idf * bm25TfNorm(tf, docLen, avgdl, k1, b);
        scores.set(docIdx, ((scores.get(docIdx) ?? 0) + s));
        (getOrSet(matched, docIdx, (() => new Set<string>()))).add(term);
      }
    }
  }

  private collectHits(scores: ReadonlyMap<number, number>, matched: ReadonlyMap<number, ReadonlySet<string>>, limit: number): readonly SearchHit[] {
    const hits = [] as SearchHit[];
    for (const [docIdx, score] of scores) {
      const doc = this.docs[docIdx];
      if (doc === undefined) {
        continue;
      }
      const terms = matched.get(docIdx);
      hits.push({ "id": doc.id, "matchedTerms": terms === undefined ? [] : ([...(terms)]).sort(), "row": doc.row, "score": roundScore(score) });
    }
    hits.sort(compareHits);
    return hits.slice(0, limit);
  }

  /** BM25 lexical search with namespace-level IDF/avgdl and block-max WAND block pruning. */
  searchBm25(queryText: string, options: SearchOptions = {  }): readonly SearchHit[] {
    const terms = [...(new Set<string>(tokenizeText(queryText, this.analyzer)))];
    if ((terms.length === 0) || (this.docs.length === 0)) {
      return [];
    }
    const limit = clampSearchLimit((options.limit ?? DEFAULT_SEARCH_LIMIT));
    const k1 = options.k1 ?? DEFAULT_BM25_K1;
    const b = options.b ?? DEFAULT_BM25_B;
    const avgdl = this.avgDocLength;
    const nDocs = this.docs.length;
    const scores = new Map<number, number>();
    const matched = new Map<number, Set<string>>();
    const singleTerm = terms.length === 1;
    for (const term of terms) {
      const bucket = this.postings.get(term);
      if (bucket === undefined) {
        continue;
      }
      const idf = bm25Idf(nDocs, bucket.size);
      this.scoreTermBlocks(term, idf, avgdl, k1, b, 0, singleTerm, scores, matched);
    }
    return this.collectHits(scores, matched, limit);
  }

  /** Typo-tolerant fuzzy lexical search expanding each query token via Optimal String Alignment (0-2 edits) and scoring with tiered `fuzzyEditTierScore`. */
  searchFuzzy(queryText: string, options: SearchOptions = {  }): readonly SearchHit[] {
    const terms = [...(new Set<string>(tokenizeText(queryText, this.analyzer)))];
    if ((terms.length === 0) || (this.docs.length === 0)) {
      return [];
    }
    const limit = clampSearchLimit((options.limit ?? DEFAULT_SEARCH_LIMIT));
    const maxEdits = clampFuzziness((options.fuzziness ?? 1));
    const k1 = options.k1 ?? DEFAULT_BM25_K1;
    const b = options.b ?? DEFAULT_BM25_B;
    const avgdl = this.avgDocLength;
    const scores = new Map<number, number>();
    const matched = new Map<number, Set<string>>();
    for (const qTerm of terms) {
      for (const [vocabTerm, bucket] of this.postings) {
        const edits = levenshteinOsa(qTerm, vocabTerm, maxEdits);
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
          (getOrSet(matched, docIdx, (() => new Set<string>()))).add(vocabTerm);
        }
      }
    }
    return this.collectHits(scores, matched, limit);
  }
}
