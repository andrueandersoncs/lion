/**
 * Property-based tests for Lion-extracted 3-way semantic docs-model merger
 * (`packages/metrics/src/docs-model-merge.ts` + `SEMANTIC_MERGE_RULES`).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  isDocsModelRepoPath,
  mergeDocsModelRepoJson,
  mergeStringArraysThreeWay,
} from "../docs-model-merge.ts";
import { findSemanticMergeRule } from "../merge-driver.ts";
import { REPOSITORY } from "../sources.ts";

const SLUG_RE = /^[a-z][a-z0-9-]{2,10}$/;
const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(SLUG_RE))
);

const makeGuidelinesDoc = (
  sections: readonly {
    readonly id: string;
    readonly lines: readonly string[];
  }[]
): string =>
  `${JSON.stringify(
    [
      "begin",
      ...sections.map((s, idx) => [
        "fact",
        [
          "guideline",
          s.id,
          `Title ${s.id}`,
          `${s.id}.md`,
          `guidelines/${s.id}.md`,
          `when ${s.id}`,
          `summary ${s.id}`,
          ["quote", s.lines],
          idx + 1,
        ],
      ]),
    ],
    null,
    2
  )}\n`;

describe("semantic 3-way merge for docs-model/repo/*.json", () => {
  it.prop(
    "mergeStringArraysThreeWay merges non-overlapping edits and concurrent insertions at the same anchor and fails closed on same-line conflicts",
    {
      oursBullet: slugArb,
      theirsBullet: slugArb,
    },
    ({ oursBullet, theirsBullet }) => {
      if (oursBullet === theirsBullet) {
        return;
      }
      const base = ["# Guide", "", "- base-1", "- base-2", ""];

      // Concurrent insertions right after - base-2 (same anchor!)
      const oursIns = [...base.slice(0, 4), `- ${oursBullet}`, ""];
      const theirsIns = [...base.slice(0, 4), `- ${theirsBullet}`, ""];
      const mergedIns = mergeStringArraysThreeWay(base, oursIns, theirsIns);
      expect(mergedIns).toEqual([
        "# Guide",
        "",
        "- base-1",
        "- base-2",
        `- ${oursBullet}`,
        `- ${theirsBullet}`,
        "",
      ]);

      // Identical concurrent insertions deduplicate cleanly
      expect(mergeStringArraysThreeWay(base, oursIns, oursIns)).toEqual(
        oursIns
      );

      // Non-overlapping edits to different base lines
      const oursEdit1 = ["# Guide", "", `- ${oursBullet}`, "- base-2", ""];
      const theirsEdit2 = ["# Guide", "", "- base-1", `- ${theirsBullet}`, ""];
      expect(mergeStringArraysThreeWay(base, oursEdit1, theirsEdit2)).toEqual([
        "# Guide",
        "",
        `- ${oursBullet}`,
        `- ${theirsBullet}`,
        "",
      ]);

      // Conflicting divergent edits to the SAME base line fail closed
      const theirsConflict1 = [
        "# Guide",
        "",
        `- ${theirsBullet}`,
        "- base-2",
        "",
      ];
      expect(
        mergeStringArraysThreeWay(base, oursEdit1, theirsConflict1)
      ).toBeUndefined();
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "mergeDocsModelRepoJson merges disjoint guidelines and concurrent bullets inside the same guideline while failing closed on same-bullet conflicts",
    {
      a: slugArb,
      b: slugArb,
    },
    ({ a, b }) => {
      if (a === b) {
        return;
      }
      const base = makeGuidelinesDoc([
        { id: "alpha", lines: ["# Alpha", "", "- shared-1", "- shared-2"] },
        { id: "beta", lines: ["# Beta", "", "- beta-1"] },
      ]);

      // Concurrent bullet additions inside the SAME guideline + disjoint edit to beta
      const ours = makeGuidelinesDoc([
        {
          id: "alpha",
          lines: ["# Alpha", "", "- shared-1", "- shared-2", `- ours-${a}`],
        },
        { id: "beta", lines: ["# Beta", "", "- beta-1", `- beta-${a}`] },
      ]);
      const theirs = makeGuidelinesDoc([
        {
          id: "alpha",
          lines: ["# Alpha", "", "- shared-1", "- shared-2", `- theirs-${b}`],
        },
        { id: "beta", lines: ["# Beta", "", "- beta-1"] },
      ]);
      const okRes = mergeDocsModelRepoJson(base, ours, theirs);
      expect(okRes.ok).toBe(true);
      if (okRes.ok) {
        expect(okRes.merged).toContain(`- ours-${a}`);
        expect(okRes.merged).toContain(`- theirs-${b}`);
        expect(okRes.merged).toContain(`- beta-${a}`);
      }

      // Same-line conflicting edit inside alpha fails closed
      const conflictOurs = makeGuidelinesDoc([
        { id: "alpha", lines: ["# Alpha", "", `- edit-${a}`, "- shared-2"] },
        { id: "beta", lines: ["# Beta", "", "- beta-1"] },
      ]);
      const conflictTheirs = makeGuidelinesDoc([
        { id: "alpha", lines: ["# Alpha", "", `- edit-${b}`, "- shared-2"] },
        { id: "beta", lines: ["# Beta", "", "- beta-1"] },
      ]);
      const badRes = mergeDocsModelRepoJson(base, conflictOurs, conflictTheirs);
      expect(badRes.ok).toBe(false);
      if (!badRes.ok) {
        expect(badRes.conflicts).toContain("guideline:alpha");
      }
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "live docs-model/repo/*.json files match SEMANTIC_MERGE_RULES and round-trip byte-for-byte through mergeDocsModelRepoJson",
    {
      relPath: Arbitrary.schema(
        Schema.Literals([
          "docs-model/repo/guidelines.json",
          "docs-model/repo/agents.json",
          "docs-model/repo/readme.json",
        ])
      ),
    },
    ({ relPath }) => {
      expect(isDocsModelRepoPath(relPath)).toBe(true);
      expect(isDocsModelRepoPath("docs-model/pages/index.json")).toBe(false);
      const rule = findSemanticMergeRule(relPath);
      expect(rule?.name).toBe("docs-model-repo");
      const raw = readFileSync(join(REPOSITORY, relPath), "utf8");
      const selfMerge = mergeDocsModelRepoJson(raw, raw, raw);
      expect(selfMerge.ok).toBe(true);
      if (selfMerge.ok) {
        expect(selfMerge.merged).toBe(raw);
      }
    },
    { arbitrary: { runs: 5 } }
  );
});
