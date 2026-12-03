/**
 * Property-based tests for the modular `research-live-probes` policy extension.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  collectResearchLiveProbesAtoms,
  inspectCapabilityProbes,
  scanResearchStepsForProbes,
} from "../policy/research-live-probes.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");

const slugSchema = Schema.String.check(
  Schema.isPattern(/^[a-z][a-z0-9-]{2,14}$/)
);
const dateIntSchema = Schema.Int.check(
  Schema.isBetween({ maximum: 20_261_231, minimum: 20_250_101 })
);

const withTempRepo = <T>(fn: (root: string) => T): T => {
  const root = mkdtempSync(join(tmpdir(), "lion-live-probes-policy-"));
  try {
    mkdirSync(join(root, "research/steps"), { recursive: true });
    mkdirSync(join(root, "research/runs"), { recursive: true });
    mkdirSync(join(root, "research/probes/capabilities"), { recursive: true });
    return fn(root);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
};

describe("research-live-probes modular policy extension", () => {
  it("reports zero issues and zero unresolved probe contradictions on the live repository", () => {
    const { knownFeatures, staticContradictions } =
      scanResearchStepsForProbes(REPO_ROOT);
    const { coveredFeatures, issues } = inspectCapabilityProbes(
      REPO_ROOT,
      knownFeatures
    );
    const unresolved = staticContradictions.filter(
      (t) => !coveredFeatures.has(t.feature)
    );
    expect(issues).toEqual([]);
    expect(unresolved).toEqual([]);
    expect(coveredFeatures.size).toBeGreaterThanOrEqual(90);
  });

  it.prop(
    "detects same-timestamp Lion probes true/false ties and clears them when a live capability probe covers the feature",
    {
      date: dateIntSchema,
      featureSlug: slugSchema,
      runSlug: slugSchema,
    },
    ({ date, featureSlug, runSlug }) => {
      withTempRepo((root) => {
        const feature = `feature-${featureSlug}`;
        mkdirSync(join(root, "research/runs", runSlug), { recursive: true });
        writeFileSync(
          join(root, "research/steps/02-tie.json"),
          JSON.stringify([
            "begin",
            [
              "fact",
              [
                "source",
                ["quote", "src-before"],
                ["quote", "u1"],
                ["quote", "Before"],
                ["quote", "Lion probes"],
                ["quote", "primary"],
                date,
              ],
              [
                "source",
                ["quote", "src-after"],
                ["quote", "u2"],
                ["quote", "After"],
                ["quote", "Lion probes"],
                ["quote", "primary"],
                date,
              ],
              [
                "claim",
                ["quote", "c1"],
                ["quote", "src-before"],
                ["quote", "before"],
                ["quote", { has: false, lion: feature }],
              ],
              [
                "claim",
                ["quote", "c2"],
                ["quote", "src-after"],
                ["quote", "after"],
                ["quote", { has: true, lion: feature }],
              ],
            ],
          ])
        );

        // Without live capability probe -> contradiction tie is reported
        const atomsBefore = collectResearchLiveProbesAtoms(root);
        const tiesBefore = atomsBefore.filter(
          (a) => Array.isArray(a) && a[0] === "research_probe_contradiction_tie"
        );
        expect(tiesBefore.length).toBe(1);

        // Adding a live capability probe settles the tie
        writeFileSync(
          join(root, "research/probes/capabilities", `${runSlug}.json`),
          JSON.stringify([
            {
              feature,
              id: `cap-${featureSlug}`,
              program: true,
              run: runSlug,
            },
          ])
        );
        const atomsAfter = collectResearchLiveProbesAtoms(root);
        const tiesAfter = atomsAfter.filter(
          (a) => Array.isArray(a) && a[0] === "research_probe_contradiction_tie"
        );
        const issuesAfter = atomsAfter.filter(
          (a) => Array.isArray(a) && a[0] === "research_live_probe_issue"
        );
        expect(tiesAfter).toEqual([]);
        expect(issuesAfter).toEqual([]);
      });
    }
  );

  it.prop(
    "flags duplicate capability probe ids, duplicate features, unknown runs, unmatched features, and forbidden repo/run ops",
    {
      featureSlug: slugSchema,
      runSlug: slugSchema,
    },
    ({ featureSlug, runSlug }) => {
      withTempRepo((root) => {
        const feature = `feat-${featureSlug}`;
        const known = new Set<string>([feature]);
        mkdirSync(join(root, "research/runs", runSlug), { recursive: true });
        writeFileSync(
          join(root, "research/probes/capabilities", `${runSlug}.json`),
          JSON.stringify([
            {
              feature,
              id: `cap-${featureSlug}`,
              program: ["repo/run", "echo hi"],
              run: runSlug,
            },
            {
              feature,
              id: `cap-${featureSlug}`,
              program: true,
              run: `missing-${runSlug}`,
            },
            {
              feature: `unmatched-${featureSlug}`,
              id: `cap-other-${featureSlug}`,
              program: true,
              run: runSlug,
            },
          ])
        );

        const { issues } = inspectCapabilityProbes(root, known);
        const kinds = new Set(issues.map((i) => i.kind));
        expect(kinds.has("forbidden-op")).toBe(true);
        expect(kinds.has("duplicate-id")).toBe(true);
        expect(kinds.has("duplicate-feature")).toBe(true);
        expect(kinds.has("unknown-run")).toBe(true);
        expect(kinds.has("unmatched-feature")).toBe(true);
      });
    }
  );
});
