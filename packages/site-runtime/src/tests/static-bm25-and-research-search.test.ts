/**
 * Property-based tests for pre-compiled static BM25 docs search.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { scoreStaticTextBm25, searchDocsBm25 } from "../../../../docs/pure.js";
import { compileStaticDocsBm25Index } from "../static-bm25.ts";
import {
  clampStaticBm25Limit,
  shouldAcceptFuzzyEdit,
  staticBm25BundleSavingsKb,
} from "../static-bm25-kernel.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const wordArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{5,10}$/))
);

describe("Static BM25 postings & fuzzy search", () => {
  it.prop(
    "static-bm25-kernel enforces limit bounds, fuzzy edit thresholds, and >=715KB bundle savings",
    {
      coreKb: intBetween(775, 900),
      edits: intBetween(-2, 5),
      limit: intBetween(-20, 250),
      postingsKb: intBetween(0, 60),
      tokenLen: intBetween(1, 15),
    },
    ({ coreKb, edits, limit, postingsKb, tokenLen }) => {
      const clamped = clampStaticBm25Limit(limit);
      expect(clamped).toBeGreaterThanOrEqual(1);
      expect(clamped).toBeLessThanOrEqual(100);

      const ok = shouldAcceptFuzzyEdit(edits, tokenLen);
      if (edits < 0 || edits > 2) {
        expect(ok).toBe(false);
      }
      if (edits === 1 && tokenLen < 4) {
        expect(ok).toBe(false);
      }
      if (edits === 2 && tokenLen < 7) {
        expect(ok).toBe(false);
      }

      expect(
        staticBm25BundleSavingsKb(coreKb, postingsKb)
      ).toBeGreaterThanOrEqual(715);
    }
  );

  it.prop(
    "compileStaticDocsBm25Index + searchDocsBm25 ranks exact matches first and recovers 1-edit typos without @lionlang/core",
    {
      targetWord: wordArb,
      otherWord: wordArb,
    },
    ({ targetWord, otherWord }) => {
      if (targetWord === otherWord) {
        return;
      }
      const entries = [
        {
          d: "Reference Guide",
          h: "other-entry",
          k: "reference",
          t: `alpha ${otherWord} helper`,
        },
        {
          d: "Search Manual",
          h: "target-entry",
          k: "how-to",
          t: `${targetWord}`,
        },
      ];
      const compiled = compileStaticDocsBm25Index(entries);
      expect(compiled.v).toBe(2);
      expect(compiled.e).toHaveLength(2);
      expect(compiled.p[targetWord]).toBeDefined();
      expect(Object.keys(compiled.p).length).toBeGreaterThan(1);

      const exactHits = searchDocsBm25(compiled, targetWord, 5);
      expect(exactHits[0]?.h).toBe("target-entry");

      // Single-character transposition typo on a >=5-char word
      const typo = `${targetWord[1]}${targetWord[0]}${targetWord.slice(2)}`;
      if (typo !== targetWord) {
        const fuzzyHits = searchDocsBm25(compiled, typo, 5);
        expect(
          fuzzyHits.some((e: { h: string }) => e.h === "target-entry")
        ).toBe(true);
      }

      // Static text BM25+fuzzy scoring matches both exact and 1-edit typo
      expect(
        scoreStaticTextBm25(`Added ${targetWord} support`, targetWord)
      ).toBeGreaterThan(0);
      expect(
        scoreStaticTextBm25(`Added ${targetWord} support`, typo)
      ).toBeGreaterThan(0);
    },
    { arbitrary: { runs: 60 } }
  );
});
