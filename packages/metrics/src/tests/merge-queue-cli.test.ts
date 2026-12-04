import { spawnSync } from "node:child_process";
import {
  existsSync,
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
  clampMergeWindow,
  listBranchTouchedPaths,
  resolveGitSha,
  runGitSpeculativeMergeCycle,
} from "../merge-queue-cli.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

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
});
