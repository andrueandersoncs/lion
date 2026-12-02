import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  BASE_VITEST_TIMEOUT_MS,
  computeSharedVitestConfig,
  MAX_LOAD_SCALE,
} from "../../../../vitest.shared.ts";
import { runMergeMain } from "../../merge-main.ts";
import { cleanGitEnv } from "../merge-driver.ts";
import {
  classifyPostMergeDirtyFiles,
  DEFAULT_MERGE_RETRIES,
  decideFastForwardRetry,
  detectInProgressOp,
  discoverBuiltPackagePrefixes,
  evaluateMergeReadiness,
  findAccidentalBareMainWorktree,
  findMainWorktree,
  findMissingResearchReadmeRuns,
  formatConflictRecoveryChecklist,
  type InProgressGitOp,
  inspectWorktreeGitState,
  isDependencyManifestPath,
  isMutationAnchorSourcePath,
  isTransientMainBlocker,
  MAX_MERGE_RETRIES,
  type MergeBlockerCode,
  type MergeConflictKind,
  parseMergeMainArgs,
  parsePorcelainPath,
  parseUnclaimedCommitsOutput,
  parseWorktreeList,
  planPreCommitMergeRegen,
  type WorktreeGitState,
} from "../merge-main.ts";
import { STATIC_GENERATED_FILES } from "../regen.ts";
import { REPOSITORY } from "../sources.ts";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const bool = Arbitrary.schema(Schema.Boolean);
const branchName = Arbitrary.schema(
  Schema.String.check(
    Schema.isMinLength(3),
    Schema.isMaxLength(24),
    Schema.isPattern(/^[a-z][a-z0-9_-]*$/)
  )
);

describe("shared Vitest load-scaled timeout configuration", () => {
  it.prop(
    "scales testTimeout monotonically with host load ratio and traceScale, and throttles maxWorkers only when load ratio exceeds 1.5",
    {
      cpuCount: int(1, 32),
      deltaLoad: int(1, 32),
      load1m: int(0, 64),
      traceScale: int(1, 4),
    },
    ({ cpuCount, deltaLoad, load1m, traceScale }) => {
      const low = computeSharedVitestConfig(
        load1m,
        cpuCount,
        BASE_VITEST_TIMEOUT_MS,
        MAX_LOAD_SCALE,
        1
      );
      const higherLoad = computeSharedVitestConfig(
        load1m + deltaLoad,
        cpuCount,
        BASE_VITEST_TIMEOUT_MS,
        MAX_LOAD_SCALE,
        1
      );
      const traced = computeSharedVitestConfig(
        load1m,
        cpuCount,
        BASE_VITEST_TIMEOUT_MS,
        MAX_LOAD_SCALE,
        traceScale
      );

      expect(low.fsModuleCache).toBe(true);
      expect(low.testTimeout).toBeGreaterThanOrEqual(BASE_VITEST_TIMEOUT_MS);
      expect(low.testTimeout).toBeLessThanOrEqual(
        BASE_VITEST_TIMEOUT_MS * MAX_LOAD_SCALE
      );
      expect(higherLoad.testTimeout).toBeGreaterThanOrEqual(low.testTimeout);
      expect(traced.testTimeout).toBeGreaterThanOrEqual(low.testTimeout);

      const loadRatio = load1m / cpuCount;
      if (loadRatio > 1.5) {
        expect(low.maxWorkers).toBeDefined();
        expect(low.maxWorkers).toBeGreaterThanOrEqual(2);
      } else {
        expect(low.maxWorkers).toBeUndefined();
      }
    },
    { arbitrary: { runs: 80 } }
  );
});

describe("worktree-safe merge-main parser and readiness guard", () => {
  it.prop(
    "parses git worktree list --porcelain and finds the non-bare main worktree",
    {
      featureBranch: branchName,
      hasBare: bool,
      hasDetached: bool,
    },
    ({ featureBranch, hasBare, hasDetached }) => {
      const safeFeature =
        featureBranch === "main" ? "feature_branch" : featureBranch;
      const blocks: string[] = [];
      if (hasBare) {
        blocks.push("worktree /tmp/repo.git\nbare");
      }
      blocks.push(
        "worktree /tmp/repo-main\nHEAD aaaaaaa\nbranch refs/heads/main"
      );
      blocks.push(
        `worktree /tmp/repo-feat\nHEAD bbbbbbb\nbranch refs/heads/${safeFeature}`
      );
      if (hasDetached) {
        blocks.push("worktree /tmp/repo-det\nHEAD ccccccc\ndetached");
      }

      const entries = parseWorktreeList(blocks.join("\n\n"));
      expect(entries.length).toBe(blocks.length);
      const mainWt = findMainWorktree(entries, "main");
      expect(mainWt?.path).toBe("/tmp/repo-main");
      expect(mainWt?.branch).toBe("main");
      expect(mainWt?.bare).toBe(false);
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "marks merge-main ready iff both current feature worktree and main worktree are clean, unlocked, and have no active git op",
    {
      currentDirty: bool,
      currentLocked: bool,
      currentOp: int(0, 3),
      mainDirty: bool,
      mainLocked: bool,
      mainMissing: bool,
      mainOp: int(0, 3),
      onMain: bool,
    },
    ({
      currentDirty,
      currentLocked,
      currentOp,
      mainDirty,
      mainLocked,
      mainMissing,
      mainOp,
      onMain,
    }) => {
      const ops: readonly (InProgressGitOp | undefined)[] = [
        undefined,
        "merge",
        "rebase",
        "cherry-pick",
      ];
      const cOp = ops[currentOp];
      const mOp = ops[mainOp];

      const current: WorktreeGitState = {
        branch: onMain ? "main" : "feature-work",
        dirtyFiles: currentDirty ? ["M foo.ts"] : [],
        inProgressOp: cOp,
        indexLocked: currentLocked,
        mergeHead: cOp === "merge" ? "1234567890abcdef" : undefined,
        path: "/tmp/wt-feature",
      };
      const main: WorktreeGitState | undefined = mainMissing
        ? undefined
        : {
            branch: "main",
            dirtyFiles: mainDirty ? ["M bar.ts"] : [],
            inProgressOp: mOp,
            indexLocked: mainLocked,
            mergeHead: mOp === "merge" ? "abcdef1234567890" : undefined,
            path: "/tmp/wt-main",
          };

      const res = evaluateMergeReadiness({ current, main });
      const expectedReady =
        !(onMain || currentDirty || currentLocked) &&
        cOp === undefined &&
        !mainMissing &&
        !mainDirty &&
        !mainLocked &&
        mOp === undefined;

      expect(res.ready).toBe(expectedReady);
      if (expectedReady) {
        expect(res.blockers).toEqual([]);
      } else {
        expect(res.blockers.length).toBeGreaterThan(0);
      }
      if (!mainMissing && mOp !== undefined) {
        expect(res.blockers.some((b) => b.code === "main-in-progress-op")).toBe(
          true
        );
      }
      if (onMain) {
        expect(res.blockers.some((b) => b.code === "on-main-branch")).toBe(
          true
        );
      }
    },
    { arbitrary: { runs: 100 } }
  );

  it.prop(
    "classifyPostMergeDirtyFiles separates generated-only porcelain lines from handwritten paths",
    {
      genFlag: bool,
      handFlag: bool,
      name: branchName,
      statusPrefix: Arbitrary.schema(
        Schema.Literals([" M ", "M  ", "MM ", "?? ", "A  "])
      ),
    },
    ({ genFlag, handFlag, name, statusPrefix }) => {
      const genPath = "CHANGELOG.md";
      const handPath = `packages/metrics/src/${name}.ts`;
      const generatedPaths = new Set([genPath, "DECISIONS.md", "AGENTS.md"]);
      const lines: string[] = [];
      if (genFlag) {
        lines.push(`${statusPrefix}${genPath}`);
      }
      if (handFlag) {
        lines.push(`${statusPrefix}${handPath}`);
      }
      expect(parsePorcelainPath(`R  old.ts -> ${handPath}`)).toBe(handPath);
      expect(classifyPostMergeDirtyFiles(lines, generatedPaths)).toEqual({
        generated: genFlag ? [genPath] : [],
        handwritten: handFlag ? [handPath] : [],
      });
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "parseMergeMainArgs parses --check/--dry-run and clamps --retries into [0, MAX_MERGE_RETRIES]",
    {
      checkFlag: int(0, 2),
      inlineFormat: bool,
      rawRetries: int(-3, 12),
      specifyRetries: bool,
    },
    ({ checkFlag, inlineFormat, rawRetries, specifyRetries }) => {
      const argv: string[] = [];
      if (checkFlag === 1) {
        argv.push("--check");
      } else if (checkFlag === 2) {
        argv.push("--dry-run");
      }
      if (specifyRetries) {
        if (inlineFormat) {
          argv.push(`--retries=${rawRetries}`);
        } else {
          argv.push("--retries", String(rawRetries));
        }
      }
      const parsed = parseMergeMainArgs(argv);
      expect(parsed.checkOnly).toBe(checkFlag > 0);
      const expectedRetries =
        specifyRetries && rawRetries >= 0
          ? Math.min(MAX_MERGE_RETRIES, rawRetries)
          : DEFAULT_MERGE_RETRIES;
      expect(parsed.maxRetries).toBe(expectedRetries);
      expect(parsed.maxRetries).toBeGreaterThanOrEqual(0);
      expect(parsed.maxRetries).toBeLessThanOrEqual(MAX_MERGE_RETRIES);
    },
    { arbitrary: { runs: 80 } }
  );

  it.prop(
    "decideFastForwardRetry aborts immediately on handwritten conflicts or busy main and retries ff races only while attempt < maxRetries",
    {
      attempt: int(0, 8),
      conflictIdx: int(0, 2),
      ffSucceeded: bool,
      mainReadyAfter: bool,
      maxRetries: int(0, 8),
    },
    ({ attempt, conflictIdx, ffSucceeded, mainReadyAfter, maxRetries }) => {
      const kinds: readonly MergeConflictKind[] = [
        "none",
        "generated",
        "handwritten",
      ];
      const mergeConflictKind = kinds[conflictIdx] ?? "none";
      const decision = decideFastForwardRetry({
        attempt,
        ffSucceeded,
        mainReadyAfter,
        maxRetries,
        mergeConflictKind,
      });
      const bounded = Math.min(MAX_MERGE_RETRIES, maxRetries);
      if (mergeConflictKind === "handwritten") {
        expect(decision).toBe("abort-handwritten-conflict");
      } else if (!mainReadyAfter) {
        expect(decision).toBe("abort-main-busy");
      } else if (ffSucceeded) {
        expect(decision).toBe("complete");
      } else if (attempt < bounded) {
        expect(decision).toBe("retry");
      } else {
        expect(decision).toBe("abort-max-retries");
      }
    },
    { arbitrary: { runs: 100 } }
  );

  it.prop(
    "detectInProgressOp flags active rebase only for rebase-merge/rebase-apply and ignores stale REBASE_HEAD",
    {
      hasCherryPick: bool,
      hasRebaseApply: bool,
      hasRebaseHead: bool,
      hasRebaseMerge: bool,
    },
    ({ hasCherryPick, hasRebaseApply, hasRebaseHead, hasRebaseMerge }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-merge-op-"));
      try {
        if (hasRebaseHead) {
          writeFileSync(join(root, "REBASE_HEAD"), "1234567890abcdef\n");
        }
        if (hasRebaseMerge) {
          mkdirSync(join(root, "rebase-merge"));
        }
        if (hasRebaseApply) {
          mkdirSync(join(root, "rebase-apply"));
        }
        if (hasCherryPick) {
          writeFileSync(join(root, "CHERRY_PICK_HEAD"), "abcdef1234567890\n");
        }
        const detected = detectInProgressOp(root, root);
        if (hasRebaseMerge || hasRebaseApply) {
          expect(detected.inProgressOp).toBe("rebase");
        } else if (hasCherryPick) {
          expect(detected.inProgressOp).toBe("cherry-pick");
        } else {
          expect(detected.inProgressOp).toBeUndefined();
        }
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 32 } }
  );

  it.prop(
    "planPreCommitMergeRegen separates handwritten conflicts, requests build for core/cli/specs changes, and schedules docs/history regen from conflicts + sentinel",
    {
      coreChanged: bool,
      docsSentinel: bool,
      handwrittenConflict: bool,
      historyConflict: bool,
    },
    ({ coreChanged, docsSentinel, handwrittenConflict, historyConflict }) => {
      const conflicted = [
        ...(historyConflict ? ["CHANGELOG.md"] : []),
        ...(handwrittenConflict ? ["packages/metrics/src/foo.ts"] : []),
      ];
      const sentinelPaths = docsSentinel ? ["AGENTS.md"] : [];
      const changedFiles = coreChanged
        ? ["packages/core/src/modules/db.ts"]
        : ["packages/metrics/src/merge-main.ts"];
      const plan = planPreCommitMergeRegen({
        changedFiles,
        conflicted,
        generatedTargets: STATIC_GENERATED_FILES,
        sentinelPaths,
      });

      expect(plan.handwrittenConflicts).toEqual(
        handwrittenConflict ? ["packages/metrics/src/foo.ts"] : []
      );
      expect(plan.needsBuild).toBe(coreChanged);
      expect(plan.needsDocs).toBe(docsSentinel);
      expect(plan.needsHistory).toBe(historyConflict);
      if (historyConflict) {
        expect(plan.generatedPathsToStage).toContain("CHANGELOG.md");
      }
      if (docsSentinel) {
        expect(plan.generatedPathsToStage).toContain("AGENTS.md");
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "planPreCommitMergeRegen triggers needsHistory on clean merges of history sources and needsBuild for all compiled workspace packages",
    {
      buildFile: Arbitrary.schema(
        Schema.Literals([
          "packages/core/src/logic/database.ts",
          "packages/cli/src/index.ts",
          "packages/ui/src/vdom.ts",
          "packages/typesafe-ai/src/index.ts",
          "specs/mod-db.lion.json",
          "README.md",
        ])
      ),
      historySource: Arbitrary.schema(
        Schema.Literals([
          "history/notes/topic.json",
          "history/releases/2026-12-02-core.json",
          "history/research/probes/record.json",
          "history/core.json",
          "history/outputs.json",
          "packages/metrics/src/merge-main.ts",
        ])
      ),
    },
    ({ buildFile, historySource }) => {
      const plan = planPreCommitMergeRegen({
        changedFiles: [buildFile, historySource],
        conflicted: [],
        generatedTargets: STATIC_GENERATED_FILES,
        sentinelPaths: [],
      });
      expect(plan.needsBuild).toBe(buildFile !== "README.md");
      expect(plan.needsHistory).toBe(
        historySource !== "packages/metrics/src/merge-main.ts"
      );
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "findMissingResearchReadmeRuns reports exactly the runs absent from the markdown table, and the live repository research/README.md covers every run report",
    {
      includeA: bool,
      includeB: bool,
      runA: branchName,
      runB: branchName,
    },
    ({ includeA, includeB, runA, runB }) => {
      const distinctB = runB === runA ? `${runB}-b` : runB;
      const lines = [
        "| Run | Steps | Summary |",
        ...(includeA ? [`| \`${runA}\` (2026-12-02) | 01 | A |`] : []),
        ...(includeB ? [`| \`${distinctB}\` (2026-12-02) | 02 | B |`] : []),
      ];
      const missing = findMissingResearchReadmeRuns(lines.join("\n"), [
        runA,
        distinctB,
      ]);
      const expected = [
        ...(includeA ? [] : [runA]),
        ...(includeB ? [] : [distinctB]),
      ].sort();
      expect(missing).toEqual(expected);

      // Live repository invariant: every research/runs/<name>/report.md is listed.
      const readme = readFileSync(
        join(REPOSITORY, "research/README.md"),
        "utf8"
      );
      const runsDir = join(REPOSITORY, "research/runs");
      const liveRuns = readdirSync(runsDir).filter((name) =>
        existsSync(join(runsDir, name, "report.md"))
      );
      expect(findMissingResearchReadmeRuns(readme, liveRuns)).toEqual([]);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "classifies only main-in-progress-op and main-index-locked as transient waitable blockers",
    {
      code: Arbitrary.schema(
        Schema.Literals<readonly MergeBlockerCode[]>([
          "current-dirty",
          "current-in-progress-op",
          "current-index-locked",
          "detached-head",
          "main-dirty",
          "main-in-progress-op",
          "main-index-locked",
          "main-worktree-missing",
          "on-main-branch",
          "unclaimed-commits",
        ])
      ),
    },
    ({ code }) => {
      const transient = isTransientMainBlocker({ code, detail: code });
      expect(transient).toBe(
        code === "main-in-progress-op" || code === "main-index-locked"
      );
      expect(typeof runMergeMain).toBe("function");
    }
  );

  it.prop(
    "parseMergeMainArgs parses --check, --dry-run, and --wait [seconds] cleanly",
    {
      checkFlag: Arbitrary.schema(
        Schema.Literals(["", "--check", "--dry-run"])
      ),
      equalsStyle: bool,
      seconds: int(-10, 600),
      withWait: bool,
    },
    ({ checkFlag, equalsStyle, seconds, withWait }) => {
      const argv: string[] = [];
      if (checkFlag.length > 0) {
        argv.push(checkFlag);
      }
      if (withWait) {
        if (equalsStyle) {
          argv.push(`--wait=${seconds}`);
        } else {
          argv.push("--wait", String(seconds));
        }
      }
      const parsed = parseMergeMainArgs(argv);
      expect(parsed.checkOnly).toBe(checkFlag.length > 0);
      expect(parsed.waitSeconds).toBe(
        withWait && seconds > 0 ? Math.floor(seconds) : 0
      );
      if (!withWait) {
        expect(parseMergeMainArgs(["--wait"]).waitSeconds).toBe(120);
      }
    }
  );

  it.prop(
    "inspectWorktreeGitState ignores stale REBASE_HEAD files and reports rebase only when rebase-merge or rebase-apply exists",
    {
      activeDir: Arbitrary.schema(
        Schema.Literals(["none", "rebase-merge", "rebase-apply"])
      ),
      staleRebaseHead: bool,
    },
    ({ activeDir, staleRebaseHead }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-merge-main-"));
      try {
        spawnSync("git", ["init", "-b", "feature-test"], {
          cwd: dir,
          env: cleanGitEnv(),
        });
        const gitDir = join(dir, ".git");
        if (staleRebaseHead) {
          writeFileSync(
            join(gitDir, "REBASE_HEAD"),
            "0123456789abcdef0123456789abcdef01234567\n"
          );
        }
        if (activeDir !== "none") {
          mkdirSync(join(gitDir, activeDir), { recursive: true });
        }
        const state = inspectWorktreeGitState(dir);
        expect(state.inProgressOp).toBe(
          activeDir === "none" ? undefined : "rebase"
        );
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 12 } }
  );

  it.prop(
    "planPreCommitMergeRegen sets needsInstall iff changedFiles includes bun.lock or any package.json, and .husky/pre-commit runs ultracite fix before affected --run",
    {
      manifestFile: Arbitrary.schema(
        Schema.Literals([
          "bun.lock",
          "package.json",
          "packages/agent/package.json",
          "packages/core/src/logic/model.ts",
          "README.md",
        ])
      ),
    },
    ({ manifestFile }) => {
      const plan = planPreCommitMergeRegen({
        changedFiles: [manifestFile],
        conflicted: [],
        generatedTargets: STATIC_GENERATED_FILES,
        sentinelPaths: [],
      });
      const expectedInstall =
        manifestFile === "bun.lock" ||
        manifestFile === "package.json" ||
        manifestFile.endsWith("/package.json");
      expect(plan.needsInstall).toBe(expectedInstall);

      const hook = readFileSync(join(REPOSITORY, ".husky/pre-commit"), "utf8");
      const ultraciteAt = hook.indexOf("bunx ultracite fix");
      const affectedAt = hook.indexOf("bun run affected --run");
      expect(ultraciteAt).toBeGreaterThanOrEqual(0);
      expect(affectedAt).toBeGreaterThan(ultraciteAt);
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "findAccidentalBareMainWorktree and evaluateMergeReadiness report main-bare-config with recovery hint iff main checkout is marked bare",
    {
      hasCheckout: bool,
      mainMarkedBare: bool,
    },
    ({ hasCheckout, mainMarkedBare }) => {
      const entries = parseWorktreeList(
        [
          `worktree /tmp/lion-main\n${mainMarkedBare ? "bare" : "HEAD 1111111\nbranch refs/heads/main"}`,
          "worktree /tmp/lion-wt\nHEAD 2222222\nbranch refs/heads/feat-x",
        ].join("\n\n")
      );
      const bareEntry = findAccidentalBareMainWorktree(
        entries,
        (path) => path === "/tmp/lion-main" && hasCheckout
      );
      expect(bareEntry?.path).toBe(
        mainMarkedBare && hasCheckout ? "/tmp/lion-main" : undefined
      );

      const readiness = evaluateMergeReadiness({
        ...(bareEntry === undefined ? {} : { bareMainPath: bareEntry.path }),
        current: {
          branch: "feat-x",
          dirtyFiles: [],
          indexLocked: false,
          path: "/tmp/lion-wt",
        },
        main: mainMarkedBare
          ? undefined
          : {
              branch: "main",
              dirtyFiles: [],
              indexLocked: false,
              path: "/tmp/lion-main",
            },
      });
      if (!mainMarkedBare) {
        expect(readiness.ready).toBe(true);
      } else if (hasCheckout) {
        expect(readiness.ready).toBe(false);
        expect(readiness.blockers[0]?.code).toBe("main-bare-config");
        expect(readiness.blockers[0]?.detail).toContain(
          "git config core.bare false"
        );
      } else {
        expect(readiness.ready).toBe(false);
        expect(readiness.blockers[0]?.code).toBe("main-worktree-missing");
      }
    }
  );

  it.prop(
    "evaluateMergeReadiness blocks with unclaimed-commits iff unclaimedCommits is non-empty, and parseUnclaimedCommitsOutput extracts commit hashes",
    {
      hashes: Arbitrary.schema(
        Schema.Array(
          Schema.Literals(["a1b2c3d", "98c5267", "f7a9847", "1234567"])
        )
      ),
    },
    ({ hashes }) => {
      const unique = [...new Set(hashes)];
      const output = [
        `Found ${unique.length} unclaimed feat/fix commit(s) in main..HEAD:`,
        "",
        ...unique.map(
          (h) => `${h} fix(metrics): sample commit\n{\n  "commits": ["${h}"]\n}`
        ),
      ].join("\n");
      expect(parseUnclaimedCommitsOutput(output)).toEqual(unique);

      const cleanState: WorktreeGitState = {
        branch: "feature-work",
        dirtyFiles: [],
        indexLocked: false,
        path: "/tmp/wt-feature",
      };
      const mainState: WorktreeGitState = {
        branch: "main",
        dirtyFiles: [],
        indexLocked: false,
        path: "/tmp/wt-main",
      };
      const res = evaluateMergeReadiness({
        current: cleanState,
        main: mainState,
        unclaimedCommits: unique,
      });
      expect(res.ready).toBe(unique.length === 0);
      if (unique.length > 0) {
        expect(res.blockers.some((b) => b.code === "unclaimed-commits")).toBe(
          true
        );
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "discoverBuiltPackagePrefixes derives build triggers dynamically from packages/*/package.json scripts.build plus specs/",
    {
      hasBuildA: bool,
      hasBuildB: bool,
      pkgA: branchName,
      pkgB: branchName,
    },
    ({ hasBuildA, hasBuildB, pkgA, pkgB }) => {
      const nameA = `a-${pkgA}`;
      const nameB = `b-${pkgB}`;
      const root = mkdtempSync(join(tmpdir(), "lion-built-prefixes-"));
      try {
        mkdirSync(join(root, "packages", nameA), { recursive: true });
        mkdirSync(join(root, "packages", nameB), { recursive: true });
        writeFileSync(
          join(root, "packages", nameA, "package.json"),
          JSON.stringify({
            name: `@test/${nameA}`,
            scripts: hasBuildA
              ? { build: "bun run build" }
              : { test: "vitest" },
          })
        );
        writeFileSync(
          join(root, "packages", nameB, "package.json"),
          JSON.stringify({
            name: `@test/${nameB}`,
            scripts: hasBuildB ? { build: "vite build" } : {},
          })
        );
        const prefixes = discoverBuiltPackagePrefixes(root);
        const expected = [
          ...(hasBuildA ? [`packages/${nameA}/`] : []),
          ...(hasBuildB ? [`packages/${nameB}/`] : []),
          "specs/",
        ].sort();
        expect(prefixes).toEqual(expected);

        const planA = planPreCommitMergeRegen({
          buildPrefixes: prefixes,
          changedFiles: [`packages/${nameA}/src/index.ts`],
          conflicted: [],
          generatedTargets: STATIC_GENERATED_FILES,
          sentinelPaths: [],
        });
        expect(planA.needsBuild).toBe(hasBuildA);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }

      const livePrefixes = discoverBuiltPackagePrefixes(REPOSITORY);
      expect(livePrefixes).toContain("packages/core/");
      expect(livePrefixes).toContain("packages/cli/");
      expect(livePrefixes).toContain("packages/site-runtime/");
      expect(livePrefixes).toContain("specs/");
      expect(
        planPreCommitMergeRegen({
          buildPrefixes: livePrefixes,
          changedFiles: ["packages/site-runtime/src/index.ts"],
          conflicted: [],
          generatedTargets: STATIC_GENERATED_FILES,
          sentinelPaths: [],
        }).needsBuild
      ).toBe(true);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "planPreCommitMergeRegen sets needsInstall iff bun.lock or any workspace package.json changed, and needsReanchor iff anchor-bearing sources changed",
    {
      manifestKind: Arbitrary.schema(
        Schema.Literals(["none", "bun.lock", "root-pkg", "workspace-pkg"])
      ),
      pkg: branchName,
      reanchorKind: Arbitrary.schema(
        Schema.Literals([
          "none",
          "spec",
          "core-src",
          "message-rules",
          "mutations",
        ])
      ),
    },
    ({ manifestKind, pkg, reanchorKind }) => {
      const manifestPaths: Record<typeof manifestKind, string> = {
        "bun.lock": "bun.lock",
        none: `packages/${pkg}/src/readme.md`,
        "root-pkg": "package.json",
        "workspace-pkg": `packages/${pkg}/package.json`,
      };
      const manifestFile = manifestPaths[manifestKind];
      expect(isDependencyManifestPath(manifestFile)).toBe(
        manifestKind !== "none"
      );

      const anchorPaths: Record<typeof reanchorKind, string> = {
        "core-src": `packages/core/src/logic/${pkg}.ts`,
        "message-rules": "packages/metrics/src/message-rules.json",
        mutations: "packages/metrics/src/mutations.ts",
        none: `docs-model/${pkg}.json`,
        spec: `specs/${pkg}.lion.json`,
      };
      const anchorFile = anchorPaths[reanchorKind];
      expect(isMutationAnchorSourcePath(anchorFile)).toBe(
        reanchorKind !== "none"
      );

      const plan = planPreCommitMergeRegen({
        changedFiles: [manifestFile, anchorFile],
        conflicted: [],
        generatedTargets: STATIC_GENERATED_FILES,
        sentinelPaths: [],
      });
      expect(plan.needsInstall).toBe(manifestKind !== "none");
      expect(plan.needsReanchor).toBe(reanchorKind !== "none");
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "formatConflictRecoveryChecklist emits ordered recovery prerequisites matching every plan flag when handwritten conflicts exist",
    {
      hasConflict: bool,
      needsBuild: bool,
      needsDocs: bool,
      needsHistory: bool,
      needsInstall: bool,
      needsReanchor: bool,
    },
    ({
      hasConflict,
      needsBuild,
      needsDocs,
      needsHistory,
      needsInstall,
      needsReanchor,
    }) => {
      const steps = formatConflictRecoveryChecklist({
        generatedPathsToStage: [],
        handwrittenConflicts: hasConflict ? ["packages/metrics/src/x.ts"] : [],
        needsBuild,
        needsDocs,
        needsHistory,
        needsInstall,
        needsReanchor,
      });
      if (!hasConflict) {
        expect(steps).toEqual([]);
        return;
      }
      const joined = steps.join("\n");
      const has = (needle: string) => joined.includes(needle);
      expect(steps[0]).toContain("packages/metrics/src/x.ts");
      expect(has("bun install --frozen-lockfile")).toBe(needsInstall);
      expect(has("bun run build")).toBe(needsBuild);
      expect(has("bun run mutate --reanchor --write")).toBe(needsReanchor);
      expect(has("bun run docs")).toBe(needsDocs);
      expect(has("bun run history write")).toBe(needsHistory);
      expect(steps.at(-1)).toContain("git commit --no-edit");
      if (needsInstall && needsBuild) {
        expect(joined.indexOf("bun install --frozen-lockfile")).toBeLessThan(
          joined.indexOf("bun run build")
        );
      }
      if (needsBuild && needsHistory) {
        expect(joined.indexOf("bun run build")).toBeLessThan(
          joined.indexOf("bun run history write")
        );
      }
    },
    { arbitrary: { runs: 64 } }
  );
});
