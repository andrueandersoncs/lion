/**
 * Pure zero-I/O pluggable secondary index protocol (text, vector, geospatial, custom) integrated with transactional updates, branching, and content-addressed commit digests.
 */

import type { Tuple } from "@/logic/model";
import { valueKey } from "@/logic/terms";
import { sha256Utf8 } from "@/modules/lib/encoding";

export interface SecondaryIndexDelta {
  readonly added: readonly Tuple[];
  readonly removed: readonly Tuple[];
}

export interface SecondaryIndexQuery {
  readonly kind: string;
  readonly limit?: number;
  readonly params: Readonly<Record<string, unknown>>;
}

export interface SecondaryIndexHit {
  readonly score?: number;
  readonly tuple: Tuple;
}

/** Pure persistent secondary index contract (no I/O in `@lionlang/core`), maintained on commits and branch snapshots. */
export interface SecondaryIndex {
  readonly columns: readonly number[];
  readonly estimate: (query: SecondaryIndexQuery) => number;
  readonly generationDigest: () => string;
  readonly name: string;
  readonly relation: string;
  readonly search: (
    query: SecondaryIndexQuery,
    filter?: (tuple: Tuple) => boolean
  ) => readonly SecondaryIndexHit[];
  readonly transact: (delta: SecondaryIndexDelta) => SecondaryIndex;
}

/** Copy-on-write registry of secondary indexes attached to a `LogicDatabase`. */
export class SecondaryIndexRegistry {
  private readonly byName = new Map<string, SecondaryIndex>();

  constructor(initial?: Iterable<SecondaryIndex>) {
    if (initial !== undefined) {
      for (const idx of initial) {
        this.byName.set(idx.name, idx);
      }
    }
  }

  get size(): number {
    return this.byName.size;
  }

  register(index: SecondaryIndex): void {
    this.byName.set(index.name, index);
  }

  unregister(name: string): boolean {
    return this.byName.delete(name);
  }

  get(name: string): SecondaryIndex | undefined {
    return this.byName.get(name);
  }

  list(): readonly SecondaryIndex[] {
    return [...this.byName.values()];
  }

  forRelation(relation: string): readonly SecondaryIndex[] {
    const out: SecondaryIndex[] = [];
    for (const idx of this.byName.values()) {
      if (idx.relation === relation) {
        out.push(idx);
      }
    }
    return out;
  }

  applyDelta(relation: string, delta: SecondaryIndexDelta): void {
    if (delta.added.length === 0 && delta.removed.length === 0) {
      return;
    }
    for (const [name, idx] of this.byName) {
      if (idx.relation === relation) {
        this.byName.set(name, idx.transact(delta));
      }
    }
  }

  /** Deterministic map of `indexName -> generationDigest` suitable for embedding in DIS commit metadata. */
  digests(): Readonly<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const name of [...this.byName.keys()].sort()) {
      out[name] = (this.byName.get(name) as SecondaryIndex).generationDigest();
    }
    return out;
  }

  clone(): SecondaryIndexRegistry {
    return new SecondaryIndexRegistry(this.byName.values());
  }
}

const defaultTokenize = (text: string): readonly string[] =>
  text
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length > 0);

const computeDigest = (
  kind: string,
  name: string,
  relation: string,
  tuples: ReadonlyMap<string, Tuple>
): string => {
  const keys = [...tuples.keys()].sort();
  return sha256Utf8(JSON.stringify({ keys, kind, name, relation }));
};

/** Built-in pure inverted full-text secondary index supporting token-conjunction and prefix search with TF overlap scoring. */
export const createInvertedTextIndex = (
  name: string,
  relation: string,
  textColumn: number,
  initial: Iterable<Tuple> = [],
  tokenize: (text: string) => readonly string[] = defaultTokenize
): SecondaryIndex => {
  const make = (
    tuples: ReadonlyMap<string, Tuple>,
    postings: ReadonlyMap<string, ReadonlySet<string>>
  ): SecondaryIndex => ({
    columns: [textColumn],
    estimate: (query) => {
      const q = typeof query.params.text === "string" ? query.params.text : "";
      const toks = tokenize(q);
      if (toks.length === 0) {
        return tuples.size;
      }
      let best = tuples.size;
      for (const t of toks) {
        best = Math.min(best, postings.get(t)?.size ?? 0);
      }
      return best;
    },
    generationDigest: () => computeDigest("text", name, relation, tuples),
    name,
    relation,
    search: (query, filter) => {
      const q = typeof query.params.text === "string" ? query.params.text : "";
      const toks = tokenize(q);
      if (toks.length === 0) {
        return [];
      }
      const scores = new Map<string, number>();
      for (const tok of toks) {
        const matched = postings.get(tok);
        if (matched !== undefined) {
          for (const k of matched) {
            scores.set(k, (scores.get(k) ?? 0) + 1);
          }
        }
      }
      const requireAll = query.params.mode !== "any";
      const hits: SecondaryIndexHit[] = [];
      for (const [k, score] of scores) {
        if (requireAll && score < toks.length) {
          continue;
        }
        const tuple = tuples.get(k);
        if (tuple !== undefined && (filter === undefined || filter(tuple))) {
          hits.push({ score: score / toks.length, tuple });
        }
      }
      hits.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
      return query.limit === undefined ? hits : hits.slice(0, query.limit);
    },
    transact: (delta) => {
      const nextTuples = new Map(tuples);
      const nextPostings = new Map<string, Set<string>>();
      for (const [tok, set] of postings) {
        nextPostings.set(tok, new Set(set));
      }
      for (const tuple of delta.removed) {
        const k = valueKey(tuple);
        nextTuples.delete(k);
        const raw = tuple[textColumn];
        if (typeof raw === "string") {
          for (const tok of tokenize(raw)) {
            const set = nextPostings.get(tok);
            if (set !== undefined) {
              set.delete(k);
              if (set.size === 0) {
                nextPostings.delete(tok);
              }
            }
          }
        }
      }
      for (const tuple of delta.added) {
        const k = valueKey(tuple);
        nextTuples.set(k, tuple);
        const raw = tuple[textColumn];
        if (typeof raw === "string") {
          for (const tok of tokenize(raw)) {
            let set = nextPostings.get(tok);
            if (set === undefined) {
              set = new Set<string>();
              nextPostings.set(tok, set);
            }
            set.add(k);
          }
        }
      }
      return make(nextTuples, nextPostings);
    },
  });
  return make(new Map(), new Map()).transact({
    added: [...initial],
    removed: [],
  });
};

const vectorScore = (
  a: readonly number[],
  b: readonly number[],
  metric: "cosine" | "l2"
): number => {
  const len = Math.min(a.length, b.length);
  if (metric === "l2") {
    let sq = 0;
    for (let i = 0; i < len; i += 1) {
      const d = (a[i] as number) - (b[i] as number);
      sq += d * d;
    }
    return -Math.sqrt(sq);
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    const x = a[i] as number;
    const y = b[i] as number;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
};

/** Built-in pure vector similarity secondary index (`cosine` or `l2`) supporting pre-filtered top-K search. */
export const createVectorIndex = (
  name: string,
  relation: string,
  vectorColumn: number,
  metric: "cosine" | "l2" = "cosine",
  initial: Iterable<Tuple> = []
): SecondaryIndex => {
  const make = (tuples: ReadonlyMap<string, Tuple>): SecondaryIndex => ({
    columns: [vectorColumn],
    estimate: (query) =>
      query.limit === undefined
        ? tuples.size
        : Math.min(tuples.size, Math.max(0, query.limit)),
    generationDigest: () => computeDigest("vector", name, relation, tuples),
    name,
    relation,
    search: (query, filter) => {
      const target = query.params.vector;
      if (!Array.isArray(target)) {
        return [];
      }
      const vec = target as readonly number[];
      const hits: SecondaryIndexHit[] = [];
      for (const tuple of tuples.values()) {
        if (filter !== undefined && !filter(tuple)) {
          continue;
        }
        const raw = tuple[vectorColumn];
        if (!Array.isArray(raw)) {
          continue;
        }
        hits.push({
          score: vectorScore(vec, raw as readonly number[], metric),
          tuple,
        });
      }
      hits.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
      return query.limit === undefined ? hits : hits.slice(0, query.limit);
    },
    transact: (delta) => {
      const next = new Map(tuples);
      for (const tuple of delta.removed) {
        next.delete(valueKey(tuple));
      }
      for (const tuple of delta.added) {
        next.set(valueKey(tuple), tuple);
      }
      return make(next);
    },
  });
  return make(new Map()).transact({ added: [...initial], removed: [] });
};
