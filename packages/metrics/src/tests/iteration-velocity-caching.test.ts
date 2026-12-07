/**
 * Property-based tests for iteration-velocity caching:
 * 1. Verified kernel predicates + per-test shared cross-worktree closure cache
 * 2. Scoped new package data/proof files in `affected-new-files`
 * 3. Multi-entry shared `history` report cache + pre-history manifest sync in `merge-main`
 * 4. Auto-discovered Mission Control formal and TLA+ proof shards
 */
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  MAX_REPORT_CACHE_ENTRIES,
  readReportCache,
  writeReportCache,
} from "../../../history/src/cache.ts";
import { pick, type Reached, type ReachMap } from "../affected.ts";
import { resolveScopedNewFileConsumers } from "../affected-new-files.ts";
import {
  closurePassCacheKey,
  collectExtraClosureInputs,
  computeTestClosureDigest,
  partitionPackageTestsByClosureCache,
  pruneClosurePassEntries,
  readClosurePassCache,
  recordClosurePassEntries,
  resolveSharedTestPassCachePath,
} from "../affected-test-cache.ts";
import {
  evictionSliceStart,
  isScopedPackageDataFile,
  isTestEligibleForClosureCache,
  shouldReuseCachedTestPass,
  shouldSkipVitestSpawn,
  uncachedTestCount,
} from "../affected-test-cache-kernel.ts";
import { cleanGitEnv } from "../git-env.ts";
import { load } from "../lion.ts";
import { discoverOpsProofPaths } from "../ops-ui.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { element, word } from "./generators.ts";

const lionPromise = Effect.runPromise(load(join(REPOSITORY, CORE)));

const runGit = (cwd: string, args: readonly string[]): void => {
  execFileSync("git", [...args], {
    cwd,
    env: {
      ...cleanGitEnv(),
      GIT_AUTHOR_EMAIL: "test@lion.local",
      GIT_AUTHOR_NAME: "Lion Test",
      GIT_COMMITTER_EMAIL: "test@lion.local",
      GIT_COMMITTER_NAME: "Lion Test",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
};

const safeHex = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-f0-9]{10,16}$/))
);

describe("iteration-velocity caching kernel", () => {
  it.prop(
    "enforces closure cache eligibility, reuse, conservation, skip, eviction, and package data-file invariants",
    {
      cachedFiles: Schema.Int.check(
        Schema.isBetween({ maximum: 100, minimum: 0 })
      ),
      digestLen: Schema.Int.check(
        Schema.isBetween({ maximum: 64, minimum: 0 })
      ),
      entryCount: Schema.Int.check(
        Schema.isBetween({ maximum: 200, minimum: 0 })
      ),
      hasCachedPass: Schema.Boolean,
      isConfigJson: Schema.Boolean,
      isJsonOrLion: Schema.Boolean,
      isNoCache: Schema.Boolean,
      isRepositoryWide: Schema.Boolean,
      isShellCmd: Schema.Boolean,
      isUnderPackage: Schema.Boolean,
      maxEntries: Schema.Int.check(
        Schema.isBetween({ maximum: 64, minimum: 1 })
      ),
      reachesCount: Schema.Int.check(
        Schema.isBetween({ maximum: 50, minimum: 0 })
      ),
      scopeCount: Schema.Int.check(
        Schema.isBetween({ maximum: 10, minimum: 0 })
      ),
      totalFiles: Schema.Int.check(
        Schema.isBetween({ maximum: 100, minimum: 0 })
      ),
    },
    ({
      cachedFiles,
      digestLen,
      entryCount,
      hasCachedPass,
      isConfigJson,
      isJsonOrLion,
      isNoCache,
      isRepositoryWide,
      isShellCmd,
      isUnderPackage,
      maxEntries,
      reachesCount,
      scopeCount,
      totalFiles,
    }) => {
      const eligible = isTestEligibleForClosureCache(
        isShellCmd,
        isRepositoryWide,
        scopeCount,
        reachesCount,
        isNoCache
      );
      if (isNoCache || isShellCmd || reachesCount <= 0) {
        expect(eligible).toBe(false);
      }
      if (isRepositoryWide && scopeCount <= 0) {
        expect(eligible).toBe(false);
      }

      const reuse = shouldReuseCachedTestPass(
        eligible,
        digestLen,
        hasCachedPass
      );
      expect(reuse).toBe(eligible && digestLen > 0 && hasCachedPass);

      const uncached = uncachedTestCount(totalFiles, cachedFiles);
      expect(uncached).toBeGreaterThanOrEqual(0);
      if (cachedFiles <= totalFiles) {
        expect(cachedFiles + uncached).toBe(totalFiles);
      }
      expect(shouldSkipVitestSpawn(totalFiles, cachedFiles)).toBe(
        totalFiles > 0 && cachedFiles >= totalFiles
      );

      const sliceStart = evictionSliceStart(entryCount, maxEntries);
      expect(sliceStart).toBeGreaterThanOrEqual(0);
      expect(entryCount - sliceStart).toBeLessThanOrEqual(maxEntries);

      expect(
        isScopedPackageDataFile(isUnderPackage, isJsonOrLion, isConfigJson)
      ).toBe(isUnderPackage && isJsonOrLion && !isConfigJson);
    },
    { arbitrary: { runs: 60 } }
  );
});

describe("per-test shared cross-worktree closure cache", () => {
  it.prop(
    "shares verified test passes across sibling worktrees, survives unrelated edits, and invalidates on reached-file, dir-addition, or extra-input changes",
    {
      bodyA: word,
      bodyB: word,
      slug: word,
    },
    ({ bodyA, bodyB, slug }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-closure-cache-"));
      const mainRepo = join(root, "main");
      const wtRepo = join(root, "wt");
      try {
        runGit(root, ["init", "-b", "main", mainRepo]);
        mkdirSync(join(mainRepo, "packages/a/src/tests"), { recursive: true });
        writeFileSync(join(mainRepo, "package.json"), '{"name":"root"}\n');
        writeFileSync(
          join(mainRepo, "packages/a/package.json"),
          '{"name":"a"}\n'
        );
        writeFileSync(
          join(mainRepo, "packages/a/src/dep.ts"),
          `export const dep = "${bodyA}";\n`
        );
        writeFileSync(
          join(mainRepo, "packages/a/src/unrelated.ts"),
          `export const unrelated = "${bodyB}";\n`
        );
        writeFileSync(
          join(mainRepo, "packages/a/src/tests/dep.test.ts"),
          "export const t = 1;\n"
        );
        runGit(mainRepo, ["add", "."]);
        runGit(mainRepo, ["commit", "-m", "init"]);
        runGit(mainRepo, ["worktree", "add", "-b", "wt-branch", wtRepo]);

        const sharedMain = resolveSharedTestPassCachePath(mainRepo);
        const sharedWt = resolveSharedTestPassCachePath(wtRepo);
        expect(sharedMain).toBeDefined();
        expect(sharedWt).toBe(sharedMain);

        const eligibleTest: Reached = {
          package: "packages/a",
          packages: [],
          reaches: ["packages/a/src/dep.ts"],
          repository: false,
          seconds: 5,
          test: "packages/a/src/tests/dep.test.ts",
        };
        const shellCheck: Reached = {
          package: "packages/a",
          packages: [],
          reaches: ["packages/a/src/dep.ts"],
          repository: false,
          seconds: 2,
          test: "packages/a: bun run check.ts",
        };
        const unscopedRepoTest: Reached = {
          package: "packages/a",
          packages: [],
          reaches: ["packages/a/src/dep.ts"],
          repository: true,
          seconds: 10,
          test: "packages/a/src/tests/repo.test.ts",
        };

        // Cold partition in mainRepo: all uncached
        const p1 = partitionPackageTestsByClosureCache(
          mainRepo,
          [eligibleTest, shellCheck, unscopedRepoTest],
          readClosurePassCache(mainRepo),
          new Map(),
          false
        );
        expect(p1.cached).toEqual([]);
        expect(p1.uncached).toHaveLength(3);
        const digest1 = p1.digestsByTest.get(eligibleTest.test);
        expect(digest1).toBeDefined();
        expect(p1.digestsByTest.has(shellCheck.test)).toBe(false);
        expect(p1.digestsByTest.has(unscopedRepoTest.test)).toBe(false);

        // Record passing entry from mainRepo -> instant cache hit in sibling worktree wtRepo
        recordClosurePassEntries(mainRepo, [
          closurePassCacheKey(eligibleTest.test, digest1 as string),
        ]);
        const p2 = partitionPackageTestsByClosureCache(
          wtRepo,
          [eligibleTest, shellCheck, unscopedRepoTest],
          readClosurePassCache(wtRepo),
          new Map(),
          false
        );
        expect(p2.cached.map((t) => t.test)).toEqual([eligibleTest.test]);
        expect(p2.uncached.map((t) => t.test)).toEqual([
          shellCheck.test,
          unscopedRepoTest.test,
        ]);

        // Unrelated file edit in wtRepo keeps eligibleTest cached
        writeFileSync(
          join(wtRepo, "packages/a/src/unrelated.ts"),
          `export const unrelated = "${bodyB}-changed-${slug}";\n`
        );
        const pUnrelated = partitionPackageTestsByClosureCache(
          wtRepo,
          [eligibleTest],
          readClosurePassCache(wtRepo),
          new Map(),
          false
        );
        expect(pUnrelated.cached.map((t) => t.test)).toEqual([
          eligibleTest.test,
        ]);

        // noCache = true bypasses the cache completely
        const pNoCache = partitionPackageTestsByClosureCache(
          wtRepo,
          [eligibleTest],
          readClosurePassCache(wtRepo),
          new Map(),
          true
        );
        expect(pNoCache.cached).toEqual([]);
        expect(pNoCache.uncached.map((t) => t.test)).toEqual([
          eligibleTest.test,
        ]);

        // Adding a new file to a reached directory invalidates the closure digest
        writeFileSync(
          join(wtRepo, `packages/a/src/added-${slug}.ts`),
          "export const added = 1;\n"
        );
        const digestAfterAdd = computeTestClosureDigest(
          wtRepo,
          eligibleTest,
          new Map()
        );
        expect(digestAfterAdd).not.toBe(digest1);

        // Editing a reached file invalidates the closure digest
        writeFileSync(
          join(mainRepo, "packages/a/src/dep.ts"),
          `export const dep = "${bodyA}-mutated-${slug}";\n`
        );
        const pMutated = partitionPackageTestsByClosureCache(
          mainRepo,
          [eligibleTest],
          readClosurePassCache(mainRepo),
          new Map(),
          false
        );
        expect(pMutated.cached).toEqual([]);
        expect(pMutated.uncached.map((t) => t.test)).toEqual([
          eligibleTest.test,
        ]);

        // collectExtraClosureInputs attaches scoped new files & package unmapped files
        const extraMap = collectExtraClosureInputs(
          [eligibleTest],
          ["packages/a/ops/unmapped.json", "packages/b/other.json"],
          [
            [
              `packages/a/ops/proofs/${slug}.lion.json`,
              ["packages/a/src/dep.ts"],
            ],
          ]
        );
        expect(extraMap.get(eligibleTest.test)).toEqual(
          [
            `packages/a/ops/proofs/${slug}.lion.json`,
            "packages/a/ops/unmapped.json",
          ].sort()
        );

        // Bounded recency eviction keeps the newest entries
        const pruned = pruneClosurePassEntries(
          ["k1", "k2", "k3", "k1", "k4"],
          3
        );
        expect(pruned).toEqual(["k3", "k1", "k4"]);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 6 } }
  );
});

describe("scoped new package data and proof files", () => {
  it.effect.prop(
    "scopes new package .lion.json and data .json files via dir scanners or literal refs while failing closed on orphans and config JSON",
    {
      mode: element([
        "proof-dir-scanner",
        "literal-json-reader",
        "orphan-data-json",
        "config-json",
      ] as const),
      slug: word,
    },
    ({ mode, slug }) =>
      Effect.gen(function* () {
        const root = mkdtempSync(join(tmpdir(), "lion-new-data-scope-"));
        try {
          mkdirSync(join(root, "packages/a/ops/proofs"), { recursive: true });
          mkdirSync(join(root, "packages/a/data"), { recursive: true });
          mkdirSync(join(root, "packages/a/src/tests"), { recursive: true });

          const uiRel = "packages/a/src/ops-ui.ts";
          const readerRel = "packages/a/src/data-reader.ts";
          const unrelatedRel = "packages/a/src/unrelated.ts";
          const tUi = "packages/a/src/tests/ops-ui.test.ts";
          const tReader = "packages/a/src/tests/data-reader.test.ts";
          const tUnrelated = "packages/a/src/tests/unrelated.test.ts";

          writeFileSync(
            join(root, uiRel),
            'import { readdirSync } from "node:fs";\nexport const discover = () => readdirSync("packages/a/ops/proofs");\n'
          );
          writeFileSync(
            join(root, readerRel),
            `export const DATA_PATH = "packages/a/data/spec-${slug}.json";\n`
          );
          writeFileSync(join(root, unrelatedRel), "export const u = 1;\n");

          let newFileRel: string;
          if (mode === "proof-dir-scanner") {
            newFileRel = `packages/a/ops/proofs/${slug}.formal.lion.json`;
            writeFileSync(join(root, newFileRel), "[]\n");
          } else if (mode === "literal-json-reader") {
            newFileRel = `packages/a/data/spec-${slug}.json`;
            writeFileSync(join(root, newFileRel), "{}\n");
          } else if (mode === "orphan-data-json") {
            newFileRel = `packages/a/data/orphan-${slug}.json`;
            writeFileSync(join(root, newFileRel), "{}\n");
          } else {
            newFileRel = `packages/a/tsconfig.${slug}.json`;
            writeFileSync(join(root, newFileRel), "{}\n");
          }

          const map: ReachMap = {
            commit: "abc1234",
            files: [uiRel, readerRel, unrelatedRel, tUi, tReader, tUnrelated],
            tests: [
              {
                package: "packages/a",
                packages: [],
                reaches: [uiRel],
                repository: false,
                seconds: 2,
                test: tUi,
              },
              {
                package: "packages/a",
                packages: [],
                reaches: [readerRel],
                repository: false,
                seconds: 2,
                test: tReader,
              },
              {
                package: "packages/a",
                packages: [],
                reaches: [unrelatedRel],
                repository: false,
                seconds: 60,
                test: tUnrelated,
              },
            ],
          };

          const scopedNewFiles = resolveScopedNewFileConsumers(
            root,
            [newFileRel],
            map
          );
          const picked = yield* pick(
            yield* Effect.promise(() => lionPromise),
            map,
            [
              {
                files: [newFileRel],
                id: "now",
                ...(scopedNewFiles.length === 0 ? {} : { scopedNewFiles }),
              },
            ],
            []
          );
          const pickedTests = picked.tests.now ?? [];

          if (mode === "proof-dir-scanner") {
            expect(scopedNewFiles).toEqual([[newFileRel, [uiRel]]]);
            expect(picked.unmapped.now ?? []).toEqual([]);
            expect(pickedTests).toEqual([tUi]);
          } else if (mode === "literal-json-reader") {
            expect(scopedNewFiles).toEqual([[newFileRel, [readerRel]]]);
            expect(picked.unmapped.now ?? []).toEqual([]);
            expect(pickedTests).toEqual([tReader]);
          } else {
            expect(scopedNewFiles).toEqual([]);
            expect(picked.unmapped.now ?? []).toEqual([newFileRel]);
            expect(pickedTests).toEqual([tReader, tUi, tUnrelated]);
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 20 } }
  );
});

describe("multi-entry shared history report cache and merge-main ordering", () => {
  it.prop(
    "preserves multiple worktree fingerprints concurrently in shared report.json and evicts beyond MAX_REPORT_CACHE_ENTRIES",
    {
      fpA: safeHex,
      fpB: safeHex,
      fpC: safeHex,
    },
    ({ fpA, fpB, fpC }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-hist-multi-"));
      const mainRepo = join(root, "main");
      const wtRepo = join(root, "wt");
      try {
        runGit(root, ["init", "-b", "main", mainRepo]);
        writeFileSync(join(mainRepo, "README.md"), "init\n");
        runGit(mainRepo, ["add", "README.md"]);
        runGit(mainRepo, ["commit", "-m", "init"]);
        runGit(mainRepo, ["worktree", "add", "-b", "branch-wt", wtRepo]);

        const pages = {
          "CHANGELOG.md": "c",
          "DECISIONS.md": "d",
          "docs/changelog.html": "h",
        };
        const a = `a-${fpA}`;
        const b = `b-${fpB}`;
        const c = `c-${fpC}`;

        writeReportCache(mainRepo, {
          checkText: "ok-a",
          fingerprint: a,
          ok: true,
          pages,
          writeText: "wrote-a",
        });
        writeReportCache(wtRepo, {
          checkText: "ok-b",
          fingerprint: b,
          ok: true,
          pages,
          writeText: "wrote-b",
        });

        // mainRepo local has `a`, shared has both `a` and `b` -> mainRepo can look up `b` by fingerprint!
        expect(readReportCache(mainRepo, undefined, a)?.checkText).toBe("ok-a");
        expect(readReportCache(mainRepo, undefined, b)?.checkText).toBe("ok-b");
        expect(readReportCache(wtRepo, undefined, a)?.checkText).toBe("ok-a");
        expect(readReportCache(wtRepo, undefined, b)?.checkText).toBe("ok-b");
        expect(readReportCache(wtRepo, undefined, c)).toBeUndefined();

        // Fill past MAX_REPORT_CACHE_ENTRIES and ensure oldest entry is evicted while latest stays
        for (let i = 0; i < MAX_REPORT_CACHE_ENTRIES + 2; i += 1) {
          writeReportCache(mainRepo, {
            checkText: `ok-${i}`,
            fingerprint: `fill-${i}-${fpC}`,
            ok: true,
            pages,
            writeText: `wrote-${i}`,
          });
        }
        expect(readReportCache(mainRepo, undefined, a)).toBeUndefined();
        expect(
          readReportCache(
            mainRepo,
            undefined,
            `fill-${MAX_REPORT_CACHE_ENTRIES + 1}-${fpC}`
          )?.checkText
        ).toBe(`ok-${MAX_REPORT_CACHE_ENTRIES + 1}`);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 6 } }
  );

  it("synchronizes spec-target manifests before runPreCommitRegenSteps in merge-main.ts", () => {
    const src = readFileSync(
      join(REPOSITORY, "packages/metrics/merge-main.ts"),
      "utf8"
    );
    const syncIdx = src.indexOf("syncSpecTargetManifest(REPOSITORY, false)");
    const regenIdx = src.indexOf("runPreCommitRegenSteps(plan)");
    expect(syncIdx).toBeGreaterThan(-1);
    expect(regenIdx).toBeGreaterThan(-1);
    expect(syncIdx).toBeLessThan(regenIdx);
  });
});

describe("Mission Control iteration-velocity-caching formal and TLA+ proofs", () => {
  it.effect("auto-discovers and verifies all 9 formal/SMT/TLA+ checks", () =>
    Effect.gen(function* () {
      const lion = yield* Effect.promise(() => lionPromise);
      const discovered = discoverOpsProofPaths(REPOSITORY);
      const formalPath = join(
        REPOSITORY,
        "packages/metrics/ops/proofs/iteration-velocity-caching.formal.lion.json"
      );
      const tlaPath = join(
        REPOSITORY,
        "packages/metrics/ops/proofs/iteration-velocity-caching.tla.lion.json"
      );
      expect(discovered).toContain(formalPath);
      expect(discovered).toContain(tlaPath);

      const formalExpr = JSON.parse(readFileSync(formalPath, "utf8"));
      const formalRes = (yield* lion.run(formalExpr, lion.stdlib)) as readonly {
        readonly holds: boolean;
        readonly name: string;
        readonly valid: boolean;
      }[];
      expect(formalRes).toHaveLength(5);
      for (const item of formalRes) {
        expect(item.holds, `formal check ${item.name} holds`).toBe(true);
        expect(item.valid, `formal check ${item.name} valid`).toBe(true);
      }

      const tlaExpr = JSON.parse(readFileSync(tlaPath, "utf8"));
      const tlaRes = (yield* lion.run(tlaExpr, lion.stdlib)) as readonly {
        readonly holds: boolean;
        readonly name: string;
        readonly valid: boolean;
      }[];
      expect(tlaRes).toHaveLength(4);
      for (const item of tlaRes) {
        expect(item.holds, `TLA+ check ${item.name} holds`).toBe(true);
        expect(item.valid, `TLA+ check ${item.name} valid`).toBe(true);
      }
    })
  );
});
