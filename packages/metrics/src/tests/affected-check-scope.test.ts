import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  changedFilesForPackageScope,
  filterMutationsForCheckScope,
  matchesCheckScope,
  medianNumber,
  resolveCheckScopeFiles,
  selectCheckMutations,
  sumSeconds,
} from "../affected-check-scope.ts";
import { cleanGitEnv } from "../git-env.ts";
import { MUTATIONS } from "../mutations.ts";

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
    "changedFilesForPackageScope excludes MERGE_HEAD-only incoming files during a live merge while retaining conflict ∪ head",
    {
      conflictFile: slugArb,
      headFile: slugArb,
      incomingCoreFile: slugArb,
    },
    ({ conflictFile, headFile, incomingCoreFile }) => {
      const conflictPath = `packages/metrics/src/${conflictFile}.ts`;
      const headPath = `packages/cli/src/${headFile}.ts`;
      const incomingCorePath = `packages/core/src/${incomingCoreFile}.ts`;

      // During a live merge (no --against), scope strictly to conflict ∪ head
      const liveMergeFiles = changedFilesForPackageScope(undefined, {
        changedSince: () => [conflictPath, headPath, incomingCorePath],
        classifyLiveMerge: () => ({
          conflict: [conflictPath],
          head: [headPath],
        }),
        detectLiveMerge: () => ({
          mergeBase: "aaa1111",
          mergeHead: "bbb2222",
        }),
        expandSpecTargets: (files) => files,
        mergeBaseMain: () => "aaa1111",
      });
      expect(liveMergeFiles).toContain(conflictPath);
      expect(liveMergeFiles).toContain(headPath);
      expect(liveMergeFiles).not.toContain(incomingCorePath);

      // Explicit --against overrides live-merge classification
      const explicitFiles = changedFilesForPackageScope("main", {
        changedSince: (ref) => (ref === "main" ? [incomingCorePath] : []),
        classifyLiveMerge: () => ({ conflict: [], head: [headPath] }),
        detectLiveMerge: () => ({
          mergeBase: "aaa1111",
          mergeHead: "bbb2222",
        }),
        expandSpecTargets: (files) => files,
        mergeBaseMain: () => "aaa1111",
      });
      expect(explicitFiles).toEqual([incomingCorePath]);

      // Outside a live merge, falls back to merge-base(main, HEAD)
      const normalFiles = changedFilesForPackageScope(undefined, {
        changedSince: (ref) => (ref === "base123" ? [headPath] : []),
        classifyLiveMerge: () => ({ conflict: [], head: [] }),
        detectLiveMerge: () => undefined,
        expandSpecTargets: (files) => files,
        mergeBaseMain: () => "base123",
      });
      expect(normalFiles).toEqual([headPath]);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "selectCheckMutations against live MUTATIONS scopes mutated files (including packages/agent/src/runtime.ts) non-emptily and arbitrary unmutated sentinels to empty",
    {
      fileSlug: slugArb,
      mutationIndex: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 1000, minimum: 0 }))
      ),
      pkgSlug: slugArb,
    },
    ({ fileSlug, mutationIndex, pkgSlug }) => {
      const sentinelPath = `packages/${pkgSlug}/src/nonexistent-unmutated-sentinel-${fileSlug}.ts`;
      expect(
        selectCheckMutations(
          { changed: false, check: true, only: sentinelPath },
          MUTATIONS,
          () => []
        )
      ).toEqual([]);

      // packages/agent/src/runtime.ts now carries registered mutations and must not be treated as an unmutated outer-file fixture.
      const agentRuntimePath = "packages/agent/src/runtime.ts";
      const agentRuntimeScoped = selectCheckMutations(
        { changed: false, check: true, only: agentRuntimePath },
        MUTATIONS,
        () => []
      );
      expect(agentRuntimeScoped.length).toBeGreaterThanOrEqual(1);
      expect(agentRuntimeScoped.every((m) => m.file === agentRuntimePath)).toBe(
        true
      );

      const sampledTarget =
        MUTATIONS[mutationIndex % MUTATIONS.length]?.file ?? agentRuntimePath;
      const expectedForTarget = MUTATIONS.filter(
        (m) => m.file === sampledTarget
      );
      expect(
        selectCheckMutations(
          {
            changed: false,
            check: true,
            only: `${sampledTarget},${sentinelPath}`,
          },
          MUTATIONS,
          () => []
        )
      ).toEqual(expectedForTarget);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "bun run affected --check --only <unmutated-outer-file> completes fast with 0 scoped mutations",
    {
      sentinelSlug: slugArb,
    },
    ({ sentinelSlug }) => {
      const unmutatedFixture = `packages/metrics/src/nonexistent-unmutated-sentinel-${sentinelSlug}.ts`;
      expect(
        selectCheckMutations(
          { changed: false, check: true, only: unmutatedFixture },
          MUTATIONS,
          () => []
        )
      ).toEqual([]);
      const ran = spawnSync(
        "bun",
        [
          "run",
          "packages/metrics/affected.ts",
          "--check",
          "--only",
          unmutatedFixture,
        ],
        { cwd: REPO_ROOT, encoding: "utf8", env: cleanGitEnv() }
      );
      expect(ran.status, ran.stderr).toBe(0);
      expect(ran.stdout).toContain("0 of 0 mutations in scope");
    },
    { arbitrary: { runs: 2 } }
  );
});
