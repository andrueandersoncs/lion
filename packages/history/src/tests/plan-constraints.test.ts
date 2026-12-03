/**
 * Property-based tests for pre-edit standing constraint discovery in
 * `packages/history/src/plan.ts` (`planTargetPathsOf`,
 * `collectStandingConstraintsByProbeKey`, and `[CONSTRAINT]` report rendering).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  collectStandingConstraintsByProbeKey,
  formatPlanReport,
  type PlanReport,
  planTargetPathsOf,
} from "../plan.ts";
import type { Probe } from "../probes.ts";
import type { Notes } from "../record.ts";

const SLUG_RE = /^[a-z][a-z0-9]{1,8}$/;
const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(SLUG_RE))
);

describe("pre-edit standing constraint discovery in history plan", () => {
  it.prop(
    "planTargetPathsOf extracts sorted unique direct paths from matching plan probes and skips unrelated probes and repo-wide globs",
    {
      caseA: slugArb,
      fileA: slugArb,
      fileB: slugArb,
      unrelated: slugArb,
    },
    ({ caseA, fileA, fileB, unrelated }) => {
      const targetA = `packages/metrics/src/${fileA}.ts`;
      const targetB = `packages/history/src/${fileB}.ts`;
      const notes: Notes = {
        claims: [
          {
            quote: "rule",
            says: {
              area: "metrics",
              holds: true,
              predicts: [{ behavior: `plan-${caseA}`, is: "ok" }],
              rule: `rule-${caseA}`,
            },
          },
        ],
        decision: "rule",
        title: "plan",
      };
      const probes: Probe[] = [
        {
          area: "metrics",
          case: `plan-${caseA}`,
          program: [
            "begin",
            ["repo/exports", targetA],
            ["repo/read", targetB],
            ["repo/files", "."],
          ],
        },
        {
          area: "metrics",
          case: `other-${unrelated}`,
          program: ["repo/read", `packages/core/src/${unrelated}.ts`],
        },
      ];
      expect(planTargetPathsOf(notes, probes)).toEqual(
        [...new Set([targetA, targetB])].sort()
      );
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "collectStandingConstraintsByProbeKey indexes holding rules and formatPlanReport prints [CONSTRAINT] details while incomplete",
    {
      complete: Schema.Boolean,
      ruleSlug: slugArb,
      targetSlug: slugArb,
    },
    ({ complete, ruleSlug, targetSlug }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-plan-constraints-"));
      try {
        mkdirSync(join(root, "history/notes"), { recursive: true });
        const caseName = `case-${ruleSlug}`;
        const ruleName = `standing-${ruleSlug}`;
        const statement = `Must preserve invariant ${ruleSlug}`;
        writeFileSync(
          join(root, "history/notes/standing.json"),
          JSON.stringify({
            claims: [
              {
                quote: statement,
                says: {
                  area: "metrics",
                  holds: true,
                  predicts: [{ behavior: caseName, is: "ok" }],
                  rule: ruleName,
                  statement,
                },
              },
            ],
            decision: statement,
            title: "Standing",
          })
        );

        const byKey = collectStandingConstraintsByProbeKey(root);
        expect(byKey.get(`behavior:${caseName}`)).toEqual({
          rule: ruleName,
          statement,
        });

        const report: PlanReport = {
          complete,
          pending: complete
            ? []
            : [
                {
                  actual: "missing",
                  expected: "ok",
                  kind: "behavior",
                  subject: "new-case",
                },
              ],
          quoteErrors: [],
          satisfied: [],
          schemaErrors: [],
          standingConstraints: [
            {
              file: "history/research/probes/standing.json",
              probeKey: `behavior:${caseName}`,
              rule: ruleName,
              statement,
              targetPaths: [`packages/metrics/src/${targetSlug}.ts`],
            },
          ],
          unprobed: [],
        };
        const formatted = formatPlanReport("demo", report);
        expect(formatted).toContain("[CONSTRAINT]");
        if (complete) {
          expect(formatted).toContain("1 standing rule(s) protect");
        } else {
          expect(formatted).toContain(ruleName);
          expect(formatted).toContain(`packages/metrics/src/${targetSlug}.ts`);
        }
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 25 } }
  );
});
