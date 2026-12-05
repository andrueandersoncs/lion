import { spawnSync } from "node:child_process";
import {
  existsSync,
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
import { parseMergeQueueArgs } from "../../merge-queue.ts";
import { cleanGitEnv } from "../git-env.ts";
import {
  buildReconcileSlug,
  clampMergeWindow,
  listBranchTouchedPaths,
  resolveGitSha,
  runGitSpeculativeMergeCycle,
} from "../merge-queue-cli.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import {
  claimWorkTask,
  completeWorkTask,
  enqueueMergeItem,
  queryRows,
} from "../work-queue.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,8}$/))
);

const git = (cwd: string, args: readonly string[]): string => {
  const res = spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
  });
  if (res.status !== 0) {
    throw new Error(
      `git ${args.join(" ")} failed: ${res.stderr || res.stdout}`
    );
  }
  return res.stdout.trim();
};

describe("bun run merge-queue live git-worktree speculative conductor", () => {
  it.prop(
    "clampMergeWindow bounds window in [1, 16] and parseMergeQueueArgs flags unknown options",
    {
      w: intBetween(-10, 64),
    },
    ({ w }) => {
      const clamped = clampMergeWindow(w);
      expect(clamped).toBeGreaterThanOrEqual(1);
      expect(clamped).toBeLessThanOrEqual(16);

      const parsed = parseMergeQueueArgs([
        "--branches",
        "feat/a,feat/b",
        "--target",
        "main",
        "--dry-run",
        "--bogus-flag",
      ]);
      expect(parsed.branches).toEqual(["feat/a", "feat/b"]);
      expect(parsed.targetBranch).toBe("main");
      expect(parsed.dryRun).toBe(true);
      expect(parsed.unknownFlags).toContain("bogus-flag");
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "merges all innocent disjoint branches into main via atomic CAS update-ref, bisects out any failing culprit, defers overlapping paths, and cleans up temp worktrees",
    {
      branchCount: intBetween(3, 5),
      culpritSeed: intBetween(0, 50),
    },
    ({ branchCount, culpritSeed }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-mq-cli-"));
        const repo = join(tmp, "repo");
        const slotDir = join(tmp, "slots");
        try {
          git(tmp, ["init", "-b", "main", repo]);
          git(repo, ["config", "user.email", "test@lion.dev"]);
          git(repo, ["config", "user.name", "Lion Test"]);
          writeFileSync(join(repo, "base.txt"), "root\n", "utf8");
          git(repo, ["add", "base.txt"]);
          git(repo, ["commit", "-m", "init"]);
          const baseSha = resolveGitSha(repo, "main");

          const culpritIdx = culpritSeed % branchCount;
          const branches: string[] = [];
          for (let i = 0; i < branchCount; i += 1) {
            const name = `feat/worker-${i}`;
            git(repo, ["checkout", "-b", name, "main"]);
            writeFileSync(
              join(repo, `mod-${i}.txt`),
              i === culpritIdx ? "FAIL_ME\n" : `ok-${i}\n`,
              "utf8"
            );
            git(repo, ["add", `mod-${i}.txt`]);
            git(repo, ["commit", "-m", `feat ${i}`]);
            branches.push(name);
          }

          // Create an extra branch overlapping mod-0.txt to test path-disjoint deferral
          const overlapBranch = "feat/overlap-0";
          git(repo, ["checkout", "-b", overlapBranch, "main"]);
          writeFileSync(join(repo, "mod-0.txt"), "overlap\n", "utf8");
          git(repo, ["add", "mod-0.txt"]);
          git(repo, ["commit", "-m", "overlap 0"]);
          git(repo, ["checkout", "main"]);

          expect(listBranchTouchedPaths(repo, "main", "feat/worker-0")).toEqual(
            ["mod-0.txt"]
          );

          // Dry-run validates without advancing main
          const dry = await runGitSpeculativeMergeCycle({
            branches: ["feat/worker-0"],
            dryRun: true,
            repoRoot: repo,
            slotDir,
            targetBranch: "main",
            useDb: false,
            validateWorktree: () => Promise.resolve({ ok: true }),
            window: 2,
          });
          expect(dry.finalTargetSha).toBe(baseSha);
          expect(resolveGitSha(repo, "main")).toBe(baseSha);

          // Live cycle: disjoint batch with culprit bisection + regen + atomic CAS update-ref
          const report = await runGitSpeculativeMergeCycle({
            branches: [...branches, overlapBranch],
            dryRun: false,
            maxWindow: 8,
            regenCmd: "echo regenerated > regen.stamp",
            repoRoot: repo,
            slotDir,
            targetBranch: "main",
            useDb: false,
            validateWorktree: (wtDir) => {
              for (let i = 0; i < branchCount; i += 1) {
                const file = join(wtDir, `mod-${i}.txt`);
                if (
                  existsSync(file) &&
                  readFileSync(file, "utf8").includes("FAIL_ME")
                ) {
                  return Promise.resolve({
                    error: `culprit-mod-${i}`,
                    ok: false,
                  });
                }
              }
              return Promise.resolve({ ok: true });
            },
            window: branchCount + 1,
          });

          expect(report.finalTargetSha).not.toBe(baseSha);
          expect(resolveGitSha(repo, "main")).toBe(report.finalTargetSha);
          expect(report.cycle.merged.map((m) => m.branch).sort()).toEqual(
            branches.filter((_, i) => i !== culpritIdx).sort()
          );
          expect(report.cycle.rejected.map((r) => r.item.branch)).toEqual([
            `feat/worker-${culpritIdx}`,
          ]);
          expect(report.cycle.deferred.map((d) => d.branch)).toEqual([
            overlapBranch,
          ]);

          // Verify real files landed on main and culprit did NOT land
          for (let i = 0; i < branchCount; i += 1) {
            expect(existsSync(join(repo, `mod-${i}.txt`))).toBe(
              i !== culpritIdx
            );
          }
          expect(existsSync(join(repo, "regen.stamp"))).toBe(true);

          // Verify zero leaked detached worktrees
          const wtList = git(repo, ["worktree", "list", "--porcelain"])
            .split("\n")
            .filter((line) => line.startsWith("worktree "));
          expect(wtList.length).toBe(1);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "auto-resolves generated-artifact conflicts via regen and auto-enqueues bounded (<= 2) reconcile tasks on handwritten conflicts",
    { seed: slugArb },
    ({ seed }) =>
      Effect.promise(async () => {
        expect(buildReconcileSlug(`worker/feat-${seed}-e3`)).toBe(
          `feat-${seed}`
        );
        expect(buildReconcileSlug(`worker/reconcile-feat-${seed}-r1-e2`)).toBe(
          `feat-${seed}`
        );

        const tmp = mkdtempSync(join(tmpdir(), "lion-mq-auto-"));
        const repo = join(tmp, "repo");
        const slotDir = join(tmp, "slots");
        const storePath = join(tmp, "shared.sqlite");
        try {
          git(tmp, ["init", "-b", "main", repo]);
          git(repo, ["config", "user.email", "test@lion.dev"]);
          git(repo, ["config", "user.name", "Lion Test"]);
          mkdirSync(join(repo, "src"), { recursive: true });
          writeFileSync(join(repo, "CHANGELOG.md"), "base changelog\n", "utf8");
          writeFileSync(
            join(repo, "src/app.ts"),
            "export const v = 0;\n",
            "utf8"
          );
          git(repo, ["add", "-A"]);
          git(repo, ["commit", "-m", "init"]);
          const baseSha = resolveGitSha(repo, "main");

          // Branch A collides ONLY on generated CHANGELOG.md + adds a new file
          const genBranch = `worker/gen-${seed}-e1`;
          git(repo, ["checkout", "-b", genBranch, "main"]);
          writeFileSync(
            join(repo, "CHANGELOG.md"),
            `branch-a changelog ${seed}\n`,
            "utf8"
          );
          writeFileSync(join(repo, `clean-${seed}.txt`), "ok\n", "utf8");
          git(repo, ["add", "-A"]);
          git(repo, ["commit", "-m", "branch-a generated touch"]);

          // Branch B collides on handwritten src/app.ts
          const hwBranch = `worker/hw-${seed}-e1`;
          git(repo, ["checkout", "-b", hwBranch, "main"]);
          writeFileSync(
            join(repo, "src/app.ts"),
            `export const v = "${seed}-branch";\n`,
            "utf8"
          );
          git(repo, ["add", "-A"]);
          git(repo, ["commit", "-m", "branch-b handwritten edit"]);

          // Advance main on BOTH CHANGELOG.md and src/app.ts so both branches conflict with main
          git(repo, ["checkout", "main"]);
          writeFileSync(
            join(repo, "CHANGELOG.md"),
            `main changelog ${seed}\n`,
            "utf8"
          );
          writeFileSync(
            join(repo, "src/app.ts"),
            `export const v = "${seed}-main";\n`,
            "utf8"
          );
          git(repo, ["add", "-A"]);
          git(repo, ["commit", "-m", "advance main"]);

          // 1. Generated-only conflict branch MUST auto-resolve via regenCmd and land on main!
          const genReport = await runGitSpeculativeMergeCycle({
            branches: [genBranch],
            dryRun: false,
            regenCmd: `echo "regenerated-${seed}" > CHANGELOG.md`,
            repoRoot: repo,
            slotDir,
            targetBranch: "main",
            useDb: false,
          });
          expect(genReport.cycle.merged.map((m) => m.branch)).toEqual([
            genBranch,
          ]);
          expect(genReport.cycle.rejected).toEqual([]);
          expect(existsSync(join(repo, `clean-${seed}.txt`))).toBe(true);
          expect(readFileSync(join(repo, "CHANGELOG.md"), "utf8").trim()).toBe(
            `regenerated-${seed}`
          );

          // 2. Handwritten conflict branch MUST abort cleanly and auto-enqueue bounded reconcile-hw-<seed>-r1
          const hwHead = resolveGitSha(repo, hwBranch);
          const h1 = await openSharedQueueSession(repo, storePath);
          try {
            await enqueueMergeItem(h1.session, {
              baseSha,
              branch: hwBranch,
              epoch: 1,
              headSha: hwHead,
              id: `mq-hw-${seed}-e1`,
              status: "queued",
            });
          } finally {
            h1.close();
          }

          const hwReport1 = await runGitSpeculativeMergeCycle({
            dryRun: false,
            repoRoot: repo,
            slotDir,
            storePath,
            targetBranch: "main",
            useDb: true,
          });
          expect(hwReport1.cycle.rejected).toHaveLength(1);
          expect(hwReport1.cycle.rejected[0]?.reason).toContain("src/app.ts");
          expect(hwReport1.enqueuedReconciles).toEqual([
            `reconcile-hw-${seed}-r1`,
          ]);

          // Second rejection while r1 is still open MUST NOT enqueue duplicate r2
          const hwReportDup = await runGitSpeculativeMergeCycle({
            branches: [hwBranch],
            dryRun: false,
            repoRoot: repo,
            slotDir,
            storePath,
            targetBranch: "main",
            useDb: true,
          });
          expect(hwReportDup.enqueuedReconciles).toEqual([]);

          // Complete r1, trigger attempt 2 (allowed), complete r2, trigger attempt 3 (MUST be capped at 2!)
          const h2 = await openSharedQueueSession(repo, storePath);
          try {
            const c1 = await claimWorkTask(h2.session, {
              agentId: "rec-agent",
              nowMs: Date.now(),
              taskId: `reconcile-hw-${seed}-r1`,
            });
            await completeWorkTask(h2.session, {
              agentId: "rec-agent",
              epoch: c1.epoch,
              taskId: c1.taskId,
            });
          } finally {
            h2.close();
          }

          const hwReport2 = await runGitSpeculativeMergeCycle({
            branches: [hwBranch],
            dryRun: false,
            repoRoot: repo,
            slotDir,
            storePath,
            targetBranch: "main",
            useDb: true,
          });
          expect(hwReport2.enqueuedReconciles).toEqual([
            `reconcile-hw-${seed}-r2`,
          ]);

          const h3 = await openSharedQueueSession(repo, storePath);
          try {
            const c2 = await claimWorkTask(h3.session, {
              agentId: "rec-agent",
              nowMs: Date.now(),
              taskId: `reconcile-hw-${seed}-r2`,
            });
            await completeWorkTask(h3.session, {
              agentId: "rec-agent",
              epoch: c2.epoch,
              taskId: c2.taskId,
            });
          } finally {
            h3.close();
          }

          const hwReport3 = await runGitSpeculativeMergeCycle({
            branches: [hwBranch],
            dryRun: false,
            repoRoot: repo,
            slotDir,
            storePath,
            targetBranch: "main",
            useDb: true,
          });
          expect(hwReport3.enqueuedReconciles).toEqual([]);

          const verifyDb = await openSharedQueueSession(repo, storePath);
          try {
            const rows = await queryRows(verifyDb.session, [
              "query",
              ["work/task", "?id", "?_title", "?_mag", "?_st", "?_ts"],
            ]);
            const recIds = rows
              .map((r) => String(r.id ?? ""))
              .filter((id) => id.startsWith(`reconcile-hw-${seed}-r`))
              .sort();
            expect(recIds).toEqual([
              `reconcile-hw-${seed}-r1`,
              `reconcile-hw-${seed}-r2`,
            ]);
          } finally {
            verifyDb.close();
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
