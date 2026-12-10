import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  computeSharedVitestConfig,
  scaledVitestTimeout,
} from "../../../../vitest.shared.ts";
import { runMergeMain } from "../../merge-main.ts";
import { cleanGitEnv } from "../git-env.ts";
import {
  CAPABILITY_ATLAS_PATH,
  detectInProgressOp,
  detectLiftedMergeClobbers,
  evaluateMergeReadiness,
  findAccidentalBareMainWorktree,
  findMainWorktree,
  formatConflictRecoveryChecklist,
  formatLiftedMergeClobberError,
  formatUnmappedTestsAdvisory,
  type InProgressGitOp,
  inspectWorktreeGitState,
  isTransientMainBlocker,
  type MergeBlockerCode,
  parseMergeMainArgs,
  parseUnclaimedCommitsOutput,
  parseWorktreeList,
  planPreCommitMergeRegen,
  type WorktreeGitState,
} from "../merge-main.ts";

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
    "parseMergeMainArgs parses --trace-unmapped and formatUnmappedTestsAdvisory emits an actionable hint iff unmapped tests exist",
    {
      names: Arbitrary.array(branchName, { maxLength: 6 }),
      traceUnmapped: bool,
    },
    ({ names, traceUnmapped }) => {
      const parsed = parseMergeMainArgs(
        traceUnmapped ? ["--check", "--trace-unmapped"] : ["--check"]
      );
      expect(parsed.traceUnmapped).toBe(traceUnmapped);

      const tests = [...new Set(names)].map(
        (n) => `packages/core/src/tests/${n}.test.ts`
      );
      const advisory = formatUnmappedTestsAdvisory(tests);
      if (tests.length === 0) {
        expect(advisory).toBeUndefined();
      } else {
        expect(advisory).toContain(`${tests.length} unmapped disk test(s)`);
        expect(advisory).toContain("bun run affected --map --unmapped");
        expect(advisory).toContain("--trace-unmapped");
        if (tests.length > 3) {
          expect(advisory).toContain(`+${tests.length - 3} more`);
        }
      }
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "formatConflictRecoveryChecklist emits ordered recovery prerequisites matching every plan flag when handwritten conflicts exist",
    {
      hasConflict: bool,
      needsArtifacts: bool,
      needsBuild: bool,
      needsDocs: bool,
      needsExtract: bool,
      needsHistory: bool,
      needsInstall: bool,
      needsReanchor: bool,
    },
    ({
      hasConflict,
      needsArtifacts,
      needsBuild,
      needsDocs,
      needsExtract,
      needsHistory,
      needsInstall,
      needsReanchor,
    }) => {
      const steps = formatConflictRecoveryChecklist({
        generatedPathsToStage: [],
        handwrittenConflicts: hasConflict ? ["packages/metrics/src/x.ts"] : [],
        needsArtifacts,
        needsBuild,
        needsDocs,
        needsExtract,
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
      expect(has("bun run extract --changed")).toBe(needsExtract);
      expect(has("bun run build")).toBe(needsBuild);
      expect(has("bun run mutate --reanchor --write")).toBe(needsReanchor);
      expect(has("bun run docs")).toBe(needsDocs);
      expect(has("bun run --cwd packages/site-runtime artifacts")).toBe(
        needsArtifacts
      );
      expect(has("bun run history write")).toBe(needsHistory);
      expect(steps.at(-1)).toContain("git commit --no-edit");
      expect(steps.at(-1)).toContain("bun run merge-main --continue");
      if (needsInstall && needsExtract) {
        expect(joined.indexOf("bun install --frozen-lockfile")).toBeLessThan(
          joined.indexOf("bun run extract --changed")
        );
      }
      if (needsExtract && needsBuild) {
        expect(joined.indexOf("bun run extract --changed")).toBeLessThan(
          joined.indexOf("bun run build")
        );
      }
      if (needsInstall && needsBuild) {
        expect(joined.indexOf("bun install --frozen-lockfile")).toBeLessThan(
          joined.indexOf("bun run build")
        );
      }
      if (needsBuild && needsArtifacts) {
        expect(joined.indexOf("bun run build")).toBeLessThan(
          joined.indexOf("bun run --cwd packages/site-runtime artifacts")
        );
      }
      if (needsDocs && needsArtifacts) {
        expect(joined.indexOf("bun run docs")).toBeLessThan(
          joined.indexOf("bun run --cwd packages/site-runtime artifacts")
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

  it.prop(
    "merge-main --continue parses cleanly and permits dirty resolved files iff a merge is in progress with clean main",
    {
      currentDirty: bool,
      currentOp: int(0, 3),
      mainDirty: bool,
      passContinue: bool,
    },
    ({ currentDirty, currentOp, mainDirty, passContinue }) => {
      const parsed = parseMergeMainArgs(
        passContinue ? ["--continue", "--check"] : ["--check"]
      );
      expect(parsed.continueMerge).toBe(passContinue);
      expect(parsed.checkOnly).toBe(true);

      const ops: readonly (InProgressGitOp | undefined)[] = [
        undefined,
        "merge",
        "rebase",
        "cherry-pick",
      ];
      const op = ops[currentOp];
      const current: WorktreeGitState = {
        branch: "feature-branch",
        dirtyFiles: currentDirty ? ["M  packages/metrics/src/x.ts"] : [],
        indexLocked: false,
        inProgressOp: op,
        path: "/tmp/wt-feature",
      };
      const main: WorktreeGitState = {
        branch: "main",
        dirtyFiles: mainDirty ? ["M  README.md"] : [],
        indexLocked: false,
        path: "/tmp/wt-main",
      };

      const res = evaluateMergeReadiness({
        continueMerge: true,
        current,
        main,
      });
      const expectedReady = op === "merge" && !mainDirty;
      expect(res.ready).toBe(expectedReady);
      expect(
        res.blockers.some((b) => b.code === "current-in-progress-op")
      ).toBe(op !== "merge");
      expect(res.blockers.some((b) => b.code === "current-dirty")).toBe(false);
    },
    { arbitrary: { runs: 48 } }
  );

  it.prop(
    "detectLiftedMergeClobbers flags a branch-lifted spec iff main modified its target TS without updating the same spec, and formatLiftedMergeClobberError prints recovery steps",
    {
      duplicateInput: bool,
      mainModifiedSpecA: bool,
      mainModifiedTargetA: bool,
      mainModifiedTargetB: bool,
      targetA: branchName,
      targetB: branchName,
    },
    ({
      duplicateInput,
      mainModifiedSpecA,
      mainModifiedTargetA,
      mainModifiedTargetB,
      targetA,
      targetB,
    }) => {
      const safeA = `packages/metrics/src/${targetA}.ts`;
      const safeB =
        targetB === targetA
          ? `packages/metrics/src/${targetB}-alt.ts`
          : `packages/metrics/src/${targetB}.ts`;
      const specA = `specs/metrics/${targetA}.lion.json`;
      const specB =
        targetB === targetA
          ? `specs/metrics/${targetB}-alt.lion.json`
          : `specs/metrics/${targetB}.lion.json`;

      const branchAddedSpecs = [
        { specPath: specB, targetPath: safeB },
        { specPath: specA, targetPath: safeA },
        ...(duplicateInput ? [{ specPath: specA, targetPath: safeA }] : []),
      ];
      const mergeHeadModifiedFiles = [
        ...(mainModifiedTargetA ? [safeA] : []),
        ...(mainModifiedTargetB ? [safeB] : []),
        ...(mainModifiedSpecA ? [specA] : []),
      ];
      const mergeHeadModifiedSpecs = mainModifiedSpecA ? [specA] : [];

      const clobbers = detectLiftedMergeClobbers({
        branchAddedSpecs,
        mergeHeadModifiedFiles,
        mergeHeadModifiedSpecs,
      });

      const expected = [
        ...(mainModifiedTargetA && !mainModifiedSpecA
          ? [{ specPath: specA, targetPath: safeA }]
          : []),
        ...(mainModifiedTargetB
          ? [{ specPath: specB, targetPath: safeB }]
          : []),
      ].sort((a, b) => a.targetPath.localeCompare(b.targetPath));

      expect(clobbers).toEqual(expected);

      const errMsg = formatLiftedMergeClobberError(clobbers);
      if (expected.length === 0) {
        expect(errMsg).toBeUndefined();
      } else {
        expect(errMsg).toContain("merge-main stopped:");
        expect(errMsg).toContain("port any needed pure logic into");
        expect(errMsg).toContain("bun run merge-main --continue");
        for (const item of expected) {
          expect(errMsg).toContain(item.targetPath);
          expect(errMsg).toContain(item.specPath);
        }
      }
    },
    { arbitrary: { runs: 64 } }
  );

  it.prop(
    "planPreCommitMergeRegen classifies capability-atlas.json as auto-regenerated and triggers needsArtifacts without spurious needsDocs",
    {
      atlasConflicted: bool,
      exampleChanged: bool,
      exampleName: branchName,
    },
    ({ atlasConflicted, exampleChanged, exampleName }) => {
      const examplePath = `packages/examples/src/${exampleName}.ts`;
      const plan = planPreCommitMergeRegen({
        changedFiles: exampleChanged ? [examplePath] : [],
        conflicted: atlasConflicted ? [CAPABILITY_ATLAS_PATH] : [],
        generatedTargets: new Set([CAPABILITY_ATLAS_PATH]),
        sentinelPaths: [],
      });
      expect(plan.handwrittenConflicts).toEqual([]);
      expect(plan.needsArtifacts).toBe(atlasConflicted || exampleChanged);
      expect(plan.needsDocs).toBe(exampleChanged);
      expect(plan.generatedPathsToStage.includes(CAPABILITY_ATLAS_PATH)).toBe(
        atlasConflicted
      );
      if (exampleChanged) {
        expect(plan.needsBuild).toBe(true);
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "vitest.shared.ts isolates fsModuleCachePath per package and scaledVitestTimeout scales monotonically above base",
    {
      baseMs: int(15_000, 300_000),
      cpuCount: int(1, 32),
      load1m: int(0, 64),
    },
    ({ baseMs, cpuCount, load1m }) => {
      const cfg = computeSharedVitestConfig(load1m, cpuCount);
      expect(cfg.fsModuleCachePath).toBe("node_modules/.vitest-cache");
      expect(cfg.testTimeout).toBeGreaterThanOrEqual(120_000);
      expect(
        computeSharedVitestConfig(load1m, cpuCount, baseMs).testTimeout
      ).toBeGreaterThanOrEqual(baseMs);
      expect(scaledVitestTimeout(baseMs)).toBeGreaterThanOrEqual(baseMs);
    },
    { arbitrary: { runs: 40 } }
  );
});
