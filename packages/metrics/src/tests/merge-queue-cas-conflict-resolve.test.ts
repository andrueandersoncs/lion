import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { parseMergeQueueArgs } from "../../merge-queue.ts";
import { cleanGitEnv } from "../git-env.ts";
import { runGitSpeculativeMergeCycle } from "../merge-queue-cli.ts";
import {
  pruneSupersededWorkerBranches,
  recoverStaleMergeQueueItems,
} from "../merge-queue-recovery.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { REPOSITORY } from "../sources.ts";
import { completeMergedWorkTask, enqueueWorkTask } from "../work-queue.ts";
import {
  shouldPruneOrphanWorkerBranch,
  shouldRunCasConflictResolve,
} from "../worker-procedure-kernel.ts";

const git = (cwd: string, args: readonly string[]): string =>
  execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
  }).trim();

const initConflictRepo = (dir: string): void => {
  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.email", "qa@lionlang.dev"]);
  git(dir, ["config", "user.name", "Lion QA"]);
  writeFileSync(
    join(dir, "src-app.ts"),
    "export const base = 1;\nexport const value = 'main-v0';\n",
    "utf8"
  );
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", "chore: init"]);
};

const advanceMainConcurrently = (repoDir: string, tag: string): void => {
  const raceWt = mkdtempSync(join(tmpdir(), "lion-mq-race-"));
  try {
    git(repoDir, ["worktree", "add", "--detach", raceWt, "main"]);
    writeFileSync(
      join(raceWt, "src-app.ts"),
      `export const base = 1;\nexport const value = '${tag}';\n`,
      "utf8"
    );
    git(raceWt, ["add", "-A"]);
    git(raceWt, ["commit", "-m", `feat: concurrent ${tag}`]);
    const raceSha = git(raceWt, ["rev-parse", "HEAD"]);
    git(repoDir, ["update-ref", "refs/heads/main", raceSha]);
    git(repoDir, ["reset", "--hard", "main"]);
  } finally {
    execFileSync("git", ["worktree", "remove", "--force", raceWt], {
      cwd: repoDir,
      env: cleanGitEnv(),
      stdio: "ignore",
    });
    rmSync(raceWt, { force: true, recursive: true });
  }
};

const slugArb = Schema.String.check(Schema.isPattern(/^[a-z]{3,8}$/));

describe("CAS-race bounded conflict resolution and safe orphan worker-branch pruning", () => {
  it.prop(
    "shouldRunCasConflictResolve, shouldPruneOrphanWorkerBranch, and default parseMergeQueueArgs enforce exact shared <= 2 conflict and worktree safety bounds",
    {
      attempt: Schema.Int.check(Schema.isBetween({ maximum: 5, minimum: -1 })),
      casTry: Schema.Int.check(Schema.isBetween({ maximum: 5, minimum: 0 })),
      hasConflict: Schema.Boolean,
      hasWorktree: Schema.Boolean,
      isDone: Schema.Boolean,
      isMerged: Schema.Boolean,
      isSingle: Schema.Boolean,
      isSuperseded: Schema.Boolean,
      isWorker: Schema.Boolean,
      maxCas: Schema.Int.check(Schema.isBetween({ maximum: 5, minimum: 0 })),
      maxRes: Schema.Int.check(Schema.isBetween({ maximum: 5, minimum: 0 })),
    },
    ({
      attempt,
      casTry,
      hasConflict,
      hasWorktree,
      isDone,
      isMerged,
      isSingle,
      isSuperseded,
      isWorker,
      maxCas,
      maxRes,
    }) => {
      const casAllowed = shouldRunCasConflictResolve(
        hasConflict,
        isSingle,
        attempt,
        maxRes,
        casTry,
        maxCas
      );
      expect(casAllowed).toBe(
        isSingle &&
          hasConflict &&
          attempt >= 0 &&
          maxRes > 0 &&
          maxRes <= 2 &&
          attempt < maxRes &&
          casTry >= 1 &&
          maxCas >= 1 &&
          maxCas <= 3 &&
          casTry <= maxCas
      );

      const pruneAllowed = shouldPruneOrphanWorkerBranch(
        isWorker,
        hasWorktree,
        isMerged,
        isDone,
        isSuperseded
      );
      expect(pruneAllowed).toBe(
        isWorker && !hasWorktree && (isMerged || isDone || isSuperseded)
      );
      if (!isWorker || hasWorktree) {
        expect(pruneAllowed).toBe(false);
      }

      const defaultParsed = parseMergeQueueArgs([]);
      expect(defaultParsed.maxConflictResolves).toBe(2);
    },
    { arbitrary: { runs: 60 } }
  );

  it.effect.prop(
    "CAS-race re-validation resolves handwritten conflicts within shared <= 2 budget, fails closed when budget is exhausted, and prunes safe orphan worker branches while closing done-task reconciles",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-mq-cas-res-"));
        const activeWtDir = mkdtempSync(join(tmpdir(), "lion-mq-active-wt-"));
        try {
          initConflictRepo(tmpDir);
          // 1. Live CAS-race conflict auto-resolution (attempt 1 on initial merge, attempt 2 after main advances mid-validation)
          const casBranch = `worker/cas-race-${slug}-e1`;
          git(tmpDir, ["checkout", "-b", casBranch, "main"]);
          writeFileSync(
            join(tmpDir, "src-app.ts"),
            "export const base = 1;\nexport const value = 'worker-v1';\n",
            "utf8"
          );
          git(tmpDir, ["add", "-A"]);
          git(tmpDir, ["commit", "-m", "feat: worker v1"]);

          git(tmpDir, ["checkout", "main"]);
          writeFileSync(
            join(tmpDir, "src-app.ts"),
            "export const base = 1;\nexport const value = 'main-v1';\n",
            "utf8"
          );
          git(tmpDir, ["add", "-A"]);
          git(tmpDir, ["commit", "-m", "feat: main v1"]);

          let resolveCalls = 0;
          let injectedCasAdvance = false;
          const casReport = await runGitSpeculativeMergeCycle({
            autoResolveConflicts: true,
            branches: [casBranch],
            refreshProbes: false,
            regenCmd: "true",
            repoRoot: tmpDir,
            resolveConflictBranch: (ctx) => {
              resolveCalls += 1;
              const tag = resolveCalls === 1 ? "merged-v1" : "merged-cas-v2";
              writeFileSync(
                join(ctx.worktreeDir, "src-app.ts"),
                `export const base = 1;\nexport const value = '${tag}';\n`,
                "utf8"
              );
              return Promise.resolve({ ok: true });
            },
            useDb: false,
            validateWorktree: () => {
              if (!injectedCasAdvance) {
                injectedCasAdvance = true;
                advanceMainConcurrently(tmpDir, "main-v2-race");
              }
              return Promise.resolve({ ok: true });
            },
          });

          expect(resolveCalls).toBe(2);
          expect(casReport.conflictResolutions).toBe(2);
          expect(casReport.cycle.merged.map((m) => m.branch)).toEqual([
            casBranch,
          ]);
          expect(git(tmpDir, ["show", "main:src-app.ts"])).toContain(
            "merged-cas-v2"
          );

          // 2. Fail-closed when maxConflictResolves=1 is already exhausted before CAS race
          const exhaustedBranch = `worker/cas-exhaust-${slug}-e1`;
          git(tmpDir, ["checkout", "-b", exhaustedBranch, "main"]);
          writeFileSync(
            join(tmpDir, "src-app.ts"),
            "export const base = 1;\nexport const value = 'exhaust-worker';\n",
            "utf8"
          );
          git(tmpDir, ["add", "-A"]);
          git(tmpDir, ["commit", "-m", "feat: exhaust worker"]);
          git(tmpDir, ["checkout", "main"]);
          writeFileSync(
            join(tmpDir, "src-app.ts"),
            "export const base = 1;\nexport const value = 'exhaust-main-1';\n",
            "utf8"
          );
          git(tmpDir, ["add", "-A"]);
          git(tmpDir, ["commit", "-m", "feat: exhaust main 1"]);

          let exhaustCalls = 0;
          let exhaustAdvanced = false;
          const exhaustReport = await runGitSpeculativeMergeCycle({
            autoResolveConflicts: true,
            branches: [exhaustedBranch],
            maxConflictResolves: 1,
            refreshProbes: false,
            regenCmd: "true",
            repoRoot: tmpDir,
            resolveConflictBranch: (ctx) => {
              exhaustCalls += 1;
              writeFileSync(
                join(ctx.worktreeDir, "src-app.ts"),
                "export const base = 1;\nexport const value = 'exhaust-resolved-1';\n",
                "utf8"
              );
              return Promise.resolve({ ok: true });
            },
            useDb: false,
            validateWorktree: () => {
              if (!exhaustAdvanced) {
                exhaustAdvanced = true;
                advanceMainConcurrently(tmpDir, "exhaust-main-2");
              }
              return Promise.resolve({ ok: true });
            },
          });
          expect(exhaustCalls).toBe(1);
          expect(exhaustReport.cycle.merged).toEqual([]);
          expect(exhaustReport.cycle.rejected.length).toBe(1);

          // 3. Safe orphan worker-branch pruning & done-task reconcile closure
          const doneTaskId = `done-task-${slug}`;
          const supSlug = `sup-task-${slug}`;
          const activeWtBranch = `worker/active-wt-${slug}-e1`;
          const doneBranch = `worker/${doneTaskId}-e1`;
          const supOldBranch = `worker/${supSlug}-e1`;
          const supNewBranch = `worker/${supSlug}-e2`;
          const nonWorkerBranch = `feat/keep-${slug}`;

          git(tmpDir, ["branch", nonWorkerBranch, "main"]);
          git(tmpDir, ["checkout", "-b", doneBranch, "main"]);
          writeFileSync(join(tmpDir, "done-only.txt"), "done\n", "utf8");
          git(tmpDir, ["add", "-A"]);
          git(tmpDir, ["commit", "-m", "wip: done task old branch"]);

          git(tmpDir, ["checkout", "-b", supOldBranch, "main"]);
          writeFileSync(join(tmpDir, "sup1.txt"), "e1\n", "utf8");
          git(tmpDir, ["add", "-A"]);
          git(tmpDir, ["commit", "-m", "wip: epoch 1"]);

          git(tmpDir, ["checkout", "-b", supNewBranch, "main"]);
          writeFileSync(join(tmpDir, "sup2.txt"), "e2\n", "utf8");
          git(tmpDir, ["add", "-A"]);
          git(tmpDir, ["commit", "-m", "wip: epoch 2"]);

          git(tmpDir, ["checkout", "main"]);
          rmSync(activeWtDir, { force: true, recursive: true });
          git(tmpDir, [
            "worktree",
            "add",
            "-b",
            activeWtBranch,
            activeWtDir,
            "main",
          ]);

          const dbPath = join(tmpDir, "queue.sqlite");
          const h = await openSharedQueueSession(REPOSITORY, dbPath);
          const recTaskId = `reconcile-${doneTaskId}-r1`;
          try {
            await enqueueWorkTask(h.session, {
              blockedBy: [],
              createdAtMs: 1_700_000_000_000,
              id: doneTaskId,
              magnitude: "M",
              title: "Already landed task",
            });
            await completeMergedWorkTask(h.session, doneTaskId);
            await enqueueWorkTask(h.session, {
              blockedBy: [],
              createdAtMs: 1_700_000_000_001,
              id: recTaskId,
              magnitude: "M",
              title: `Reconcile ${doneBranch}`,
            });
          } finally {
            h.close();
          }

          const recRep = await recoverStaleMergeQueueItems(
            tmpDir,
            "main",
            dbPath,
            true
          );
          expect(recRep.closedReconciles).toContain(recTaskId);
          expect(recRep.prunedBranches).toContain(casBranch);
          expect(recRep.prunedBranches).toContain(doneBranch);
          expect(recRep.prunedBranches).toContain(supOldBranch);
          expect(recRep.prunedBranches).not.toContain(supNewBranch);
          expect(recRep.prunedBranches).not.toContain(activeWtBranch);
          expect(recRep.prunedBranches).not.toContain(nonWorkerBranch);

          const remainingPruned = pruneSupersededWorkerBranches(
            tmpDir,
            "main",
            new Map([[doneTaskId, "done"]])
          );
          expect(remainingPruned).toEqual([]);
        } finally {
          execFileSync("git", ["worktree", "remove", "--force", activeWtDir], {
            cwd: tmpDir,
            env: cleanGitEnv(),
            stdio: "ignore",
          });
          rmSync(activeWtDir, { force: true, recursive: true });
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 1 } }
  );
});
