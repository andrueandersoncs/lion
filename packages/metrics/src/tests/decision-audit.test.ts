/**
 * Property-based tests for Lion's Agent Decision Documentation Protocol:
 * - Diff filtering (strips tests/docs/lockfiles, preserves source hunks).
 * - Deterministic verbatim grounding filter (rejects hallucinated excerpts/files).
 * - Decision ledger structural validation (hard-blocks `incidental`, requires provenance/tradeoffs).
 * - Cross-worktree telemetry aggregation (code-fix-after-blocker, model-override, reviewDue).
 */

import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  type AuditTelemetryEntry,
  aggregateTelemetryStats,
  computeAuditCacheKey,
  DEFAULT_AUDIT_MODEL,
  filterAuditDiff,
  groundAuditFindings,
} from "../decision-audit.ts";
import {
  type AuditFinding,
  type DecisionRecord,
  validateDecisionRecords,
} from "../decision-schema.ts";

const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{2,14}$/))
);

const smallIntArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 1000, minimum: 1 }))
);

const sampleDecision = (
  overrides: Partial<DecisionRecord> = {}
): DecisionRecord => ({
  alternatives_rejected: ["Use naive regex parsing"],
  anchors: [{ file: "packages/core/src/foo.ts", snippet: "export const foo" }],
  chosen: "Use deterministic parser",
  id: "DEC-TEST-1",
  implicit_choice: "How to parse input",
  origin: "human_prompt",
  provenance: "User requested exact deterministic parsing",
  reversibility: "trivial",
  status: "active",
  title: "Deterministic parsing",
  tradeoffs_and_limitations: ["Slightly more code than a regex"],
  ...overrides,
});

describe("Agent Decision Documentation Protocol", () => {
  it.prop(
    "filterAuditDiff strips test, doc, and lockfile sections while preserving source files",
    [identArb, smallIntArb],
    ([sym, limit]) => {
      const diff = [
        `diff --git a/packages/core/src/${sym}.ts b/packages/core/src/${sym}.ts`,
        "--- a/packages/core/src/a.ts",
        `+++ b/packages/core/src/${sym}.ts`,
        "@@ -1,2 +1,3 @@",
        `+export const MAX_${sym.toUpperCase()} = ${limit};`,
        `diff --git a/packages/core/src/${sym}.test.ts b/packages/core/src/${sym}.test.ts`,
        `+expect(${limit}).toBe(${limit});`,
        "diff --git a/bun.lock b/bun.lock",
        "+lockfile line",
        "diff --git a/README.md b/README.md",
        "+readme line",
      ].join("\n");

      const filtered = filterAuditDiff(diff);
      expect(filtered.files).toEqual([`packages/core/src/${sym}.ts`]);
      expect(filtered.diff).toContain(`MAX_${sym.toUpperCase()} = ${limit}`);
      expect(filtered.diff).not.toContain("lockfile line");
      expect(filtered.diff).not.toContain("readme line");
    }
  );

  it.prop(
    "groundAuditFindings keeps verbatim excerpts and drops hallucinated files or snippets",
    [identArb, smallIntArb],
    ([sym, val]) => {
      const filePath = `packages/core/src/${sym}.ts`;
      const rawDiff = [
        `diff --git a/${filePath} b/${filePath}`,
        "@@ -1,1 +1,2 @@",
        `+export const limit_${sym} = ${val};`,
      ].join("\n");
      const filtered = filterAuditDiff(rawDiff);

      const validFinding: AuditFinding = {
        category: "omitted_decision",
        diff_excerpt: `limit_${sym} = ${val}`,
        explanation: "Magic limit introduced",
        file: filePath,
        severity: "blocker",
        symbol_or_line: `limit_${sym}`,
      };
      const hallucinatedSnippet: AuditFinding = {
        ...validFinding,
        diff_excerpt: `nonexistent_${sym}_999999`,
      };
      const hallucinatedFile: AuditFinding = {
        ...validFinding,
        file: `packages/core/src/other_${sym}.ts`,
      };

      const { dropped, grounded } = groundAuditFindings(filtered, [
        validFinding,
        hallucinatedSnippet,
        hallucinatedFile,
      ]);

      expect(grounded).toHaveLength(1);
      expect(grounded[0]?.file).toBe(filePath);
      expect(dropped).toHaveLength(2);
    }
  );

  it.prop(
    "validateDecisionRecords hard-blocks incidental origin and accepts well-formed human_prompt records",
    [identArb],
    ([idSuffix]) => {
      const clean = sampleDecision({ id: `DEC-${idSuffix}` });
      expect(validateDecisionRecords([clean])).toEqual([]);

      const incidental = sampleDecision({
        id: `DEC-INC-${idSuffix}`,
        origin: "incidental",
      });
      const issues = validateDecisionRecords([incidental]);
      expect(issues.some((i) => i.message.includes("incidental"))).toBe(true);
    }
  );

  it.prop(
    "computeAuditCacheKey is deterministic and sensitive to diff and model changes",
    [identArb, smallIntArb],
    ([sym, n]) => {
      const base = {
        decisionsJson: "[]",
        diff: `+const ${sym} = ${n};`,
        intent: "test",
        model: DEFAULT_AUDIT_MODEL,
      };
      expect(computeAuditCacheKey(base)).toBe(computeAuditCacheKey(base));
      expect(
        computeAuditCacheKey({ ...base, diff: `+const ${sym} = ${n + 1};` })
      ).not.toBe(computeAuditCacheKey(base));
      expect(
        computeAuditCacheKey({ ...base, model: "gemini-4-neon-medium" })
      ).not.toBe(computeAuditCacheKey(base));
    }
  );

  it.prop(
    "aggregateTelemetryStats distinguishes code-fix vs prose-only resolutions and model overrides",
    [identArb],
    ([branch]) => {
      const baseEntry = (
        overrides: Partial<AuditTelemetryEntry>
      ): AuditTelemetryEntry => ({
        blockerCount: 0,
        branch,
        cacheHit: false,
        decisionsHash: "dec-1",
        diffHash: "diff-1",
        droppedCount: 0,
        durationMs: 5000,
        groundedCount: 0,
        mode: "audit",
        model: DEFAULT_AUDIT_MODEL,
        timestamp: "2026-12-11T16:00:00.000Z",
        totalTokens: 1000,
        warningCount: 0,
        ...overrides,
      });

      const entries: AuditTelemetryEntry[] = [
        // Blocker on diff-1 -> resolved by CODE change (diff-2)
        baseEntry({ blockerCount: 1, diffHash: "diff-1", groundedCount: 1 }),
        baseEntry({ blockerCount: 0, diffHash: "diff-2" }),
        // Blocker on diff-3 -> resolved by PROSE-only change (dec-2, same diff-3)
        baseEntry({ blockerCount: 1, diffHash: "diff-3", groundedCount: 1 }),
        baseEntry({
          blockerCount: 0,
          decisionsHash: "dec-2",
          diffHash: "diff-3",
        }),
        // Blocker on diff-4 -> cleared by model override on same diff-4
        baseEntry({ blockerCount: 1, diffHash: "diff-4", groundedCount: 1 }),
        baseEntry({
          blockerCount: 0,
          diffHash: "diff-4",
          model: "gemini-4-neon-medium",
        }),
      ];

      const stats = aggregateTelemetryStats(entries);
      expect(stats.codeFixAfterBlockerCount).toBe(1);
      expect(stats.proseOnlyAfterBlockerCount).toBe(1);
      expect(stats.codeFixAfterBlockerRate).toBe(0.5);
      expect(stats.modelOverrideCount).toBe(1);
      expect(stats.groundingRate).toBe(1);
    }
  );

  it.prop(
    "aggregateTelemetryStats sets reviewDue iff unique audited diffs reach 20",
    [
      Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 30, minimum: 0 }))
      ),
    ],
    ([n]) => {
      const entries: AuditTelemetryEntry[] = Array.from(
        { length: n },
        (_, i) => ({
          blockerCount: 0,
          branch: "main",
          cacheHit: false,
          decisionsHash: "dec-1",
          diffHash: `diff-${i}`,
          droppedCount: 0,
          durationMs: 4000,
          groundedCount: 0,
          mode: "audit",
          model: DEFAULT_AUDIT_MODEL,
          timestamp: "2026-12-11T16:00:00.000Z",
          totalTokens: 1000,
          warningCount: 0,
        })
      );
      const stats = aggregateTelemetryStats(entries);
      expect(stats.uniqueDiffs).toBe(n);
      expect(stats.reviewDue).toBe(n >= 20);
    }
  );
});
