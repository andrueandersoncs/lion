import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary } from "effect";
import {
  collectMutatedParseDiagnostics,
  findMutatedSourceParseErrors,
  findStaleMutations,
  type Mutation,
  mutated,
} from "../mutation.ts";
import { MUTATIONS } from "../mutations.ts";
import { REPOSITORY } from "../sources.ts";
import { word } from "./generators.ts";

describe("packages/metrics/extract.ts mutation anchors", () => {
  const extractFile = "packages/metrics/extract.ts";
  const extractSource = readFileSync(join(REPOSITORY, extractFile), "utf8");

  it.prop(
    "MUTATIONS registers a uniquely-anchored, parse-clean mutation covering collectExtractedMutationWarnings in packages/metrics/extract.ts",
    {
      extraTargets: Arbitrary.array(word, { maxLength: 4, minLength: 0 }),
    },
    ({ extraTargets }) => {
      const extractMutations = MUTATIONS.filter((m) => m.file === extractFile);
      expect(extractMutations.length).toBeGreaterThan(0);
      const coverageAnchor = extractMutations.find((m) =>
        m.name.includes("collectExtractedMutationWarnings")
      );
      expect(coverageAnchor).toBeDefined();

      const anchor = coverageAnchor as Mutation;
      const targets = new Set([
        extractFile,
        ...extraTargets.map((slug) => `packages/metrics/src/${slug}.ts`),
      ]);
      const readText = (file: string) =>
        file === extractFile ? extractSource : undefined;

      expect(
        findStaleMutations([anchor], REPOSITORY, targets, readText)
      ).toEqual([]);
      expect(
        findMutatedSourceParseErrors([anchor], REPOSITORY, targets, readText)
      ).toEqual([]);

      const broken = mutated(extractSource, anchor);
      expect(broken).toBeDefined();
      expect(broken).not.toBe(extractSource);
      expect(
        collectMutatedParseDiagnostics(broken as string, anchor.file)
      ).toEqual([]);
      expect(anchor.package).toBe("metrics");
      expect(anchor.tests).toContain(
        "src/tests/extract-mutation-anchors.test.ts"
      );
    }
  );
});
