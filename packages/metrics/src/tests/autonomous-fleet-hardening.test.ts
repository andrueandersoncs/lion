import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
import {
  DEFAULT_MERGE_VALIDATE_CMD,
  runGitSpeculativeMergeCycle,
} from "../merge-queue-cli.ts";
import { isAllowedOpsAction } from "../ops-kernel.ts";
import { startOpsServer } from "../ops-server.ts";
import {
  collectOpsSnapshot,
  type OpsSnapshot,
  readWorkerLogTail,
} from "../ops-snapshot.ts";
import {
  archiveWorkerRunReportFiles,
  buildOpsDashboardUi,
  createDefaultOpsUiState,
} from "../ops-ui.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import {
  dedupeMergeItemsByBranch,
  dismissMergeItem,
  enqueueMergeItem,
  recordMergeRejection,
  requeueMergeItem,
  type WorkMergeItemRow,
} from "../work-queue.ts";
import {
  appendWorkerLogLine,
  DEFAULT_WORKER_VALIDATE_CMD,
  resolveSharedWorkerRunsDir,
} from "../worker-cli.ts";
import {
  loadLiveFleetBriefingSection,
  readLiveFleetSnapshot,
  recordLiveFleetWaveSnapshot,
  resolveLiveFleetStatePath,
} from "../worker-fleet-live.ts";

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,8}$/))
);

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const runGit = (cwd: string, args: readonly string[]): string => {
  const res = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
  });
  if (res.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
  }
  return (res.stdout ?? "").trim();
};

const initTempGitRepo = (dir: string): string => {
  runGit(dir, ["init", "-b", "main"]);
  runGit(dir, ["config", "user.email", "test@lionlang.dev"]);
  runGit(dir, ["config", "user.name", "Lion Test"]);
  writeFileSync(join(dir, "shared.txt"), "base line\n", "utf8");
  runGit(dir, ["add", "."]);
  runGit(dir, ["commit", "-m", "init"]);
  return runGit(dir, ["rev-parse", "HEAD"]);
};

describe("Autonomous fleet hardening (typecheck gate, shared worktree runs dir, merge-queue dedup + diagnostics)", () => {
  it.prop(
    "DEFAULT_WORKER_VALIDATE_CMD and DEFAULT_MERGE_VALIDATE_CMD enforce bun run typecheck and dedupeMergeItemsByBranch keeps one canonical row per branch",
    {
      epA: intBetween(1, 5),
      epB: intBetween(1, 5),
      slug: slugArb,
    },
    ({ epA, epB, slug }) => {
      // Worker slots run the fast code-and-tests gate; the merge train adds lint + repo policy before landing.
      expect(DEFAULT_WORKER_VALIDATE_CMD).toContain("bun run extract --check");
      expect(DEFAULT_WORKER_VALIDATE_CMD).toContain("bun run typecheck");
      for (const stage of [
        "bun run extract --changed --check",
        "bun run typecheck",
        "bun run check",
        "bun run policy --new-only",
      ]) {
        expect(DEFAULT_MERGE_VALIDATE_CMD).toContain(stage);
      }

      expect(isAllowedOpsAction("requeue-merge-item")).toBe(true);
      expect(isAllowedOpsAction("dismiss-merge-item")).toBe(true);

      const branchA = `worker/${slug}-a`;
      const branchB = `worker/${slug}-b`;
      const rows: WorkMergeItemRow[] = [
        {
          baseSha: "aaa",
          branch: branchA,
          epoch: epA,
          headSha: "bbb",
          id: `mq-${slug}-old`,
          status: "rejected",
        },
        {
          baseSha: "aaa",
          branch: branchA,
          epoch: epB,
          headSha: "ccc",
          id: `mq-${slug}-new`,
          status: "queued",
        },
        {
          baseSha: "aaa",
          branch: branchB,
          epoch: 1,
          headSha: "ddd",
          id: `mq-${slug}-b`,
          status: "merged",
        },
      ];
      const deduped = dedupeMergeItemsByBranch(rows);
      expect(deduped).toHaveLength(2);
      const rowA = deduped.find((r) => r.branch === branchA);
      expect(rowA).toBeDefined();
      const maxEp = Math.max(epA, epB);
      expect(rowA?.epoch).toBe(maxEp);
      if (epA === epB) {
        expect(rowA?.status).toBe("queued");
      }
    },
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "shared <git-common-dir>/lion-worker-runs shares live logs, run reports, archiving, and DuoDiscover fleet-state.json across linked git worktrees with legacy fallback",
    {
      epoch: intBetween(1, 4),
      slug: slugArb,
    },
    ({ epoch, slug }) =>
      Effect.promise(async () => {
        const root = realpathSync(
          mkdtempSync(join(tmpdir(), "lion-shared-runs-"))
        );
        const repoA = join(root, "repo-main");
        const repoB = join(root, "wt-sibling");
        mkdirSync(repoA, { recursive: true });
        try {
          initTempGitRepo(repoA);
          runGit(repoA, ["worktree", "add", "-b", `wt-${slug}`, repoB, "main"]);

          const dirA = resolveSharedWorkerRunsDir(repoA);
          const dirB = resolveSharedWorkerRunsDir(repoB);
          expect(dirA).toBe(dirB);
          expect(dirA).toContain("lion-worker-runs");
          expect(resolveLiveFleetStatePath(repoA)).toBe(
            resolveLiveFleetStatePath(repoB)
          );

          const taskId = `task-${slug}`;
          const logPathA = join(dirA, `${taskId}-e${epoch}.log`);
          appendWorkerLogLine(logPathA, `live-from-A-${slug}`);
          writeFileSync(
            join(dirA, `${taskId}-e${epoch}.json`),
            JSON.stringify({
              agentId: "worker-a",
              branch: `worker/${taskId}-e${epoch}`,
              epoch,
              finalText: "ok",
              ok: true,
              taskId,
              turns: 2,
            }),
            "utf8"
          );

          recordLiveFleetWaveSnapshot(repoA, 2, 4, [
            {
              agentId: "worker-a",
              branch: `worker/${taskId}-e${epoch}`,
              costUsd: 0.4,
              ok: true,
              taskId,
              turns: 2,
            },
          ]);

          // Visible immediately from sibling worktree B!
          const tailFromB = readWorkerLogTail(repoB, taskId, epoch, 20);
          expect(tailFromB.some((l) => l.includes(`live-from-A-${slug}`))).toBe(
            true
          );
          const fleetFromB = readLiveFleetSnapshot(repoB);
          expect(fleetFromB?.wave).toBe(2);
          expect(fleetFromB?.activeCount).toBe(1);
          expect(loadLiveFleetBriefingSection(repoB, "worker-b")).toContain(
            "Live DuoDiscover Fleet Briefing (wave 2)"
          );

          // collectOpsSnapshot from worktree B excludes fleet-state.json from workerRuns and surfaces fleetState
          const snapB = await collectOpsSnapshot({ repoRoot: repoB });
          expect(snapB.fleetState?.wave).toBe(2);
          expect(snapB.workerRuns.some((r) => r.taskId === taskId)).toBe(true);
          expect(
            snapB.workerRuns.some((r) => r.id.includes("fleet-state"))
          ).toBe(false);

          // Archiving from worktree B moves both .json and .log out of shared dir
          expect(archiveWorkerRunReportFiles(repoB, taskId, epoch)).toBe(true);
          expect(existsSync(join(dirA, `${taskId}-e${epoch}.json`))).toBe(
            false
          );
          expect(
            existsSync(join(dirA, "archived", `${taskId}-e${epoch}.json`))
          ).toBe(true);
          expect(
            existsSync(join(dirA, "archived", `${taskId}-e${epoch}.log`))
          ).toBe(true);

          // Legacy .cache/worker-runs fallback still works when shared dir has no file
          const legacyDir = join(repoB, ".cache/worker-runs");
          mkdirSync(legacyDir, { recursive: true });
          const legacyTask = `legacy-${slug}`;
          appendWorkerLogLine(
            join(legacyDir, `${legacyTask}-e1.log`),
            "legacy-line-ok"
          );
          expect(
            readWorkerLogTail(repoB, legacyTask, 1, 10).some((l) =>
              l.includes("legacy-line-ok")
            )
          ).toBe(true);
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "merge-queue persists structured rejection diagnostics, deduplicates work/merge_item by branch, renders verified Merge UI, and supports Requeue + Dismiss actions",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.gen(function* () {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-mq-diag-"));
        const storePath = join(tmpDir, "lion-project.sqlite");
        let srv: Awaited<ReturnType<typeof startOpsServer>> | undefined;
        try {
          const baseSha = initTempGitRepo(tmpDir);
          const branch = `worker/${slug}-e1`;

          // Create conflicting branch vs main on shared.txt
          runGit(tmpDir, ["checkout", "-b", branch]);
          writeFileSync(join(tmpDir, "shared.txt"), `branch ${slug}\n`, "utf8");
          runGit(tmpDir, ["add", "."]);
          runGit(tmpDir, ["commit", "-m", "branch edit"]);
          const branchSha = runGit(tmpDir, ["rev-parse", "HEAD"]);

          runGit(tmpDir, ["checkout", "main"]);
          writeFileSync(join(tmpDir, "shared.txt"), `main ${slug}\n`, "utf8");
          runGit(tmpDir, ["add", "."]);
          runGit(tmpDir, ["commit", "-m", "main edit"]);

          // Enqueue the same branch twice under two different IDs -> must deduplicate to 1 row
          const h = yield* Effect.promise(() =>
            openSharedQueueSession(tmpDir, storePath)
          );
          try {
            yield* Effect.promise(() =>
              enqueueMergeItem(h.session, {
                baseSha,
                branch,
                epoch: 1,
                headSha: branchSha,
                id: `mq-${slug}-dup1`,
                status: "queued",
              })
            );
            yield* Effect.promise(() =>
              enqueueMergeItem(h.session, {
                baseSha,
                branch,
                epoch: 2,
                headSha: branchSha,
                id: `mq-${slug}-dup2`,
                status: "queued",
              })
            );
          } finally {
            h.close();
          }

          // Run speculative merge cycle -> conflict rejects & persists work/merge_rejection with shared.txt
          const cycleRes = yield* Effect.promise(() =>
            runGitSpeculativeMergeCycle({
              autoEnqueueReconcile: false,
              autoResolveConflicts: false,
              noDefaultValidate: true,
              refreshProbes: false,
              repoRoot: tmpDir,
              storePath,
              targetBranch: "main",
            })
          );
          expect(cycleRes.cycle.rejected).toHaveLength(1);

          // Collect snapshot -> single deduped row with structured rejectionReason & conflictedFiles
          const snap = yield* Effect.promise(() =>
            collectOpsSnapshot({ repoRoot: tmpDir, storePath })
          );
          const branchRows = snap.mergeItems.filter((m) => m.branch === branch);
          expect(branchRows).toHaveLength(1);
          expect(branchRows[0]?.status).toBe("rejected");
          expect(branchRows[0]?.rejectionReason).toBeTruthy();
          expect(branchRows[0]?.conflictedFiles).toContain("shared.txt");

          // Verify pure-Lion Merge tab renders diagnostics + Requeue/Auto-Resolve/Dismiss & passes verifyUiTree
          const uiTree = buildOpsDashboardUi(
            snap,
            { ...createDefaultOpsUiState(), activeTab: "merge" },
            []
          );
          const jsonTree = JSON.stringify(uiTree);
          expect(jsonTree).toContain("shared.txt");
          expect(jsonTree).toContain("Auto-reconciling");
          expect(jsonTree).not.toContain('"type":"requeue-merge-item"');
          expect(jsonTree).not.toContain('"type":"dismiss-merge-item"');
          const verified = yield* verifyUiTree(uiTree);
          expect(verified.violations).toEqual([]);
          expect(verified.hardPassed).toBe(true);

          // Exercise direct session helpers before booting HTTP server so server stays open briefly
          const h2 = yield* Effect.promise(() =>
            openSharedQueueSession(tmpDir, storePath)
          );
          try {
            yield* Effect.promise(() =>
              recordMergeRejection(h2.session, {
                branch,
                conflictedFiles: ["shared.txt"],
                epoch: 2,
                itemId: `mq-${slug}-dup2`,
                reason: "manual-check",
              })
            );
            const rqDirect = yield* Effect.promise(() =>
              requeueMergeItem(h2.session, {
                baseSha,
                branch,
                headSha: branchSha,
              })
            );
            expect(rqDirect.epoch).toBe(3);
            const dmDirect = yield* Effect.promise(() =>
              dismissMergeItem(h2.session, branch)
            );
            expect(dmDirect.dismissed).toBeGreaterThanOrEqual(1);
            yield* Effect.promise(() =>
              enqueueMergeItem(h2.session, {
                baseSha,
                branch,
                epoch: 3,
                headSha: branchSha,
                id: `mq-${slug}-dup2`,
                status: "rejected",
              })
            );
            yield* Effect.promise(() =>
              recordMergeRejection(h2.session, {
                branch,
                conflictedFiles: ["shared.txt"],
                epoch: 3,
                itemId: `mq-${slug}-dup2`,
                reason: "conflict-on-shared",
              })
            );
          } finally {
            h2.close();
          }

          // Exercise live Mission Control Requeue & Dismiss endpoints over HTTP
          const opsToken = `tok-${slug}`;
          const activeSrv = yield* Effect.promise(() =>
            startOpsServer({
              authToken: opsToken,
              autoLandBranches: false,
              host: "127.0.0.1",
              pollIntervalMs: 0,
              port: 0,
              repoRoot: tmpDir,
              storePath,
            })
          );
          srv = activeSrv;

          const authHeaders = {
            Authorization: `Bearer ${opsToken}`,
          };

          const postAction = (action: Record<string, unknown>) =>
            fetch(`${activeSrv.url}/api/ops/action`, {
              body: JSON.stringify({ action }),
              headers: {
                ...authHeaders,
                "Content-Type": "application/json",
                "X-Lion-Ops": "1",
              },
              method: "POST",
            });

          const rqRes = yield* Effect.promise(() =>
            postAction({
              branch,
              id: `mq-${slug}-dup2`,
              type: "requeue-merge-item",
            })
          );
          expect(rqRes.status).toBe(200);

          const snapAfterRq = (yield* Effect.promise(async () =>
            (
              await fetch(`${activeSrv.url}/api/ops/snapshot`, {
                headers: authHeaders,
              })
            ).json()
          )) as OpsSnapshot;
          const rqRow = snapAfterRq.mergeItems.find((m) => m.branch === branch);
          expect(rqRow?.status).toBe("queued");
          expect(rqRow?.epoch).toBe(4);
          expect(rqRow?.rejectionReason).toBeUndefined();
          expect(rqRow?.conflictedFiles).toBeUndefined();

          const dmRes = yield* Effect.promise(() =>
            postAction({ branch, type: "dismiss-merge-item" })
          );
          expect(dmRes.status).toBe(200);

          const snapAfterDm = (yield* Effect.promise(async () =>
            (
              await fetch(`${activeSrv.url}/api/ops/snapshot`, {
                headers: authHeaders,
              })
            ).json()
          )) as OpsSnapshot;
          expect(snapAfterDm.mergeItems.some((m) => m.branch === branch)).toBe(
            false
          );
        } finally {
          const active = srv;
          if (active !== undefined) {
            yield* Effect.promise(() => active.close());
          }
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
