/**
 * Property-based tests for discovering history probes affected by rewritten
 * generated documentation files.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  type DocProbeEntry,
  extractRepoTargets,
  findDocProbes,
  formatDocProbeNotice,
  targetMatchesDocPath,
} from "../doc-probes.ts";

const segmentArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{1,8}$/))
);
const opArb = Arbitrary.schema(
  Schema.Literals(["repo/read", "repo/json", "repo/files"])
);

describe("doc-probes discovery", () => {
  it.prop(
    "extracts and deduplicates literal repo targets at arbitrary nesting depths",
    {
      dir: segmentArb,
      fileA: segmentArb,
      fileB: segmentArb,
      opA: opArb,
      opB: opArb,
      quoted: Schema.Boolean,
    },
    ({ dir, fileA, fileB, opA, opB, quoted }) => {
      const targetA = `${dir}/${fileA}.md`;
      const targetB = `${fileB.toUpperCase()}.md`;
      const argA = quoted ? ["quote", targetA] : targetA;
      const program = [
        "begin",
        ["define", "a", [opA, argA]],
        [
          "cond",
          [["string/includes", [opB, targetB], "x"], { nested: [opA, argA] }],
          ["else", ["quote", "none"]],
        ],
      ];
      const expected = [...new Set([targetA, targetB])].sort();
      expect(extractRepoTargets(program)).toEqual(expected);
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "matches exact paths, directory prefixes, and globs without false prefix collisions",
    {
      dir: segmentArb,
      file: segmentArb,
      otherDir: segmentArb,
    },
    ({ dir, file, otherDir }) => {
      const docPath = `${dir}/${file}.md`;
      expect(targetMatchesDocPath(docPath, docPath)).toBe(true);
      expect(targetMatchesDocPath(dir, docPath)).toBe(true);
      expect(targetMatchesDocPath(`${dir}/`, docPath)).toBe(true);
      expect(targetMatchesDocPath(`${dir}/*.md`, docPath)).toBe(true);
      expect(targetMatchesDocPath("**/*.md", docPath)).toBe(true);
      expect(targetMatchesDocPath(`${dir}-sibling`, docPath)).toBe(false);
      if (otherDir !== dir) {
        expect(targetMatchesDocPath(otherDir, docPath)).toBe(false);
      }
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "findDocProbes and formatDocProbeNotice report sorted unique probe names for affected docs only",
    {
      changedDoc: segmentArb,
      probeA: segmentArb,
      probeB: segmentArb,
      unrelatedDoc: segmentArb,
    },
    ({ changedDoc, probeA, probeB, unrelatedDoc }) => {
      const changedPath = `guidelines/${changedDoc}.md`;
      const otherPath = `docs/${unrelatedDoc}.html`;
      const probes: DocProbeEntry[] = [
        {
          case: `${probeA}-direct`,
          program: ["repo/read", changedPath],
        },
        {
          feature: `${probeB}-dir`,
          program: ["repo/files", "guidelines"],
        },
        {
          case: "unrelated-probe",
          program: ["repo/read", otherPath],
        },
      ];
      const matches = findDocProbes(probes, [changedPath, changedPath]);
      const expectedNames = [`${probeA}-direct`, `${probeB}-dir`].sort();
      expect(matches).toEqual([{ path: changedPath, probes: expectedNames }]);
      const notices = formatDocProbeNotice(matches);
      expect(notices.length).toBe(1);
      for (const name of expectedNames) {
        expect(notices[0]).toContain(name);
      }
      expect(notices[0]).toContain(changedPath);
      expect(notices[0]).not.toContain("unrelated-probe");
    },
    { arbitrary: { runs: 40 } }
  );
});
