import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  filterMutationsForCheckScope,
  matchesCheckScope,
  medianNumber,
  resolveCheckScopeFiles,
  sumSeconds,
} from "../affected-check-scope.ts";

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{2,10}$/))
);
const REPO_ROOT = resolve(import.meta.dirname, "../../../..");

describe("affected --check --changed / --only scoping", () => {
  it.prop(
    "filterMutationsForCheckScope preserves all mutations when unscoped and filters accurately by exact file or directory prefix when scoped",
    {
      dirSlug: slugArb,
      fileA: slugArb,
      fileB: slugArb,
    },
    ({ dirSlug, fileA, fileB }) => {
      const pathA = `packages/${dirSlug}/src/${fileA}.ts`;
      const pathB = `packages/other/src/${fileB}.ts`;
      const mutations = [
        { file: pathA, name: "mut-a" },
        { file: pathB, name: "mut-b" },
      ];

      expect(filterMutationsForCheckScope(mutations, undefined)).toEqual(
        mutations
      );
      expect(filterMutationsForCheckScope(mutations, [])).toEqual([]);
      expect(filterMutationsForCheckScope(mutations, [`./${pathA}`])).toEqual([
        mutations[0],
      ]);
      expect(
        filterMutationsForCheckScope(mutations, [`packages/${dirSlug}/`])
      ).toEqual([mutations[0]]);
      expect(matchesCheckScope(pathB, [`packages/${dirSlug}/`])).toBe(false);

      // resolveCheckScopeFiles honors check/only/changed precedence.
      expect(
        resolveCheckScopeFiles(false, true, undefined, () => [pathA])
      ).toBeUndefined();
      expect(
        resolveCheckScopeFiles(true, false, undefined, () => [pathA])
      ).toBeUndefined();
      expect(
        resolveCheckScopeFiles(true, true, undefined, () => [pathA])
      ).toEqual([pathA]);
      expect(
        resolveCheckScopeFiles(true, true, `${pathA},${pathB}`, () => [])
      ).toEqual([pathA, pathB]);

      expect(medianNumber([3, 1, 2])).toBe(2);
      expect(sumSeconds([{ seconds: 1.5 }, { seconds: 2.5 }])).toBe(4);
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "bun run affected --check --only <outer-file> completes fast with 0 scoped mutations",
    {
      _seed: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 2, minimum: 1 }))
      ),
    },
    () => {
      const ran = spawnSync(
        "bun",
        [
          "run",
          "packages/metrics/affected.ts",
          "--check",
          "--only",
          "packages/agent/src/runtime.ts",
        ],
        { cwd: REPO_ROOT, encoding: "utf8" }
      );
      expect(ran.status).toBe(0);
      expect(ran.stdout).toContain("0 of 0 mutations in scope");
    },
    { arbitrary: { runs: 2 } }
  );
});
