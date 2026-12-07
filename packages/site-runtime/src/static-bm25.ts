// Generated from specs/site-runtime/static-bm25.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pre-compiles compact BM25 inverted postings tables for static lionlang.dev docs and changelog pages using @lionlang/core/logic/search-index tokenization so browsers run BM25+fuzzy search without bundling @lionlang/core.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { DEFAULT_BM25_B, DEFAULT_BM25_K1, IDENTIFIER_ANALYZER, tokenizeText } from "@lionlang/core/logic/search-index";
import { clampStaticBm25Limit, maxFuzzyEditsForTokenLength, shouldAcceptFuzzyEdit, staticBm25BundleSavingsKb } from "./static-bm25-kernel.ts";

export interface StaticDocsSearchEntry {
  readonly d: string;
  readonly h: string;
  readonly k: string;
  readonly t: string;
}

export interface CompactStaticBm25Index {
  readonly a: number;
  readonly b: number;
  readonly e: readonly StaticDocsSearchEntry[];
  readonly k1: number;
  readonly l: readonly number[];
  readonly p: Readonly<Record<string, readonly (readonly [number, number])[]>>;
  readonly v: 2;
}

/** Counts weighted term frequencies for a title/doc pair into a per-document map. */
const accumulateTokenFreqs = (tokens: readonly string[], weight: number, tfMap: Map<string, number>): number => {
  let added = 0;
  for (const tok of tokens) {
    {
      tfMap.set(tok, ((tfMap.get(tok) ?? 0) + weight));
      added += weight;
    }
  }
  return added;
};

/** Compiles static docs SearchEntry records into a compact deterministic BM25 inverted postings payload (title tokens weighted 2x, document title tokens 1x) with zero runtime dependency on @lionlang/core. */
export const compileStaticDocsBm25Index = (entries: readonly StaticDocsSearchEntry[]): CompactStaticBm25Index => {
  const postingsMap = new Map<string, [number, number][]>();
  const docLengths = [] as number[];
  let totalLen = 0;
  for (let i = 0; i < entries.length; i += 1) {
    {
      const entry = entries[i] as StaticDocsSearchEntry;
      const tfMap = new Map<string, number>();
      const titleTokens = tokenizeText(entry.t, IDENTIFIER_ANALYZER);
      const docTokens = tokenizeText(entry.d, IDENTIFIER_ANALYZER);
      const lenTitle = accumulateTokenFreqs(titleTokens, 2, tfMap);
      const lenDoc = accumulateTokenFreqs(docTokens, 1, tfMap);
      const docLen = lenTitle + lenDoc;
      docLengths.push(docLen);
      totalLen += docLen;
      for (const pair of tfMap) {
        {
          const term = pair[0];
          const tf = pair[1];
          const existing = postingsMap.get(term);
          if (existing === undefined) {
            postingsMap.set(term, [[i, tf]]);
          } else {
            existing.push([i, tf]);
          }
        }
      }
    }
  }
  const sortedTerms = ([...(postingsMap.keys())]).sort();
  const postings = {  } as Record<string, readonly (readonly [number, number])[]>;
  for (const term of sortedTerms) {
    postings[term] = postingsMap.get(term) ?? [];
  }
  const avgdl = entries.length === 0 ? 1 : (Math.round(((totalLen / entries.length) * 1000)) / 1000);
  return { "a": avgdl, "b": DEFAULT_BM25_B, "e": entries, "k1": DEFAULT_BM25_K1, "l": docLengths, "p": postings, "v": 2 };
};

/** Computes verified bundle savings and bounded fuzzy edit policy metadata for a compiled static docs BM25 index. */
export const describeStaticBm25Budget = (index: CompactStaticBm25Index, limit = 12, sampleTokenLen = 6): { readonly clampedLimit: number; readonly maxEdits: number; readonly oneEditAccepted: boolean; readonly postingsKb: number; readonly savingsKb: number } => {
  const postingsBytes = (JSON.stringify(index.p)).length;
  const postingsKb = Math.ceil((postingsBytes / 1024));
  return { "clampedLimit": clampStaticBm25Limit(limit), "maxEdits": maxFuzzyEditsForTokenLength(sampleTokenLen), "oneEditAccepted": shouldAcceptFuzzyEdit(1, sampleTokenLen), postingsKb, "savingsKb": staticBm25BundleSavingsKb(775, postingsKb) };
};
