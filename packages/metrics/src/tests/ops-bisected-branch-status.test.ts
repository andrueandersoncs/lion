import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
import { resolveGitSha } from "../merge-queue-cli.ts";
import {
  classifyWorkerBranchStatus,
  defaultMergeItemDiagnosticReason,
  isActiveMergeItemStatus,
} from "../ops-kernel.ts";
import {
  clearOpsBranchCache,
  collectOpsSnapshot,
  type OpsSnapshot,
  readOpsBranches,
} from "../ops-snapshot.ts";
import { buildOpsDashboardUi, createDefaultOpsUiState } from "../ops-ui.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { REPOSITORY } from "../sources.ts";
import { enqueueMergeItem, recordMergeRejection } from "../work-queue.ts";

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

const createCommitBranch = (
  dir: string,
  branch: string,
  fileName: string,
  content: string
): string => {
  runGit(dir, ["checkout", "-b", branch, "main"]);
  writeFileSync(join(dir, fileName), content, "utf8");
  runGit(dir, ["add", fileName]);
  runGit(dir, ["commit", "-m", `work on ${branch}`]);
  const sha = resolveGitSha(dir, branch);
  runGit(dir, ["checkout", "main"]);
  return sha;
};

const makeBisectedUiSnapshot = (
  slug: string,
  items: OpsSnapshot["mergeItems"],
  workerBranches: readonly string[],
  workerBranchDetails?: OpsSnapshot["branches"]["workerBranchDetails"]
): OpsSnapshot => ({
  branches: {
    researchBranches: [],
    workerBranchDetails,
    workerBranches,
  },
  budget: {
    dailyCapCents: 1200,
    dateCompact: "20261207",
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
  storePath: `/tmp/lion-bisected-ux-${slug}.sqlite`,
  tasks: [],
  telemetry: [],
  updatedAt: "2026-12-07T00:00:00.000Z",
  workerRuns: [],
});

describe("Mission Control bisected merge-queue labeling & orphan branch guard", () => {
  it.prop(
    "kernel never classifies branches with an active lease or active queued/testing/bisected merge item as orphan",
    {
      hasActiveLease: Arbitrary.schema(Schema.Boolean),
      mergeStatus: Arbitrary.schema(
        Schema.Literals([
          "queued",
          "testing",
          "bisected",
          "merged",
          "rejected",
          "unknown",
        ])
      ),
    },
    ({ hasActiveLease, mergeStatus }) => {
      const activeMerge = isActiveMergeItemStatus(mergeStatus);
      expect(activeMerge).toBe(
        mergeStatus === "queued" ||
          mergeStatus === "testing" ||
          mergeStatus === "bisected"
      );

      const branchStatus = classifyWorkerBranchStatus(
        hasActiveLease,
        activeMerge
      );

      if (hasActiveLease) {
        expect(branchStatus).toBe("active-lease");
      } else if (activeMerge) {
        expect(branchStatus).toBe("queued-merge");
      } else {
        expect(branchStatus).toBe("orphan");
      }

      if (hasActiveLease || activeMerge) {
        expect(branchStatus).not.toBe("orphan");
      }

      const reason = defaultMergeItemDiagnosticReason(mergeStatus);
      if (mergeStatus === "bisected") {
        expect(reason.toLowerCase()).toContain(
          "deferred pending sibling conflict resolution"
        );
      } else if (
        mergeStatus === "queued" ||
        mergeStatus === "testing" ||
        mergeStatus === "merged"
      ) {
        expect(reason.length).toBeGreaterThan(0);
      } else {
        expect(reason).toBe("");
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.effect.prop(
    "collectOpsSnapshot and readOpsBranches label bisected items with diagnostic reason and protect queued/testing/bisected branches from orphan classification",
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
          join(tmpdir(), `lion-bisected-snap-${slug}-`)
        );
        const storePath = join(tmpDir, "project.sqlite");
        clearOpsBranchCache();
        try {
          initTempRepo(tmpDir);
          const baseSha = resolveGitSha(tmpDir, "main");

          const queuedBr = `worker/queued-${slug}-e1`;
          const testingBr = `worker/testing-${slug}-e1`;
          const bisectedBr = `worker/bisected-${slug}-e1`;
          const rejectedBr = `worker/rejected-${slug}-e1`;
          const orphanBr = `worker/orphan-${slug}-e1`;
          const resBisectedBr = `research/auto/bisected-${slug}`;

          const qSha = createCommitBranch(
            tmpDir,
            queuedBr,
            "q.txt",
            `q-${slug}\n`
          );
          const tSha = createCommitBranch(
            tmpDir,
            testingBr,
            "t.txt",
            `t-${slug}\n`
          );
          const bSha = createCommitBranch(
            tmpDir,
            bisectedBr,
            "b.txt",
            `b-${slug}\n`
          );
          const rSha = createCommitBranch(
            tmpDir,
            rejectedBr,
            "r.txt",
            `r-${slug}\n`
          );
          createCommitBranch(tmpDir, orphanBr, "o.txt", `o-${slug}\n`);
          const rbSha = createCommitBranch(
            tmpDir,
            resBisectedBr,
            "rb.txt",
            `rb-${slug}\n`
          );

          // Before any merge items are enqueued, bisectedBr is an orphan.
          const initialBranches = readOpsBranches(tmpDir, [], []);
          expect(
            initialBranches.workerBranchDetails?.find(
              (b) => b.branch === bisectedBr
            )?.status
          ).toBe("orphan");

          // Cache invalidation: passing a bisected merge item immediately flips status to queued-merge.
          const cachedFlip = readOpsBranches(
            tmpDir,
            [],
            [
              {
                baseSha,
                branch: bisectedBr,
                epoch: 1,
                headSha: bSha,
                id: `mq-b-${slug}`,
                status: "bisected",
              },
            ]
          );
          expect(
            cachedFlip.workerBranchDetails?.find((b) => b.branch === bisectedBr)
              ?.status
          ).toBe("queued-merge");

          const handle = await openSharedQueueSession(tmpDir, storePath);
          try {
            await enqueueMergeItem(handle.session, {
              baseSha,
              branch: queuedBr,
              epoch: 1,
              headSha: qSha,
              id: `mq-q-${slug}-e1`,
              status: "queued",
            });
            await enqueueMergeItem(handle.session, {
              baseSha,
              branch: testingBr,
              epoch: 1,
              headSha: tSha,
              id: `mq-t-${slug}-e1`,
              status: "testing",
            });
            await enqueueMergeItem(handle.session, {
              baseSha,
              branch: bisectedBr,
              epoch: 1,
              headSha: bSha,
              id: `mq-b-${slug}-e1`,
              status: "bisected",
            });
            // Inject a stale rejection record on the bisected branch to ensure it never masks bisected diagnostics.
            await recordMergeRejection(handle.session, {
              branch: bisectedBr,
              conflictedFiles: ["stale.ts"],
              epoch: 1,
              itemId: `mq-b-${slug}-e1`,
              reason: "stale-prior-rejection",
            });
            await enqueueMergeItem(handle.session, {
              baseSha,
              branch: rejectedBr,
              epoch: 1,
              headSha: rSha,
              id: `mq-r-${slug}-e1`,
              status: "rejected",
            });
            await enqueueMergeItem(handle.session, {
              baseSha,
              branch: resBisectedBr,
              epoch: 1,
              headSha: rbSha,
              id: `mq-rb-${slug}-e1`,
              status: "bisected",
            });
          } finally {
            handle.close();
          }

          const snap = await collectOpsSnapshot({
            repoRoot: tmpDir,
            storePath,
          });

          const byBranch = new Map(
            (snap.branches.workerBranchDetails ?? []).map((d) => [
              d.branch,
              d.status,
            ])
          );
          expect(byBranch.get(queuedBr)).toBe("queued-merge");
          expect(byBranch.get(testingBr)).toBe("queued-merge");
          expect(byBranch.get(bisectedBr)).toBe("queued-merge");
          expect(byBranch.get(rejectedBr)).toBe("orphan");
          expect(byBranch.get(orphanBr)).toBe("orphan");

          const resDetail = snap.branches.researchBranchDetails?.find(
            (r) => r.branch === resBisectedBr
          );
          expect(resDetail?.status).toBe("queued-merge");

          const bisectedItem = snap.mergeItems.find(
            (m) => m.branch === bisectedBr
          );
          expect(bisectedItem?.status).toBe("bisected");
          expect(bisectedItem?.rejectionReason).toBeUndefined();
          expect(bisectedItem?.reason?.toLowerCase()).toContain(
            "deferred pending sibling conflict resolution"
          );
        } finally {
          clearOpsBranchCache();
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "app.lion.json renders bisected diagnostic reason/badge and never renders active queued/testing/bisected branches as orphan",
    {
      activeStatus: Arbitrary.schema(
        Schema.Literals(["queued", "testing", "bisected"])
      ),
      slug: Arbitrary.schema(
        Schema.String.check(
          Schema.isPattern(SLUG_4_6_RE),
          Schema.isMinLength(4),
          Schema.isMaxLength(6)
        )
      ),
    },
    ({ activeStatus, slug }) =>
      Effect.promise(async () => {
        const activeBr = `worker/act-${slug}-e1`;
        const bisectedBr = `worker/bis-${slug}-e1`;
        const orphanBr = `worker/orp-${slug}-e1`;

        const mergeItems: OpsSnapshot["mergeItems"] = [
          {
            baseSha: "111",
            branch: activeBr,
            branchExists: true,
            commitsAhead: 1,
            epoch: 1,
            headSha: "222",
            id: `mq-act-${slug}-e1`,
            status: activeStatus,
          },
          {
            baseSha: "111",
            branch: bisectedBr,
            branchExists: true,
            commitsAhead: 2,
            epoch: 1,
            headSha: "333",
            id: `mq-bis-${slug}-e1`,
            status: "bisected",
          },
        ];

        // Even if workerBranchDetails defensively contains stale "orphan" entries, app.lion.json must guard active merge items.
        const snapWithDetails = makeBisectedUiSnapshot(
          slug,
          mergeItems,
          [activeBr, bisectedBr, orphanBr],
          [
            { ahead: 1, branch: activeBr, status: "orphan" },
            { ahead: 2, branch: bisectedBr, status: "orphan" },
            { ahead: 1, branch: orphanBr, status: "orphan" },
          ]
        );
        const treeWithDetails = buildOpsDashboardUi(
          snapWithDetails,
          { ...createDefaultOpsUiState(), activeTab: "merge" },
          [],
          REPOSITORY
        );
        const report1 = await Effect.runPromise(
          verifyUiTree(treeWithDetails, {
            id: `ops-bisected-ui-${slug}`,
            viewId: "merge",
          })
        );
        expect(report1.hardPassed).toBe(true);

        const json1 = JSON.stringify(treeWithDetails);
        expect(json1).toContain("bisected (deferred)");
        expect(json1.toLowerCase()).toContain(
          "deferred pending sibling conflict resolution"
        );
        // Active queued/testing/bisected branches must NEVER get orphan Queue/Prune controls.
        expect(json1).not.toContain(`"id":"ops-qbr-${activeBr}"`);
        expect(json1).not.toContain(`"id":"ops-qbr-${bisectedBr}"`);
        expect(json1).not.toContain(`"id":"ops-pbr-${activeBr}"`);
        expect(json1).not.toContain(`"id":"ops-pbr-${bisectedBr}"`);
        // Genuine orphan branch still shows Queue/Auto-Resolve controls.
        expect(json1).toContain(`"id":"ops-qbr-${orphanBr}"`);

        // Fallback path when workerBranchDetails is omitted also protects active merge branches.
        const snapFallback = makeBisectedUiSnapshot(
          slug,
          mergeItems,
          [activeBr, bisectedBr, orphanBr],
          undefined
        );
        const treeFallback = buildOpsDashboardUi(
          snapFallback,
          { ...createDefaultOpsUiState(), activeTab: "merge" },
          [],
          REPOSITORY
        );
        const json2 = JSON.stringify(treeFallback);
        expect(json2).not.toContain(`"id":"ops-pbr-${activeBr}"`);
        expect(json2).not.toContain(`"id":"ops-pbr-${bisectedBr}"`);
        expect(json2).toContain(`"id":"ops-pbr-${orphanBr}"`);
      }),
    { arbitrary: { runs: 6 } }
  );
});
