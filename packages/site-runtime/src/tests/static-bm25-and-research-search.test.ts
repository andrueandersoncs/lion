/**
 * Property-based tests for pre-compiled static BM25 docs/changelog search
 * and native Lion db/search BM25/fuzzy search in docs/research.html.
 */
import { describe, expect, it } from "@effect/vitest";
import { createUiSession } from "@lionlang/ui/session";
import type { UiNode } from "@lionlang/ui/types";
import { Arbitrary, Effect, Schema } from "effect";
import { scoreStaticTextBm25, searchDocsBm25 } from "../../../../docs/pure.js";
import {
  buildResearchViewerProgram,
  type ResearchCorpus,
} from "../research-viewer.ts";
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

const isUiNode = (v: unknown): v is UiNode =>
  typeof v === "object" &&
  v !== null &&
  !Array.isArray(v) &&
  typeof (v as Record<string, unknown>).$ui === "string";

const collectText = (node: UiNode, out: string[] = []): string[] => {
  for (const child of node.children) {
    if (typeof child === "string") {
      out.push(child);
    } else if (isUiNode(child)) {
      collectText(child, out);
    }
  }
  return out;
};

describe("Static BM25 postings & research viewer native db/search", () => {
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

      // Changelog BM25+fuzzy scoring matches both exact and 1-edit typo
      expect(
        scoreStaticTextBm25(`Added ${targetWord} support`, targetWord)
      ).toBeGreaterThan(0);
      expect(
        scoreStaticTextBm25(`Added ${targetWord} support`, typo)
      ).toBeGreaterThan(0);
    },
    { arbitrary: { runs: 60 } }
  );

  it.effect.prop(
    "buildResearchViewerProgram uses native Lion db/search for BM25 and fuzzy typo recovery",
    {
      keyword: wordArb,
    },
    ({ keyword }) =>
      Effect.gen(function* () {
        const corpus: ResearchCorpus = {
          candidates: [
            {
              caveats: [],
              gates: [],
              id: `cand-${keyword}`,
              liveProbeIds: [],
              passedReason: "",
              precedents: [],
              rank: 1,
              runId: "run-alpha",
              searchText: `cand-${keyword} run-alpha ${keyword} indexing worth adopting`,
              stage: 1,
              title: `Candidate ${keyword}`,
              toBuild: true,
              verdict: "worth adopting",
              verdictTone: "accent",
              verificationLabel: "Snapshot",
              verificationTone: "muted",
            },
          ],
          claimCount: 1,
          contradictionCount: 0,
          liveProbeCount: 1,
          runs: [
            {
              badgeLabel: "1 to build",
              badgeTone: "accent",
              baseline: "HEAD",
              builtCount: 0,
              candidateCount: 1,
              date: "2026-12-07",
              deferredCount: 0,
              hasPageJson: false,
              id: "run-alpha",
              liveProbeCount: 1,
              liveVerifiedCandidates: 0,
              question: `How does ${keyword} work?`,
              readMinutes: 2,
              searchText: `run-alpha ${keyword} search benchmark`,
              sectionCount: 1,
              sections: [
                {
                  blocks: [
                    { kind: "paragraph", text: `Details on ${keyword}` },
                  ],
                  title: "Summary",
                },
              ],
              sortOrder: 0,
              sourcesNote: "",
              statusBucket: "roadmap",
              steps: "01",
              summary: `Summary of ${keyword}`,
              supplementary: [],
              title: `Run ${keyword}`,
              toBuildCount: 1,
              topic: "Storage & Scaling",
              wordCount: 50,
            },
            {
              badgeLabel: "analysis",
              badgeTone: "muted",
              baseline: "HEAD",
              builtCount: 0,
              candidateCount: 0,
              date: "2026-12-01",
              deferredCount: 0,
              hasPageJson: false,
              id: "run-beta",
              liveProbeCount: 0,
              liveVerifiedCandidates: 0,
              question: "Unrelated graphics shader pipeline",
              readMinutes: 1,
              searchText: "run-beta unrelated graphics shader pipeline",
              sectionCount: 1,
              sections: [],
              sortOrder: 1,
              sourcesNote: "",
              statusBucket: "analysis",
              steps: "02",
              summary: "Graphics shaders",
              supplementary: [],
              title: "Graphics Shaders",
              toBuildCount: 0,
              topic: "Tooling & UI",
              wordCount: 30,
            },
          ],
          sourceCount: 1,
          stepCount: 1,
          totalBuiltCandidates: 0,
          totalDeferredCandidates: 0,
          totalToBuildCandidates: 1,
          totalUniqueCandidates: 1,
        };

        const program = buildResearchViewerProgram(corpus);
        const serialized = JSON.stringify(program);
        expect(serialized).toContain("db/search");

        const session = createUiSession();
        yield* session.load(program);
        // 1-edit transposition typo triggers db/search fuzzy fallback
        const typo = `${keyword[1]}${keyword[0]}${keyword.slice(2)}`;
        const updated = yield* session.dispatch(
          ["fact", ["ui_state", "query", "value"]],
          typo
        );
        expect(isUiNode(updated)).toBe(true);
        const text = collectText(updated as UiNode).join(" ");
        expect(text).toContain(`Run ${keyword}`);
      }),
    { arbitrary: { runs: 10 } }
  );
});
