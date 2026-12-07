/**
 * Property-based tests for Wave 2 post-write sentence-level entailment grounding audit:
 * - Zero-cost Lion `why` + `proof/valid?` + verbatim check runs BEFORE any external scorer
 * - Dangling / retracted / missing citations are immediately tagged `[^unsupported]` (0 scorer calls)
 * - Offline (`scorer: undefined`) emits explicit `[^unscored-no-model]`; budget cap emits `[^unscored-cap]`
 * - External scorer scores are gated strictly by `minGrounding` (`score >= minGrounding`)
 * - Markdown inline annotation is idempotent and skips frontmatter, headings, code fences, and footnote defs
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  annotateGroundedMarkdown,
  normalizeGroundingQuote,
  stripCitationMarkers,
} from "../grounding.ts";
import { createAgentHost } from "../runtime.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

describe("Wave 2 @lionlang/agent sentence-level entailment grounding audit", () => {
  it.effect.prop(
    "verifies formal standing facts at zero scorer cost, flags dangling citations unsupported, gates paraphrases by minGrounding, and emits explicit unscored-* tags",
    {
      budgetExceeded: Arbitrary.schema(Schema.Boolean),
      hasScorer: Arbitrary.schema(Schema.Boolean),
      minGroundingPct: intBetween(55, 90),
      scorePct: intBetween(0, 100),
      seatCount: intBetween(10, 500),
    },
    ({ budgetExceeded, hasScorer, minGroundingPct, scorePct, seatCount }) =>
      Effect.promise(async () => {
        const host = await Effect.runPromise(createAgentHost());
        const exactClaim = `Finance approved ${seatCount} analyst seats.`;

        // Seed Lion citation schema & one standing fact proven by `why` + `proof/valid?`.
        const commitRes = host.commitMemory([
          "begin",
          [
            "relation",
            "cited_fact",
            [
              "fact_id",
              "claim",
              "entity",
              "slot",
              "value",
              "owner_doc_id",
              "status",
            ],
            { key: ["fact_id"] },
          ],
          [
            "relation",
            "fact_witness",
            ["fact_id", "doc_id", "order_index"],
            { key: ["fact_id", "doc_id"] },
          ],
          [
            "relation",
            "fact_retracted",
            ["fact_id", "reason"],
            { key: ["fact_id"] },
          ],
          [
            "relation",
            "fact_supersedes",
            ["newer_id", "older_id", "kind"],
            { key: ["newer_id", "older_id"] },
          ],
          ["relation", "fact_has_witness", ["fact_id"]],
          ["relation", "fact_live_witness", ["fact_id"]],
          ["relation", "fact_superseded_by_live", ["older_id"]],
          [
            "relation",
            "standing_fact",
            ["fact_id", "claim", "entity", "slot", "value"],
          ],
          [
            "rule",
            ["fact_has_witness", "?f"],
            ["fact_witness", "?f", "?_d", "?_o"],
          ],
          [
            "rule",
            ["fact_live_witness", "?f"],
            ["fact_has_witness", "?f"],
            ["not", ["fact_retracted", "?f", "?_r"]],
          ],
          [
            "rule",
            ["fact_superseded_by_live", "?old"],
            ["fact_supersedes", "?new", "?old", "?_k"],
            ["fact_live_witness", "?new"],
          ],
          [
            "rule",
            ["standing_fact", "?f", "?c", "?e", "?s", "?v"],
            ["cited_fact", "?f", "?c", "?e", "?s", "?v", "?_d", "current"],
            ["fact_live_witness", "?f"],
            ["not", ["fact_superseded_by_live", "?f"]],
          ],
          [
            "fact",
            [
              "cited_fact",
              "fact_live",
              exactClaim,
              "Kestrel",
              "seats",
              seatCount,
              "doc-1",
              "current",
            ],
          ],
          ["fact", ["fact_witness", "fact_live", "doc-1", 1]],
          [
            "fact",
            [
              "cited_fact",
              "fact_gone",
              "Retracted claim.",
              "Kestrel",
              "seats",
              999,
              "doc-1",
              "retracted",
            ],
          ],
          ["fact", ["fact_witness", "fact_gone", "doc-1", 2]],
          ["fact", ["fact_retracted", "fact_gone", "superseded_error"]],
        ]);
        expect(commitRes.ok).toBe(true);

        const markdown = [
          "---",
          "title: Kestrel Health",
          "---",
          "",
          "## Overview",
          "",
          `${exactClaim} [^fact_live] Kestrel plans to onboard ${seatCount} analysts soon. [^fact_live] The launch is tomorrow. [^fact_gone]`,
          "",
          "```json",
          '["ignored_code_block"]',
          "```",
          "",
          `[^fact_live]: doc-1 "${exactClaim}"`,
        ].join("\n");

        const minGrounding = minGroundingPct / 100;
        const score = scorePct / 100;
        let scorerCalls = 0;

        const audit = await host.auditSentenceGrounding(markdown, {
          budgetExceeded,
          minGrounding,
          ...(hasScorer
            ? {
                scorer: () => {
                  scorerCalls += 1;
                  return score;
                },
              }
            : {}),
        });

        expect(audit.records.length).toBe(3);

        // Sentence 1: exact verbatim standing fact -> zero-cost formal proof grounded!
        const s1 = audit.records[0];
        expect(s1?.tag).toBe("grounded");
        expect(s1?.verifiedByFormalProof).toBe(true);

        // Sentence 2: paraphrased standing fact -> gated by budgetExceeded / scorer / minGrounding!
        const s2 = audit.records[1];
        if (budgetExceeded) {
          expect(s2?.tag).toBe("unscored-cap");
          expect(scorerCalls).toBe(0);
          expect(audit.annotatedMarkdown).toContain("[^unscored-cap]");
        } else if (hasScorer) {
          expect(scorerCalls).toBe(1);
          expect(s2?.score).toBe(score);
          expect(s2?.tag).toBe(
            score >= minGrounding ? "grounded" : "unsupported"
          );
        } else {
          expect(s2?.tag).toBe("unscored-no-model");
          expect(scorerCalls).toBe(0);
          expect(audit.annotatedMarkdown).toContain("[^unscored-no-model]");
        }

        // Sentence 3: cites retracted fact_gone -> immediately unsupported with 0 extra scorer calls!
        const s3 = audit.records[2];
        expect(s3?.tag).toBe("unsupported");
        expect(s3?.missingCitationIds).toEqual(["fact_gone"]);
        expect(audit.annotatedMarkdown).toContain("[^unsupported]");
        expect(audit.allGrounded).toBe(false);

        // Idempotence of inline markdown annotation.
        const reAnnotated = annotateGroundedMarkdown(
          audit.annotatedMarkdown,
          audit.records
        );
        expect(reAnnotated).toBe(audit.annotatedMarkdown);
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "matches typographic curly quotes, em-dashes, and ellipses against ASCII sentences at zero scorer cost",
    {
      seatCount: intBetween(10, 500),
    },
    ({ seatCount }) =>
      Effect.promise(async () => {
        const host = await Effect.runPromise(createAgentHost());
        const typographicClaim = `\u201cKestrel\u2019s\u201d board \u2014 approved ${seatCount} seats\u2026`;
        const asciiSentence = `"Kestrel's" board - approved ${seatCount} seats...`;
        expect(normalizeGroundingQuote(typographicClaim)).toBe(asciiSentence);
        expect(stripCitationMarkers(`${asciiSentence} [^fact_typo]`)).toBe(
          asciiSentence
        );

        const commitRes = host.commitMemory([
          "begin",
          [
            "relation",
            "standing_fact",
            ["fact_id", "claim", "entity", "slot", "value"],
          ],
          [
            "fact",
            [
              "standing_fact",
              "fact_typo",
              typographicClaim,
              "Kestrel",
              "seats",
              seatCount,
            ],
          ],
        ]);
        expect(commitRes.ok).toBe(true);

        let scorerCalls = 0;
        const audit = await host.auditSentenceGrounding(
          `${asciiSentence} [^fact_typo]`,
          {
            scorer: () => {
              scorerCalls += 1;
              return 0;
            },
          }
        );
        expect(scorerCalls).toBe(0);
        expect(audit.allGrounded).toBe(true);
        expect(audit.records[0]?.tag).toBe("grounded");
        expect(audit.records[0]?.verifiedByFormalProof).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );
});
