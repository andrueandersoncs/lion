// Generated from specs/fts.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Opt-in in-memory inverted full-text search with exact integer TF-IDF scoring (`db/search`) and bounded, filter-aware relation/payload shape introspection (`db/describe`).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { Effect } from "effect";
import { type LogicError, logicError } from "@/errors/evaluation";
import { ensureSpinesHydrated, LogicDatabase } from "@/logic/database";
import { clampDescribeCount, ftsTermScore, snippetWindowStart } from "@/logic/fts-kernel";
import type { Tuple, TupleSet } from "@/logic/model";
import { isPlainObject, type RelationInfo, show, valueKey } from "@/logic/terms";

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

export interface DescribeRelationOptions {
  readonly cursor?: number;
  readonly includeSamples?: boolean;
  readonly limit?: number;
}

export interface NumericBound {
  readonly max: number;
  readonly min: number;
}

export interface RelationDescription {
  readonly columns: readonly string[];
  readonly cursor: number;
  readonly fulltext?: readonly string[];
  readonly nextCursor: number | null;
  readonly numericBounds: Readonly<Record<string, NumericBound>>;
  readonly observedTypes: Readonly<Record<string, readonly string[]>>;
  readonly payloadFields: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;
  readonly relation: string;
  readonly sampledRows: number;
  readonly samples?: readonly Readonly<Record<string, unknown>>[];
  readonly totalRows: number;
  readonly truncated: boolean;
}

interface IndexedDoc {
  readonly key: string;
  readonly primaryText: string;
  readonly tuple: Tuple;
}

interface CachedFtsIndex {
  readonly docCount: number;
  readonly docs: readonly IndexedDoc[];
  readonly postings: ReadonlyMap<string, ReadonlyMap<number, number>>;
  readonly version: string;
}

export const TOKEN_RE: RegExp = /[\p{L}\p{N}_]+/gu;

export const FTS_CACHE: WeakMap<LogicDatabase, Map<string, CachedFtsIndex>> = new WeakMap<LogicDatabase, Map<string, CachedFtsIndex>>();

/** Unicode NFKC + lowercase word/identifier tokenizer (emits both compound underscore tokens like `prc_v2` and their parts `prc`, `v2`; zero English stemmer bias). */
export const tokenizeText = (text: string): readonly string[] => {
  const norm = text.normalize("NFKC");
  const out: string[] = [];
  for (const m of norm.matchAll(TOKEN_RE)) {
    {
      const tok = ((m[0] ?? "")).toLowerCase();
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
  }
  return out;
};

const tokenMatchesQuery = (rawTok: string, queryTerms: ReadonlySet<string>): boolean => {
  const lower = (rawTok.normalize("NFKC")).toLowerCase();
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
export const buildSnippet = (text: string, queryTerms: ReadonlySet<string>, radius = 48): string => {
  let firstStart = -1;
  let firstEnd = -1;
  const spans: { readonly end: number; readonly start: number; readonly text: string }[] = [];
  for (const m of text.matchAll(TOKEN_RE)) {
    {
      const tok = m[0] ?? "";
      const idx = m.index ?? 0;
      if (tokenMatchesQuery(tok, queryTerms)) {
        spans.push({ "end": (idx + tok.length), "start": idx, "text": tok });
        if (firstStart === -1) {
          firstStart = idx;
          firstEnd = idx + tok.length;
        }
      }
    }
  }
  if (firstStart === -1) {
    return text.length > (2 * radius) ? `${text.slice(0, (2 * radius))}...` : text;
  }
  const winStart = snippetWindowStart(firstStart, radius);
  const winEnd = Math.min(text.length, (firstEnd + radius));
  let out = winStart > 0 ? "..." : "";
  let pos = winStart;
  for (const sp of spans) {
    if ((sp.start >= winStart) && (sp.end <= winEnd)) {
      {
        out = `${out}${text.slice(pos, sp.start)}[[${sp.text}]]`;
        pos = sp.end;
      }
    }
  }
  out = `${out}${text.slice(pos, winEnd)}`;
  if (winEnd < text.length) {
    out = `${out}...`;
  }
  return out;
};

const tupleToRow = (relation: RelationInfo, tuple: Tuple): Record<string, unknown> => {
  const row: Record<string, unknown> = {  };
  let i = 0;
  while (i < relation.columns.length) {
    {
      const col = relation.columns[i];
      if (col !== undefined) {
        row[col] = tuple[i];
      }
      i += 1;
    }
  }
  return row;
};

const resolveColumnIndices = (relation: RelationInfo, requested: readonly string[] | undefined): Effect.Effect<readonly number[], LogicError> => {
  const cols = requested ?? relation.fulltext;
  if (cols === undefined) {
    {
      const all: number[] = [];
      let i = 0;
      while (i < relation.columns.length) {
        {
          all.push(i);
          i += 1;
        }
      }
      return Effect.succeed(all);
    }
  }
  const indices: number[] = [];
  for (const colName of cols) {
    {
      const idx = relation.columns.indexOf(colName);
      if (idx < 0) {
        return logicError(`db/search: relation "${relation.name}" has no column "${colName}".`);
      }
      indices.push(idx);
    }
  }
  return Effect.succeed(indices);
};

const valueToIndexText = (val: unknown): string => {
  if ((typeof val) === "string") {
    return val;
  }
  if ((val === null) || (val === undefined)) {
    return "";
  }
  if (((typeof val) === "object") || Array.isArray(val)) {
    return JSON.stringify(val);
  }
  return "";
};

const getOrBuildIndex = (database: LogicDatabase, relationName: string, set: TupleSet, colIndices: readonly number[]): CachedFtsIndex => {
  const colsKey = colIndices.join(",");
  const cacheKey = `${relationName}\u0000${colsKey}`;
  const version = `${database.nextTxId}:${database.excisions.length}:${set.size}`;
  let dbMap = FTS_CACHE.get(database);
  if (dbMap === undefined) {
    dbMap = new Map<string, CachedFtsIndex>();
    FTS_CACHE.set(database, dbMap);
  }
  const existing = dbMap.get(cacheKey);
  if ((existing !== undefined) && (existing.version === version)) {
    return existing;
  }
  const docs: IndexedDoc[] = [];
  const postings = new Map<string, Map<number, number>>();
  for (const tuple of set.values()) {
    {
      const docId = docs.length;
      const parts: string[] = [];
      for (const colIdx of colIndices) {
        {
          const piece = valueToIndexText(tuple[colIdx]);
          if (piece.length > 0) {
            parts.push(piece);
          }
        }
      }
      const primaryText = parts.join(" ");
      docs.push({ "key": valueKey(tuple), primaryText, tuple });
      for (const tok of tokenizeText(primaryText)) {
        {
          let pm = postings.get(tok);
          if (pm === undefined) {
            pm = new Map<number, number>();
            postings.set(tok, pm);
          }
          pm.set(docId, ((pm.get(docId) ?? 0) + 1));
        }
      }
    }
  }
  const built: CachedFtsIndex = { "docCount": docs.length, docs, postings, version };
  dbMap.set(cacheKey, built);
  return built;
};

const scoreIndex = (idx: CachedFtsIndex, uniqueTerms: ReadonlySet<string>): { readonly doc: IndexedDoc; readonly matches: readonly string[]; readonly score: number }[] => {
  const scores = new Map<number, number>();
  const matchedTerms = new Map<number, Set<string>>();
  for (const term of uniqueTerms) {
    const pm = idx.postings.get(term);
    if (pm !== undefined) {
      {
        const df = pm.size;
        for (const [docId, tf] of pm) {
          const contrib = ftsTermScore(tf, df, idx.docCount);
          scores.set(docId, ((scores.get(docId) ?? 0) + contrib));
          let ms = matchedTerms.get(docId);
          if (ms === undefined) {
            {
              ms = new Set<string>();
              matchedTerms.set(docId, ms);
            }
          }
          ms.add(term);
        }
      }
    }
  }
  const candidates: { readonly doc: IndexedDoc; readonly matches: readonly string[]; readonly score: number }[] = [];
  for (const [docId, score] of scores) {
    const doc = idx.docs[docId];
    if (doc !== undefined) {
      {
        const ms = matchedTerms.get(docId);
        const matchList = ms === undefined ? [] : (Array.from(ms)).sort();
        candidates.push({ doc, "matches": matchList, score });
      }
    }
  }
  candidates.sort(((a, b) => b.score !== a.score ? (b.score - a.score) : a.doc.key.localeCompare(b.doc.key)));
  return candidates;
};

/** Runs exact-scored, view-aware, excise-clean inverted full-text search over a relation, returning ranked hits with highlighted snippets. */
export const searchRelation = (database: LogicDatabase, relationName: string, queryText: string, options: SearchRelationOptions = {  }): Effect.Effect<readonly FtsSearchHit[], LogicError> =>
  Effect.gen(function* () {
  const relation = database.relations.get(relationName);
  if (relation === undefined) {
    return yield* logicError(`db/search: unknown relation "${relationName}".`);
  }
  if (database.spines.has(relationName) && (options.allowSpilled !== true)) {
    return yield* logicError(`db/search: relation "${relationName}" is spilled to LsmSpine; pass { allowSpilled: true } to hydrate and search.`);
  }
  if (options.allowSpilled === true) {
    yield* ensureSpinesHydrated(database);
  }
  const colIndices = yield* resolveColumnIndices(relation, options.columns);
  const queryTokens = tokenizeText(queryText);
  if (queryTokens.length === 0) {
    return [];
  }
  const uniqueTerms = new Set(queryTokens);
  const set = database.facts.get(relationName);
  if ((set === undefined) || (set.size === 0)) {
    return [];
  }
  const idx = getOrBuildIndex(database, relationName, set, colIndices);
  const candidates = scoreIndex(idx, uniqueTerms);
  const limit = options.limit ?? 20;
  const radius = options.snippetRadius ?? 48;
  const sliced = limit >= 0 ? candidates.slice(0, limit) : candidates;
  const hits: FtsSearchHit[] = [];
  for (const c of sliced) {
    hits.push({ "matches": c.matches, "row": tupleToRow(relation, c.doc.tuple), "score": c.score, "snippet": buildSnippet(c.doc.primaryText, uniqueTerms, radius) });
  }
  return hits;
});

const valueKindOf = (val: unknown): string => {
  if (val === null) {
    return "null";
  }
  if (Array.isArray(val)) {
    return "array";
  }
  return typeof val;
};

const recordPayloadShape = (val: unknown, prefix: string, depth: number, fieldTypes: Map<string, Set<string>>): void => {
  if ((depth > 2) || !(isPlainObject(val))) {
    return;
  }
  for (const [k, v] of Object.entries(val)) {
    {
      const path = prefix === "" ? k : `${prefix}.${k}`;
      let types = fieldTypes.get(path);
      if (types === undefined) {
        types = new Set<string>();
        fieldTypes.set(path, types);
      }
      types.add(valueKindOf(v));
      if (isPlainObject(v) && (depth < 2)) {
        recordPayloadShape(v, path, (depth + 1), fieldTypes);
      }
    }
  }
};

const recordTupleColumnStats = (tuple: Tuple, colCount: number, colTypes: Set<string>[], colPayloads: Map<string, Set<string>>[], colMins: (number | undefined)[], colMaxs: (number | undefined)[]): void => {
  let j = 0;
  while (j < colCount) {
    {
      const v = tuple[j];
      const ts = colTypes[j];
      if (ts !== undefined) {
        ts.add(valueKindOf(v));
      }
      const pm = colPayloads[j];
      if ((pm !== undefined) && isPlainObject(v)) {
        recordPayloadShape(v, "", 0, pm);
      }
      if (((typeof v) === "number") && Number.isFinite(v)) {
        const curMin = colMins[j];
        const curMax = colMaxs[j];
        if ((curMin === undefined) || (v < curMin)) {
          colMins[j] = v;
        }
        if ((curMax === undefined) || (v > curMax)) {
          colMaxs[j] = v;
        }
      }
      j += 1;
    }
  }
};

const summarizePayloadFieldMap = (pm: Map<string, Set<string>>): Readonly<Record<string, readonly string[]>> => {
  const rec: Record<string, readonly string[]> = {  };
  for (const fp of (Array.from(pm.keys())).sort()) {
    {
      const ft = pm.get(fp);
      if (ft !== undefined) {
        rec[fp] = (Array.from(ft)).sort();
      }
    }
  }
  return rec;
};

const summarizeRelationColumns = (columns: readonly string[], colTypes: readonly Set<string>[], colPayloads: readonly Map<string, Set<string>>[], colMins: readonly (number | undefined)[], colMaxs: readonly (number | undefined)[]): { readonly numericBounds: Record<string, NumericBound>; readonly observedTypes: Record<string, readonly string[]>; readonly payloadFields: Record<string, Readonly<Record<string, readonly string[]>>> } => {
  const observedTypes: Record<string, readonly string[]> = {  };
  const payloadFields: Record<string, Readonly<Record<string, readonly string[]>>> = {  };
  const numericBounds: Record<string, NumericBound> = {  };
  let k = 0;
  while (k < columns.length) {
    {
      const colName = columns[k];
      if (colName !== undefined) {
        const ts = colTypes[k];
        observedTypes[colName] = ts === undefined ? [] : (Array.from(ts)).sort();
        const pm = colPayloads[k];
        if ((pm !== undefined) && (pm.size > 0)) {
          payloadFields[colName] = summarizePayloadFieldMap(pm);
        }
        const mn = colMins[k];
        const mx = colMaxs[k];
        if ((mn !== undefined) && (mx !== undefined)) {
          numericBounds[colName] = { "max": mx, "min": mn };
        }
      }
      k += 1;
    }
  }
  return { numericBounds, observedTypes, payloadFields };
};

const describeOneRelation = (database: LogicDatabase, relation: RelationInfo, options: DescribeRelationOptions): RelationDescription => {
  const set = database.facts.get(relation.name);
  const rows = set === undefined ? [] : Array.from(set.values());
  const totalRows = rows.length;
  const cursor = Math.max(0, (options.cursor ?? 0));
  const limit = options.limit ?? 200;
  const sampledRows = clampDescribeCount(totalRows, cursor, limit);
  const truncated = (cursor + sampledRows) < totalRows;
  const nextCursor = truncated ? (cursor + sampledRows) : null;
  const colTypes: Set<string>[] = [];
  const colPayloads: Map<string, Set<string>>[] = [];
  const colMins: (number | undefined)[] = [];
  const colMaxs: (number | undefined)[] = [];
  let c = 0;
  while (c < relation.columns.length) {
    {
      colTypes.push(new Set<string>());
      colPayloads.push(new Map<string, Set<string>>());
      colMins.push(undefined);
      colMaxs.push(undefined);
      c += 1;
    }
  }
  const samples: Record<string, unknown>[] = [];
  let idx = cursor;
  const end = cursor + sampledRows;
  while (idx < end) {
    {
      const tuple = rows[idx];
      if (tuple !== undefined) {
        if (options.includeSamples === true) {
          samples.push(tupleToRow(relation, tuple));
        }
        recordTupleColumnStats(tuple, relation.columns.length, colTypes, colPayloads, colMins, colMaxs);
      }
      idx += 1;
    }
  }
  const colStats = summarizeRelationColumns(relation.columns, colTypes, colPayloads, colMins, colMaxs);
  return { "columns": Array.from(relation.columns), cursor, ...((relation.fulltext === undefined ? {  } : { "fulltext": Array.from(relation.fulltext) })), nextCursor, "numericBounds": colStats.numericBounds, "observedTypes": colStats.observedTypes, "payloadFields": colStats.payloadFields, "relation": relation.name, sampledRows, ...((options.includeSamples === true ? { samples } : {  })), totalRows, truncated };
};

/** Introspects observed types, nested JSON payload fields, numeric bounds, and optional sample rows for one relation or all declared relations, respecting the active database view (`db/filter`, `db/as-of`, `assuming`). */
export const describeRelation = (database: LogicDatabase, relationName?: string, options: DescribeRelationOptions = {  }): Effect.Effect<RelationDescription | readonly RelationDescription[], LogicError> =>
  Effect.gen(function* () {
  if (relationName === undefined) {
    const names = (Array.from(database.relations.keys())).sort();
    const out: RelationDescription[] = [];
    for (const n of names) {
      {
        const rel = database.relations.get(n);
        if (rel !== undefined) {
          out.push(describeOneRelation(database, rel, options));
        }
      }
    }
    return out;
  }
  const relation = database.relations.get(relationName);
  if (relation === undefined) {
    return yield* logicError(`db/describe: unknown relation "${relationName}".`);
  }
  return describeOneRelation(database, relation, options);
});

/** Alias for `searchRelation` (opt-in multi-column full-text search with exact integer TF-IDF scoring and `[[term]]` snippets). */
export const searchFulltext = (database: LogicDatabase, relationName: string, queryText: string, options: SearchRelationOptions = {  }): Effect.Effect<readonly FtsSearchHit[], LogicError> =>
  searchRelation(database, relationName, queryText, options);
