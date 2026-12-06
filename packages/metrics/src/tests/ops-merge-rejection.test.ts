import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
import {
  resolveGitSha,
  runGitSpeculativeMergeCycle,
} from "../merge-queue-cli.ts";
import {
  classifyRejectedMergeItem,
  isAllowedOpsAction,
} from "../ops-kernel.ts";
import { runOpsBranchAction } from "../ops-server-helpers.ts";
import { collectOpsSnapshot, type OpsSnapshot } from "../ops-snapshot.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import { openSharedQueueSession, queryQueueStatus } from "../queue-cli.ts";
import { REPOSITORY } from "../sources.ts";
import {
  completeMergedWorkTask,
  enqueueMergeItem,
  enqueueWorkTask,
  queryRows,
  recordWorkFriction,
} from "../work-queue.ts";

const SLUG_4_7_RE = /^[a-z]{4,7}$/;
const SLUG_4_6_RE = /^[a-z]{4,6}$/;

const runGit = (cwd: string, args: readonly string[]): void => {
  const res = spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
  });
  if (res.status !== 0) {
    throw new Error(
      `git ${args.join(" ")} failed: ${(res.stderr ?? "").trim()}`
    );
  }
};

const initTempRepo = (dir: string): void => {
  runGit(dir, ["init", "-b", "main"]);
  runGit(dir, ["config", "user.name", "Lion Test"]);
  runGit(dir, ["config", "user.email", "test@lionlang.dev"]);
  writeFileSync(join(dir, "base.txt"), "base\n", "utf8");
  runGit(dir, ["add", "base.txt"]);
  runGit(dir, ["commit", "-m", "init"]);
};

const makeMergeUxSnapshot = (
  slug: string,
  items: OpsSnapshot["mergeItems"],
  workerBranchDetails: NonNullable<
    OpsSnapshot["branches"]["workerBranchDetails"]
  >
): OpsSnapshot => ({
  branches: {
    researchBranches: [],
    workerBranchDetails,
    workerBranches: workerBranchDetails.map((b) => b.branch),
  },
  budget: {
    dailyCapCents: 1200,
    dateCompact: "20261205",
    spentTodayCents: 0,
    spentWeekCents: 0,
    weeklyCapCents: 10_000,
  },
  claimableCount: 0,
  frictionEvents: [],
  frontier: {
    coveredNiches: 1,
    domains: ["pl_compilers"],
    levels: ["system"],
    rows: [{ counts: { system: 1 }, domain: "pl_compilers", total: 1 }],
    totalNiches: 1,
    uncoveredNiches: 0,
  },
  inboxItems: [],
  liveWorkers: [],
  mergeItems: items,
  processes: [],
  researchRuns: [],
  roadmap: [],
  roadmapLoaded: true,
  scopeLocks: [],
  scoutLeads: [],
  storePath: `/tmp/lion-merge-ux-${slug}.sqlite`,
  tasks: [],
  telemetry: [],
  updatedAt: "2026-12-05T00:00:00.000Z",
  workerRuns: [],
});

describe("Mission Control merge-rejection UX & merge-queue hygiene", () => {
  it.prop(
    "classifyRejectedMergeItem fails closed and keeps retry_resolve mutually exclusive with prunable dispositions",
    {
      ahead: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -2, maximum: 5 }))
      ),
      branchExists: Arbitrary.schema(Schema.Boolean),
      isManaged: Arbitrary.schema(Schema.Boolean),
      status: Arbitrary.schema(
        Schema.Literals(["queued", "testing", "merged", "rejected", "bisected"])
      ),
      superseded: Arbitrary.schema(Schema.Boolean),
    },
    ({ ahead, branchExists, isManaged, status, superseded }) => {
      expect(isAllowedOpsAction("prune-closed-merge-items")).toBe(true);
      const disp = classifyRejectedMergeItem(
        status,
        isManaged,
        branchExists,
        ahead,
        superseded
      );

      const expectedRetry =
        status === "rejected" &&
        isManaged &&
        branchExists &&
        ahead > 0 &&
        !superseded;
      expect(disp === "retry_resolve").toBe(expectedRetry);

      const isPrunable =
        disp === "closed_gone" ||
        disp === "already_landed" ||
        disp === "superseded_merged";
      expect(disp === "retry_resolve" && isPrunable).toBe(false);

      if (status !== "rejected") {
        expect(disp).toBe("not_rejected");
      } else if (superseded) {
        expect(disp).toBe("superseded_merged");
      } else if (branchExists && ahead <= 0) {
        expect(disp).toBe("already_landed");
      } else if (!branchExists) {
        expect(disp).toBe("closed_gone");
      } else if (!isManaged) {
        expect(disp).toBe("manual_only");
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.effect.prop(
    "app.lion.json gates Auto-Resolve & Merge strictly on live unmerged rejected branches and surfaces Reason + Prune Closed",
    {
      slug: Arbitrary.schema(
        Schema.String.check(
          Schema.isPattern(SLUG_4_7_RE),
          Schema.isMinLength(4),
          Schema.isMaxLength(7)
        )
      ),
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const liveBr = `worker/live-${slug}-e1`;
        const goneBr = `worker/gone-${slug}-e1`;
        const zeroBr = `worker/zero-${slug}-e1`;
        const supBr = `worker/sup-${slug}-e1`;

        const snap = makeMergeUxSnapshot(
          slug,
          [
            {
              baseSha: "111",
              branch: liveBr,
              branchExists: true,
              commitsAhead: 1,
              epoch: 1,
              headSha: "222",
              id: `mq-live-${slug}-e1`,
              reason: "git-merge-conflict (+1 commit)",
              status: "rejected",
              supersededByMerged: false,
            },
            {
              baseSha: "111",
              branch: goneBr,
              branchExists: false,
              commitsAhead: 0,
              epoch: 1,
              headSha: "333",
              id: `mq-gone-${slug}-e1`,
              reason: "Branch deleted / superseded",
              status: "rejected",
              supersededByMerged: false,
            },
            {
              baseSha: "111",
              branch: zeroBr,
              branchExists: true,
              commitsAhead: 0,
              epoch: 1,
              headSha: "444",
              id: `mq-zero-${slug}-e1`,
              reason: "Already landed on main (0 commits ahead)",
              status: "rejected",
              supersededByMerged: false,
            },
            {
              baseSha: "111",
              branch: supBr,
              branchExists: true,
              commitsAhead: 1,
              epoch: 1,
              headSha: "555",
              id: `mq-sup-${slug}-e1`,
              reason: "Superseded — branch already landed on main",
              status: "rejected",
              supersededByMerged: true,
            },
            {
              baseSha: "111",
              branch: supBr,
              branchExists: true,
              commitsAhead: 0,
              epoch: 1,
              headSha: "555",
              id: `branch:${supBr}`,
              status: "merged",
            },
          ],
          [
            { ahead: 1, branch: liveBr, status: "orphan" },
            { ahead: 0, branch: zeroBr, status: "orphan" },
            { ahead: 1, branch: supBr, status: "orphan" },
          ]
        );

        const tree = buildOpsDashboardUi(
          snap,
          { ...createDefaultOpsUiState(), activeTab: "merge" },
          [],
          REPOSITORY
        );
        const uiReport = await Effect.runPromise(
          verifyUiTree(tree, { id: `ops-merge-rej-${slug}`, viewId: "merge" })
        );
        expect(uiReport.hardPassed).toBe(true);

        const json = JSON.stringify(tree);
        // Live unmerged conflict shows Auto-Resolve & Merge and exact reason
        expect(json).toContain(`"id":"ops-mq-ar-mq-live-${slug}-e1"`);
        expect(json).toContain("conflict (retryable)");
        expect(json).toContain("git-merge-conflict (+1 commit)");
        // Deleted, 0-ahead, and superseded rejected items MUST NOT show Auto-Resolve & Merge
        expect(json).not.toContain(`"id":"ops-mq-ar-mq-gone-${slug}-e1"`);
        expect(json).not.toContain(`"id":"ops-mq-ar-mq-zero-${slug}-e1"`);
        expect(json).not.toContain(`"id":"ops-mq-ar-mq-sup-${slug}-e1"`);
        expect(json).toContain("closed (gone)");
        expect(json).toContain("already landed");
        expect(json).toContain("Prune Closed (3)");
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "collectOpsSnapshot enriches rejection reasons and prune-closed-merge-items retracts only non-actionable rejected rows",
    {
      slug: Arbitrary.schema(
        Schema.String.check(
          Schema.isPattern(SLUG_4_6_RE),
          Schema.isMinLength(4),
          Schema.isMaxLength(6)
        )
      ),
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(
          join(tmpdir(), `lion-prune-closed-${slug}-`)
        );
        const storePath = join(tmpDir, "project.sqlite");
        try {
          initTempRepo(tmpDir);
          const baseSha = resolveGitSha(tmpDir, "main");
          const liveBr = `worker/live-${slug}-e1`;
          runGit(tmpDir, ["checkout", "-b", liveBr]);
          writeFileSync(join(tmpDir, "live.txt"), `change ${slug}\n`, "utf8");
          runGit(tmpDir, ["add", "live.txt"]);
          runGit(tmpDir, ["commit", "-m", "live work"]);
          const liveSha = resolveGitSha(tmpDir, liveBr);
          runGit(tmpDir, ["checkout", "main"]);

          const zeroBr = `worker/zero-${slug}-e1`;
          runGit(tmpDir, ["branch", zeroBr, "main"]);

          const goneBr = `worker/gone-${slug}-e1`;
          const supBr = `worker/sup-${slug}-e1`;

          const handle = await openSharedQueueSession(tmpDir, storePath);
          try {
            await enqueueMergeItem(handle.session, {
              baseSha,
              branch: liveBr,
              epoch: 1,
              headSha: liveSha,
              id: `mq-live-${slug}-e1`,
              status: "rejected",
            });
            await recordWorkFriction(handle.session, {
              agentId: "merge-queue",
              category: "task-reopened",
              id: `fr-reopen-live-${slug}-e1`,
              source: "agent",
              summary: `git-merge-conflict:${liveBr}`,
              turn: 1,
            });
            await enqueueMergeItem(handle.session, {
              baseSha,
              branch: zeroBr,
              epoch: 1,
              headSha: baseSha,
              id: `mq-zero-${slug}-e1`,
              status: "rejected",
            });
            await enqueueMergeItem(handle.session, {
              baseSha,
              branch: goneBr,
              epoch: 1,
              headSha: baseSha,
              id: `mq-gone-${slug}-e1`,
              status: "rejected",
            });
            await enqueueMergeItem(handle.session, {
              baseSha,
              branch: supBr,
              epoch: 1,
              headSha: baseSha,
              id: `mq-sup-${slug}-e1`,
              status: "rejected",
            });
            await enqueueMergeItem(handle.session, {
              baseSha,
              branch: supBr,
              epoch: 1,
              headSha: baseSha,
              id: `branch:${supBr}`,
              status: "merged",
            });
          } finally {
            handle.close();
          }

          const beforeSnap = await collectOpsSnapshot({
            repoRoot: tmpDir,
            storePath,
          });
          const liveItem = beforeSnap.mergeItems.find(
            (m) => m.id === `mq-live-${slug}-e1`
          );
          const goneItem = beforeSnap.mergeItems.find(
            (m) => m.id === `mq-gone-${slug}-e1`
          );
          const zeroItem = beforeSnap.mergeItems.find(
            (m) => m.id === `mq-zero-${slug}-e1`
          );
          const supItem = beforeSnap.mergeItems.find(
            (m) => m.id === `mq-sup-${slug}-e1`
          );

          expect(liveItem?.branchExists).toBe(true);
          expect(liveItem?.commitsAhead).toBe(1);
          expect(liveItem?.reason).toContain("git-merge-conflict");
          expect(goneItem?.branchExists).toBe(false);
          expect(goneItem?.reason).toContain("Branch deleted");
          expect(zeroItem?.branchExists).toBe(true);
          expect(zeroItem?.commitsAhead).toBe(0);
          expect(zeroItem?.reason).toContain("Already landed");
          expect(supItem?.supersededByMerged).toBe(true);

          const msg = await runOpsBranchAction(
            tmpDir,
            storePath,
            "prune-closed-merge-items",
            {}
          );
          expect(msg).toContain("Pruned 3");

          const afterSnap = await collectOpsSnapshot({
            repoRoot: tmpDir,
            storePath,
          });
          const remainingIds = afterSnap.mergeItems.map((m) => m.id).sort();
          expect(remainingIds).toEqual(
            [`branch:${supBr}`, `mq-live-${slug}-e1`].sort()
          );

          const secondMsg = await runOpsBranchAction(
            tmpDir,
            storePath,
            "prune-closed-merge-items",
            {}
          );
          expect(secondMsg).toContain("No closed");
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "merge-queue reuses existing merge_item IDs on --branches, supersedes sibling rows and closes reconcile tasks, skips done parents, and unsticks stranded merging tasks",
    {
      slug: Arbitrary.schema(
        Schema.String.check(
          Schema.isPattern(SLUG_4_6_RE),
          Schema.isMinLength(4),
          Schema.isMaxLength(6)
        )
      ),
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), `lion-mq-hygiene-${slug}-`));
        const storePath = join(tmpDir, "project.sqlite");
        try {
          initTempRepo(tmpDir);
          const baseSha = resolveGitSha(tmpDir, "main");

          // Branch A: clean branch with pre-existing rejected mq-* row + open reconcile-*-r1 task
          const brA = `worker/task-a-${slug}-e1`;
          runGit(tmpDir, ["checkout", "-b", brA]);
          writeFileSync(join(tmpDir, "a.txt"), `ok ${slug}\n`, "utf8");
          runGit(tmpDir, ["add", "a.txt"]);
          runGit(tmpDir, ["commit", "-m", "task a"]);
          const shaA = resolveGitSha(tmpDir, brA);
          runGit(tmpDir, ["checkout", "main"]);

          // Branch B: conflicting branch whose parent task is ALREADY done
          const brB = `worker/task-b-${slug}-e1`;
          runGit(tmpDir, ["checkout", "-b", brB]);
          writeFileSync(join(tmpDir, "base.txt"), `branch-b-${slug}\n`, "utf8");
          runGit(tmpDir, ["add", "base.txt"]);
          runGit(tmpDir, ["commit", "-m", "conflict b"]);
          const shaB = resolveGitSha(tmpDir, brB);
          runGit(tmpDir, ["checkout", "main"]);
          writeFileSync(
            join(tmpDir, "base.txt"),
            `main-diverge-${slug}\n`,
            "utf8"
          );
          runGit(tmpDir, ["add", "base.txt"]);
          runGit(tmpDir, ["commit", "-m", "main diverge"]);

          const h = await openSharedQueueSession(tmpDir, storePath);
          try {
            await enqueueWorkTask(h.session, {
              createdAtMs: 1000,
              id: `task-a-${slug}`,
              magnitude: "S",
              title: "Task A",
            });
            await enqueueWorkTask(h.session, {
              createdAtMs: 1001,
              id: `reconcile-task-a-${slug}-r1`,
              magnitude: "M",
              title: `Reconcile ${brA}`,
            });
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: brA,
              epoch: 1,
              headSha: shaA,
              id: `mq-task-a-${slug}-e1`,
              status: "rejected",
            });
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: brA,
              epoch: 1,
              headSha: shaA,
              id: `mq-manual-task-a-${slug}-e1`,
              status: "rejected",
            });

            // Task B is already done before rejection
            await enqueueWorkTask(h.session, {
              createdAtMs: 1002,
              id: `task-b-${slug}`,
              magnitude: "S",
              title: "Task B done",
            });
            await completeMergedWorkTask(h.session, `task-b-${slug}`);
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: brB,
              epoch: 1,
              headSha: shaB,
              id: `mq-task-b-${slug}-e1`,
              status: "queued",
            });

            // Task C is stranded in merging while its testing merge_item's branch is missing
            await enqueueWorkTask(h.session, {
              createdAtMs: 1003,
              id: `task-c-${slug}`,
              magnitude: "S",
              title: "Task C stranded",
            });
            await Effect.runPromise(
              h.session.commit([
                "fact",
                [
                  "work/task",
                  ["quote", `task-c-${slug}`],
                  ["quote", "Task C stranded"],
                  ["quote", "S"],
                  ["quote", "merging"],
                  1003,
                ],
              ])
            );
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: `worker/task-c-${slug}-e1`,
              epoch: 1,
              headSha: baseSha,
              id: `mq-task-c-${slug}-e1`,
              status: "testing",
            });
          } finally {
            h.close();
          }

          // 1) Explicit --branches on brA should reuse mq-task-a-...-e1 (no branch:... duplicate),
          //    mark sibling mq-manual-... merged, and close reconcile-task-a-...-r1 to done!
          const repA = await runGitSpeculativeMergeCycle({
            branches: [brA],
            noDefaultValidate: true,
            refreshProbes: false,
            repoRoot: tmpDir,
            storePath,
          });
          expect(repA.cycle.merged.length).toBe(1);
          expect(repA.cycle.merged[0]?.id).toBe(`mq-task-a-${slug}-e1`);

          // 2) DB-driven cycle processes queued brB (rejected, parent done -> NO reconcile task)
          //    and stranded testing brC (branch missing -> rejected AND task-c reopened to open!)
          const repDb = await runGitSpeculativeMergeCycle({
            noDefaultValidate: true,
            refreshProbes: false,
            repoRoot: tmpDir,
            storePath,
          });
          expect(repDb.enqueuedReconciles).toEqual([]);
          expect(repDb.recoveredTesting).toContain(
            `mq-task-c-${slug}-e1:rejected`
          );

          const verifyH = await openSharedQueueSession(tmpDir, storePath, {
            readOnly: true,
          });
          try {
            const q = await queryQueueStatus(verifyH.session, storePath);
            const mergeById = new Map(
              q.mergeItems.map((m) => [String(m.id), String(m.status)])
            );
            // No duplicate branch:<brA> created, both brA rows are merged
            expect(mergeById.has(`branch:${brA}`)).toBe(false);
            expect(mergeById.get(`mq-task-a-${slug}-e1`)).toBe("merged");
            expect(mergeById.get(`mq-manual-task-a-${slug}-e1`)).toBe("merged");
            expect(mergeById.get(`mq-task-c-${slug}-e1`)).toBe("rejected");

            const taskRows = await queryRows(verifyH.session, [
              "query",
              ["work/task", "?id", "?_t", "?_m", "?status", "?_ts"],
            ]);
            const taskById = new Map(
              taskRows.map((r) => [String(r.id), String(r.status)])
            );
            expect(taskById.get(`task-a-${slug}`)).toBe("done");
            expect(taskById.get(`reconcile-task-a-${slug}-r1`)).toBe("done");
            expect(taskById.get(`task-b-${slug}`)).toBe("done");
            expect(taskById.has(`reconcile-task-b-${slug}-r1`)).toBe(false);
            // Stranded merging task C was reopened cleanly to open
            expect(taskById.get(`task-c-${slug}`)).toBe("open");
          } finally {
            verifyH.close();
          }
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 1 } }
  );

  it("formal-spec and tla-model pass 100% including gated Auto-Resolve & Merge proofs", () => {
    const checks = runOpsFormalVerification(REPOSITORY, true);
    expect(checks.length).toBeGreaterThanOrEqual(75);
    const failed = checks.filter((c) => !(c.holds && c.valid));
    expect(failed).toEqual([]);
    const names = new Set(checks.map((c) => c.name));
    expect(names.has("merge_autoresolve_requires_live_commits")).toBe(true);
    expect(names.has("merge_rejection_gating_safety")).toBe(true);
    expect(names.has("stale_rejected_autoresolve_bug_caught")).toBe(true);
    expect(names.has("merge_rejection_settlement_liveness")).toBe(true);
  });
});
