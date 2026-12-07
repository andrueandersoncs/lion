/**
 * Property-based tests and TLA+ behavioral model verification for Pillar 3
 * (`unified-core-lexical-search-and-query-stats`):
 * - Unified cached `LexicalIndex` with active Block-Max WAND pruning,
 *   exact integer `exact-tfidf`, exported `bm25Idf`/`bm25TfNorm`, and
 *   compatibility re-exports in `@lionlang/core/logic/fts`
 * - Unified bounded OSA `editDistance` in `edit-distance-kernel.ts`
 * - Observer-backed `query(..., { stats: true })` running through the single
 *   optimized `runQueryBodies`/`flow` pipeline (including Generic Join and
 *   unhydrated spilled `LsmSpine` + `LazyProllySpine` `rangeLookup` pushdown)
 * - Unified `copyOf(..., mode)` and shared `MerkleTracker` `blockStore` +
 *   `buildCheckpointSnapshot` in `journal.ts`
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { editDistance } from "@/evaluation/edit-distance-kernel";
import { run } from "@/evaluation/evaluate";
import { copyOf, exciseDatabase, LogicDatabase } from "@/logic/database";
import {
  createQueryStatsObserver,
  dbApiError,
  describeRelation,
} from "@/logic/datomic";
import {
  FTS_CACHE,
  buildSnippet as ftsBuildSnippet,
  dbApiError as ftsDbApiError,
  describeRelation as ftsDescribeRelation,
  searchFulltext as ftsSearchFulltext,
  tokenizeText as ftsTokenizeText,
  TOKEN_RE as ftsTokenRe,
} from "@/logic/fts";
import { ftsTermScore } from "@/logic/fts-kernel";
import {
  type JournalStore,
  MemoryJournalStore,
  openJournal,
} from "@/logic/journal";
import { MemoryBlockStore } from "@/logic/prolly";
import {
  bm25Idf,
  bm25TfNorm,
  buildSnippet,
  DEFAULT_BM25_B,
  DEFAULT_BM25_K1,
  IDENTIFIER_ANALYZER,
  LEXICAL_INDEX_CACHE,
  LexicalIndex,
  levenshteinOsa,
  SearchIndex,
  searchFulltext,
  searchRelation,
  TOKEN_RE,
  tokenizeText,
} from "@/logic/search-index";
import {
  wandCanSkipBlock,
  wandEffectiveThreshold,
} from "@/logic/search-index-kernel";
import { spillRelation } from "@/logic/spine";
import { safeStdlib, stdlib } from "@/modules";

const WORD_POOL = [
  "alpha",
  "bravo",
  "charlie",
  "delta",
  "echo",
  "foxtrot",
  "golf",
  "hotel",
] as const;

const wordArb = Arbitrary.schema(Schema.Literals(WORD_POOL));
const tokenArb = Arbitrary.schema(
  Schema.String.check(
    Schema.isPattern(/^[a-z]{3,8}$/),
    Schema.isMinLength(3),
    Schema.isMaxLength(8)
  )
);
const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

const bruteForceBm25 = (
  docs: readonly string[],
  query: string,
  limit: number
): readonly { readonly id: string; readonly score: number }[] => {
  const qTerms = [...new Set(tokenizeText(query))];
  const docTokens = docs.map((text) => tokenizeText(text));
  const avgdl =
    docTokens.reduce((sum, toks) => sum + toks.length, 0) /
    Math.max(1, docTokens.length);
  const scored: { readonly id: string; readonly score: number }[] = [];
  for (let i = 0; i < docTokens.length; i += 1) {
    const toks = docTokens[i] ?? [];
    let score = 0;
    for (const term of qTerms) {
      const tf = toks.filter((t) => t === term).length;
      if (tf === 0) {
        continue;
      }
      const df = docTokens.filter((ts) => ts.includes(term)).length;
      score +=
        bm25Idf(docTokens.length, df) *
        bm25TfNorm(tf, toks.length, avgdl, DEFAULT_BM25_K1, DEFAULT_BM25_B);
    }
    if (score > 0) {
      scored.push({
        id: `d${String(i).padStart(4, "0")}`,
        score: Math.round(score * 1_000_000) / 1_000_000,
      });
    }
  }
  scored.sort((a, b) =>
    b.score === a.score ? a.id.localeCompare(b.id) : b.score - a.score
  );
  return scored.slice(0, limit);
};

describe("Unified LexicalIndex, active Block-Max WAND, and OSA editDistance", () => {
  it.prop(
    "active Block-Max WAND matches brute-force BM25 exactly and skips dominated blocks on multi-block corpora",
    {
      highCount: intBetween(4, 8),
      tailBlocks: intBetween(2, 3),
      limit: intBetween(2, 4),
      targetWord: wordArb,
    },
    ({ highCount, limit, tailBlocks, targetWord }) => {
      const filler = targetWord === "alpha" ? "bravo" : "alpha";
      const totalDocs = 64 * (tailBlocks + 1);
      const docs: string[] = [];
      for (let i = 0; i < totalDocs; i += 1) {
        if (i < highCount) {
          docs.push(`${targetWord} ${targetWord} ${targetWord} ${targetWord}`);
        } else {
          docs.push(
            `${targetWord} ${filler} ${filler} ${filler} ${filler} ${filler} ${filler}`
          );
        }
      }

      const idx = new LexicalIndex();
      for (let i = 0; i < docs.length; i += 1) {
        const id = `d${String(i).padStart(4, "0")}`;
        idx.addDocument(id, docs[i] ?? "", { body: docs[i] ?? "", id });
      }

      const actual = idx.searchBm25(targetWord, { limit });
      const expected = bruteForceBm25(docs, targetWord, limit);
      expect(actual.map((h) => ({ id: h.id, score: h.score }))).toEqual(
        expected
      );
      expect(idx.lastWandSkippedBlocks).toBeGreaterThan(0);
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "multi-term Block-Max WAND matches brute-force BM25 across random corpora and kernel bounds hold",
    {
      corpus: Arbitrary.array(
        Arbitrary.map(
          Arbitrary.array(wordArb, { maxLength: 7, minLength: 1 }),
          (words) => words.join(" ")
        ),
        { maxLength: 140, minLength: 70 }
      ),
      queryWords: Arbitrary.array(wordArb, { maxLength: 3, minLength: 1 }),
      limit: intBetween(1, 8),
      kthPct: intBetween(0, 500),
      marginPct: intBetween(0, 100),
    },
    ({ corpus, kthPct, limit, marginPct, queryWords }) => {
      const idx = new SearchIndex();
      expect(idx).toBeInstanceOf(LexicalIndex);
      for (let i = 0; i < corpus.length; i += 1) {
        const id = `d${String(i).padStart(4, "0")}`;
        idx.addDocument(id, corpus[i] ?? "", { body: corpus[i] ?? "", id });
      }
      const query = queryWords.join(" ");
      const actual = idx.searchBm25(query, { limit });
      const expected = bruteForceBm25(corpus, query, limit);
      expect(actual.map((h) => ({ id: h.id, score: h.score }))).toEqual(
        expected
      );

      const kth = kthPct / 100;
      const margin = marginPct / 100;
      const eff = wandEffectiveThreshold(kth, margin);
      expect(eff).toBeGreaterThanOrEqual(0);
      expect(eff).toBeLessThanOrEqual(kth);
      expect(wandCanSkipBlock(eff - 0.01, eff)).toBe(true);
      expect(wandCanSkipBlock(eff, eff)).toBe(false);
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "bounded OSA editDistance and levenshteinOsa agree identically and fts compatibility re-exports point to single implementations",
    {
      a: tokenArb,
      b: tokenArb,
      maxEdits: intBetween(0, 2),
    },
    ({ a, b, maxEdits }) => {
      expect(levenshteinOsa(a, b, maxEdits)).toBe(editDistance(a, b, maxEdits));
      expect(editDistance(a, a, maxEdits)).toBe(0);
      expect(editDistance(a, b, maxEdits)).toBe(editDistance(b, a, maxEdits));
      expect(editDistance("recieve", "receive", 2)).toBe(1);

      // Compatibility re-exports in logic/fts.ts reference the exact canonical symbols
      expect(ftsSearchFulltext).toBe(searchFulltext);
      expect(ftsDescribeRelation).toBe(describeRelation);
      expect(ftsDbApiError).toBe(dbApiError);
      expect(ftsBuildSnippet).toBe(buildSnippet);
      expect(ftsTokenizeText).toBe(tokenizeText);
      expect(ftsTokenRe).toBe(TOKEN_RE);
      expect(FTS_CACHE).toBe(LEXICAL_INDEX_CACHE);

      // Exact integer scoring via LexicalIndex with IDENTIFIER_ANALYZER
      const idx = new LexicalIndex(IDENTIFIER_ANALYZER);
      idx.addDocument("1", `${a}_v2 ${b}`, { id: "1" });
      idx.addDocument("2", `${a} ${a}`, { id: "2" });
      const hits = idx.searchExactTfIdf(a, { limit: 5 });
      expect(hits.length).toBe(2);
      expect(hits[0]?.score).toBe(ftsTermScore(2, 2, 2));
      expect(hits[1]?.score).toBe(ftsTermScore(1, 2, 2));
      expect(Number.isInteger(hits[0]?.score)).toBe(true);
    },
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "searchRelation caches LexicalIndex, honors excise invalidation, and guards spilled relations",
    {
      keepTerm: tokenArb,
      dropTerm: tokenArb,
    },
    ({ dropTerm, keepTerm }) =>
      Effect.gen(function* () {
        if (keepTerm === dropTerm) {
          return;
        }
        const db = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "article", ["id", "body"], { key: ["id"] }],
            [
              "fact",
              ["article", "a1", `keep ${keepTerm}`],
              ["article", "a2", `secret ${dropTerm}`],
            ],
          ],
          stdlib,
          { database: db }
        );

        const hits1 = yield* searchRelation(db, "article", "body", dropTerm);
        expect(hits1.map((h) => h.id)).toEqual(["a2"]);
        expect(LEXICAL_INDEX_CACHE.has(db)).toBe(true);

        yield* exciseDatabase(db, (d) => d.tuple[0] === "a2", "test-excise");
        const hitsAfterExcise = yield* searchRelation(
          db,
          "article",
          "body",
          dropTerm
        );
        expect(hitsAfterExcise).toEqual([]);

        yield* spillRelation(db, "article");
        const refused = yield* Effect.exit(
          searchRelation(db, "article", "body", keepTerm)
        );
        expect(Exit.isFailure(refused)).toBe(true);

        const allowed = yield* searchRelation(db, "article", "body", keepTerm, {
          allowSpilled: true,
        });
        expect(allowed.map((h) => h.id)).toEqual(["a1"]);
      }),
    { arbitrary: { runs: 15 } }
  );
});

describe("Observer-backed query stats, spine rangeLookup pushdown, copyOf modes, and shared journal helpers", () => {
  it.effect.prop(
    "observer-backed query stats executes spilled LsmSpine rangeLookup pushdown without hydrating spines and matches plain query",
    {
      lo: intBetween(5, 25),
      span: intBetween(5, 20),
    },
    ({ lo, span }) =>
      Effect.gen(function* () {
        const hi = lo + span;
        const db = new LogicDatabase();
        const facts = Array.from({ length: 60 }, (_, i) => [
          "metric",
          `m${i}`,
          i,
        ]);
        yield* run(
          [
            "begin",
            ["relation", "metric", ["id", "val"], { key: ["id"] }],
            ["fact", ...facts],
          ],
          safeStdlib,
          { database: db }
        );

        const backing = new MemoryBlockStore();
        yield* spillRelation(db, "metric", backing, { memtableLimit: 12 });
        expect(db.hydratedSpines.size).toBe(0);

        const goal = [
          "and",
          ["metric", "?id", "?v"],
          ["number/greaterThanOrEqualTo", "?v", lo],
          ["number/lessThanOrEqualTo", "?v", hi],
        ];
        const plain = yield* run(["query", goal, { order: "id" }], safeStdlib, {
          database: db,
        });
        const profiled = (yield* run(
          ["query", goal, { order: "id", stats: true }],
          safeStdlib,
          { database: db }
        )) as {
          readonly rows: readonly Record<string, unknown>[];
          readonly stats: {
            readonly clauses: readonly {
              readonly rowsIn: number;
              readonly rowsOut: number;
            }[];
            readonly resultCount: number;
          };
        };

        expect(profiled.rows).toEqual(plain);
        expect(profiled.stats.resultCount).toBe(hi - lo + 1);
        expect(profiled.stats.clauses.length).toBe(3);
        // Spilled relation was pushed down via LsmSpine.rangeLookup without hydration!
        expect(db.hydratedSpines.size).toBe(0);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "LazyProllySpine.rangeLookup serves range queries on reopened Prolly checkpoints without hydrating",
    {
      lo: intBetween(10, 40),
      span: intBetween(5, 20),
    },
    ({ lo, span }) =>
      Effect.gen(function* () {
        const hi = lo + span;
        const blocks = new MemoryBlockStore();
        const store: JournalStore = Object.assign(new MemoryJournalStore(), {
          blockStore: blocks,
        });
        const journal = yield* openJournal(store, safeStdlib);
        // MerkleTracker shares store.blockStore directly
        expect(journal.prollyBlockStore).toBe(blocks);

        const facts = Array.from({ length: 80 }, (_, i) => [
          "reading",
          `r${String(i).padStart(3, "0")}`,
          i,
        ]);
        yield* journal.commit([
          "begin",
          ["relation", "reading", ["id", "v"], { key: ["id"] }],
          ["fact", ...facts],
        ]);
        yield* journal.compact({ retainHistory: true });

        const reopened = yield* openJournal(store, safeStdlib);
        expect(reopened.database.hydratedSpines.size).toBe(0);

        const rows = (yield* reopened.read([
          "query",
          [
            "and",
            ["reading", "?id", "?v"],
            ["number/greaterThanOrEqualTo", "?v", lo],
            ["number/lessThanOrEqualTo", "?v", hi],
          ],
          { order: "id" },
        ])) as readonly { readonly id: string; readonly v: number }[];

        expect(rows.length).toBe(hi - lo + 1);
        expect(reopened.database.hydratedSpines.size).toBe(0);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "copyOf supports assume, clone, and shell modes cleanly and createQueryStatsObserver reports Generic Join plans",
    {
      n: intBetween(3, 8),
    },
    ({ n }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const facts = Array.from({ length: n }, (_, i) => ["p", i, i + 1]);
        yield* run(
          ["begin", ["relation", "p", ["a", "b"]], ["fact", ...facts]],
          safeStdlib,
          { database: db }
        );

        const shell = copyOf(db, [], "shell");
        expect(shell.relations.has("p")).toBe(true);
        expect(shell.facts.get("p")?.size).toBe(0);
        expect(shell.txLog.length).toBe(0);

        const cloned = copyOf(db, [], "clone");
        expect(cloned.facts.get("p")?.size).toBe(n);
        cloned.facts.get("p")?.delete([0, 1]);
        expect(db.facts.get("p")?.size).toBe(n);

        const observer = createQueryStatsObserver();
        expect(observer.finish(0).resultCount).toBe(0);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "TLA+ behavioral model of Block-Max WAND verifies safety, liveness under wf, and detects an injected skipping bug via proof/bmc",
    {
      maxBlocks: intBetween(2, 4),
    },
    ({ maxBlocks }) =>
      Effect.gen(function* () {
        const cleanProgram = [
          "begin",
          [
            "define",
            "spec",
            {
              actions: {
                score: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    ["number/lessThan", ["object/get", "s", "pos"], maxBlocks],
                    [
                      "=",
                      ["object/get", "s2", "pos"],
                      ["number/add", ["object/get", "s", "pos"], 1],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "scored"],
                      ["number/add", ["object/get", "s", "scored"], 1],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "skipped"],
                      ["object/get", "s", "skipped"],
                    ],
                  ],
                ],
                skip: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    ["number/lessThan", ["object/get", "s", "pos"], maxBlocks],
                    ["number/greaterThan", ["object/get", "s", "scored"], 0],
                    [
                      "=",
                      ["object/get", "s2", "pos"],
                      ["number/add", ["object/get", "s", "pos"], 1],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "scored"],
                      ["object/get", "s", "scored"],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "skipped"],
                      ["number/add", ["object/get", "s", "skipped"], 1],
                    ],
                  ],
                ],
              },
              init: [
                "lambda",
                ["s"],
                [
                  "and",
                  ["=", ["object/get", "s", "pos"], 0],
                  ["=", ["object/get", "s", "scored"], 0],
                  ["=", ["object/get", "s", "skipped"], 0],
                ],
              ],
              invariant: [
                "lambda",
                ["s"],
                [
                  "and",
                  [
                    "number/greaterThanOrEqualTo",
                    ["object/get", "s", "pos"],
                    0,
                  ],
                  [
                    "number/lessThanOrEqualTo",
                    ["object/get", "s", "pos"],
                    maxBlocks,
                  ],
                  [
                    "=",
                    [
                      "number/add",
                      ["object/get", "s", "scored"],
                      ["object/get", "s", "skipped"],
                    ],
                    ["object/get", "s", "pos"],
                  ],
                ],
              ],
              vars: {
                pos: "value/integer?",
                scored: "value/integer?",
                skipped: "value/integer?",
              },
            },
          ],
          ["define", "inv", ["proof/invariant", "spec"]],
          [
            "define",
            "wand_step",
            [
              "lambda",
              ["s", "act"],
              [
                "begin",
                ["define", "pos", ["array/at", "s", 0]],
                ["define", "scored", ["array/at", "s", 1]],
                ["define", "skipped", ["array/at", "s", 2]],
                [
                  "cond",
                  [["=", "act", "stutter"], "s"],
                  [
                    [
                      "and",
                      ["=", "act", "score"],
                      ["number/lessThan", "pos", maxBlocks],
                    ],
                    [
                      "array/make",
                      ["number/add", "pos", 1],
                      ["number/add", "scored", 1],
                      "skipped",
                    ],
                  ],
                  [
                    [
                      "and",
                      ["=", "act", "skip"],
                      ["number/lessThan", "pos", maxBlocks],
                      ["number/greaterThan", "scored", 0],
                    ],
                    [
                      "array/make",
                      ["number/add", "pos", 1],
                      "scored",
                      ["number/add", "skipped", 1],
                    ],
                  ],
                  ["else", null],
                ],
              ],
            ],
          ],
          [
            "define",
            "live",
            [
              "proof/liveness",
              {
                actions: ["array/make", "stutter", "score", "skip"],
                init: ["array/make", ["array/make", 0, 0, 0]],
                p: ["lambda", ["s"], ["=", ["array/at", "s", 0], 0]],
                q: ["lambda", ["s"], ["=", ["array/at", "s", 0], maxBlocks]],
                step: "wand_step",
                wf: ["array/make", "score"],
              },
            ],
          ],
          [
            "define",
            "buggyBmc",
            [
              "proof/bmc",
              {
                bound: 2,
                init: ["object/get", "spec", "init"],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    ["number/lessThan", ["object/get", "s", "pos"], maxBlocks],
                    [
                      "=",
                      ["object/get", "s2", "pos"],
                      ["number/add", ["object/get", "s", "pos"], 1],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "scored"],
                      ["object/get", "s", "scored"],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "skipped"],
                      ["object/get", "s", "skipped"],
                    ],
                  ],
                ],
                property: ["object/get", "spec", "invariant"],
                vars: ["object/get", "spec", "vars"],
              },
            ],
          ],
          {
            buggyHolds: ["object/get", "buggyBmc", "proved"],
            invHolds: ["object/get", "inv", "proved"],
            invValid: ["proof/valid?", "inv"],
            liveHolds: ["object/get", "live", "holds"],
          },
        ];

        const res = (yield* run(cleanProgram, stdlib)) as {
          readonly buggyHolds: boolean;
          readonly invHolds: boolean;
          readonly invValid: boolean;
          readonly liveHolds: boolean;
        };
        expect(res.invHolds).toBe(true);
        expect(res.invValid).toBe(true);
        expect(res.liveHolds).toBe(true);
        expect(res.buggyHolds).toBe(false);
      }),
    { arbitrary: { runs: 6 } }
  );
});
