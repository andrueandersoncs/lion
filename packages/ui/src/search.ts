/**
 * Lightweight BM25 + fuzzy identifier index for UI command palettes, REPL search, and static docs indexing.
 */

export interface SearchAnalyzer {
  readonly kind: "identifier" | "lowercase" | "standard" | "whitespace";
  readonly stopwords?: readonly string[];
  readonly version: number;
}

export interface SearchHit {
  readonly id: number | string;
  readonly score: number;
}

export const DEFAULT_BM25_K1 = 1.2;
export const DEFAULT_BM25_B = 0.75;
export const IDENTIFIER_ANALYZER: SearchAnalyzer = {
  kind: "identifier",
  version: 1,
};

const TOKEN_RE = /[\p{L}\p{N}_]+/gu;
const NON_WORD_RE = /[^a-z0-9]+/g;
const WS_RE = /\s+/g;

const applyStopwords = (
  raw: readonly string[],
  sw: readonly string[] | undefined
): readonly string[] => {
  if (sw === undefined || sw.length === 0) {
    return raw;
  }
  const stops = new Set(sw);
  return raw.filter((t) => !stops.has(t));
};

export const tokenizeText = (
  text: string,
  analyzer: SearchAnalyzer = { kind: "standard", version: 1 }
): readonly string[] => {
  if (analyzer.kind === "identifier") {
    const out: string[] = [];
    for (const m of text.normalize("NFKC").matchAll(TOKEN_RE)) {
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
    return applyStopwords(out, analyzer.stopwords);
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

const osaDistance = (a: string, b: string, maxEdits: number): number => {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > maxEdits) {
    return maxEdits + 1;
  }
  const dp: number[][] = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (__, j) => (i === 0 ? j : j === 0 ? i : 0))
  );
  for (let i = 1; i <= m; i += 1) {
    const row = dp[i];
    const prev = dp[i - 1];
    if (row === undefined || prev === undefined) {
      continue;
    }
    let rowMin = maxEdits + 1;
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const up = prev[j] ?? maxEdits + 1;
      const left = row[j - 1] ?? maxEdits + 1;
      const diag = prev[j - 1] ?? maxEdits + 1;
      let val = Math.min(up + 1, left + 1, diag + cost);
      const diag2 = dp[i - 2]?.[j - 2];
      if (
        diag2 !== undefined &&
        i > 1 &&
        j > 1 &&
        a[i - 1] === b[j - 2] &&
        a[i - 2] === b[j - 1]
      ) {
        val = Math.min(val, diag2 + 1);
      }
      row[j] = val;
      if (val < rowMin) {
        rowMin = val;
      }
    }
    if (rowMin > maxEdits) {
      return maxEdits + 1;
    }
  }
  return dp[m]?.[n] ?? maxEdits + 1;
};

interface IndexedEntry {
  readonly id: number | string;
  readonly len: number;
  readonly tf: ReadonlyMap<string, number>;
}

/** In-memory BM25 and bounded fuzzy lexical index for UI command palettes and REPL node search. */
export class LexicalIndex {
  private readonly analyzer: SearchAnalyzer;
  private readonly docs: IndexedEntry[] = [];
  private readonly postings = new Map<string, Map<number, number>>();
  private totalLen = 0;

  constructor(analyzer: SearchAnalyzer = IDENTIFIER_ANALYZER) {
    this.analyzer = analyzer;
  }

  addDocument(id: number | string, text: string): void {
    const tokens = tokenizeText(text, this.analyzer);
    const tf = new Map<string, number>();
    for (const tok of tokens) {
      tf.set(tok, (tf.get(tok) ?? 0) + 1);
    }
    const idx = this.docs.length;
    this.docs.push({ id, len: tokens.length, tf });
    this.totalLen += tokens.length;
    for (const [term, count] of tf) {
      let map = this.postings.get(term);
      if (map === undefined) {
        map = new Map<number, number>();
        this.postings.set(term, map);
      }
      map.set(idx, count);
    }
  }

  searchBm25(
    query: string,
    options: {
      readonly b?: number;
      readonly k1?: number;
      readonly limit?: number;
    } = {}
  ): readonly SearchHit[] {
    const terms = [...new Set(tokenizeText(query, this.analyzer))];
    const n = this.docs.length;
    if (terms.length === 0 || n === 0) {
      return [];
    }
    const k1 = options.k1 ?? DEFAULT_BM25_K1;
    const b = options.b ?? DEFAULT_BM25_B;
    const avgdl = this.totalLen === 0 ? 1 : this.totalLen / n;
    const scores = new Map<number, number>();
    for (const term of terms) {
      const dfMap = this.postings.get(term);
      if (dfMap === undefined) {
        continue;
      }
      const idf = Math.log(1 + (n - dfMap.size + 0.5) / (dfMap.size + 0.5));
      for (const [docIdx, tf] of dfMap) {
        const entry = this.docs[docIdx];
        if (entry === undefined) {
          continue;
        }
        const dl = entry.len;
        const norm = (tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * dl) / avgdl));
        scores.set(docIdx, (scores.get(docIdx) ?? 0) + idf * norm);
      }
    }
    const limit = options.limit ?? 10;
    return [...scores.entries()]
      .flatMap(([idx, score]) => {
        const entry = this.docs[idx];
        return entry === undefined ? [] : [{ id: entry.id, score }];
      })
      .sort((x, y) => y.score - x.score)
      .slice(0, limit);
  }

  searchFuzzy(
    query: string,
    options: { readonly fuzziness?: number; readonly limit?: number } = {}
  ): readonly SearchHit[] {
    const terms = [...new Set(tokenizeText(query, this.analyzer))];
    const maxEdits = Math.max(0, Math.min(2, options.fuzziness ?? 1));
    if (terms.length === 0 || this.docs.length === 0) {
      return [];
    }
    const scores = new Map<number, number>();
    const vocab = [...this.postings.keys()];
    for (const qTerm of terms) {
      for (const cand of vocab) {
        const d = osaDistance(qTerm, cand, maxEdits);
        if (d <= maxEdits) {
          const weight = 1 / (1 + d);
          const posting = this.postings.get(cand);
          if (posting === undefined) {
            continue;
          }
          for (const docIdx of posting.keys()) {
            scores.set(docIdx, (scores.get(docIdx) ?? 0) + weight);
          }
        }
      }
    }
    const limit = options.limit ?? 10;
    return [...scores.entries()]
      .flatMap(([idx, score]) => {
        const entry = this.docs[idx];
        return entry === undefined ? [] : [{ id: entry.id, score }];
      })
      .sort((x, y) => y.score - x.score)
      .slice(0, limit);
  }
}
