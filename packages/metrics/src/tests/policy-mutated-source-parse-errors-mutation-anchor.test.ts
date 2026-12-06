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

describe("packages/metrics/src/policy/mutated-source-parse-errors.ts mutation anchors", () => {
  const policyFile =
    "packages/metrics/src/policy/mutated-source-parse-errors.ts";
  const policySource = readFileSync(join(REPOSITORY, policyFile), "utf8");

  it.prop(
    "MUTATIONS registers a uniquely-anchored, parse-clean mutation covering collectMutatedSourceParseErrorAtomsFor in packages/metrics/src/policy/mutated-source-parse-errors.ts",
    {
      extraTargets: Arbitrary.array(word, { maxLength: 4, minLength: 0 }),
    },
    ({ extraTargets }) => {
      const policyMutations = MUTATIONS.filter((m) => m.file === policyFile);
      expect(policyMutations.length).toBeGreaterThan(0);
      const coverageAnchor = policyMutations.find((m) =>
        m.name.includes("collectMutatedSourceParseErrorAtomsFor")
      );
      expect(coverageAnchor).toBeDefined();

      const anchor = coverageAnchor as Mutation;
      const targets = new Set([
        policyFile,
        ...extraTargets.map((slug) => `packages/metrics/src/policy/${slug}.ts`),
      ]);
      const readText = (file: string) =>
        file === policyFile ? policySource : undefined;

      expect(
        findStaleMutations([anchor], REPOSITORY, targets, readText)
      ).toEqual([]);
      expect(
        findMutatedSourceParseErrors([anchor], REPOSITORY, targets, readText)
      ).toEqual([]);

      const broken = mutated(policySource, anchor);
      expect(broken).toBeDefined();
      expect(broken).not.toBe(policySource);
      expect(
        collectMutatedParseDiagnostics(broken as string, anchor.file)
      ).toEqual([]);
      expect(anchor.package).toBe("metrics");
      expect(anchor.tests).toContain(
        "src/tests/policy-mutated-source-parse-errors.test.ts"
      );
    }
  );
});
