/**
 * Property-based tests for BM25 (block-max WAND), OSA Levenshtein fuzzy search,
 * global-statistics RRF fusion, and `db/search` integration in plain code and
 * the logic layer.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import {
  fuseRrfLists,
  levenshteinOsa,
  SearchIndex,
  tokenizeText,
} from "@/logic/search-index";
import { fuzzyEditTierScore } from "@/logic/search-index-kernel";
import { stdlib } from "@/modules";

const refBm25Idf = (nDocs: number, df: number): number =>
  Math.log((nDocs - df + 0.5) / (df + 0.5) + 1);

const refBm25TfNorm = (
  tf: number,
  docLen: number,
  avgdl: number,
  k1: number,
  b: number
): number => {
  const denom = tf + k1 * (1 - b + (b * docLen) / Math.max(1e-9, avgdl));
  return (tf * (k1 + 1)) / Math.max(1e-9, denom);
};

const WORD_POOL = [
  "contract",
  "breach",
  "notice",
  "merger",
  "antitrust",
  "receive",
  "settlement",
  "claim",
  "audit",
  "evidence",
] as const;

const wordArb = Arbitrary.schema(Schema.Literals(WORD_POOL));
const docArb = Arbitrary.map(
  Arbitrary.array(wordArb, { maxLength: 8, minLength: 1 }),
  (words) => words.join(" ")
);
const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

describe("search-index and db/search", () => {
  it.prop(
    "block-max WAND searchBm25 matches brute-force BM25 top-k ordering on arbitrary corpora",
    {
      corpus: Arbitrary.array(docArb, { maxLength: 40, minLength: 5 }),
      limit: intBetween(1, 10),
      queryWords: Arbitrary.array(wordArb, { maxLength: 3, minLength: 1 }),
    },
    ({ corpus, limit, queryWords }) => {
      const idx = new SearchIndex();
      for (let i = 0; i < corpus.length; i++) {
        const text = corpus[i] ?? "";
        idx.addDocument(`d${i}`, text, { body: text, id: `d${i}` });
      }
      const query = queryWords.join(" ");
      const wandHits = idx.searchBm25(query, { limit });

      const qTerms = [...new Set(tokenizeText(query))];
      const docTokens = corpus.map((t) => tokenizeText(t));
      const avgdl =
        docTokens.reduce((s, ts) => s + ts.length, 0) /
        Math.max(1, docTokens.length);
      const refScores: { readonly id: string; readonly score: number }[] = [];
      for (let i = 0; i < docTokens.length; i++) {
        const tokens = docTokens[i] ?? [];
        let score = 0;
        for (const term of qTerms) {
          const tf = tokens.filter((t) => t === term).length;
          if (tf === 0) {
            continue;
          }
          const df = docTokens.filter((ts) => ts.includes(term)).length;
          score +=
            refBm25Idf(docTokens.length, df) *
            refBm25TfNorm(tf, tokens.length, avgdl, 1.2, 0.75);
        }
        if (score > 0) {
          refScores.push({ id: `d${i}`, score: Number(score.toFixed(6)) });
        }
      }
      refScores.sort((a, b) =>
        b.score === a.score ? a.id.localeCompare(b.id) : b.score - a.score
      );
      const expected = refScores.slice(0, limit);
      expect(wandHits.map((h) => h.id)).toEqual(expected.map((h) => h.id));
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "OSA Levenshtein is symmetric, handles adjacent transpositions as 1 edit, and preserves strict fuzzy tier separation",
    {
      a: wordArb,
      b: wordArb,
      tfHiPct: intBetween(1, 99),
      tfLoPct: intBetween(1, 99),
    },
    ({ a, b, tfHiPct, tfLoPct }) => {
      const tfHi = tfHiPct / 100;
      const tfLo = tfLoPct / 100;
      expect(levenshteinOsa(a, a, 2)).toBe(0);
      expect(levenshteinOsa(a, b, 2)).toBe(levenshteinOsa(b, a, 2));
      expect(levenshteinOsa("recieve", "receive", 2)).toBe(1);
      expect(fuzzyEditTierScore(0, tfLo)).toBeGreaterThan(
        fuzzyEditTierScore(1, tfHi)
      );
      expect(fuzzyEditTierScore(1, tfLo)).toBeGreaterThan(
        fuzzyEditTierScore(2, tfHi)
      );
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "RRF fusion strictly ranks consensus items appearing in both lists above single-list items at equal rank",
    {
      k: intBetween(1, 120),
    },
    ({ k }) => {
      const listA = [{ id: "both" }, { id: "onlyA" }];
      const listB = [{ id: "both" }, { id: "onlyB" }];
      const fused = fuseRrfLists([listA, listB], { k, limit: 3 });
      expect(fused[0]?.id).toBe("both");
      expect(fused[0]?.score ?? 0).toBeGreaterThan(fused[1]?.score ?? 0);
    },
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "db/search produces identical results in plain code and inside Datalog rules/queries",
    {
      targetWord: Arbitrary.schema(
        Schema.Literals(["contract", "merger", "settlement"])
      ),
    },
    ({ targetWord }) =>
      Effect.gen(function* () {
        const program = [
          "begin",
          ["relation", "passage", ["id", "body"], { key: ["id"] }],
          ["relation", "top_hit", ["id"]],
          [
            "fact",
            ["passage", "p1", "breach of contract notice"],
            ["passage", "p2", "antitrust merger filing"],
            ["passage", "p3", "receive the settlement agreement"],
          ],
          [
            "rule",
            ["top_hit", "?id"],
            [
              "in",
              "?hit",
              ["db/search", "passage", "body", targetWord, { limit: 1 }],
            ],
            ["=", "?id", ["object/get", "?hit", "id"]],
          ],
          {
            logic: ["find", "?id", ["top_hit", "?id"]],
            plain: [
              "array/map",
              ["db/search", "passage", "body", targetWord, { limit: 1 }],
              ["lambda", ["h"], ["object/get", "h", "id"]],
            ],
            rrf: [
              "array/map",
              [
                "db/search",
                "passage",
                "body",
                targetWord,
                {
                  limit: 2,
                  rrfLists: [
                    "quote",
                    [[{ id: "p3" }, { id: "p1" }, { id: "p2" }]],
                  ],
                },
              ],
              ["lambda", ["h"], ["object/get", "h", "id"]],
            ],
          },
        ];
        const result = (yield* run(program, stdlib)) as {
          readonly logic: readonly string[];
          readonly plain: readonly string[];
          readonly rrf: readonly string[];
        };
        expect(result.plain.length).toBe(1);
        expect(result.logic).toEqual(result.plain);
        expect(result.rrf.length).toBeGreaterThan(0);
      }),
    { arbitrary: { runs: 10 } }
  );
});
